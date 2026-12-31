import { ArrowUpRight } from "lucide-react";
import type { Page } from "../lib/editorial";
import "./NotFoundPage.css";

export type NotFoundPageProps = {
  unknownRoute: string | null;
  navigate: (p: Page, sourceEl?: HTMLElement | null) => void;
};

export function NotFoundPage({ unknownRoute, navigate }: NotFoundPageProps) {
  return (
    <section
      aria-labelledby="not-found-heading"
      className="nf-grid-surface my-8 rounded-[20px] border border-[var(--line)] bg-[var(--paper)] px-6 py-10 sm:px-10 sm:py-14"
      data-testid="not-found-view"
    >
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-5">
        <span className="inline-flex items-center gap-2 rounded-full border border-[var(--vermilion)]/35 bg-[var(--tint-accent)] px-3.5 py-1.5 font-mono-d text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--accent-ink)]">
          <span className="h-2 w-2 rounded-full bg-[var(--vermilion)]" aria-hidden="true" />
          STATUS: NOT FOUND
        </span>
        {unknownRoute && (
          <span
            data-testid="not-found-attempted-route"
            className="font-mono-d text-[11px] text-[var(--ink-3)] [overflow-wrap:anywhere]"
          >
            {unknownRoute}
          </span>
        )}
      </div>

      <div className="grid items-center gap-10 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <div className="relative mb-6 inline-flex items-center justify-center overflow-hidden px-8 py-6" aria-hidden="true">
            <span className="nf-bracket nf-bracket-tl pointer-events-none absolute left-0 top-0 h-6 w-6 rounded-tl-lg border-l-[2.5px] border-t-[2.5px] border-[var(--ink)]" />
            <span className="nf-bracket nf-bracket-tr pointer-events-none absolute right-0 top-0 h-6 w-6 rounded-tr-lg border-r-[2.5px] border-t-[2.5px] border-[var(--ink)]" />
            <span className="nf-bracket nf-bracket-bl pointer-events-none absolute bottom-0 left-0 h-6 w-6 rounded-bl-lg border-b-[2.5px] border-l-[2.5px] border-[var(--ink)]" />
            <span className="nf-bracket nf-bracket-br pointer-events-none absolute bottom-0 right-0 h-6 w-6 rounded-br-lg border-b-[2.5px] border-r-[2.5px] border-[var(--ink)]" />
            <span className="nf-scan-line pointer-events-none absolute left-2 right-2 top-0 h-[2px] bg-[var(--vermilion)]" />

            <div className="inline-flex select-none items-center gap-3 leading-none sm:gap-4">
              <span className="font-serif-d text-[clamp(4.8rem,10vw,7.8rem)] font-bold tracking-[-0.05em] text-[var(--ink)]">
                4
              </span>
              <svg
                className="block h-[clamp(4.8rem,10vw,7.8rem)] w-[clamp(4.3rem,9vw,7rem)] text-[var(--ink)]"
                viewBox="0 0 120 136"
                fill="none"
              >
                <rect x="10" y="10" width="100" height="116" rx="50" stroke="currentColor" strokeWidth="8.5" />
                <rect
                  x="23"
                  y="23"
                  width="74"
                  height="90"
                  rx="37"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeDasharray="18 7 12 6"
                />
                <rect
                  x="35"
                  y="35"
                  width="50"
                  height="66"
                  rx="25"
                  stroke="currentColor"
                  strokeWidth="2.8"
                  strokeDasharray="14 6 22 6"
                />
                <rect
                  x="46"
                  y="47"
                  width="28"
                  height="42"
                  rx="14"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeDasharray="10 6"
                />
                <circle className="nf-dot-pulse" cx="60" cy="68" r="8" fill="var(--vermilion)" />
              </svg>
              <span className="font-serif-d text-[clamp(4.8rem,10vw,7.8rem)] font-bold tracking-[-0.05em] text-[var(--ink)]">
                4
              </span>
            </div>
          </div>

          <h1
            id="not-found-heading"
            data-fountain-item
            className="font-serif-d text-[clamp(2rem,4vw,3rem)] font-bold leading-[1.08] tracking-[-0.03em] text-[var(--ink)]"
          >
            <span className="sr-only">404 — </span>
            This route left <em className="serif-accent font-normal italic text-[var(--vermilion)]">no metadata.</em>
          </h1>

          <p data-fountain-item className="mt-4 max-w-[50ch] text-[15.5px] leading-[1.7] text-[var(--ink-2)]">
            We scanned the address, checked the record, and found no matching page. Nothing was uploaded, tracked, or
            exposed.
          </p>

          <div data-fountain-item className="mt-7 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={(e) => navigate("home", e.currentTarget)}
              className="btn-fill inline-flex items-center gap-2 rounded-[10px] border border-[var(--ink)] bg-[var(--ink)] px-5 py-3 text-[14px] font-semibold text-[var(--paper)] transition-colors hover:border-[var(--vermilion)] hover:bg-[var(--vermilion)] hover:text-white"
            >
              Return home
            </button>
            <button
              type="button"
              onClick={(e) => navigate("inspect", e.currentTarget)}
              className="inline-flex items-center gap-2 rounded-[10px] border border-[var(--line-strong)] bg-[var(--surface)] px-5 py-3 text-[14px] font-semibold text-[var(--ink)] transition-colors hover:border-[var(--ink)] hover:bg-[var(--paper-2)]"
            >
              Inspect a file <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <aside
          aria-label="Missing route scan report"
          data-fountain-item
          className="overflow-hidden rounded-[16px] border border-[var(--line-strong)] bg-[var(--surface)] shadow-[var(--shadow-soft)] lg:col-span-5"
        >
          <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--paper-2)] px-5 py-3.5 font-mono-d text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-2)]">
            <span className="inline-flex items-center gap-2 text-[var(--ink)]">
              <span className="h-2 w-2 rounded-full bg-[var(--vermilion)]" aria-hidden="true" />
              FORENSIC ROUTE REPORT
            </span>
            <span>LOCAL · MEMORY</span>
          </div>
          <dl className="px-5 py-2">
            <div className="nf-row nf-row-1 flex items-baseline justify-between gap-4 border-b border-[var(--line)] py-3 font-mono-d text-[12.5px]">
              <dt className="text-[11px] font-semibold tracking-[0.16em] text-[var(--ink-3)]">STATUS</dt>
              <dd className="font-semibold text-[var(--accent-ink)]">404</dd>
            </div>
            <div className="nf-row nf-row-2 flex items-baseline justify-between gap-4 border-b border-[var(--line)] py-3 font-mono-d text-[12.5px]">
              <dt className="text-[11px] font-semibold tracking-[0.16em] text-[var(--ink-3)]">ROUTE</dt>
              <dd className="font-semibold text-[var(--ink)]">NO MATCH</dd>
            </div>
            <div className="nf-row nf-row-3 flex items-baseline justify-between gap-4 border-b border-[var(--line)] py-3 font-mono-d text-[12.5px]">
              <dt className="text-[11px] font-semibold tracking-[0.16em] text-[var(--ink-3)]">TRACE</dt>
              <dd className="font-semibold text-[var(--ink)]">RECORD MISSING</dd>
            </div>
            <div className="nf-row nf-row-4 flex items-baseline justify-between gap-4 border-b border-[var(--line)] py-3 font-mono-d text-[12.5px]">
              <dt className="text-[11px] font-semibold tracking-[0.16em] text-[var(--ink-3)]">UPLOAD</dt>
              <dd className="font-semibold text-[var(--ink)]">NONE</dd>
            </div>
            <div className="nf-row nf-row-5 flex items-baseline justify-between gap-4 py-3 font-mono-d text-[12.5px]">
              <dt className="text-[11px] font-semibold tracking-[0.16em] text-[var(--ink-3)]">PRIVACY</dt>
              <dd className="font-semibold text-[var(--good)]">INTACT</dd>
            </div>
          </dl>
        </aside>
      </div>

      <p className="mt-10 border-t border-[var(--line)] pt-5 text-center font-mono-d text-[11px] uppercase tracking-[0.14em] text-[var(--ink-3)]">
        Zero uploads. Zero tracking. Route not stored.
      </p>
    </section>
  );
}

export default NotFoundPage;
