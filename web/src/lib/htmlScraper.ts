import type { WebResult } from "./editorial";

/* ---------------- Local HTML markup parser (zero network requests) ---------------- */
export function parseHtml(html: string, url: string): WebResult {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const meta = (sel: string) => doc.querySelector(sel)?.getAttribute("content")?.trim() ?? "";
  const collect = (attr: string, prefix: string): [string, string][] =>
    Array.from(doc.querySelectorAll(`meta[${attr}^="${prefix}"]`))
      .map((el) => [el.getAttribute(attr) ?? "", el.getAttribute("content") ?? ""] as [string, string])
      .filter(([, v]) => Boolean(v));
  const og = collect("property", "og:");
  const twitter = collect("name", "twitter:");
  const ogGet = (k: string) => og.find(([n]) => n === k)?.[1] ?? "";
  const twGet = (k: string) => twitter.find(([n]) => n === k)?.[1] ?? "";
  const jsonLdTypes: string[] = [];
  const ldBlocks = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  ldBlocks.forEach((s) => {
    try {
      const data: unknown = JSON.parse(s.textContent ?? "");
      const walk = (v: unknown) => {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") {
          const rec = v as Record<string, unknown>;
          const t = rec["@type"];
          if (typeof t === "string") jsonLdTypes.push(t);
          if (Array.isArray(t)) {
            t.forEach((x) => {
              if (typeof x === "string") jsonLdTypes.push(x);
            });
          }
          const graph = rec["@graph"];
          if (graph) walk(graph);
        }
      };
      walk(data);
    } catch {
      jsonLdTypes.push("(invalid JSON)");
    }
  });
  const headings = Array.from(doc.querySelectorAll("h1,h2,h3"))
    .slice(0, 40)
    .map((h) => ({ level: Number(h.tagName[1] ?? "1"), text: (h.textContent ?? "").trim().replace(/\s+/g, " ") }))
    .filter((h) => Boolean(h.text));
  const title = (doc.querySelector("title")?.textContent ?? "").trim();
  const description = meta('meta[name="description"]');
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "";
  const favicon = doc.querySelector('link[rel~="icon"]')?.getAttribute("href") ?? "";
  const h1Count = doc.querySelectorAll("h1").length;
  const charsetVal = doc.querySelector("meta[charset]")?.getAttribute("charset") ?? "";
  const checks = [
    { label: "Title tag", ok: Boolean(title), note: title ? `${title.length} characters` : "Missing" },
    {
      label: "Meta description",
      ok: description.length >= 50 && description.length <= 170,
      note: description
        ? `${description.length} characters${
            description.length < 50 ? " — short" : description.length > 170 ? " — likely truncated" : ""
          }`
        : "Missing",
    },
    { label: "Canonical URL", ok: Boolean(canonical), note: canonical || "Missing" },
    { label: "Viewport", ok: Boolean(meta('meta[name="viewport"]')), note: meta('meta[name="viewport"]') || "Missing" },
    {
      label: "Charset",
      ok: Boolean(charsetVal || meta('meta[http-equiv="Content-Type"]')),
      note: charsetVal || "Missing",
    },
    { label: "Favicon", ok: Boolean(favicon), note: favicon || "Missing" },
    { label: "og:title", ok: Boolean(ogGet("og:title")), note: ogGet("og:title") || "Missing" },
    { label: "og:description", ok: Boolean(ogGet("og:description")), note: ogGet("og:description") ? "Present" : "Missing" },
    {
      label: "og:image",
      ok: Boolean(ogGet("og:image")),
      note: ogGet("og:image") || "Missing — link previews will have no image",
    },
    {
      label: "og:type / og:url",
      ok: Boolean(ogGet("og:type")) && Boolean(ogGet("og:url")),
      note: [ogGet("og:type"), ogGet("og:url")].filter(Boolean).join(" · ") || "Missing",
    },
    { label: "Twitter card", ok: Boolean(twGet("twitter:card")), note: twGet("twitter:card") || "Missing" },
    {
      label: "Twitter title / image",
      ok: Boolean(twGet("twitter:title") || ogGet("og:title")) && Boolean(twGet("twitter:image") || ogGet("og:image")),
      note: twGet("twitter:image")
        ? "Own image set"
        : ogGet("og:image")
          ? "Falls back to og:image"
          : "No image available",
    },
    {
      label: "JSON-LD structured data",
      ok: ldBlocks.length > 0,
      note: ldBlocks.length ? `${ldBlocks.length} block(s): ${[...new Set(jsonLdTypes)].join(", ") || "no @type"}` : "None found",
    },
    { label: "Single H1", ok: h1Count === 1, note: `${h1Count} H1 element(s)` },
    {
      label: "Language attribute",
      ok: Boolean(doc.documentElement.getAttribute("lang")),
      note: doc.documentElement.getAttribute("lang") ?? "Missing",
    },
  ];
  const score = Math.round((checks.filter((c) => c.ok).length / checks.length) * 100);
  return {
    url,
    title,
    description,
    canonical,
    robots: meta('meta[name="robots"]'),
    charset: charsetVal,
    viewport: meta('meta[name="viewport"]'),
    favicon,
    lang: doc.documentElement.getAttribute("lang") ?? "",
    og,
    twitter,
    jsonLdCount: ldBlocks.length,
    jsonLdTypes: [...new Set(jsonLdTypes)],
    headings,
    links: doc.querySelectorAll("a[href]").length,
    images: doc.querySelectorAll("img").length,
    scripts: doc.querySelectorAll("script").length,
    stylesheets: doc.querySelectorAll('link[rel="stylesheet"]').length,
    score,
    checks,
  };
}

export const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The Quiet Return of the Printed Map — Fieldnotes Journal</title>
<meta name="description" content="Paper maps are selling again. Cartographers, hikers and a new generation of print studios explain why the folded sheet refuses to disappear.">
<meta name="robots" content="index, follow">
<link rel="canonical" href="https://fieldnotes.example/journal/printed-map">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/journal.css">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Fieldnotes Journal">
<meta property="og:title" content="The Quiet Return of the Printed Map">
<meta property="og:description" content="Paper maps are selling again. Cartographers and print studios explain why the folded sheet refuses to disappear.">
<meta property="og:url" content="https://fieldnotes.example/journal/printed-map">
<meta property="og:image" content="https://fieldnotes.example/images/printed-map-1200x630.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@fieldnotes">
<meta name="twitter:title" content="The Quiet Return of the Printed Map">
<meta name="twitter:description" content="Why the folded sheet refuses to disappear — a report from three print studios.">
<meta name="twitter:image" content="https://fieldnotes.example/images/printed-map-1200x630.jpg">
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Article","headline":"The Quiet Return of the Printed Map","datePublished":"2026-03-14","author":{"@type":"Person","name":"M. Ellery"}}
</script>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Journal"},{"@type":"ListItem","position":2,"name":"Printed Map"}]}
</script>
</head>
<body>
<main>
<h1>The Quiet Return of the Printed Map</h1>
<p>Sales of folded paper maps have risen for the third year running.</p>
<img src="/images/studio.jpg" alt="A print studio table covered in proofs">
<h2>A tool that never runs out of battery</h2>
<p>Hikers cite reliability; teachers cite attention.</p>
<h2>Inside the print studios</h2>
<h3>Paper, ink, patience</h3>
<p>Three studios, three very different presses.</p>
</main>
</body>
</html>`;
