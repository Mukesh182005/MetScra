import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Loader2, Plus, TriangleAlert } from "lucide-react";
import { copyText } from "../lib/editorial";

export function Label({ children, light }: { children: React.ReactNode; light?: boolean }) {
  return (
    <span
      className={`font-mono-d text-[10px] font-semibold uppercase tracking-[0.22em] ${
        light ? "text-[var(--cream)]/60" : "text-[var(--ink-3)]"
      }`}
    >
      {children}
    </span>
  );
}

export function Cross({ className = "" }: { className?: string }) {
  return (
    <Plus
      aria-hidden="true"
      className={`pointer-events-none absolute z-10 h-4 w-4 text-[var(--vermilion)] ${className}`}
      strokeWidth={1.5}
    />
  );
}

export function CopyBtn({
  value,
  id,
  copied,
  setCopied,
}: {
  value: string;
  id: string;
  copied: string;
  setCopied: (s: string) => void;
}) {
  return (
    <button
      type="button"
      aria-label={`Copy ${value.slice(0, 40)}`}
      onClick={() => {
        if (copyText(value)) {
          setCopied(id);
          setTimeout(() => setCopied(""), 1600);
        }
      }}
      className="min-w-[62px] shrink-0 rounded-md border border-[var(--line)] px-2 py-0.5 text-center font-mono-d text-[10px] uppercase tracking-wider text-[var(--ink-2)] transition-transform duration-150 hover:border-[var(--ink-3)] active:scale-95"
    >
      {copied === id ? "Copied ✓" : "Copy"}
    </button>
  );
}

export function Row({
  label,
  value,
  mono = true,
  copied,
  setCopied,
  valueTestId,
}: {
  label: string;
  value: string;
  mono?: boolean;
  copied: string;
  setCopied: (s: string) => void;
  valueTestId?: string;
}) {
  if (!value) return null;
  return (
    <div className="row-invert row-in -mx-2 flex items-start justify-between gap-3 border-b border-[var(--line)] px-2 py-2.5 last:border-b-0">
      <div className="min-w-0">
        <Label>{label}</Label>
        <p
          data-testid={valueTestId}
          className={`${
            mono ? "font-mono-d text-[12.5px]" : "text-[13.5px]"
          } mt-0.5 leading-snug text-[var(--ink)] [overflow-wrap:anywhere]`}
        >
          {value}
        </p>
      </div>
      <CopyBtn value={value} id={label + value} copied={copied} setCopied={setCopied} />
    </div>
  );
}

export function SectionHead({
  no,
  kicker,
  title,
}: {
  no: string;
  kicker: string;
  title: React.ReactNode;
}) {
  return (
    <div className="reveal" data-fountain-item>
      <Label>
        {no} — {kicker}
      </Label>
      <h2 className="font-serif-d mt-3 text-[clamp(2rem,4.6vw,3.2rem)] font-bold leading-[1.04]">{title}</h2>
    </div>
  );
}

export type GlideTabOption = {
  id: string;
  label: string;
  testId?: string;
};

/** Tap Pill Glide + Toggle Squash: one indicator glides/stretches between options. */
export function GlideTabs({
  options,
  value,
  onChange,
  onOptionIntent,
  dark = false,
  mono = false,
  semantics = "filter",
  ariaLabel,
  btnClassName = "px-4 py-2 text-[13px]",
  trackClassName = "",
}: {
  options: GlideTabOption[];
  value: string;
  onChange: (id: string) => void;
  onOptionIntent?: (id: string) => void;
  dark?: boolean;
  mono?: boolean;
  semantics?: "filter" | "tab";
  ariaLabel: string;
  btnClassName?: string;
  trackClassName?: string;
}) {
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const trackRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const [ind, setInd] = useState({ left: 4, width: 0 });
  const prevIndRef = useRef({ left: 4, width: 0 });
  const pillAnimRef = useRef<Animation | null>(null);

  const measure = useCallback(() => {
    const idx = options.findIndex((o) => o.id === value);
    const el = idx >= 0 ? btnRefs.current[idx] : null;
    if (el) {
      setInd((prev) =>
        prev.left === el.offsetLeft && prev.width === el.offsetWidth
          ? prev
          : { left: el.offsetLeft, width: el.offsetWidth },
      );
    }
  }, [options, value]);

  useEffect(() => {
    measure();
  }, [measure]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(track);
    return () => ro.disconnect();
  }, [measure]);

  // FLIP compositor glide: transform-only (translate3d + scaleX/scaleY) preserving exact 320ms spring + squash
  useLayoutEffect(() => {
    const prev = prevIndRef.current;
    prevIndRef.current = ind;
    const el = pillRef.current;
    if (!el || prev.width <= 0 || ind.width <= 0) return;
    if (prev.left === ind.left && prev.width === ind.width) return;
    if (typeof el.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    if (pillAnimRef.current) {
      try {
        pillAnimRef.current.cancel();
      } catch {
        // Ignore
      }
      pillAnimRef.current = null;
    }

    const startScaleX = prev.width / ind.width;
    const midX = (prev.left + ind.left) / 2;
    const midScaleX = ((prev.width + ind.width) / 2 / ind.width) * 1.05;

    el.style.willChange = "transform";
    const anim = el.animate(
      [
        {
          transform: `translate3d(${prev.left}px, 0, 0) scaleX(${startScaleX.toFixed(4)}) scaleY(1.04)`,
          offset: 0,
        },
        {
          transform: `translate3d(${midX.toFixed(1)}px, 0, 0) scaleX(${midScaleX.toFixed(4)}) scaleY(0.96)`,
          offset: 0.45,
        },
        {
          transform: `translate3d(${ind.left}px, 0, 0) scaleX(1) scaleY(1)`,
          offset: 1,
        },
      ],
      {
        duration: 320,
        easing: "cubic-bezier(0.34, 1.22, 0.4, 1)",
        fill: "none",
      },
    );
    pillAnimRef.current = anim;
    void anim.finished
      .catch(() => {
        // Interrupted by rapid tab switch
      })
      .finally(() => {
        if (pillAnimRef.current === anim) {
          pillAnimRef.current = null;
          el.style.willChange = "";
        }
      });
  }, [ind]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const i = options.findIndex((o) => o.id === value);
    const nextIdx = (i + (e.key === "ArrowRight" ? 1 : -1) + options.length) % options.length;
    const nextOpt = options[nextIdx];
    if (nextOpt) {
      onChange(nextOpt.id);
      requestAnimationFrame(() => btnRefs.current[nextIdx]?.focus());
    }
  };

  return (
    <div
      ref={trackRef}
      role={semantics === "tab" ? "tablist" : "group"}
      aria-label={ariaLabel}
      onKeyDown={onKey}
      className={`pill-track flex max-w-full overflow-x-auto rounded-full border p-1 ${
        dark
          ? "border-[var(--cream)]/15 bg-[var(--cream)]/10"
          : "border-[var(--line)] bg-[var(--surface)] shadow-[var(--shadow-soft)]"
      } ${trackClassName}`}
    >
      <span
        ref={pillRef}
        aria-hidden="true"
        className="pill-indicator"
        style={{
          width: ind.width,
          transform: `translate3d(${ind.left}px, 0, 0)`,
          opacity: ind.width ? 1 : 0,
          background: dark ? "var(--cream)" : "var(--ink)",
        }}
      />
      {options.map((o, i) => {
        const active = value === o.id;
        return (
          <button
            key={o.id}
            type="button"
            data-testid={o.testId}
            ref={(el) => {
              btnRefs.current[i] = el;
            }}
            onPointerEnter={() => onOptionIntent?.(o.id)}
            onFocus={() => onOptionIntent?.(o.id)}
            role={semantics === "tab" ? "tab" : undefined}
            aria-selected={semantics === "tab" ? active : undefined}
            aria-pressed={semantics === "filter" ? active : undefined}
            onClick={() => onChange(o.id)}
            className={`relative z-10 flex-1 whitespace-nowrap rounded-full font-semibold transition-colors duration-300 active:scale-[0.97] ${
              mono ? "font-mono-d uppercase tracking-[0.12em]" : ""
            } ${btnClassName} ${
              active
                ? dark
                  ? "text-[var(--dark)]"
                  : "text-[var(--paper)]"
                : dark
                  ? "text-[var(--cream)]/60 hover:text-[var(--cream)]"
                  : "text-[var(--ink-2)] hover:text-[var(--ink)]"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Button to Progress: fixed height, spinner + fill, then Done, then back. */
export function ProgressButton({
  onAction,
  children,
  busyLabel = "Working…",
  doneLabel = "Done",
  className = "",
  ariaLabel,
  magnetic = false,
  testId,
}: {
  onAction: () => unknown;
  children: React.ReactNode;
  busyLabel?: string;
  doneLabel?: string;
  className?: string;
  ariaLabel?: string;
  magnetic?: boolean;
  testId?: string;
}) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const run = async () => {
    if (state === "busy") return;
    setState("busy");
    const start = Date.now();
    let ok = true;
    try {
      const r = await onAction();
      if (r === false) ok = false;
    } catch {
      ok = false;
    }
    const wait = Math.max(0, 360 - (Date.now() - start));
    if (wait) await new Promise((res) => setTimeout(res, wait));
    setState(ok ? "done" : "error");
    timer.current = setTimeout(() => setState("idle"), ok ? 950 : 1400);
  };
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={() => void run()}
      disabled={state === "busy"}
      aria-busy={state === "busy"}
      aria-label={ariaLabel}
      data-magnetic={magnetic || undefined}
      className={`${className} ${
        state === "error" ? "shadow-[inset_0_0_0_2px_var(--vermilion)]" : ""
      } disabled:cursor-wait`}
    >
      {state === "busy" && <span aria-hidden="true" className="progress-fill absolute inset-0 bg-current opacity-[0.16]" />}
      <span className="relative z-10 inline-flex items-center justify-center">
        <span aria-hidden="true" className="invisible inline-flex items-center gap-2">
          {children}
        </span>
        <span className="absolute inset-0 inline-flex items-center justify-center gap-2 whitespace-nowrap">
          {state === "idle" && children}
          {state === "busy" && (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {busyLabel}
            </>
          )}
          {state === "done" && (
            <>
              <Check className="h-4 w-4" aria-hidden="true" />
              {doneLabel}
            </>
          )}
          {state === "error" && (
            <>
              <TriangleAlert className="h-4 w-4" aria-hidden="true" />
              Try again
            </>
          )}
        </span>
      </span>
    </button>
  );
}

export function SkeletonReport() {
  return (
    <div role="status" aria-label="Analysing" className="relative overflow-hidden px-5 py-6">
      <span className="scan-line z-10" aria-hidden="true" />
      <div className="flex items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
        <div className="flex-1">
          <div className="skel h-3 w-24" />
          <div className="skel mt-3 h-9 w-2/3" />
        </div>
        <div className="skel h-6 w-20 shrink-0" />
      </div>
      {[72, 54, 84, 46, 64, 58].map((w, i) => (
        <div key={i} className="border-b border-[var(--line)] py-2.5 last:border-b-0">
          <div className="skel h-2.5 w-20" />
          <div className="skel mt-2 h-4" style={{ width: `${w}%` }} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonPanel({ dark = false }: { dark?: boolean }) {
  return (
    <div role="status" aria-label="Analysing" className="relative mt-10 overflow-hidden">
      <span className="scan-line z-10" aria-hidden="true" />
      <div className="skel h-3 w-28" />
      <div className="skel mt-4 h-11 w-3/5" />
      <div className="skel mt-4 h-4 w-4/5" />
      <div
        className={`mt-8 rounded-[20px] border p-5 ${
          dark ? "border-[var(--dark)] bg-[var(--dark)]" : "border-[var(--line)] bg-[var(--surface)]"
        }`}
      >
        <div className="skel h-40 w-full" style={dark ? { background: "rgba(250,248,241,.14)" } : undefined} />
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="skel h-28" style={dark ? { background: "rgba(250,248,241,.14)" } : undefined} />
          <div className="skel h-28" style={dark ? { background: "rgba(250,248,241,.14)" } : undefined} />
        </div>
      </div>
    </div>
  );
}

export function PageHero({
  num,
  kicker,
  title,
  lede,
  right,
}: {
  num: string;
  kicker: string;
  title: React.ReactNode;
  lede: string;
  right?: React.ReactNode;
}) {
  return (
    <section className="relative pb-14 pt-12 sm:pt-20">
      <div aria-hidden="true" className="dot-grid pointer-events-none absolute -inset-x-8 -top-10 h-[340px]" />
      <div className="relative">
        <span
          data-fountain-item
          className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 py-1.5 font-mono-d text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--ink-2)] shadow-[var(--shadow-soft)]"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--vermilion)]" aria-hidden="true" /> {num} — {kicker}
        </span>
        <div className="mt-8 grid items-end gap-8 lg:grid-cols-12">
          <h1
            data-fountain-item
            className="font-serif-d text-[clamp(2.9rem,7.2vw,5.4rem)] font-bold leading-[0.98] lg:col-span-8"
          >
            {title}
          </h1>
          <div className="lg:col-span-4 lg:pb-2">
            <p data-fountain-item className="max-w-[42ch] text-[16px] leading-[1.7] text-[var(--ink-2)]">
              {lede}
            </p>
            {right && <div data-fountain-item>{right}</div>}
          </div>
        </div>
      </div>
    </section>
  );
}

export function Faq({
  items,
  open,
  setOpen,
}: {
  items: [string, string][];
  open: number;
  setOpen: (n: number) => void;
}) {
  return (
    <div>
      {items.map(([q, a], i) => (
        <div key={q} className="border-b border-[var(--line)] first:border-t-2 first:border-t-[var(--ink)]">
          <button
            type="button"
            aria-expanded={open === i}
            onClick={() => setOpen(open === i ? -1 : i)}
            className="flex w-full items-baseline gap-4 py-6 text-left"
          >
            <span className="font-mono-d text-[11px] font-semibold text-[var(--accent-ink)]">
              {String(i + 1).padStart(2, "0")}
            </span>
            <span className="font-serif-d flex-1 text-[20px] font-medium leading-snug">{q}</span>
            <span
              className={`shrink-0 font-mono-d text-[18px] text-[var(--accent-ink)] transition-transform duration-300 ${
                open === i ? "rotate-45" : ""
              }`}
              aria-hidden="true"
            >
              +
            </span>
          </button>
          <div
            className="grid transition-[grid-template-rows,opacity] duration-300 [transition-timing-function:cubic-bezier(.22,1,.36,1)]"
            style={{ gridTemplateRows: open === i ? "1fr" : "0fr", opacity: open === i ? 1 : 0 }}
          >
            <div className="min-h-0 overflow-hidden">
              <p className="max-w-[68ch] pb-7 pl-9 text-[14.5px] leading-[1.8] text-[var(--ink-2)]">{a}</p>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function highlightCode(code: string): React.ReactNode[] {
  const parts = code.split(
    /("(?:[^"\\]|\\.)*")|(\b\d+(?:\.\d+)?\b)|(\b(?:import|from|const|let|await|async|function|return|true|false|null|use|pub|fn|metscar|cargo|npm)\b)/g,
  );
  return parts
    .filter((p): p is string => p !== undefined && p !== "")
    .map((p, i) => {
      if (p.startsWith('"'))
        return (
          <span key={i} className="code-str">
            {p}
          </span>
        );
      if (/^\d/.test(p))
        return (
          <span key={i} className="code-num">
            {p}
          </span>
        );
      if (/^(import|from|const|let|await|async|function|return|true|false|null|use|pub|fn|metscar|cargo|npm)$/.test(p))
        return (
          <span key={i} className="code-kw">
            {p}
          </span>
        );
      return <span key={i}>{p}</span>;
    });
}

export function CodeBlock({ code, label }: { code: string; label: string }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--dark)] bg-[var(--dark)]">
      <div className="flex items-center justify-between border-b border-[var(--cream)]/15 px-4 py-2">
        <span className="font-mono-d text-[10px] uppercase tracking-[0.2em] text-[var(--cream)]/50">{label}</span>
        <ProgressButton
          ariaLabel={`Copy ${label} example`}
          busyLabel="Copy"
          doneLabel="Copied"
          onAction={() => copyText(code)}
          className="relative min-w-[84px] overflow-hidden rounded-full px-2 py-1 text-center font-mono-d text-[10px] uppercase tracking-wider text-[var(--cream)]/70 hover:text-[var(--vermilion)]"
        >
          Copy
        </ProgressButton>
      </div>
      <pre className="fine-grid overflow-x-auto px-4 py-4 text-[12px] leading-[1.75] text-[#e9e2cf]">
        {highlightCode(code)}
      </pre>
    </div>
  );
}
