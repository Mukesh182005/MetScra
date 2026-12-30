import { memo, useCallback, useDeferredValue, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { Cross, GlideTabs, PageHero } from "../components/EditorialUI";
import { SIGNATURES, type Sig } from "../lib/signaturesData";
import { buildSignatureIndex, filterSignatures, splitHighlightSegments } from "../lib/signatureSearch";

const CATS = ["All", "Image", "Document", "Archive", "Audio", "Video", "Text/Data"] as const;
const CAT_OPTIONS = CATS.map((c) => ({ id: c, label: c }));

function HighlightText({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const segments = splitHighlightSegments(text, query);
  if (segments.length === 1 && !segments[0]?.match) return <>{text}</>;
  return (
    <>
      {segments.map((seg, idx) =>
        seg.match ? (
          <mark key={idx} className="rounded bg-[var(--tint-accent)] px-0.5 text-inherit">
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        ),
      )}
    </>
  );
}

const SignatureRow = memo(function SignatureRow({
  sig,
  index,
  selected,
  highlightQuery,
  onSelect,
}: {
  sig: Sig;
  index: number;
  selected: boolean;
  highlightQuery: string;
  onSelect: (sig: Sig, origin: string) => void;
}) {
  return (
    <tr
      tabIndex={0}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSelect(sig, `${((e.clientX - r.left) / Math.max(1, r.width)) * 100}% 0%`);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(sig, "50% 0%");
        }
      }}
      className={`row-invert cursor-pointer border-b border-[var(--line)] last:border-b-0 ${
        selected ? "bg-[var(--paper-2)]" : ""
      }`}
    >
      <td className="px-4 py-3.5 font-mono-d text-[11px] text-[var(--accent-ink)]">
        {String(index + 1).padStart(2, "0")}
      </td>
      <td className="font-serif-d px-4 py-3.5 text-[18px] font-bold">
        <HighlightText text={sig.type} query={highlightQuery} />
      </td>
      <td className="px-4 py-3.5">
        <span
          className={`inline-block rounded-full border px-2.5 py-0.5 font-mono-d text-[10px] font-bold uppercase tracking-wider ${
            sig.supported
              ? "border-[var(--good)] bg-[var(--tint-good)] text-[var(--good)]"
              : "border-[var(--line-strong)] bg-[var(--paper-2)] text-[var(--ink-3)]"
          }`}
        >
          {sig.supported ? "Inspect + Clean" : "Reference"}
        </span>
      </td>
      <td className="px-4 py-3.5 font-mono-d text-[12.5px]">
        <HighlightText text={sig.ext} query={highlightQuery} />
      </td>
      <td className="px-4 py-3.5 font-mono-d text-[12px] tracking-wide">
        <HighlightText text={sig.magic} query={highlightQuery} />
      </td>
      <td className="px-4 py-3.5 font-mono-d text-[11px] uppercase tracking-wider">{sig.cat}</td>
    </tr>
  );
});

export function ReferencePage({ embedded = false }: { embedded?: boolean } = {}) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const [selected, setSelected] = useState<Sig | null>(null);
  const [focused, setFocused] = useState(false);
  const [detailOrigin, setDetailOrigin] = useState("50% 0%");
  const searchRef = useRef<HTMLInputElement>(null);

  // Precompute lowercase searchable text once — zero string allocation or RegExp per keystroke.
  const indexedSignatures = useMemo(() => buildSignatureIndex(SIGNATURES), []);
  const deferredQuery = useDeferredValue(q);
  const trimmedQuery = deferredQuery.trim();

  const rows = useMemo(
    () => filterSignatures(indexedSignatures, deferredQuery, cat),
    [indexedSignatures, deferredQuery, cat],
  );

  const handleSelectRow = useCallback((sig: Sig, origin: string) => {
    setDetailOrigin(origin);
    setSelected((prev) => (prev?.type === sig.type ? null : sig));
  }, []);

  const isSettled = deferredQuery === q;

  return (
    <div>
      {!embedded && (
        <PageHero
          num="06"
          kicker="Reference"
          title={
            <>
              The signature <em className="italic">index</em>
            </>
          }
          lede="Opening byte-patterns printed as a field index. Formats marked Cleanable are parsed, X-Rayed and cleaned by our Rust WebAssembly engine."
        />
      )}
      <section className="pb-24">
        <div data-fountain-item className="flex flex-wrap items-center gap-4">
          <div
            className={`search-expand relative z-20 w-full ${focused || q ? "sm:w-[460px]" : "sm:w-[340px]"}`}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setFocused(false);
            }}
          >
            <Search
              aria-hidden="true"
              className={`pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 transition-[transform,color] duration-300 ${
                focused ? "translate-x-0.5 scale-110 text-[var(--vermilion)]" : "text-[var(--ink-3)]"
              }`}
            />
            <input
              ref={searchRef}
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Search signatures"
              onFocus={() => setFocused(true)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQ("");
                  searchRef.current?.blur();
                }
              }}
              placeholder="Search type, extension, MIME, bytes…"
              className={`w-full rounded-full border bg-[var(--surface)] py-3.5 pl-12 pr-12 text-[14.5px] shadow-[var(--shadow-soft)] placeholder:text-[var(--ink-3)] ${
                focused ? "border-[var(--ink)]" : "border-[var(--line)]"
              }`}
            />
            {q && (
              <button
                type="button"
                aria-label="Clear search"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setQ("");
                  searchRef.current?.focus();
                }}
                className="origin-in absolute right-3 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--paper-2)] text-[var(--ink-2)] hover:text-[var(--ink)] active:scale-90"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            {focused && (
              <div className="dropdown-in absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-2 shadow-[var(--shadow-lift)]">
                <p className="px-3 pb-1.5 pt-2 font-mono-d text-[10px] uppercase tracking-[0.18em] text-[var(--ink-3)]">
                  {rows.length} of {SIGNATURES.length} types{cat !== "All" ? ` · ${cat}` : ""}
                </p>
                {rows.slice(0, 5).map((s) => (
                  <button
                    key={s.type}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setSelected(s);
                      setDetailOrigin("50% 0%");
                      searchRef.current?.blur();
                    }}
                    className="flex w-full items-baseline justify-between gap-4 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[var(--paper-2)]"
                  >
                    <span className="text-[14px] font-semibold">
                      <HighlightText text={s.type} query={trimmedQuery} />
                    </span>
                    <span className="shrink-0 font-mono-d text-[11px] text-[var(--ink-3)]">
                      {s.ext} · {s.magic}
                    </span>
                  </button>
                ))}
                {rows.length === 0 && (
                  <p className="px-3 py-3 text-[13px] text-[var(--ink-3)]">No signature matches that search.</p>
                )}
              </div>
            )}
          </div>
          <GlideTabs
            ariaLabel="Filter by category"
            options={CAT_OPTIONS}
            value={cat}
            onChange={setCat}
            btnClassName="px-3.5 py-2 text-[12.5px]"
          />
          <span className="ml-auto font-mono-d text-[11px] uppercase tracking-wider text-[var(--ink-3)]">
            {rows.length} of {SIGNATURES.length} types
          </span>
          {/* Polite screen-reader status announced only when query settles and input isn't actively mid-stroke */}
          <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {isSettled && !focused ? `${rows.length} of ${SIGNATURES.length} signatures shown` : ""}
          </span>
        </div>

        {selected && (
          <div
            className="origin-in relative mt-8 rounded-[22px] border border-[var(--line-strong)] bg-[var(--dark)] px-6 py-6 text-[var(--cream)] sm:px-8"
            style={{ transformOrigin: detailOrigin }}
          >
            <Cross className="left-2 top-2" />
            <Cross className="right-2 top-2" />
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
              <h2 className="font-serif-d text-[clamp(1.8rem,4vw,2.6rem)] font-light leading-none">{selected.type}</h2>
              <span className="font-mono-d text-[12px] text-[var(--vermilion)]">{selected.magic}</span>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close detail"
                className="ml-auto inline-flex items-center gap-1.5 font-mono-d text-[11px] uppercase tracking-wider text-[var(--cream)]/70 hover:text-[var(--cream)]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" /> Close
              </button>
            </div>
            <p className="mt-4 max-w-[72ch] text-[14.5px] leading-[1.8] text-[var(--cream)]/80">{selected.note}</p>
            <p className="mt-4 font-mono-d text-[11.5px] uppercase tracking-wider text-[var(--cream)]/50">
              {selected.ext} · {selected.mime} · {selected.supported ? "MetScar Inspect + Clean" : "Reference only"}
            </p>
          </div>
        )}

        <div data-fountain-item className="table-frame mt-8 overflow-x-auto border border-[var(--line-strong)] bg-[var(--surface)]">
          <table className="w-full min-w-[700px] border-collapse text-left">
            <thead>
              <tr className="bg-[var(--dark)] font-mono-d text-[10px] uppercase tracking-[0.2em] text-[var(--cream)]">
                <th className="px-4 py-3.5 font-semibold">Nº</th>
                <th className="px-4 py-3.5 font-semibold">File type</th>
                <th className="px-4 py-3.5 font-semibold">Engine</th>
                <th className="px-4 py-3.5 font-semibold">Extension</th>
                <th className="px-4 py-3.5 font-semibold">Magic bytes</th>
                <th className="px-4 py-3.5 font-semibold">Category</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s, i) => (
                <SignatureRow
                  key={s.type}
                  sig={s}
                  index={i}
                  selected={selected?.type === s.type}
                  highlightQuery={trimmedQuery}
                  onSelect={handleSelectRow}
                />
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[14px] text-[var(--ink-3)]">
                    No signature matches that search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default ReferencePage;
