import { describe, expect, it, vi } from "vitest";
import {
  isTrustedPreviewUrl,
  redactUrlForDisplay,
  safeFetchHtml,
  sanitizeDownloadFileName,
  sanitizeSafeHref,
  validatePublicHttpUrl,
} from "./urlSafety";

describe("validatePublicHttpUrl (SSRF allow/block table)", () => {
  const allowedCases = [
    "https://example.com",
    "https://fieldnotes.example/journal/printed-map?ref=1#top",
    "http://93.184.216.34/article",
    "https://[2606:2800:220:1:248:1893:25c8:1946]/",
    "https://sub.domain.co.uk:8443/path",
  ];

  it.each(allowedCases)("allows public http/https URL: %s", (url) => {
    const res = validatePublicHttpUrl(url);
    expect(res.ok).toBe(true);
  });

  const blockedCases: [string, string][] = [
    // Schemes
    ["javascript:alert(1)", "non-http scheme"],
    ["data:text/html,<script>alert(1)</script>", "data URI"],
    ["vbscript:msgbox(1)", "vbscript scheme"],
    ["file:///etc/passwd", "file scheme"],
    ["ftp://example.com/file.txt", "ftp scheme"],
    // Credentials
    ["https://admin:supersecret@example.com/private?api_key=XYZ999", "embedded user:pass"],
    ["https://tokenonly@example.com/", "embedded username"],
    // Local hostnames
    ["http://localhost/admin", "localhost"],
    ["https://api.localhost:3000/v1", "localhost subdomain"],
    ["http://localhost./", "localhost trailing dot"],
    ["http://printer.local/status", ".local host"],
    ["http://metadata.google.internal/computeMetadata/v1/", ".internal host"],
    ["http://intranet/secret", "single-label hostname"],
    // IPv4 blocked CIDRs
    ["http://0.0.0.0/", "0.0.0.0/8 unspecified"],
    ["http://0.1.2.3/", "0.0.0.0/8"],
    ["http://10.0.0.1/", "10.0.0.0/8 RFC1918"],
    ["http://100.64.0.1/", "100.64.0.0/10 CGNAT"],
    ["http://100.127.255.254/", "100.64.0.0/10 upper"],
    ["http://127.0.0.1/", "127.0.0.0/8 loopback"],
    ["http://127.255.255.254/", "127.0.0.0/8 upper"],
    ["http://169.254.169.254/latest/meta-data/", "169.254.0.0/16 cloud metadata"],
    ["http://172.16.0.1/", "172.16.0.0/12 lower"],
    ["http://172.31.255.254/", "172.16.0.0/12 upper"],
    ["http://192.0.0.1/", "192.0.0.0/24 IETF"],
    ["http://192.0.2.1/", "192.0.2.0/24 TEST-NET-1"],
    ["http://192.168.1.1/", "192.168.0.0/16 RFC1918"],
    ["http://198.18.0.1/", "198.18.0.0/15 benchmark"],
    ["http://198.51.100.1/", "198.51.100.0/24 TEST-NET-2"],
    ["http://203.0.113.1/", "203.0.113.0/24 TEST-NET-3"],
    ["http://224.0.0.1/", "224.0.0.0/4 multicast"],
    ["http://240.0.0.1/", "240.0.0.0/4 reserved"],
    ["http://255.255.255.255/", "broadcast"],
    // Alternate IPv4 encodings
    ["http://2130706433/", "decimal loopback"],
    ["http://0x7f000001/", "hex loopback"],
    ["http://0177.0.0.1/", "octal loopback"],
    ["http://127.1/", "shortened loopback"],
    ["http://10.1/", "shortened 10/8"],
    ["http://0xa9fea9fe/", "hex metadata IP"],
    // IPv6 blocked ranges & IPv4-mapped IPv6
    ["http://[::1]/", "IPv6 loopback"],
    ["http://[::]/", "IPv6 unspecified"],
    ["http://[fc00::1]/", "fc00::/7 ULA"],
    ["http://[fd12:3456:789a::1]/", "fd00::/8 ULA"],
    ["http://[fe80::1]/", "fe80::/10 link-local"],
    ["http://[ff02::1]/", "ff00::/8 multicast"],
    ["http://[::ffff:127.0.0.1]/", "IPv4-mapped loopback"],
    ["http://[::ffff:7f00:1]/", "IPv4-mapped hex loopback"],
    ["http://[::ffff:169.254.169.254]/", "IPv4-mapped metadata"],
    ["http://[::ffff:10.0.0.1]/", "IPv4-mapped RFC1918"],
    ["http://[::ffff:192.168.1.5]/", "IPv4-mapped 192.168"],
    ["http://[64:ff9b::10.0.0.1]/", "NAT64 private"],
    ["http://[fe80::1%25eth0]/", "IPv6 zone ID"],
  ];

  it.each(blockedCases)("blocks %s (%s) without echoing secrets", (url) => {
    const res = validatePublicHttpUrl(url);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).not.toContain("supersecret");
      expect(res.reason).not.toContain("XYZ999");
      expect(res.reason).not.toContain("admin");
    }
  });
});

describe("safeFetchHtml (mocked network SSRF, redirect, timeout, size, content-type)", () => {
  it("fetches valid public HTML with credentials: omit, no-referrer, no-store, manual redirect", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("<!doctype html><html><title>OK</title></html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    );

    const res = await safeFetchHtml("https://example.com/page", { fetchImpl: mockFetch });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.html).toContain("<title>OK</title>");
    }
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0]!;
    expect(init?.redirect).toBe("manual");
    expect(init?.credentials).toBe("omit");
    expect(init?.referrerPolicy).toBe("no-referrer");
    expect(init?.cache).toBe("no-store");
  });

  it("blocks redirect hop pointing to private/metadata address without calling it", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      }),
    );

    const res = await safeFetchHtml("https://example.com/start", { fetchImpl: mockFetch });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toMatch(/Blocked redirect/i);
    }
    // Must never issue a second fetch to the private Location target
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("enforces redirect hop limit cleanly", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://example.com/loop" },
      }),
    );

    const res = await safeFetchHtml("https://example.com/loop", {
      fetchImpl: mockFetch,
      maxRedirects: 2,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toMatch(/redirect limit/i);
    }
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("aborts and returns clean error on timeout", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockImplementation((_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });

    const res = await safeFetchHtml("https://example.com/slow", {
      fetchImpl: mockFetch,
      timeoutMs: 25,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toMatch(/timed out/i);
      expect(res.reason).not.toContain("at ");
    }
  });

  it("rejects non-HTML content-types before reading body", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('{"secret":"raw-body-must-not-leak"}', {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const res = await safeFetchHtml("https://example.com/api.json", { fetchImpl: mockFetch });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toMatch(/Content-Type/i);
      expect(res.reason).not.toContain("raw-body-must-not-leak");
    }
  });

  it("rejects oversized HTML via Content-Length and via streaming cap", async () => {
    const oversizedHeaderFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("<html></html>", {
        status: 200,
        headers: { "content-type": "text/html", "content-length": "99999999" },
      }),
    );
    const r1 = await safeFetchHtml("https://example.com/huge", {
      fetchImpl: oversizedHeaderFetch,
      maxBytes: 1024,
    });
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.reason).toMatch(/exceeds/i);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(700).fill(65));
        controller.enqueue(new Uint8Array(700).fill(66));
        controller.close();
      },
    });
    const streamingFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );
    const r2 = await safeFetchHtml("https://example.com/stream", {
      fetchImpl: streamingFetch,
      maxBytes: 1024,
    });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.reason).toMatch(/streaming limit/i);
  });
});

describe("XSS URL, preview URL, redaction, and download filename safety", () => {
  it("allows safe href schemes and blocks javascript/data/vbscript/file schemes", () => {
    expect(sanitizeSafeHref("https://example.com/docs")).toBe("https://example.com/docs");
    expect(sanitizeSafeHref("http://example.com")).toBe("http://example.com/");
    expect(sanitizeSafeHref("#main-content")).toBe("#main-content");
    expect(sanitizeSafeHref("/guides")).toBe("/guides");

    expect(sanitizeSafeHref("javascript:alert(1)")).toBeNull();
    expect(sanitizeSafeHref(" \tJaVaScRiPt:alert(1)")).toBeNull();
    expect(sanitizeSafeHref("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeSafeHref("vbscript:msgbox(1)")).toBeNull();
    expect(sanitizeSafeHref("file:///C:/Windows/System32")).toBeNull();
    expect(sanitizeSafeHref("//evil.example/phish")).toBeNull();
  });

  it("redacts embedded URL credentials and query secrets for safe display", () => {
    expect(redactUrlForDisplay("https://user:pass@example.com/article?token=secret#frag")).toBe(
      "https://example.com/article",
    );
    expect(redactUrlForDisplay("javascript:alert(1)")).toBe("");
  });

  it("permits only blob: URLs for image previews", () => {
    expect(isTrustedPreviewUrl("blob:http://127.0.0.1:4173/abc-123")).toBe(true);
    expect(isTrustedPreviewUrl("https://evil.example/tracker.png")).toBe(false);
    expect(isTrustedPreviewUrl("data:image/svg+xml,<svg onload=alert(1)>")).toBe(false);
    expect(isTrustedPreviewUrl("javascript:alert(1)")).toBe(false);
    expect(isTrustedPreviewUrl(null)).toBe(false);
  });

  it("sanitizes download filenames against traversal, control/BiDi chars, reserved names, and length", () => {
    expect(sanitizeDownloadFileName("photo.clean.jpg")).toBe("photo.clean.jpg");
    expect(sanitizeDownloadFileName("../../etc/passwd.clean.txt")).toBe("passwd.clean.txt");
    expect(sanitizeDownloadFileName("C:\\Users\\Alice\\secret.clean.pdf")).toBe("secret.clean.pdf");
    expect(sanitizeDownloadFileName("C:drive-relative.png")).toBe("drive-relative.png");
    expect(sanitizeDownloadFileName("CON.clean.jpg")).toBe("_CON.clean.jpg");
    expect(sanitizeDownloadFileName("nul.pdf")).toBe("_nul.pdf");
    expect(sanitizeDownloadFileName("bad\u0000name\r\n\u202Egpj.png")).toBe("badnamegpj.png");
    expect(sanitizeDownloadFileName('a<b>c:d"e|f?g*h.txt')).toBe("a_b_c_d_e_f_g_h.txt");
    expect(sanitizeDownloadFileName("...")).toBe("file.clean");

    const huge = `${"a".repeat(300)}.clean.pdf`;
    const safeHuge = sanitizeDownloadFileName(huge);
    expect(safeHuge.length).toBeLessThanOrEqual(160);
    expect(safeHuge.endsWith(".pdf")).toBe(true);
  });
});
