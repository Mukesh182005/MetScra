import React from "react";
import { RotateCcw, TriangleAlert } from "lucide-react";
import { SkeletonPanel } from "./EditorialUI";

/**
 * Editorial Suspense handoff placeholder while a lazy route chunk resolves.
 * Matches MetScar's existing skeleton language: stable min-height, zero blank
 * flash, zero tick mark, zero celebration pulse.
 */
export function RouteSkeletonFallback({ label = "Loading section" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-[60vh] py-14 sm:py-20"
      data-testid="route-skeleton-fallback"
    >
      <div className="mb-4 flex items-center justify-between font-mono-d text-[10px] uppercase tracking-[0.2em] text-[var(--ink-3)]">
        <span>{label}</span>
        <span>Local bundle</span>
      </div>
      <div className="mb-8 space-y-3">
        <div className="skel h-4 w-32 rounded-full" />
        <div className="skel h-12 w-72 max-w-full rounded-2xl" />
        <div className="skel h-4 w-[48ch] max-w-full rounded-full" />
      </div>
      <SkeletonPanel />
    </div>
  );
}

type BoundaryProps = {
  resetKey: string;
  label?: string;
  onRetry?: () => void;
  children: React.ReactNode;
};

type BoundaryInnerProps = {
  label?: string;
  onRetry?: () => void;
  children: React.ReactNode;
};

type BoundaryState = {
  error: Error | null;
  retryTick: number;
};

class RouteErrorBoundaryInner extends React.Component<BoundaryInnerProps, BoundaryState> {
  state: BoundaryState = { error: null, retryTick: 0 };

  static getDerivedStateFromError(error: Error): Partial<BoundaryState> {
    return { error };
  }

  private handleRetry = (): void => {
    const msg = this.state.error?.message ?? "";
    const isDynamicImportError =
      /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
        msg,
      );
    this.props.onRetry?.();
    if (isDynamicImportError && typeof window !== "undefined") {
      // Browser ES module maps cache failed module specifiers per document lifetime;
      // reloading preserves the active hash route (#/api, #/inspect, etc.) and fetches cleanly.
      window.location.reload();
      return;
    }
    this.setState((prev) => ({ error: null, retryTick: prev.retryTick + 1 }));
  };

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <section
          role="alert"
          data-testid="route-error-boundary"
          className="my-16 rounded-[28px] border border-[var(--bad)] bg-[var(--tint-bad)] p-8 text-[var(--ink)] sm:p-10"
        >
          <div className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-[var(--bad)]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-mono-d text-[10.5px] font-bold uppercase tracking-[0.2em] text-[var(--bad)]">
                Could not load {this.props.label ?? "this view"}
              </p>
              <h2 className="font-serif-d mt-2 text-[clamp(1.5rem,3.4vw,2.2rem)] font-bold leading-tight">
                This route bundle failed to load.
              </h2>
              <p className="mt-2 max-w-[58ch] text-[14px] leading-relaxed text-[var(--ink-2)]">
                {this.state.error.message ||
                  "Check your connection if this is your first visit to this view, then retry."}
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={this.handleRetry}
                  className="btn-fill inline-flex items-center gap-2 bg-[var(--ink)] px-5 py-3 text-[13px] font-bold text-[var(--paper)]"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" /> Retry loading view
                </button>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-2 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-5 py-3 text-[13px] font-semibold text-[var(--ink)] hover:bg-[var(--paper-2)]"
                >
                  Reload page
                </button>
              </div>
            </div>
          </div>
        </section>
      );
    }
    return <React.Fragment key={this.state.retryTick}>{this.props.children}</React.Fragment>;
  }
}

/**
 * Catches dynamic-import chunk load failures for lazy routes and offers a clean
 * retry action without leaving the interface blank or stuck in loading state.
 * Resets automatically when `resetKey` changes via React keying.
 */
export function RouteErrorBoundary({ resetKey, label, onRetry, children }: BoundaryProps) {
  return (
    <RouteErrorBoundaryInner key={resetKey} label={label} onRetry={onRetry}>
      {children}
    </RouteErrorBoundaryInner>
  );
}
