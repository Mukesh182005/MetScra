import { RotateCcw, TriangleAlert } from "lucide-react";
import type { WebResult } from "../lib/editorial";
import { redactUrlForDisplay } from "../lib/urlSafety";
import { Cross, Label, ProgressButton, SkeletonPanel } from "./EditorialUI";

export type WebScraperProps = {
  web: WebResult | undefined;
  url: string;
  setUrl: (s: string) => void;
  html: string;
  setHtml: (s: string) => void;
  webNotice: string;
  setWebNotice: (s: string) => void;
  busy: string;
  onScrape: (html: string, url: string) => boolean;
  onLoadSampleHtml: () => boolean;
};

export function WebScraperTool({
  web: w,
  url,
  setUrl,
  html,
  setHtml,
  webNotice,
  setWebNotice,
  busy,
  onScrape,
  onLoadSampleHtml,
}: WebScraperProps) {
  const domain = (() => {
    const src = w?.canonical || w?.url || w?.og.find(([k]) => k === "og:url")?.[1] || "";
    try {
      return new URL(src).hostname;
    } catch {
      return src.replace(/^https?:\/\//, "").split("/")[0] || "your-site.example";
    }
  })();
  const ogGet = (k: string) => w?.og.find(([n]) => n === k)?.[1] ?? "";
  const twGet = (k: string) => w?.twitter.find(([n]) => n === k)?.[1] ?? "";

  return (
    <div>
      <div className="mb-3 flex justify-between font-mono-d text-[10px] uppercase tracking-[0.2em] text-[var(--ink-3)]">
        <span>Fig. 03 — Page markup</span>
        <span>Local DOMParser / B</span>
      </div>
      <label htmlFor="metscar-url" className="block">
        <Label>Page URL (optional context — never fetched)</Label>
      </label>
      <input
        id="metscar-url"
        type="url"
        inputMode="url"
        placeholder="https://example.com/article"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        className="mt-2 w-full rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-5 py-4 font-mono-d text-[13.5px] placeholder:text-[var(--ink-3)]"
      />
      <label htmlFor="metscar-html" className="mt-6 block">
        <Label>Page HTML source</Label>
      </label>
      <div className="relative">
        {busy && <span className="scan-line z-10" aria-hidden="true" />}
        <textarea
          id="metscar-html"
          rows={10}
          spellCheck={false}
          placeholder="Paste the full HTML source here — in most browsers: view-source:… then select all, copy, paste."
          value={html}
          onChange={(e) => setHtml(e.target.value)}
          className="mt-2 w-full resize-y rounded-2xl border border-[var(--dark)] bg-[var(--dark)] px-5 py-4 font-mono-d text-[12.5px] leading-relaxed text-[#EDE9DC] placeholder:text-[var(--cream)]/35"
        />
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <ProgressButton
          onAction={() => onScrape(html, url)}
          busyLabel="Parsing…"
          doneLabel="Parsed"
          className="btn-fill bg-[var(--ink)] px-8 py-4 text-[13.5px] font-bold text-[var(--paper)]"
        >
          Inspect markup
        </ProgressButton>
        <ProgressButton
          onAction={onLoadSampleHtml}
          busyLabel="Loading…"
          doneLabel="Loaded"
          className="btn-fill btn-ink border border-[var(--ink)] px-7 py-[15px] text-[13.5px] font-bold"
        >
          Load sample page
        </ProgressButton>
        {(html || url) && (
          <button
            type="button"
            onClick={() => {
              setHtml("");
              setUrl("");
              setWebNotice("");
            }}
            className="inline-flex items-center gap-1.5 px-2 py-2 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Clear
          </button>
        )}
        <span className="font-mono-d text-[11px] text-[var(--ink-3)]">
          {html ? `${html.length.toLocaleString()} characters of markup` : "Parsed offline with DOMParser"}
        </span>
      </div>

      {webNotice && (
        <div
          role="alert"
          className="mt-6 flex gap-3 rounded-2xl border border-[var(--warn)] bg-[var(--tint-warn)] px-5 py-4"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warn)]" aria-hidden="true" />
          <p className="text-[13.5px] leading-relaxed">{webNotice}</p>
        </div>
      )}

      {busy ? (
        <SkeletonPanel dark />
      ) : w ? (
        <div className="mt-14 space-y-14">
          <div>
            <div className="flex flex-wrap items-baseline gap-x-4 border-b-2 border-[var(--ink)] pb-5">
              <h2 className="font-serif-d text-[clamp(2rem,4.5vw,3.1rem)] font-light leading-none">
                How this page <em className="italic">presents</em>
              </h2>
              <span className="ml-auto font-mono-d text-[11px] uppercase tracking-[0.14em] text-[var(--ink-2)]">
                {domain}
              </span>
            </div>
            <div className="fine-grid relative mt-7 rounded-[24px] bg-[var(--dark)] p-5 text-[var(--cream)] sm:p-8">
              <Cross className="left-2 top-2" />
              <Cross className="right-2 top-2" />
              <div className="flex justify-between font-mono-d text-[10px] uppercase tracking-[0.2em] text-[var(--cream)]/50">
                <span>Specimens — link previews</span>
                <span>Plate II</span>
              </div>
              <figure className="mt-7">
                <figcaption className="mb-2 flex justify-between font-mono-d text-[10px] uppercase tracking-[0.2em]">
                  <span className="text-[var(--vermilion)]">Fig. A</span>
                  <span className="text-[var(--cream)]/60">Search result</span>
                </figcaption>
                <div className="rounded-xl border border-black/15 bg-white p-5 text-left">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#dadce0] font-mono-d text-[12px] font-semibold text-[#3c4043]">
                      {(domain[0] ?? "W").toUpperCase()}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[14px] leading-tight text-[#202124]">
                        {ogGet("og:site_name") || domain}
                      </span>
                      <span className="block truncate text-[12px] leading-tight text-[#4d5156]">
                        {redactUrlForDisplay(w.canonical || w.url) || `https://${domain}`}
                      </span>
                    </span>
                  </div>
                  <p className="mt-2 text-[19px] leading-snug text-[#1a0dab] [overflow-wrap:anywhere]">
                    {w.title || "(no title tag)"}
                  </p>
                  <p className="mt-1 max-w-[62ch] text-[13.5px] leading-relaxed text-[#4d5156] [overflow-wrap:anywhere]">
                    {w.description || "No meta description — search engines will improvise one from the page text."}
                  </p>
                </div>
              </figure>
              <div className="mt-8 grid gap-8 sm:grid-cols-2">
                <figure>
                  <figcaption className="mb-2 flex justify-between font-mono-d text-[10px] uppercase tracking-[0.2em]">
                    <span className="text-[var(--vermilion)]">Fig. B</span>
                    <span className="text-[var(--cream)]/60">
                      X / Twitter{twGet("twitter:card") ? ` — ${twGet("twitter:card")}` : ""}
                    </span>
                  </figcaption>
                  <div className="overflow-hidden rounded-[14px] border border-[#cfd9de] bg-white text-left">
                    <div className="flex aspect-[2/1] flex-col justify-between bg-[var(--dark-2)] p-4 text-[var(--cream)]">
                      <span className="font-mono-d text-[10px] uppercase tracking-[0.16em] opacity-70">
                        {twGet("twitter:image") || ogGet("og:image") ? "Card image" : "No card image"}
                      </span>
                      <span className="break-all font-mono-d text-[10.5px] leading-snug opacity-80">
                        {twGet("twitter:image") || ogGet("og:image") || "Set twitter:image or og:image"}
                      </span>
                    </div>
                    <div className="p-4">
                      <p className="text-[14.5px] font-semibold leading-snug text-[#0f1419] [overflow-wrap:anywhere]">
                        {twGet("twitter:title") || ogGet("og:title") || w.title || "(no title)"}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-[#536471]">
                        {twGet("twitter:description") || ogGet("og:description") || w.description || "No description."}
                      </p>
                      <p className="mt-1 text-[13px] text-[#536471]">{domain}</p>
                    </div>
                  </div>
                </figure>
                <figure>
                  <figcaption className="mb-2 flex justify-between font-mono-d text-[10px] uppercase tracking-[0.2em]">
                    <span className="text-[var(--vermilion)]">Fig. C</span>
                    <span className="text-[var(--cream)]/60">LinkedIn / Facebook</span>
                  </figcaption>
                  <div className="overflow-hidden rounded-xl border border-[#e0e0e0] bg-white text-left">
                    <div className="flex aspect-[1.91/1] flex-col justify-between bg-[#F1EFE7] p-4">
                      <span className="font-mono-d text-[10px] uppercase tracking-[0.16em] text-[#5E5B51]">
                        {ogGet("og:image") ? "og:image" : "No og:image"}
                      </span>
                      <span className="break-all font-mono-d text-[10.5px] leading-snug text-[#5E5B51]">
                        {ogGet("og:image") || "Link previews will render without a picture."}
                      </span>
                    </div>
                    <div className="bg-[#f2f3f5] p-4">
                      <p className="font-mono-d text-[10.5px] uppercase tracking-wider text-[#606770]">{domain}</p>
                      <p className="mt-0.5 text-[15px] font-semibold leading-snug text-[#1d2129] [overflow-wrap:anywhere]">
                        {ogGet("og:title") || w.title || "(no og:title)"}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-[#606770]">
                        {ogGet("og:description") || w.description || "No description."}
                      </p>
                    </div>
                  </div>
                </figure>
              </div>
            </div>
          </div>

          <div className="grid gap-12 sm:grid-cols-2">
            <div>
              <Label>Heading outline</Label>
              {w.headings.length ? (
                <ol className="mt-3 border-t-2 border-[var(--ink)]">
                  {w.headings.map((h, i) => (
                    <li
                      key={i}
                      className="row-invert flex gap-3 border-b border-[var(--line)] px-1 py-3"
                      style={{ paddingLeft: `${(h.level - 1) * 18 + 4}px` }}
                    >
                      <span className="font-mono-d text-[11px] font-semibold text-[var(--accent-ink)]">
                        H{h.level}
                      </span>
                      <span
                        className={`text-[13.5px] leading-snug [overflow-wrap:anywhere] ${
                          h.level === 1 ? "font-semibold" : ""
                        }`}
                      >
                        {h.text}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-2 text-[13.5px] text-[var(--ink-3)]">No H1–H3 headings found.</p>
              )}
            </div>
            <div>
              <Label>Document census</Label>
              <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-[var(--line-strong)] bg-[var(--line-strong)]">
                {(
                  [
                    ["Links", w.links],
                    ["Images", w.images],
                    ["Scripts", w.scripts],
                    ["Stylesheets", w.stylesheets],
                    ["OG tags", w.og.length],
                    ["Twitter tags", w.twitter.length],
                    ["JSON-LD blocks", w.jsonLdCount],
                    ["Headings", w.headings.length],
                  ] as [string, number][]
                ).map(([k, v]) => (
                  <div key={k} className="bg-[var(--surface)] px-4 py-4">
                    <dt>
                      <Label>{k}</Label>
                    </dt>
                    <dd className="font-serif-d mt-1.5 text-[28px] font-light leading-none tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
              {w.jsonLdTypes.length > 0 && (
                <p className="mt-4 text-[13px] text-[var(--ink-2)]">
                  Structured data types:{" "}
                  <span className="font-mono-d text-[12.5px] text-[var(--ink)]">{w.jsonLdTypes.join(" · ")}</span>
                </p>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
