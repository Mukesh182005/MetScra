import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

function makePlantedPng(authorValue = "TEST_AUTHOR"): Buffer {
  function crc32(bytes: Uint8Array): number {
    let c = 0xffffffff;
    for (const b of bytes) {
      c ^= b;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function chunk(type: string, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  }

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = chunk("IHDR", new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
  const author = chunk("tEXt", new TextEncoder().encode(`Author\0${authorValue}`));
  const software = chunk("tEXt", new TextEncoder().encode("Software\0TestSuiteCam 2.0"));
  const idat = chunk("IDAT", new Uint8Array([0x78, 0x9c, 0x63, 0x60, 0x60, 0x60, 0x00, 0x00, 0x00, 0x04, 0x00, 0x01]));
  const iend = chunk("IEND", new Uint8Array(0));
  const trailing = new TextEncoder().encode("SECRET_TRAILING_BYTES");

  return Buffer.concat([sig, ihdr, author, software, idat, iend, trailing].map((u) => Buffer.from(u)));
}

function makePlantedMp4(): Buffer {
  const box = (fourcc: string, payload: Buffer): Buffer => {
    const out = Buffer.alloc(8 + payload.length);
    out.writeUInt32BE(out.length, 0);
    out.write(fourcc, 4, 4, "latin1");
    payload.copy(out, 8);
    return out;
  };
  const ftyp = box("ftyp", Buffer.from("isom\x00\x00\x02\x00isomiso2mp41", "latin1"));
  const mvhdPayload = Buffer.alloc(100);
  mvhdPayload.writeUInt32BE(3_800_000_000, 4); // creation_time
  mvhdPayload.writeUInt32BE(3_800_000_000, 8); // modification_time
  const mvhd = box("mvhd", mvhdPayload);

  const gpsText = Buffer.from("+12.9716+077.5946/", "latin1");
  const gpsPayload = Buffer.alloc(4 + gpsText.length);
  gpsPayload.writeUInt16BE(gpsText.length, 0);
  gpsText.copy(gpsPayload, 4);
  const xyz = box("\xA9xyz", gpsPayload);
  const udta = box("udta", xyz);

  const mdatPayload = Buffer.from("RAW_VIDEO_STREAM_PAYLOAD_1234", "latin1");
  const mdat = box("mdat", mdatPayload);

  const makeTrak = (stcoOffset: number): Buffer => {
    const stcoPayload = Buffer.alloc(12);
    stcoPayload.writeUInt32BE(1, 4);
    stcoPayload.writeUInt32BE(stcoOffset, 8);
    const stbl = box("stbl", box("stco", stcoPayload));
    return box("trak", box("mdia", box("minf", stbl)));
  };

  // Compute exact original mdat payload byte offset: ftyp + moov + 8 (mdat hdr)
  const dummyMoov = box("moov", Buffer.concat([mvhd, udta, makeTrak(0)]));
  const realOffset = ftyp.length + dummyMoov.length + 8;
  const moov = box("moov", Buffer.concat([mvhd, udta, makeTrak(realOffset)]));
  return Buffer.concat([ftyp, moov, mdat]);
}

function makePlantedWav(): Buffer {
  const chunk = (cid: string, payload: Buffer): Buffer => {
    const pad = payload.length % 2 === 1 ? Buffer.alloc(1) : Buffer.alloc(0);
    const hdr = Buffer.alloc(8);
    hdr.write(cid, 0, 4, "latin1");
    hdr.writeUInt32LE(payload.length, 4);
    return Buffer.concat([hdr, payload, pad]);
  };
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); // PCM
  fmt.writeUInt16LE(1, 2); // mono
  fmt.writeUInt32LE(8000, 4); // sample rate
  fmt.writeUInt32LE(16000, 8); // byte rate
  fmt.writeUInt16LE(2, 12); // block align
  fmt.writeUInt16LE(16, 14); // bits/sample

  const bext = Buffer.alloc(602);
  bext.write("StudioTake", 0, "latin1");
  bext.write("TEST_AUTHOR", 256, "latin1");
  const ixml = Buffer.from("<BWFXML><PROJECT>SecretAudio</PROJECT></BWFXML>", "latin1");
  const pcm = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  const body = Buffer.concat([chunk("fmt ", fmt), chunk("bext", bext), chunk("iXML", ixml), chunk("data", pcm)]);
  const riffHdr = Buffer.alloc(12);
  riffHdr.write("RIFF", 0, 4, "latin1");
  riffHdr.writeUInt32LE(4 + body.length, 4);
  riffHdr.write("WAVE", 8, 4, "latin1");
  return Buffer.concat([riffHdr, body]);
}

function makePlantedPdf(): Buffer {
  const objs = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (app.alert('hi')) >> >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\n",
    "4 0 obj\n<< /Author (TEST_AUTHOR) /Title (Secret Brief) >>\nendobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += o;
  }
  const xrefPos = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

test("inspects, cleans and downloads an image completely offline with zero network requests", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /What is hiding in/i })).toBeVisible();

  // Home page checks: clean hero (no removed eyebrow pill), full 01-04 overview, 05 API / 06 Engine & CLI architecture, no Guides/Docs section on Home
  await expect(page.getByText("Offline Rust/Wasm File X-Ray & Metadata Cleaner")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Everything inside MetScar/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /What powers MetScar/i })).toBeVisible();
  await expect(page.getByText("Combined Knowledge Hub")).toHaveCount(0);

  // Verify exact top navigation order: Inspect, Cleaner, Scraper (untouched!), Tools, API, Engine & CLI, Guides & Docs
  const navLabels = await page
    .locator("header nav button")
    .allTextContents()
    .then((items) => items.map((t) => t.replace(/^\d+\s*/, "").trim()));
  expect(navLabels).toEqual([
    "Inspect",
    "Cleaner",
    "Scraper",
    "Tools",
    "API",
    "Engine & CLI",
    "Guides & Docs",
  ]);

  // Navigate to Guides & Docs (How it works tab), then Inspect (which lazily loads the Rust/WASM worker), and prefetch Cleaner before going completely offline.
  await page.locator("header").getByRole("button", { name: /^Guides & Docs$/i }).click();
  await page.getByRole("tab", { name: /^How it works$/i }).click();
  await expect(page.getByRole("heading", { name: /Honest limits/i })).toBeVisible();
  await page.locator("header").getByRole("button", { name: /^Cleaner$/i }).hover();
  await page.locator("header").getByRole("button", { name: /^Inspect$/i }).click();
  await expect(page.getByRole("heading", { name: /^Inspect\.$/i })).toBeVisible();
  await expect(page.locator("footer")).toContainText("Engine v0.1.0");
  await page.waitForLoadState("networkidle");

  const networkRequests: string[] = [];
  page.on("request", (req) => {
    const url = req.url();
    if (!url.startsWith("blob:")) {
      networkRequests.push(`${req.method()} ${url}`);
    }
  });
  await context.setOffline(true);

  const planted = makePlantedPng();
  await page.getByTestId("file-input").setInputFiles({
    name: "holiday.png",
    mimeType: "image/png",
    buffer: planted,
  });

  // On 01 Inspect, Full X-Ray (All) shows findings, SHA-256, and File Structure right away!
  await expect(page.getByTestId("detected-type")).toHaveText("PNG image");
  await expect(page.locator(".findings-list")).toContainText("HIGH RISK");
  await expect(page.locator(".findings-list")).toContainText("TEST_AUTHOR");
  await expect(page.locator(".findings-list")).toContainText("Trailing data after IEND");
  await expect(page.getByTestId("sha256-value")).toHaveText(/^[0-9a-f]{64}$/);
  await expect(page.getByTestId("structure-table")).toContainText("IHDR");
  await expect(page.getByTestId("structure-table")).toContainText("Bytes after IEND");

  // Hand off the same file straight to 02 Cleaner and click "Clear all things"
  await page.getByTestId("goto-cleaner-btn").click();
  await expect(page.getByRole("heading", { name: /Clean & verify/i })).toBeVisible();
  await expect(page.getByTestId("clean-btn")).toContainText("Clear all things");
  await page.getByTestId("clean-btn").click();
  await expect(page.getByTestId("result-status")).toContainText("PASS — No known risky fields found by MetScar");
  await expect(page.getByTestId("after-empty")).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("download-btn").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("holiday.clean.png");
  const savedPath = await download.path();
  expect(savedPath).toBeTruthy();
  if (savedPath) {
    const cleanedBytes = readFileSync(savedPath);
    expect(cleanedBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      true,
    );
    const rawStr = cleanedBytes.toString("latin1");
    expect(rawStr).not.toContain("TEST_AUTHOR");
    expect(rawStr).not.toContain("TestSuiteCam");
    expect(rawStr).not.toContain("SECRET_TRAILING_BYTES");
  }

  expect(networkRequests).toEqual([]);
});

test("renders hostile XSS metadata strictly as text and supports offline selective text cleaning + keyboard nav", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /What is hiding in/i })).toBeVisible();

  // Home page checks: clean hero (no removed eyebrow pill), full 01-04 overview, 05 API / 06 Engine & CLI architecture, no Guides/Docs section on Home
  await expect(page.getByText("Offline Rust/Wasm File X-Ray & Metadata Cleaner")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Everything inside MetScar/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /What powers MetScar/i })).toBeVisible();
  await expect(page.getByText("Combined Knowledge Hub")).toHaveCount(0);

  // Trigger intent prewarm on the Home dropzone and Guides & Docs nav before disconnecting the network.
  await page.getByRole("button", { name: /Drop a file here/i }).hover();
  await page.locator("header").getByRole("button", { name: /^Guides & Docs$/i }).hover();
  await expect(page.locator("footer")).toContainText("Engine v0.1.0");
  await page.waitForLoadState("networkidle");

  const networkRequests: string[] = [];
  page.on("request", (req) => {
    if (!req.url().startsWith("blob:")) networkRequests.push(`${req.method()} ${req.url()}`);
  });
  await context.setOffline(true);

  // 1. XSS payload in PNG Author must render as literal text, never execute script.
  const xssPayload = '<img src=x onerror="window.__xss=1">';
  await page.getByTestId("file-input").setInputFiles({
    name: "xss.png",
    mimeType: "image/png",
    buffer: makePlantedPng(xssPayload),
  });
  await expect(page.locator(".findings-list")).toContainText(xssPayload);
  const executed = await page.evaluate(() => (window as unknown as { __xss?: number }).__xss);
  expect(executed).toBeUndefined();

  // 2. Selective text cleaning: approve only email, preserve phone & Kannada ZWJ/ZWNJ.
  await page.getByRole("button", { name: /Choose another file/i }).click();
  const textContent = "Email: alice@example.com\r\nPhone: +91 98765 43210\r\nಕನ್ನಡ\u200dಪಠ್ಯ\u200c\r\n";
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(textContent, "utf-8"),
  });
  await expect(page.getByTestId("detected-type")).toHaveText("Plain text");
  await page.getByRole("checkbox", { name: /Remove Email address/i }).check();
  await page.getByTestId("clean-btn").click();
  await expect(page.getByTestId("result-status")).toContainText("PASS WITH WARNINGS");

  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("download-btn").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("notes.clean.txt");
  const savedPath = await download.path();
  expect(savedPath).toBeTruthy();
  if (savedPath) {
    const out = readFileSync(savedPath, "utf-8");
    expect(out).not.toContain("alice@example.com");
    expect(out).toContain("+91 98765 43210");
    expect(out).toContain("ಕನ್ನಡ\u200dಪಠ್ಯ\u200c");
  }

  // 2b. Verify "Clear all things" on plain text removes BOTH email and phone in one click while keeping joiners
  await page.getByRole("button", { name: /Back to items/i }).click();
  await page.getByTestId("clear-all-btn").click();
  await expect(page.getByTestId("result-status")).toContainText("PASS — No known risky fields found by MetScar");
  const allDownloadPromise = page.waitForEvent("download");
  await page.getByTestId("download-btn").click();
  const allDownload = await allDownloadPromise;
  const allPath = await allDownload.path();
  expect(allPath).toBeTruthy();
  if (allPath) {
    const outAll = readFileSync(allPath, "utf-8");
    expect(outAll).not.toContain("alice@example.com");
    expect(outAll).not.toContain("+91 98765 43210");
    expect(outAll).toContain("ಕನ್ನಡ\u200dಪಠ್ಯ\u200c");
  }

  // 3. Keyboard navigation & wavy Day/Night toggle button check
  const themeBtn = page.getByRole("button", { name: /Switch to (night|day) mode/i });
  const beforePressed = await themeBtn.getAttribute("aria-pressed");
  await themeBtn.focus();
  await page.keyboard.press("Enter");
  await expect(themeBtn).toHaveAttribute("aria-pressed", beforePressed === "true" ? "false" : "true");
  const docsTab = page.locator("header").getByRole("button", { name: /^Guides & Docs$/i });
  await docsTab.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: /Guides & Docs/i })).toBeVisible();

  expect(networkRequests).toEqual([]);
});

test("supports offline specimens, local HTML scraper, signature reference, engine docs and guides with zero network traffic", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /What is hiding in/i })).toBeVisible();

  // Home page checks: clean hero (no removed eyebrow pill), full 01-04 overview, 05 API / 06 Engine & CLI architecture, no Guides/Docs section on Home
  await expect(page.getByText("Offline Rust/Wasm File X-Ray & Metadata Cleaner")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Everything inside MetScar/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /What powers MetScar/i })).toBeVisible();
  await expect(page.getByText("Combined Knowledge Hub")).toHaveCount(0);

  const externalRequests: string[] = [];
  const offlineRequests: string[] = [];
  let isOffline = false;
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("blob:")) return;
    if (!url.startsWith("http://127.0.0.1:")) externalRequests.push(`${req.method()} ${url}`);
    if (isOffline) offlineRequests.push(`${req.method()} ${url}`);
  });

  // 1. Offline specimen button: planted PNG runs through real Rust/Wasm engine (lazily loads FileWorkbench + WASM worker on first use)
  await page.getByRole("button", { name: /X-Ray & clean/i }).click();
  await expect(page.getByTestId("detected-type")).toHaveText("PNG image");
  await expect(page.locator("footer")).toContainText("Engine v0.1.0");
  await expect(page.locator(".findings-list")).toContainText("TEST_AUTHOR");
  await page.getByTestId("clean-btn").click();
  await expect(page.getByTestId("result-status")).toContainText("PASS — No known risky fields found by MetScar");

  // 2. Local HTML Scraper (zero external fetches + blocks http://localhost per T10 + verifies score edge cases)
  await page.locator("header").getByRole("button", { name: /^Scraper$/i }).click();
  await page.locator("#metscar-url").fill("http://localhost");
  await page.getByRole("button", { name: /Inspect markup/i }).click();
  await expect(page.locator('[role="alert"]').first()).toContainText(/Blocked/i);
  await page.locator("#metscar-url").fill("");
  await page
    .locator("#metscar-html")
    .fill(
      '<html><head><title>Hi</title><meta name="description" content="Too short">' +
        '<script type="application/ld+json">{invalid json</script></head>' +
        "<body><h1>One</h1><h1>Two</h1></body></html>",
    );
  await page.getByRole("button", { name: /Inspect markup/i }).click();
  await expect(page.getByRole("heading", { name: /How this page presents/i })).toBeVisible();
  await expect(page.getByText("(invalid JSON)", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Load sample page/i }).click();
  await expect(page.getByRole("heading", { name: /How this page presents/i })).toBeVisible();
  await expect(page.getByRole("complementary")).toContainText("The Quiet Return of the Printed Map — Fieldnotes Journal");

  // 2b. Unified 04 Tools single-page multi-option workspace (Image, PDF, Docs, Video, Audio, Text & AI)
  await page.locator("header").getByRole("button", { name: /^Tools$/i }).click();
  await expect(page.getByRole("heading", { name: /All tools, one desk/i })).toBeVisible();
  await page.waitForLoadState("networkidle");

  // Disconnect network completely while running Image Editor, MP4 Video cleaner, and AI Audit/Clean!
  isOffline = true;
  await context.setOffline(true);

  const categories = await page.getByTestId("tools-category-bar").getByRole("tab").allTextContents();
  expect(categories.map((c) => c.trim())).toEqual(["Image", "PDF", "Docs", "Video", "Audio", "Text & AI"]);

  await page.getByTestId("tool-opt-image-editor").click();
  if (await page.getByRole("button", { name: /Change image/i }).count()) {
    await page.getByRole("button", { name: /Change image/i }).click();
  }
  await page.getByTestId("editor-file-input").setInputFiles({
    name: "edit-me.png",
    mimeType: "image/png",
    buffer: makePlantedPng("OLD_AUTHOR"),
  });
  await page.getByTestId("edit-field-author").waitFor();
  await page.getByTestId("edit-field-author").fill("<script>alert(1)</script>");
  await page.getByTestId("edit-save-btn").click();
  await expect(page.getByTestId("edit-result-status")).toContainText("EDIT VERIFIED");
  await expect(page.locator(".findings-list")).toContainText("<script>alert(1)</script>");

  await page.getByTestId("tools-category-bar").getByRole("tab", { name: /^Video$/i }).click();
  await expect(page.getByTestId("tool-not-supported-yet")).toHaveCount(0);
  await page.getByTestId("tool-opt-video-remover").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "clip.mp4",
    mimeType: "video/mp4",
    buffer: makePlantedMp4(),
  });
  await expect(page.getByTestId("detected-type")).toHaveText("MP4 / MOV video");
  await expect(page.locator(".findings-list")).toContainText("GPS");
  await page.getByTestId("clean-btn").click();
  await expect(page.getByTestId("result-status")).toContainText("PASS — No known risky fields found by MetScar");
  await expect(page.getByTestId("after-empty")).toBeVisible();

  await page.getByTestId("tools-category-bar").getByRole("tab", { name: /^Text & AI$/i }).click();
  await page.getByTestId("ai-sample-humanized-btn").click();
  await expect(page.getByTestId("ai-level-badge")).toContainText("HIGH AI SIGNALS");
  await expect(page.getByTestId("ai-flagged-word-pct")).toHaveText(/^[1-9]\d*%$/);
  await expect(page.getByTestId("ai-flagged-sentence-pct")).toHaveText(/^[1-9]\d*%$/);
  await expect(page.getByTestId("ai-category-breakdown")).toContainText("Contrastive Cadence");
  await expect(page.getByTestId("ai-sentence-map")).toBeVisible();
  await page.getByTestId("ai-sent-0").click();
  await expect(page.getByTestId("ai-sentence-drawer")).toBeVisible();
  await expect(page.getByTestId("ai-findings-list")).toContainText("Contrastive Cadence");
  await expect(page.getByTestId("ai-findings-list")).toContainText("Humanizer Crutch");
  await expect(page.getByTestId("ai-verdict")).toContainText("heuristic");

  await page.getByTestId("ai-clean-btn").click();
  await expect(page.getByTestId("ai-clean-result")).toBeVisible();
  await expect(page.getByTestId("ai-word-diff")).toBeVisible();
  const cleanedText = await page.getByTestId("ai-cleaned-text").inputValue();
  expect(cleanedText).not.toMatch(/^Honestly,/);
  expect(cleanedText).not.toContain("not just about working harder");
  expect(cleanedText).not.toContain("\u202F");

  const xssProse =
    '<img src=x onerror="window.__aiXss=1"> Honestly, it\'s not just about code — it\'s about trust.';
  await page.getByTestId("ai-text-input").fill(xssProse);
  await page.getByTestId("ai-audit-btn").click();
  await expect(page.getByTestId("ai-findings-list")).toContainText("Contrastive Cadence");
  const aiXss = await page.evaluate(() => (window as unknown as { __aiXss?: number }).__aiXss);
  expect(aiXss).toBeUndefined();

  expect(offlineRequests).toEqual([]);
  isOffline = false;
  await context.setOffline(false);

  // 3. Dedicated 05 API page (contains ONLY project APIs, keys policy, API files & contracts)
  await page.locator("header").getByRole("button", { name: /^API$/i }).click();
  await expect(page.getByRole("heading", { name: /Project APIs/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /API keys & authentication/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Project API files/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Explicit Metadata Edit API/i })).toBeVisible();

  // 4. Engine & CLI (strictly runtime & CLI only — no programmatic API specs) + Unified 07 Guides & Docs
  await page.locator("header").getByRole("button", { name: /^Engine & CLI$/i }).click();
  await expect(page.getByRole("heading", { name: /Fail-closed verification statuses/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Project API files/i })).toHaveCount(0);

  await page.locator("header").getByRole("button", { name: /^Guides & Docs$/i }).click();
  await page.getByRole("tab", { name: /^Signatures$/i }).click();
  await page.getByRole("searchbox", { name: /Search signatures/i }).fill("PDF");
  await expect(page.getByRole("cell", { name: "PDF document" })).toBeVisible();
  await page.getByRole("tab", { name: /^Field Guides$/i }).click();
  await page.getByRole("button", { name: /Reading magic bytes/i }).click();
  await expect(page.getByRole("heading", { name: /Reading magic bytes & hidden tails/i })).toBeVisible();

  expect(externalRequests).toEqual([]);
});

test("Fountain Placement + Wave transition handles desktop, mobile, rapid clicks, back/forward, reduced motion, and leaves zero orphan nodes or console errors", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /What is hiding in/i })).toBeVisible();

  // Home page checks: clean hero (no removed eyebrow pill), full 01-04 overview, 05 API / 06 Engine & CLI architecture, no Guides/Docs section on Home
  await expect(page.getByText("Offline Rust/Wasm File X-Ray & Metadata Cleaner")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Everything inside MetScar/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /What powers MetScar/i })).toBeVisible();
  await expect(page.getByText("Combined Knowledge Hub")).toHaveCount(0);

  // Verify all 7 desktop nav links stay on ONE horizontal line at 1280px (zero wrapping)
  const navTops = await page
    .locator("header nav button")
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(navTops.length).toBe(7);
  expect(Math.max(...navTops) - Math.min(...navTops)).toBeLessThanOrEqual(2);

  // 1. Desktop transition + rapid interruption stress test
  await page.locator("header").getByRole("button", { name: /^Cleaner$/i }).click();
  await page.waitForTimeout(90);
  await page.locator("header").getByRole("button", { name: /^Tools$/i }).click();
  await page.waitForTimeout(110);
  await page.locator("header").getByRole("button", { name: /^Guides & Docs$/i }).click();
  await expect(page.getByRole("heading", { name: /Guides & Docs/i })).toBeVisible();

  // Wait for fountain flights + ghosts + markers to finish completely
  await page.waitForTimeout(1250);
  const afterRapid = await page.evaluate(() => ({
    ghosts: document.querySelectorAll(".fountain-ghost").length,
    agents: document.querySelectorAll(".fountain-agent").length,
    rings: document.querySelectorAll(".fountain-ring").length,
    pending: document.querySelectorAll("[data-fountain-pending]").length,
    stuckHidden: Array.from(document.querySelectorAll<HTMLElement>("[data-fountain-item]")).filter(
      (el) => el.getBoundingClientRect().top < window.innerHeight && parseFloat(getComputedStyle(el).opacity) < 0.99,
    ).length,
    leftoverTransform: Array.from(document.querySelectorAll<HTMLElement>("[data-fountain-item]")).filter(
      (el) => el.style.transform !== "",
    ).length,
  }));
  expect(afterRapid).toEqual({
    ghosts: 0,
    agents: 0,
    rings: 0,
    pending: 0,
    stuckHidden: 0,
    leftoverTransform: 0,
  });

  // 2. Clicking current page does nothing
  await page.locator("header").getByRole("button", { name: /^Guides & Docs$/i }).click();
  await page.waitForTimeout(80);
  expect(await page.locator(".fountain-ghost, .fountain-agent").count()).toBe(0);

  // 3. Browser back/forward works smoothly
  await page.goBack();
  await expect(page.getByRole("heading", { name: /All tools, one desk/i })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: /Guides & Docs/i })).toBeVisible();

  // 4. Mobile width (390x844): mobile menu navigation with zero horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /Open menu/i }).click();
  await page.getByRole("dialog", { name: /Site menu/i }).getByRole("button", { name: /Tools/i }).click();
  await expect(page.getByRole("heading", { name: /All tools, one desk/i })).toBeVisible();
  await page.waitForTimeout(1100);
  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(mobileOverflow).toBe(false);

  // 5. Reduced motion: simple fade with zero ghosts/agents
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: /Open menu/i }).click();
  await page.getByRole("dialog", { name: /Site menu/i }).getByRole("button", { name: /Guides & Docs/i }).click();
  await expect(page.getByRole("heading", { name: /Guides & Docs/i })).toBeVisible();
  expect(await page.locator(".fountain-ghost, .fountain-agent, .fountain-ring").count()).toBe(0);

  expect(consoleErrors).toEqual([]);
});

test("Day / Night wavy ripple toggle works across pages, desktop & mobile, rapid clicking, and reduced motion with zero stuck rings or console errors", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /What is hiding in/i })).toBeVisible();

  // 1. Default theme is day; toggle sits at top-right corner
  await expect(page.locator("html")).toHaveAttribute("data-theme", "day");
  const toggle = page.getByRole("button", { name: "Switch to night mode" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const toggleBox = await toggle.boundingBox();
  expect(toggleBox).toBeTruthy();
  if (toggleBox) {
    expect(toggleBox.x + toggleBox.width).toBeGreaterThan(1180);
    expect(toggleBox.y).toBeLessThan(60);
  }

  // 2. Day -> Night reversal ripple ("retreat": bottom-left back into top-right) completes cleanly
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
  await expect(page.locator("html")).toHaveAttribute("data-theme-rippling", "retreat");
  await expect(page.getByRole("button", { name: "Switch to day mode" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(1300);
  const afterNight = await page.evaluate(() => ({
    rings: document.querySelectorAll(".theme-ripple-rings").length,
    fallbacks: document.querySelectorAll(".theme-ripple-fallback").length,
    ripplingAttr: document.documentElement.dataset.themeRippling ?? null,
  }));
  expect(afterNight).toEqual({ rings: 0, fallbacks: 0, ripplingAttr: null });

  // 2b. Night -> Day fountain ripple ("expand": top-right out to bottom-left) completes cleanly
  //     and ::view-transition-old(root) must NOT inherit a leftover clip-path from the previous retreat!
  await page.getByRole("button", { name: "Switch to day mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "day");
  await expect(page.locator("html")).toHaveAttribute("data-theme-rippling", "expand");
  await page.waitForTimeout(120);
  const oldClipMidExpand = await page.evaluate(
    () => getComputedStyle(document.documentElement, "::view-transition-old(root)").clipPath,
  );
  expect(oldClipMidExpand).toBe("none");
  await page.waitForTimeout(1250);
  const afterDay = await page.evaluate(() => ({
    rings: document.querySelectorAll(".theme-ripple-rings").length,
    fallbacks: document.querySelectorAll(".theme-ripple-fallback").length,
    ripplingAttr: document.documentElement.dataset.themeRippling ?? null,
    staleVtAnims: document.documentElement
      .getAnimations()
      .filter((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition")).length,
  }));
  expect(afterDay).toEqual({ rings: 0, fallbacks: 0, ripplingAttr: null, staleVtAnims: 0 });

  await page.getByRole("button", { name: "Switch to night mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
  await page.waitForTimeout(1300);

  // 3. Night theme persists across page navigation (Tools & API pages)
  await page.locator("header").getByRole("button", { name: /^Tools$/i }).click();
  await expect(page.getByRole("heading", { name: /All tools, one desk/i })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
  await page.locator("header").getByRole("button", { name: /^API$/i }).click();
  await expect(page.getByRole("heading", { name: /Project APIs/i })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");

  // 4. Rapid clicking mid-ripple retargets cleanly with zero stuck elements
  const toggleAny = page.getByRole("button", { name: /Switch to (night|day) mode/i });
  await toggleAny.click(); // -> day
  await page.waitForTimeout(140);
  await toggleAny.click(); // -> night
  await page.waitForTimeout(160);
  await toggleAny.click(); // -> day
  await expect(page.locator("html")).toHaveAttribute("data-theme", "day");
  await page.waitForTimeout(1300);
  expect(await page.locator(".theme-ripple-rings, .theme-ripple-fallback").count()).toBe(0);

  // 5. Mobile width (390x844): toggle stays in top-right corner with zero horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileBox = await toggleAny.boundingBox();
  expect(mobileBox).toBeTruthy();
  if (mobileBox) {
    expect(mobileBox.x + mobileBox.width).toBeGreaterThan(340);
    expect(mobileBox.x + mobileBox.width).toBeLessThanOrEqual(390);
  }
  await toggleAny.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
  await page.waitForTimeout(1250);
  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(mobileOverflow).toBe(false);
  expect(await page.locator(".theme-ripple-rings, .theme-ripple-fallback").count()).toBe(0);

  // 6. Reduced motion: clean fade/swap without wavy SVG rings
  await page.emulateMedia({ reducedMotion: "reduce" });
  await toggleAny.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "day");
  await page.waitForTimeout(260);
  expect(await page.locator(".theme-ripple-rings, .theme-ripple-fallback").count()).toBe(0);

  expect(consoleErrors).toEqual([]);
});

test("cleans audio WAV metadata and deep-sanitizes PDF hazards offline with zero network calls", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.locator("header").getByRole("button", { name: /^Tools$/i }).click();
  await expect(page.getByRole("heading", { name: /All tools, one desk/i })).toBeVisible();
  await expect(page.locator("footer")).toContainText("Engine v0.1.0");
  await page.waitForLoadState("networkidle");

  const networkRequests: string[] = [];
  page.on("request", (req) => {
    if (!req.url().startsWith("blob:")) networkRequests.push(`${req.method()} ${req.url()}`);
  });
  await context.setOffline(true);

  // 1. Audio Suite: WAV bext/iXML stripped losslessly to PASS
  await page.getByTestId("tools-category-bar").getByRole("tab", { name: /^Audio$/i }).click();
  await page.getByTestId("tool-opt-audio-remover").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "voice.wav",
    mimeType: "audio/wav",
    buffer: makePlantedWav(),
  });
  await expect(page.getByTestId("detected-type")).toHaveText("WAV audio");
  await expect(page.locator(".findings-list")).toContainText("bext");
  await page.getByTestId("clean-btn").click();
  await expect(page.getByTestId("result-status")).toContainText("PASS — No known risky fields found by MetScar");
  await expect(page.getByTestId("after-empty")).toBeVisible();

  // 2. Deep 8-Check PDF Sanitizer: /Info + /JavaScript stripped to PASS (.sanitized.pdf)
  await page.getByTestId("tools-category-bar").getByRole("tab", { name: /^PDF$/i }).click();
  await page.getByTestId("tool-opt-pdf-sanitize").click();
  await page.getByTestId("sanitize-file-input").setInputFiles({
    name: "brief.pdf",
    mimeType: "application/pdf",
    buffer: makePlantedPdf(),
  });
  await page.getByTestId("pdf-sanitize-btn").click();
  await expect(page.getByTestId("pdf-sanitize-result")).toContainText("PASS — No known risky fields found by MetScar");

  expect(networkRequests).toEqual([]);
});

test("Home initial load does not request WASM, engine worker, or secondary route chunks", async ({ page }) => {
  const seenUrls: string[] = [];
  page.on("request", (req) => {
    seenUrls.push(req.url());
  });
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: /What is hiding in/i })).toBeVisible();
  await page.waitForTimeout(1000);

  expect(seenUrls.some((u) => u.endsWith(".wasm"))).toBe(false);
  expect(seenUrls.some((u) => u.includes("engine.worker"))).toBe(false);
  expect(
    seenUrls.some((u) =>
      /(ApiPage|EngineCliPage|ToolsWorkspacePage|ScraperPage|ReferencePage|GuidesPage|FileWorkbench)/i.test(u),
    ),
  ).toBe(false);
  await expect(page.locator("footer")).toContainText("Loads on demand");
});

test("Inspect navigation lazily loads the route chunk and Rust/WASM worker to a usable state", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.goto("/", { waitUntil: "networkidle" });
  await page.locator("header").getByRole("button", { name: /^Inspect$/i }).click();
  await expect(page.getByRole("heading", { name: /^Inspect\.$/i })).toBeVisible();
  await expect(page.locator("footer")).toContainText("Engine v0.1.0");

  await page.getByTestId("file-input").setInputFiles({
    name: "lazy-check.png",
    mimeType: "image/png",
    buffer: makePlantedPng("LAZY_OK_AUTHOR"),
  });
  await expect(page.getByTestId("detected-type")).toHaveText("PNG image");
  await expect(page.locator(".findings-list")).toContainText("LAZY_OK_AUTHOR");

  // Direct URL entry to #/inspect in a fresh load also initializes cleanly
  await page.goto("/#/inspect", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: /^Inspect\.$/i })).toBeVisible();
  await expect(page.locator("footer")).toContainText("Engine v0.1.0");
  expect(consoleErrors).toEqual([]);
});

test("all main routes load via clicks, direct hash URLs, keyboard focus, back/forward, and reduced motion with zero console errors", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: /What is hiding in/i })).toBeVisible();

  const routeChecks: [RegExp, RegExp][] = [
    [/^Inspect$/i, /^Inspect\.$/i],
    [/^Cleaner$/i, /Clean & verify/i],
    [/^Scraper$/i, /Audit page markup/i],
    [/^Tools$/i, /All tools, one desk/i],
    [/^API$/i, /Project APIs/i],
    [/^Engine & CLI$/i, /The Engine, & native CLI/i],
    [/^Guides & Docs$/i, /Guides & Docs/i],
  ];

  for (const [btnName, heading] of routeChecks) {
    const btn = page.locator("header").getByRole("button", { name: btnName });
    await btn.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible();
  }

  await page.getByRole("tab", { name: /^How it works$/i }).click();
  await expect(page.getByRole("heading", { name: /Honest limits/i })).toBeVisible();
  await page.getByRole("tab", { name: /^Signatures$/i }).click();
  await expect(page.getByRole("searchbox", { name: /Search signatures/i })).toBeVisible();
  await page.getByRole("tab", { name: /^Field Guides$/i }).click();
  await expect(page.getByRole("button", { name: /Reading magic bytes/i })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("heading", { name: /The Engine, & native CLI/i })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: /Guides & Docs/i })).toBeVisible();

  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [hash, heading] of [
    ["/#/api", /Project APIs/i],
    ["/#/scraper", /Audit page markup/i],
    ["/#/engine", /The Engine, & native CLI/i],
    ["/#/docs", /Guides & Docs/i],
    ["/#/home", /What is hiding in/i],
  ] as const) {
    await page.goto(hash, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible();
  }

  expect(consoleErrors).toEqual([]);
});

test("Signatures search supports fast typing, deleting, broad/narrow queries, highlighting, keyboard selection, and no-result state", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.goto("/#/docs", { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /^Signatures$/i }).click();

  const search = page.getByRole("searchbox", { name: /Search signatures/i });
  await expect(search).toBeVisible();
  await expect(page.locator("table tbody tr")).toHaveCount(18);

  // Broad query ("a") -> 17 rows
  await search.click();
  await search.fill("a");
  await expect(page.locator("table tbody tr")).toHaveCount(17);

  // Fast character-by-character typing ("audio") -> 5 rows with highlighted text
  await search.fill("");
  await page.keyboard.type("audio");
  await expect(page.locator("table tbody tr")).toHaveCount(5);
  await expect(page.locator("table tbody tr").first()).toContainText("MP3 audio");
  await expect(page.locator("table tbody mark").first()).toHaveText(/audio/i);

  // Keyboard selection on a filtered row opens detail panel cleanly
  await page.locator("table tbody tr").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /Close detail/i })).toBeVisible();
  await page.getByRole("button", { name: /Close detail/i }).click();

  // Deleting back to empty restores all 18 rows
  await search.click();
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Backspace");
  }
  await expect(page.locator("table tbody tr")).toHaveCount(18);

  // Magic-byte query ("89 50") -> 1 row (PNG image)
  await search.fill("89 50");
  await expect(page.locator("table tbody tr")).toHaveCount(1);
  await expect(page.locator("table tbody tr").first()).toContainText("PNG image");

  // No-result state
  await search.fill("zzznomatch");
  await expect(page.locator("table tbody")).toContainText("No signature matches that search.");

  // Escape clears search and restores all 18 rows
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await expect(page.locator("table tbody tr")).toHaveCount(18);
  expect(consoleErrors).toEqual([]);
});

function parseCloudflareHeaders(raw: string): Array<{ pattern: string; headers: Record<string, string> }> {
  const blocks: Array<{ pattern: string; headers: Record<string, string> }> = [];
  let current: { pattern: string; headers: Record<string, string> } | null = null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (!line.startsWith(" ") && !line.startsWith("\t")) {
      current = { pattern: trimmed, headers: {} };
      blocks.push(current);
    } else if (current) {
      const idx = trimmed.indexOf(":");
      if (idx > 0) {
        const key = trimmed.slice(0, idx).trim();
        const val = trimmed.slice(idx + 1).trim();
        current.headers[key] = val;
      }
    }
  }
  return blocks;
}

function matchHeadersForPath(
  blocks: Array<{ pattern: string; headers: Record<string, string> }>,
  pathname: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const b of blocks) {
    const matches =
      b.pattern === "/*" ||
      b.pattern === pathname ||
      (b.pattern.endsWith("/*") && pathname.startsWith(b.pattern.slice(0, -1)));
    if (matches) Object.assign(out, b.headers);
  }
  return out;
}

test("enforces _headers CSP & security headers across all routes with zero violations, blocks SSRF URLs, and escapes hostile metadata", async ({
  page,
}) => {
  const headersRaw = readFileSync(resolve("public/_headers"), "utf8");
  const blocks = parseCloudflareHeaders(headersRaw);
  const rootHeaders = matchHeadersForPath(blocks, "/");
  const assetHeaders = matchHeadersForPath(blocks, "/assets/test.js");
  const fontHeaders = matchHeadersForPath(blocks, "/fonts/archivo-latin-700.woff2");

  expect(rootHeaders["Content-Security-Policy"]).toContain("wasm-unsafe-eval");
  expect(rootHeaders["Content-Security-Policy"]).toContain("object-src 'none'");
  expect(rootHeaders["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
  expect(rootHeaders["Content-Security-Policy"]).not.toContain("'unsafe-eval'");
  expect(rootHeaders["X-Content-Type-Options"]).toBe("nosniff");
  expect(rootHeaders["X-Frame-Options"]).toBe("DENY");
  expect(rootHeaders["Referrer-Policy"]).toBe("no-referrer");
  expect(rootHeaders["Cross-Origin-Opener-Policy"]).toBe("same-origin");
  expect(rootHeaders["Cross-Origin-Embedder-Policy"]).toBe("require-corp");
  expect(rootHeaders["Cache-Control"]).toContain("must-revalidate");
  expect(assetHeaders["Cache-Control"]).toContain("immutable");
  expect(fontHeaders["Cache-Control"]).not.toContain("immutable");

  const cspViolations: string[] = [];
  const consoleErrors: string[] = [];
  await page.addInitScript(() => {
    (window as unknown as { __cspViolations: string[]; __xssTriggered?: boolean }).__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (ev) => {
      (window as unknown as { __cspViolations: string[] }).__cspViolations.push(
        `${ev.violatedDirective} -> ${ev.blockedURI}`,
      );
    });
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.route("http://127.0.0.1:4173/**", async (route) => {
    const reqUrl = new URL(route.request().url());
    const resp = await route.fetch();
    const extra = matchHeadersForPath(blocks, reqUrl.pathname);
    await route.fulfill({
      response: resp,
      headers: { ...resp.headers(), ...extra },
    });
  });

  // 1. Home + Day/Night wavy ripple under strict CSP
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: /What is hiding in/i })).toBeVisible();
  await page.locator(".theme-toggle").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
  await page.locator(".theme-toggle").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "day");

  // 2. Inspect: hostile XSS metadata & hostile filename render safely + blob preview loads under CSP
  await page.locator("header").getByRole("button", { name: /^Inspect$/i }).click();
  await expect(page.getByRole("heading", { name: /^Inspect\.$/i })).toBeVisible();
  const xssPayload = `<img src=x onerror="window.__xssTriggered=true"><script>window.__xssTriggered=true</script>`;
  await page.getByTestId("file-input").setInputFiles({
    name: "CON.png",
    mimeType: "image/png",
    buffer: makePlantedPng(xssPayload),
  });
  await expect(page.getByTestId("detected-type")).toHaveText("PNG image");
  await expect(page.locator(".findings-list")).toContainText("<script>");
  await expect(page.locator('img[alt^="Preview of"]')).toBeVisible();
  const xssFired = await page.evaluate(() => Boolean((window as unknown as { __xssTriggered?: boolean }).__xssTriggered));
  expect(xssFired).toBe(false);

  // 3. Cleaner: clean & verify sanitized download filename (_CON.clean.png, never reserved CON.clean.png)
  await page.locator("header").getByRole("button", { name: /^Cleaner$/i }).click();
  await expect(page.getByRole("heading", { name: /Clean & verify/i })).toBeVisible();
  await page.getByTestId("clean-btn").click();
  await expect(page.getByTestId("result-status")).toContainText("PASS — No known risky fields found by MetScar");
  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("download-btn").click();
  const dl = await downloadPromise;
  expect(dl.suggestedFilename()).toBe("_CON.clean.png");

  // 4. Scraper: blocked private/metadata & credential URLs + sample flow under CSP
  await page.locator("header").getByRole("button", { name: /^Scraper$/i }).click();
  await expect(page.getByRole("heading", { name: /Audit page markup/i })).toBeVisible();
  await page.locator("#metscar-url").fill("https://admin:supersecret@169.254.169.254/latest/meta-data/?token=leak");
  await page.getByRole("button", { name: /^Inspect markup$/i }).click();
  const alertBox = page.getByRole("alert");
  await expect(alertBox).toContainText("Blocked:");
  const alertText = await alertBox.textContent();
  expect(alertText).not.toContain("supersecret");
  expect(alertText).not.toContain("token=leak");
  await page.getByRole("button", { name: /^Load sample page$/i }).click();
  await expect(page.getByText(/How this page/i)).toBeVisible();

  // 5. Tools AI audit under CSP
  await page.locator("header").getByRole("button", { name: /^Tools$/i }).click();
  await expect(page.getByRole("heading", { name: /All tools, one desk/i })).toBeVisible();
  await page.getByRole("tab", { name: /Text & AI/i }).click();
  await page.getByTestId("ai-text-input").fill(
    "In today's rapidly evolving landscape, it is important to note that we must delve into robust solutions.",
  );
  await page.getByTestId("ai-audit-btn").click();
  await expect(page.getByTestId("ai-overall-score")).toBeVisible();

  // 6. API, Engine & CLI, and Guides & Docs (including Signatures) under CSP
  await page.locator("header").getByRole("button", { name: /^API$/i }).click();
  await expect(page.getByRole("heading", { name: /Project APIs/i })).toBeVisible();

  await page.locator("header").getByRole("button", { name: /^Engine & CLI$/i }).click();
  await expect(page.getByRole("heading", { name: /The Engine, & native CLI/i })).toBeVisible();

  await page.locator("header").getByRole("button", { name: /^Guides & Docs$/i }).click();
  await expect(page.getByRole("heading", { name: /Guides & Docs/i })).toBeVisible();
  await page.getByRole("tab", { name: /^Signatures$/i }).click();
  await expect(page.getByRole("searchbox", { name: /Search signatures/i })).toBeVisible();

  const recorded = await page.evaluate(
    () => (window as unknown as { __cspViolations: string[] }).__cspViolations,
  );
  cspViolations.push(...recorded);
  expect(cspViolations).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("recovers cleanly from lazy route chunk failure, WASM load failure, and clear-session reset", async ({ page }) => {
  // 1. Lazy route chunk failure -> RouteErrorBoundary with Retry button -> recovers cleanly
  let failApiChunk = true;
  await page.route("**/assets/ApiPage-*.js", async (route) => {
    if (failApiChunk) {
      await route.abort("failed");
    } else {
      await route.continue();
    }
  });

  await page.goto("/", { waitUntil: "networkidle" });
  await page.locator("header").getByRole("button", { name: /^API$/i }).click();
  await expect(page.getByTestId("route-error-boundary")).toBeVisible();
  failApiChunk = false;
  await page.getByRole("button", { name: /Retry loading view/i }).click();
  await expect(page.getByRole("heading", { name: /Project APIs/i })).toBeVisible();

  // 2. WASM load failure -> engine-load-error banner with Retry engine -> recovers cleanly
  let failWasm = true;
  await page.route("**/assets/metscar_wasm_bg-*.wasm", async (route) => {
    if (failWasm) {
      await route.abort("failed");
    } else {
      await route.continue();
    }
  });

  await page.locator("header").getByRole("button", { name: /^Inspect$/i }).click();
  await expect(page.getByTestId("engine-load-error")).toBeVisible({ timeout: 15_000 });
  failWasm = false;
  await page.getByRole("button", { name: /Retry engine/i }).click();
  await expect(page.getByTestId("engine-load-error")).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("footer")).toContainText("Engine v0.1.0");

  // 3. Load a file then clear session -> removes current scan and recent history cleanly
  await page.getByTestId("file-input").setInputFiles({
    name: "session-clear.png",
    mimeType: "image/png",
    buffer: makePlantedPng("SESSION_AUTHOR"),
  });
  await expect(page.getByTestId("detected-type")).toHaveText("PNG image");
  await page.getByRole("button", { name: /^Clear session$/i }).click();
  await expect(page.getByTestId("detected-type")).toHaveCount(0);
});

test("renders branded Not Found view on unknown hash routes with escaped text and working CTAs", async ({ page }) => {
  await page.goto("/#/this-route-does-not-exist", { waitUntil: "networkidle" });
  await expect(page.getByTestId("not-found-view")).toBeVisible();
  await expect(page.getByRole("heading", { name: /404 — This route left no metadata\./i })).toBeVisible();
  await expect(page.getByTestId("not-found-attempted-route")).toHaveText("#/this-route-does-not-exist");

  // Inspect a file CTA navigates to the verified Inspect route
  await page.getByTestId("not-found-view").getByRole("button", { name: /Inspect a file/i }).click();
  await expect(page.getByRole("heading", { name: /^Inspect\.$/i })).toBeVisible();

  // Unknown hash with XSS-like text stays inert and Return home navigates back to Home
  await page.goto("/#/%3Cimg%20src=x%20onerror=window.__nfXss=1%3E", { waitUntil: "networkidle" });
  await expect(page.getByTestId("not-found-view")).toBeVisible();
  const xssFired = await page.evaluate(() => Boolean((window as unknown as { __nfXss?: boolean }).__nfXss));
  expect(xssFired).toBe(false);

  await page.getByTestId("not-found-view").getByRole("button", { name: /Return home/i }).click();
  await expect(page.getByRole("heading", { name: /What is hiding in/i })).toBeVisible();
});
