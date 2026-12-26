import { ChevronLeft, ChevronRight, CircleAlert, RefreshCw } from "lucide-react";

export const panel = "rounded-2xl border border-border bg-background shadow-sm shadow-slate-900/[.03]";
export const button = "inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
export const secondary = `${button} border border-border hover:bg-accent`;
export const primary = `${button} bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600`;

export function LoadingRows() {
  return (
    <div role="status" aria-label="Loading" className={`${panel} divide-y divide-border motion-safe:animate-pulse`}>
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex items-center gap-4 px-5 py-4">
          <div className="size-10 rounded-lg bg-accent" />
          <div className="w-1/3 space-y-2">
            <div className="h-3 rounded bg-accent" />
            <div className="h-3 w-3/4 rounded bg-accent" />
          </div>
          <div className="ml-auto h-3 w-1/4 rounded bg-accent" />
        </div>
      ))}
    </div>
  );
}

export function StaleNotice({ message }) {
  return (
    <p role="alert" className="mb-4 rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      This list may be out of date. {message}
    </p>
  );
}

export function LoadError({ message, retry }) {
  return (
    <div role="alert" className="hiring mx-auto flex max-w-xl flex-col items-center gap-4 px-6 py-20 text-center">
      <CircleAlert className="text-rose-500" size={30} />
      <p className="text-secondary">{message}</p>
      <button className={secondary} onClick={retry}><RefreshCw size={16} /> Try again</button>
    </div>
  );
}

export function Pagination({ page, total, limit, onChange }) {
  if (total <= limit && page === 1) return null;
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-2 px-4 py-3 text-sm text-secondary">
      <span>{Math.min((page - 1) * limit + 1, total)}–{Math.min(page * limit, total)} of {total}</span>
      <div className="flex items-center gap-2">
        <button type="button" className={secondary} aria-label="Previous page" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          <ChevronLeft size={16} /><span className="hidden sm:block">Previous</span>
        </button>
        <button type="button" className={secondary} aria-label="Next page" disabled={page * limit >= total} onClick={() => onChange(page + 1)}>
          <span className="hidden sm:block">Next</span><ChevronRight size={16} />
        </button>
      </div>
    </nav>
  );
}
