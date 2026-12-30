/**
 * Security utilities for MetScar's browser frontend:
 * - Public HTTP/HTTPS URL validation & SSRF guardrails (IPv4/IPv6 CIDR & alternate IP blocking)
 * - Safe href scheme validation, trusted preview-URL check, and download filename sanitization
 *
 * Note: MetScar's Scraper is 100% offline/browser-only (connect-src 'self', zero network fetches).
 * Client-side URL checks validate optional context URLs and are NOT a substitute for server-side
 * DNS resolution and DNS-rebinding defenses if a backend fetch service were ever introduced.
 */

export const MAX_SCRAPER_HTML_BYTES = 2 * 1024 * 1024; // 2 MiB

export type UrlValidationResult =
  | { ok: true; normalized: string; hostname: string }
  | { ok: false; reason: string };

const LOCAL_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".localdomain"] as const;

const WINDOWS_RESERVED_STEMS = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

/** Parse a single IPv4 part in decimal, 0x hex, or leading-0 octal. Returns null if invalid. */
function parseIpv4Part(part: string): number | null {
  if (!part) return null;
  if (/^0[xX][0-9a-fA-F]+$/.test(part)) {
    const val = Number.parseInt(part.slice(2), 16);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  if (/^0[0-7]+$/.test(part)) {
    const val = Number.parseInt(part, 8);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  if (/^(?:0|[1-9][0-9]*)$/.test(part)) {
    const val = Number.parseInt(part, 10);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  return null;
}

/**
 * Parse standard dotted IPv4 as well as alternate WHATWG/inet_aton encodings:
 * single integer (2130706433), hex (0x7f000001), octal (0177.0.0.1), and
 * shortened 2- or 3-part forms (127.1, 10.0.1).
 * Returns unsigned 32-bit integer or null if host is not an IPv4 literal.
 */
export function parseIpv4Literal(host: string): number | null {
  const clean = host.endsWith(".") ? host.slice(0, -1) : host;
  if (!clean) return null;
  const parts = clean.split(".");
  if (parts.length < 1 || parts.length > 4) return null;

  const nums: number[] = [];
  for (const p of parts) {
    const n = parseIpv4Part(p);
    if (n === null) return null;
    nums.push(n);
  }

  // Last component absorbs remaining bytes per inet_aton / WHATWG IPv4 parser
  for (let i = 0; i < nums.length - 1; i++) {
    if (nums[i]! > 255) return null;
  }
  const last = nums[nums.length - 1]!;
  if (nums.length === 1) {
    if (last > 0xffffffff) return null;
    return last >>> 0;
  }
  if (nums.length === 2) {
    if (last > 0xffffff) return null;
    return (((nums[0]! << 24) | last) >>> 0);
  }
  if (nums.length === 3) {
    if (last > 0xffff) return null;
    return (((nums[0]! << 24) | (nums[1]! << 16) | last) >>> 0);
  }
  if (last > 255) return null;
  return (((nums[0]! << 24) | (nums[1]! << 16) | (nums[2]! << 8) | last) >>> 0);
}

/** Check whether an unsigned 32-bit IPv4 address falls inside any blocked private/special CIDR. */
export function isBlockedIpv4(ip: number): boolean {
  const a = (ip >>> 24) & 0xff;
  const b = (ip >>> 16) & 0xff;
  const c = (ip >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8 (this network / unspecified)
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918 private)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (RFC 6598 CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918 private)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918 private)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved & broadcast
  return false;
}

/** Parse a bracketed or raw IPv6 literal into 8 16-bit groups, or null if not IPv6. */
export function parseIpv6Groups(rawHost: string): number[] | null {
  let host = rawHost.trim();
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  if (!host.includes(":")) return null;
  // Strip any RFC 6874 zone identifier (%eth0 / %25eth0) before parsing (zone IDs always indicate link-local)
  const zoneIdx = host.indexOf("%");
  if (zoneIdx !== -1) {
    host = host.slice(0, zoneIdx);
  }

  // Handle trailing embedded IPv4 form such as ::ffff:127.0.0.1 or 64:ff9b::10.0.0.1
  let trailingV4Groups: number[] = [];
  const lastColon = host.lastIndexOf(":");
  const tail = lastColon >= 0 ? host.slice(lastColon + 1) : "";
  if (tail.includes(".")) {
    const v4 = parseIpv4Literal(tail);
    if (v4 === null) return null;
    trailingV4Groups = [(v4 >>> 16) & 0xffff, v4 & 0xffff];
    host = host.slice(0, lastColon);
    if (host.endsWith(":")) {
      // Preserve double-colon marker like "::ffff:127.0.0.1" -> "::ffff" vs "::127.0.0.1" -> ":"
      if (!host.endsWith("::")) {
        host = `${host}:`;
      }
    }
  }

  const halves = host.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const segs = side.split(":");
    const out: number[] = [];
    for (const seg of segs) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(seg)) return null;
      out.push(Number.parseInt(seg, 16));
    }
    return out;
  };

  const left = parseSide(halves[0] ?? "");
  const right = halves.length === 2 ? parseSide(halves[1] ?? "") : [];
  if (!left || !right) return null;

  const totalProvided = left.length + right.length + trailingV4Groups.length;
  if (halves.length === 1) {
    if (totalProvided !== 8) return null;
    return [...left, ...trailingV4Groups];
  }
  if (totalProvided > 7) return null;
  const zeros = Array.from({ length: 8 - totalProvided }, () => 0);
  return [...left, ...zeros, ...right, ...trailingV4Groups];
}

/** Check whether an 8-group IPv6 address falls inside any blocked loopback/private/mapped/special range. */
export function isBlockedIpv6(g: number[]): boolean {
  if (g.length !== 8) return true;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const allZeroPrefix6 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;

  if (allZeroPrefix6 && g6 === 0 && g7 === 0) return true; // :: (unspecified)
  if (allZeroPrefix6 && g6 === 0 && g7 === 1) return true; // ::1 (loopback)
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 (unique local / private)
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 (deprecated site-local)
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // 2001:db8::/32 (documentation)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // 100::/64 (discard-only)

  // IPv4-mapped IPv6 (::ffff:0:0/96) and IPv4-translated (::ffff:0:0:0/96)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    const mappedV4 = (((g6 << 16) | g7) >>> 0);
    return isBlockedIpv4(mappedV4);
  }
  // IPv4-compatible IPv6 (::/96)
  if (allZeroPrefix6 && (g6 !== 0 || g7 > 1)) {
    const compatV4 = (((g6 << 16) | g7) >>> 0);
    return isBlockedIpv4(compatV4);
  }
  // Well-known NAT64 prefix 64:ff9b::/96 and local-use 64:ff9b:1::/48
  if (g0 === 0x0064 && g1 === 0xff9b && ((g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) || g2 === 1)) {
    const natV4 = (((g6 << 16) | g7) >>> 0);
    return isBlockedIpv4(natV4);
  }
  // 6to4 (2002::/16) embedding an IPv4 address in g1..g2
  if (g0 === 0x2002) {
    const embeddedV4 = (((g1 << 16) | g2) >>> 0);
    if (isBlockedIpv4(embeddedV4)) return true;
  }
  return false;
}

/** Extract the raw host token from authority before WHATWG normalization (to catch raw hex/octal/zone forms). */
function extractRawAuthorityHost(rawUrl: string): string | null {
  const m = rawUrl.trim().match(/^https?:\/\/([^/?#]+)/i);
  if (!m) return null;
  let authority = m[1] ?? "";
  const atIdx = authority.lastIndexOf("@");
  if (atIdx !== -1) {
    authority = authority.slice(atIdx + 1);
  }
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]");
    return end !== -1 ? authority.slice(0, end + 1) : authority;
  }
  const colonIdx = authority.lastIndexOf(":");
  return colonIdx !== -1 ? authority.slice(0, colonIdx) : authority;
}

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validate that a URL is a public http/https address with no credentials and no
 * local, loopback, private, link-local, metadata, multicast, or reserved target.
 * Error messages never echo credentials, query parameters, or secrets.
 */
export function validatePublicHttpUrl(raw: string): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: "Enter a public http:// or https:// URL." };
  }
  if (hasControlChars(trimmed)) {
    return { ok: false, reason: "Blocked: URL contains control characters." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Invalid URL format. Use a full http:// or https:// address." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "Blocked: only http:// and https:// URLs are allowed." };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, reason: "Blocked: URLs containing embedded credentials are not allowed." };
  }

  const hostLower = parsed.hostname.toLowerCase();
  const hostNoDot = hostLower.endsWith(".") ? hostLower.slice(0, -1) : hostLower;
  if (!hostNoDot) {
    return { ok: false, reason: "Blocked: URL is missing a hostname." };
  }

  // Check raw authority host for zone IDs or alternate IPv4 literals before normalization
  const rawHost = extractRawAuthorityHost(trimmed);
  if (rawHost) {
    if (rawHost.includes("%")) {
      return { ok: false, reason: "Blocked: IPv6 zone identifiers are not allowed." };
    }
    const rawV4 = parseIpv4Literal(rawHost);
    if (rawV4 !== null && isBlockedIpv4(rawV4)) {
      return { ok: false, reason: "Blocked: private, loopback, link-local, metadata, or reserved IPv4 target." };
    }
  }

  // Block localhost, subdomains of localhost, .local, .internal, and single-label local names
  if (
    hostNoDot === "localhost" ||
    LOCAL_HOST_SUFFIXES.some((suffix) => hostNoDot.endsWith(suffix))
  ) {
    return { ok: false, reason: "Blocked: localhost and local network hostnames are not allowed." };
  }

  // Check normalized IPv6 literal
  if (hostNoDot.startsWith("[") || hostNoDot.includes(":")) {
    const groups = parseIpv6Groups(hostNoDot);
    if (!groups) {
      return { ok: false, reason: "Blocked: malformed IPv6 address." };
    }
    if (isBlockedIpv6(groups)) {
      return { ok: false, reason: "Blocked: private, loopback, link-local, multicast, or reserved IPv6 target." };
    }
    return { ok: true, normalized: parsed.href, hostname: hostNoDot };
  }

  // Check normalized IPv4 literal
  const v4 = parseIpv4Literal(hostNoDot);
  if (v4 !== null) {
    if (isBlockedIpv4(v4)) {
      return { ok: false, reason: "Blocked: private, loopback, link-local, metadata, or reserved IPv4 target." };
    }
    return { ok: true, normalized: parsed.href, hostname: hostNoDot };
  }

  // Reject single-label hostnames (e.g. "http://metadata" or "http://intranet")
  if (!hostNoDot.includes(".")) {
    return { ok: false, reason: "Blocked: single-label local hostnames are not allowed." };
  }

  return { ok: true, normalized: parsed.href, hostname: hostNoDot };
}

/**
 * Strip embedded credentials, query strings, and fragments from a URL before rendering
 * it in a UI label or error message. Never echoes secrets.
 */
export function redactUrlForDisplay(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return "";
    }
    const port = u.port ? `:${u.port}` : "";
    return `${u.protocol}//${u.hostname}${port}${u.pathname}`;
  } catch {
    return "";
  }
}

function stripControlAndSpaceChars(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0x20 && c !== 0x7f) out += s[i]!;
  }
  return out;
}

function stripUnsafeFilenameChars(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) {
      continue;
    }
    out += s[i]!;
  }
  return out;
}

/**
 * Validate a dynamic link href before assigning it to an anchor element.
 * Allows only safe http/https URLs or same-page fragment / relative paths.
 * Blocks javascript:, data:, vbscript:, file:, and control-character bypasses.
 */
export function sanitizeSafeHref(raw: string): string | null {
  const cleaned = stripControlAndSpaceChars(raw);
  if (!cleaned) return null;
  if (cleaned.startsWith("#")) return cleaned;
  if (cleaned.startsWith("/") && !cleaned.startsWith("//")) return cleaned;
  try {
    const u = new URL(cleaned);
    if (u.protocol === "http:" || u.protocol === "https:") {
      return u.href;
    }
    return null;
  } catch {
    return null;
  }
}

/** Allow only trusted browser-generated local `blob:` URLs for `<img src>` previews. */
export function isTrustedPreviewUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return url.startsWith("blob:");
}

/**
 * Sanitize download filenames derived from user files or metadata:
 * strips path separators, drive prefixes, control & BiDi override characters,
 * Windows forbidden characters, traversal dots, reserved device names, and excessive length.
 */
export function sanitizeDownloadFileName(raw: string, fallback = "file.clean"): string {
  const lastSeg = raw.split(/[\\/]/).pop() ?? "";
  // Strip Windows drive prefix (e.g. "C:photo.jpg")
  const noDrive = lastSeg.replace(/^[A-Za-z]:/, "");
  // Strip ASCII control chars, DEL, and Unicode BiDi overrides/isolates
  let clean = stripUnsafeFilenameChars(noDrive)
    .replace(/[<>:"|?*]/g, "_")
    .replace(/\s+/g, " ")
    .trim();

  // Prevent leading dots / hidden-file or traversal names like "..", ".htaccess"
  clean = clean.replace(/^\.+/, "").replace(/[. ]+$/, "");

  if (!clean) return fallback;

  // Separate final extension (if safe ASCII alphanumeric <= 12 chars) from stem
  const dotIdx = clean.lastIndexOf(".");
  let stem = clean;
  let ext = "";
  if (dotIdx > 0) {
    const candidateExt = clean.slice(dotIdx + 1);
    if (/^[A-Za-z0-9]{1,12}$/.test(candidateExt)) {
      stem = clean.slice(0, dotIdx);
      ext = `.${candidateExt}`;
    }
  }

  stem = stem.replace(/[. ]+$/, "");
  if (!stem) stem = "file";

  // Neutralize Windows reserved device stems (CON, NUL, PRN, AUX, COM1..9, LPT1..9)
  const firstPart = stem.split(".")[0]?.toLowerCase() ?? "";
  if (WINDOWS_RESERVED_STEMS.has(firstPart)) {
    stem = `_${stem}`;
  }

  // Cap total length to 160 chars while keeping the extension intact
  const maxStemLen = Math.max(16, 160 - ext.length);
  if (stem.length > maxStemLen) {
    stem = stem.slice(0, maxStemLen).replace(/[. ]+$/, "") || "file";
  }

  return `${stem}${ext}`;
}
