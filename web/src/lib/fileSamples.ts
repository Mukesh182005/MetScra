import type { FileExtras } from "./editorial";

export function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

export function hexDump(bytes: Uint8Array): string {
  const rows: string[] = [];
  for (let off = 0; off < bytes.length; off += 16) {
    const slice = bytes.subarray(off, off + 16);
    const hex = Array.from(slice)
      .map((c) => c.toString(16).padStart(2, "0").toUpperCase())
      .join(" ");
    const asc = Array.from(slice)
      .map((c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : "·"))
      .join("");
    rows.push(`${off.toString(16).padStart(8, "0").toUpperCase()}  ${hex.padEnd(47, " ")}  ${asc}`);
  }
  return rows.join("\n");
}

export async function paletteFromImage(url: string): Promise<{ w: number; h: number; palette: string[] }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const palette: string[] = [];
      try {
        const c = document.createElement("canvas");
        const scale = Math.min(1, 72 / Math.max(1, w, h));
        c.width = Math.max(1, Math.round(w * scale));
        c.height = Math.max(1, Math.round(h * scale));
        const ctx = c.getContext("2d");
        if (!ctx) throw new Error("no ctx");
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        const counts = new Map<string, number>();
        for (let i = 0; i + 3 < data.length; i += 16) {
          const r = data[i] ?? 0;
          const g = data[i + 1] ?? 0;
          const b = data[i + 2] ?? 0;
          const a = data[i + 3] ?? 0;
          if (a < 200) continue;
          const q = (v: number) => Math.round(v / 32) * 32;
          const key = [q(r), q(g), q(b)]
            .map((v) => Math.min(255, v).toString(16).padStart(2, "0"))
            .join("");
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        [...counts.entries()]
          .sort((a, b2) => b2[1] - a[1])
          .slice(0, 6)
          .forEach(([k]) => palette.push("#" + k.toUpperCase()));
      } catch {
        // Best-effort palette extraction only.
      }
      resolve({ w, h, palette });
    };
    img.onerror = () => reject(new Error("image decode failed"));
    img.src = url;
  });
}

export async function buildFileExtras(
  file: File,
  isImage: boolean,
): Promise<{ extras: FileExtras; previewUrl: string | null }> {
  const headBuf = await file.slice(0, 64).arrayBuffer();
  const headBytes = new Uint8Array(headBuf);
  const dot = file.name.lastIndexOf(".");
  const extension = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : "(none)";
  const modified = file.lastModified
    ? new Date(file.lastModified).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "—";

  let width: number | undefined;
  let height: number | undefined;
  let aspect: string | undefined;
  let palette: string[] | undefined;
  let previewUrl: string | null = null;

  if (isImage) {
    const objectUrl = URL.createObjectURL(file);
    previewUrl = objectUrl;
    try {
      const p = await paletteFromImage(objectUrl);
      width = p.w;
      height = p.h;
      palette = p.palette;
      const g = gcd(p.w, p.h) || 1;
      aspect = `${p.w / g} : ${p.h / g} (${(p.w / p.h).toFixed(2)}:1)`;
    } catch {
      URL.revokeObjectURL(objectUrl);
      previewUrl = null;
    }
  }

  return {
    previewUrl,
    extras: {
      declaredMime: file.type || "(not declared)",
      extension,
      modified,
      hexDump: hexDump(headBytes),
      width,
      height,
      aspect,
      palette,
    },
  };
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i] ?? 0;
    c ^= byte;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

/** Generates a 1200x800 editorial PNG with planted test tEXt metadata and trailing bytes for live demo cleaning. */
export async function makeSamplePlantedPng(fileName = "north-ridge-plate.png", declaredMime = "image/png"): Promise<File> {
  const blob: Blob = await new Promise((resolve, reject) => {
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 800;
    const x = c.getContext("2d");
    if (!x) {
      reject(new Error("Canvas unavailable"));
      return;
    }
    x.fillStyle = "#ece5d3";
    x.fillRect(0, 0, 1200, 800);
    x.fillStyle = "#b34a1f";
    x.beginPath();
    x.arc(880, 240, 150, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = "#2e5e3a";
    x.beginPath();
    x.moveTo(0, 800);
    x.lineTo(420, 380);
    x.lineTo(760, 800);
    x.closePath();
    x.fill();
    x.fillStyle = "#171512";
    x.beginPath();
    x.moveTo(420, 800);
    x.lineTo(820, 460);
    x.lineTo(1200, 800);
    x.closePath();
    x.fill();
    x.fillStyle = "#f4f1ea";
    x.font = "600 34px Georgia, serif";
    x.fillText("NORTH RIDGE — PLATE 04", 56, 96);
    x.font = "22px monospace";
    x.fillText("1200 x 800 · generated specimen with planted test tags", 56, 134);
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("Blob creation failed"))), "image/png");
  });

  const raw = new Uint8Array(await blob.arrayBuffer());
  const ihdrEnd = 8 + 25;
  const enc = new TextEncoder();
  const authorChunk = makePngChunk("tEXt", enc.encode("Author\0TEST_AUTHOR"));
  const softwareChunk = makePngChunk("tEXt", enc.encode("Software\0FieldStudio 2.4"));
  const commentChunk = makePngChunk("tEXt", enc.encode("Comment\0Planted specimen note — strip before sharing"));
  const trailing = enc.encode("TRAILING_SPECIMEN_BYTES");

  const parts = [raw.subarray(0, ihdrEnd), authorChunk, softwareChunk, commentChunk, raw.subarray(ihdrEnd), trailing];
  const totalLen = parts.reduce((sum, p) => sum + p.length, 0);
  const combined = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of parts) {
    combined.set(p, pos);
    pos += p.length;
  }
  return new File([combined], fileName, { type: declaredMime, lastModified: Date.now() });
}

export const SAMPLE_TEXT =
  "FIELD NOTES — NORTH RIDGE SURVEY\r\n" +
  "Contact: field.editor@example.org\r\n" +
  "Mobile: +91 98765 43210\r\n" +
  "Script preservation check: ಕನ್ನಡ\u200dಪಠ್ಯ\u200c\r\n" +
  "Hidden zero-width marker: note\u200bcheck\r\n";

export const SAMPLE_AI_RAW =
  "Sure! Here's a comprehensive overview of modern team workflows:\n\n" +
  "🚀 Key Takeaways\n" +
  "- **Seamless Integration:** In today's rapidly evolving landscape, organizations are embarking on a journey to leverage cutting-edge tools that streamline collaboration\u202F— underscoring the importance of robust systems.\n" +
  "- **Transformative Value:** Moreover, this pivotal framework serves as a testament to holistic productivity — fostering innovation, speed, and clarity across every team.\n\n" +
  "In conclusion, utilizing state-of-the-art processes is paramount due to the fact that it helps teams unlock the full potential of their work.\n" +
  "I hope this helps!";

export const SAMPLE_AI_HUMANIZED =
  "Honestly, most people get deep work completely wrong — it's not just about working harder, it's about protecting your attention. " +
  "Think about it. " +
  "Here's the thing: modern teams drown in alerts while chasing another shiny platform, framework, and ecosystem\u202F— it isn't about longer hours, it's about sharper habits. " +
  "Sound familiar? " +
  "Look, when you step back from the noise, the real challenge, hurdle, and bottleneck becomes obvious right away. " +
  "That matters. " +
  "At the end of the day, meaningful progress is less about speed and more about clarity — and that shift changes everything.";
