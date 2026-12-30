import React, { useEffect, useState } from "react";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { PageHero } from "../components/EditorialUI";
import type { Page } from "../lib/editorial";
import { GUIDES, type Guide } from "../lib/guidesData";

type NavFn = (p: Page, sourceEl?: HTMLElement | null) => void;

export function GuidesPage({ navigate, embedded = false }: { navigate: NavFn; embedded?: boolean }) {
  const [open, setOpen] = useState<Guide | null>(null);
  const [originX, setOriginX] = useState(0);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [open]);

  if (open) {
    return (
      <article
        key={open.slug}
        className="mx-auto max-w-[760px] pb-24 pt-12 sm:pt-16"
        style={{ transformOrigin: `${originX}px 0px` }}
      >
        <button
          type="button"
          onClick={() => setOpen(null)}
          className="inline-flex items-center gap-2 font-mono-d text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-ink)] hover:underline hover:underline-offset-4"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> All guides
        </button>
        <p className="guide-hero mt-10 font-mono-d text-[11px] uppercase tracking-[0.22em] text-[var(--ink-3)]">
          {open.no} · Field notes · {open.read} read
        </p>
        <h1
          className="font-serif-d guide-hero mt-4 text-[clamp(2.5rem,6.5vw,4.4rem)] font-bold leading-[1.0] tracking-[-0.02em]"
          style={{ animationDelay: "60ms" }}
        >
          {open.title}
        </h1>
        <p
          className="font-serif-d guide-hero mt-6 text-[clamp(1.2rem,2.6vw,1.5rem)] font-light italic leading-[1.5] text-[var(--ink-2)]"
          style={{ animationDelay: "130ms" }}
        >
          {open.dek}
        </p>
        <div className="ruler-x mt-10 h-[7px]" aria-hidden="true" />
        {open.sections.map(([head, body], i) => (
          <section key={head} className="mt-12">
            <div className="flex items-baseline gap-4">
              <span className="font-mono-d text-[11px] font-semibold text-[var(--accent-ink)]">
                {String(i + 1).padStart(2, "0")}
              </span>
              <h2 className="font-serif-d text-[clamp(1.5rem,3.4vw,2rem)] font-bold leading-tight">{head}</h2>
            </div>
            <p className="mt-4 text-[16px] leading-[1.9] text-[var(--ink-2)]">{body}</p>
          </section>
        ))}
        <div className="mt-16 flex flex-wrap gap-3 border-t-2 border-[var(--ink)] pt-8">
          <button
            type="button"
            onClick={(e) => navigate("cleaner", e.currentTarget)}
            className="btn-fill bg-[var(--ink)] px-6 py-3.5 text-[13px] font-bold text-[var(--paper)]"
          >
            Open the Cleaner
          </button>
          <button
            type="button"
            onClick={() => setOpen(null)}
            className="btn-fill btn-ink border border-[var(--ink)] px-6 py-[13px] text-[13px] font-bold"
          >
            Back to guides
          </button>
        </div>
      </article>
    );
  }

  return (
    <div>
      {!embedded && (
        <PageHero
          num="06"
          kicker="Guides"
          title={
            <>
              Field <em className="italic">notes</em>
            </>
          }
          lede="Short, practical notes on magic bytes, camera EXIF, hidden PDF/DOCX layers and local markup inspection."
        />
      )}
      <section className="pb-24">
        <div className="grid gap-5 sm:grid-cols-2">
          {GUIDES.map((g, i) => (
            <button
              key={g.slug}
              type="button"
              data-fountain-item
              onClick={(e) => {
                setOriginX(e.clientX);
                setOpen(g);
              }}
              className="lift reveal group flex flex-col rounded-[24px] border border-[var(--line)] bg-[var(--surface)] p-8 text-left shadow-[var(--shadow-soft)]"
              style={{ "--d": `${(i % 2) * 70}ms` } as React.CSSProperties}
            >
              <span className="flex items-center justify-between">
                <span className="font-mono-d text-[11px] font-semibold text-[var(--accent-ink)]">{g.no}</span>
                <ArrowUpRight className="spec-arrow h-4 w-4 text-[var(--accent-ink)]" aria-hidden="true" />
              </span>
              <span className="font-serif-d mt-6 block text-[clamp(1.6rem,3.4vw,2.2rem)] font-bold leading-[1.08]">
                {g.title}
              </span>
              <span className="mt-3 block flex-1 text-[14.5px] leading-[1.75] text-[var(--ink-2)]">{g.dek}</span>
              <span className="mt-7 font-mono-d text-[11px] uppercase tracking-[0.16em] text-[var(--ink-3)]">
                {g.read} read
              </span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

export default GuidesPage;
