import React from 'react';

/**
 * Grey placeholder shapes shown while a page or card loads, so the layout
 * doesn't jump when the data arrives. Purely visual; screen readers get a
 * single "Loading" status from the wrapper.
 */

export const Skeleton: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`animate-pulse rounded-lg bg-slate-200/80 dark:bg-slate-700/60 ${className}`} />
);

const Wrapper: React.FC<{ label?: string; className?: string; children: React.ReactNode }> = ({ label = 'Loading', className = '', children }) => (
  <div role="status" aria-live="polite" aria-busy="true" className={className}>
    <span className="sr-only">{label}…</span>
    {children}
  </div>
);

/** A list of rows (avatar/icon + two lines). */
export const SkeletonList: React.FC<{ rows?: number; label?: string; className?: string }> = ({ rows = 5, label, className = '' }) => (
  <Wrapper label={label} className={`space-y-3 ${className}`}>
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="flex items-center gap-3 p-4 rounded-2xl bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700">
        <Skeleton className="w-10 h-10 rounded-xl shrink-0" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-3.5 w-2/5" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      </div>
    ))}
  </Wrapper>
);

/** A grid of cards. */
export const SkeletonCards: React.FC<{ count?: number; label?: string; className?: string }> = ({ count = 6, label, className = '' }) => (
  <Wrapper label={label} className={`grid gap-4 sm:grid-cols-2 xl:grid-cols-3 ${className}`}>
    {Array.from({ length: count }, (_, i) => (
      <div key={i} className="p-5 rounded-2xl bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 space-y-3">
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-5/6" />
        <div className="flex gap-2 pt-2">
          <Skeleton className="h-6 w-16 rounded-full" />
          <Skeleton className="h-6 w-12 rounded-full" />
        </div>
      </div>
    ))}
  </Wrapper>
);

/** Whole-page placeholder: title bar, a row of stat tiles, then cards. */
export const SkeletonPage: React.FC<{ label?: string }> = ({ label }) => (
  <Wrapper label={label} className="space-y-6 p-1">
    <div className="flex items-center justify-between gap-4">
      <div className="space-y-2 flex-1">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-3 w-72 max-w-full" />
      </div>
      <Skeleton className="h-10 w-28 rounded-xl" />
    </div>
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}
    </div>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}
    </div>
  </Wrapper>
);
