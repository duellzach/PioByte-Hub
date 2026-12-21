import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { useMetroFrame, type BarAction } from './MetroFrame';
import { prefersReducedMotion } from '../../utils/appStyle';

/**
 * The building blocks every Metro page is made of.
 *
 * Depth comes from the page's own parts, not decoration. MetroFrame's page scroller has a CSS
 * perspective, and each part of a MetroPage sits at its own distance from the screen:
 *
 *   far   the page's name, big and light            (furthest back, moves least)
 *   back  the hero: the page's key figures
 *   mid   the aside: a secondary column (who's here, what's next, totals)
 *   0     the main column, where the work is done   (at the screen)
 *   near  the pivots, a little in front of everything
 *
 * Scrolling slides the nearer layers over the further ones, and moving the pointer shifts the
 * point of view, so the layers slide against each other. A layer is placed with
 * translateZ(-d) scale((p + d) / p) about the perspective origin (measured per element in
 * useDepth), which leaves it exactly where the layout put it until something moves.
 *
 * Only the far, back, mid and near layers are transformed; the main column never is, so its
 * pop-ups and sticky bits behave normally. Reduced motion: no depth, no turns.
 */

export const PERSPECTIVE = 1000;
const DEPTHS: Record<string, number> = { far: 620, back: 320, mid: 150, near: -50 };

/** Places every [data-depth] element inside `root` at its distance, and re-places them on resize. */
export function useDepth(root: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || prefersReducedMotion()) return;
    const scroller = el.closest<HTMLElement>('.pb-mx-page');
    if (!scroller) return;
    // One column (phones): the side column sits under the work, so a slower layer there would
    // drift away from it. It stays at the screen.
    const flatMid = () => scroller.clientWidth <= 900;
    const place = () => {
      const cx = scroller.clientWidth / 2;
      el.querySelectorAll<HTMLElement>('[data-depth]').forEach(layer => {
        if (layer.dataset.depth === 'mid' && flatMid()) { layer.style.transform = ''; layer.style.transformOrigin = ''; return; }
        const d = DEPTHS[layer.dataset.depth || ''] ?? 0;
        let left = 0, top = 0;
        for (let n: HTMLElement | null = layer; n && n !== scroller; n = n.offsetParent as HTMLElement | null) {
          left += n.offsetLeft; top += n.offsetTop;
        }
        const k = (PERSPECTIVE + d) / PERSPECTIVE;
        layer.style.transformOrigin = `${(cx - left).toFixed(1)}px ${(-top).toFixed(1)}px`;
        layer.style.transform = `translateZ(${-d}px) scale(${k.toFixed(4)})`;
      });
    };
    // The name and the figures sit behind the work and move more slowly, so what's below each
    // one closes in on it as the page scrolls. Each fades with the gap: whole at rest, gone the
    // moment the next part reaches it, so text never reads through text.
    let raf = 0;
    const fade = () => {
      raf = 0;
      const order = ['.mp-far', '.mp-hero', '.mp-pivots', '.mp-grid']
        .map(q => el.querySelector<HTMLElement>(`:scope > ${q}`)).filter((n): n is HTMLElement => !!n);
      order.forEach((layer, i) => {
        if (!layer.matches('.mp-far, .mp-hero')) return;
        const next = order[i + 1];
        if (!next) return;
        const rest = Math.max(8, next.offsetTop - (layer.offsetTop + layer.offsetHeight));
        const gap = next.getBoundingClientRect().top - layer.getBoundingClientRect().bottom;
        const o = Math.max(0, Math.min(1, gap / rest));
        layer.style.opacity = o >= 0.999 ? '' : o.toFixed(3);
        layer.style.visibility = o <= 0 ? 'hidden' : '';
      });
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(fade); };
    place();
    fade();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(() => { place(); fade(); });
    ro.observe(scroller);
    ro.observe(el);
    return () => { ro.disconnect(); scroller.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); };
  });
}

/** Commands for the app bar while this page is open (Windows Phone's app bar buttons). */
export function useBarActions(actions: BarAction[] | null) {
  const { setActions } = useMetroFrame();
  const key = actions?.map(a => `${a.label}:${a.disabled ? 1 : 0}:${a.badge ?? ''}`).join('|') ?? '';
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    setActions(latest.current ? latest.current.map(a => ({ ...a, onClick: () => latest.current?.find(b => b.label === a.label)?.onClick() })) : []);
  }, [key, setActions]);
  useEffect(() => () => setActions([]), [setActions]);
}

interface MetroPageProps {
  title: string;
  /** Key figures, drawn on the back layer under the title. */
  hero?: React.ReactNode;
  pivots?: readonly string[];
  pivot?: string;
  onPivot?: (p: string) => void;
  /** Secondary column on the middle layer. */
  aside?: React.ReactNode;
  /** Make the main column the whole width (a board's columns, a month grid). */
  wide?: boolean;
  children: React.ReactNode;
}

export const MetroPage: React.FC<MetroPageProps> = ({ title, hero, pivots, pivot, onPivot, aside, wide, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useDepth(ref);
  return (
    <div className={`mp${aside ? ' has-aside' : ''}${wide ? ' is-wide' : ''}`} ref={ref}>
      <div className="mp-far" data-depth="far" aria-hidden="true"><div className="mp-turn">{title}</div></div>
      {hero && <div className="mp-hero" data-depth="back"><div className="mp-turn">{hero}</div></div>}
      {pivots && pivots.length > 1 && (
        <div className="mp-pivots" data-depth="near" role="tablist" aria-label={`${title} views`}>
          <div className="mp-turn">
            {pivots.map(p => (
              <button key={p} type="button" role="tab" aria-selected={p === pivot} className={p === pivot ? 'is-on' : ''} onClick={() => onPivot?.(p)}>{p}</button>
            ))}
          </div>
        </div>
      )}
      <div className="mp-grid">
        <div className="mp-main" key={pivot}>{children}</div>
        {aside && <aside className="mp-aside" data-depth="mid"><div className="mp-turn">{aside}</div></aside>}
      </div>
    </div>
  );
};

/** One key figure: a big light number over a small label. */
export const Figure: React.FC<{ value: React.ReactNode; label: string; tone?: 'accent' | 'warn' | 'good'; onClick?: () => void }> = ({ value, label, tone, onClick }) => {
  const body = (<><span className="mp-fig-v">{value}</span><span className="mp-fig-l">{label}</span></>);
  return onClick
    ? <button type="button" className={`mp-fig${tone ? ` is-${tone}` : ''}`} onClick={onClick}>{body}</button>
    : <div className={`mp-fig${tone ? ` is-${tone}` : ''}`}>{body}</div>;
};

export const Figures: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="mp-figs">{children}</div>;

/** A titled block in a column. */
export const Section: React.FC<{ title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }> = ({ title, action, children, className }) => (
  <section className={`mp-sec${className ? ` ${className}` : ''}`}>
    {(title || action) && <header className="mp-sechead">{title && <h3>{title}</h3>}{action}</header>}
    {children}
  </section>
);

/** A list row: an optional square marker, a title and a line under it, and something on the right. */
export const Row: React.FC<{
  title: React.ReactNode; sub?: React.ReactNode; side?: React.ReactNode; mark?: React.ReactNode; color?: string;
  onClick?: () => void; href?: string; className?: string; children?: React.ReactNode;
}> = ({ title, sub, side, mark, color, onClick, href, className, children }) => {
  const inner = (
    <>
      {(mark !== undefined || color) && <span className="mp-row-mark" style={color ? { background: color } : undefined}>{mark}</span>}
      <span className="mp-row-text">
        <span className="mp-row-title">{title}</span>
        {sub && <span className="mp-row-sub">{sub}</span>}
        {children}
      </span>
      {side && <span className="mp-row-side">{side}</span>}
    </>
  );
  const cls = `mp-row${onClick || href ? ' is-hit' : ''}${className ? ` ${className}` : ''}`;
  if (href) return <a className={cls} href={href} target="_blank" rel="noopener noreferrer">{inner}</a>;
  if (onClick) return <button type="button" className={cls} onClick={onClick}>{inner}</button>;
  return <div className={cls}>{inner}</div>;
};

/** A thin progress bar in the accent. */
export const Bar: React.FC<{ value: number; max?: number; color?: string; label?: string }> = ({ value, max = 100, color, label }) => {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <span className="mp-bar" role="img" aria-label={label ?? `${Math.round(pct)}%`}>
      <span style={{ width: `${pct}%`, ...(color ? { background: color } : {}) }} />
    </span>
  );
};

export const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="mp-empty">{children}</p>;

/** Lowercase text button in the Metro style; `solid` fills it with the accent. */
export const MButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { solid?: boolean }> = ({ solid, className, ...rest }) => (
  <button type="button" {...rest} className={`mp-btn${solid ? ' is-solid' : ''}${className ? ` ${className}` : ''}`} />
);

/** A chip row for filters. */
export function Chips<T extends string>({ options, value, onChange, label }: { options: readonly T[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="mp-chips" role="radiogroup" aria-label={label}>
      {options.map(o => (
        <button key={o} type="button" role="radio" aria-checked={o === value} className={o === value ? 'is-on' : ''} onClick={() => onChange(o)}>{o}</button>
      ))}
    </div>
  );
}

/** The full classic tools for a page, inside a Metro page, for what the Metro view doesn't redo. */
export const Classic: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="mp-classic">{children}</div>;

/** "3d ago" / "in 2h" style relative time. */
export function relTime(ms: number, now = Date.now()): string {
  const diff = ms - now, a = Math.abs(diff);
  const m = Math.round(a / 60000), h = Math.round(a / 3600000), d = Math.round(a / 86400000);
  const s = a < 60000 ? 'now' : m < 60 ? `${m}m` : h < 24 ? `${h}h` : d < 60 ? `${d}d` : `${Math.round(d / 30)}mo`;
  if (s === 'now') return 'just now';
  return diff < 0 ? `${s} ago` : `in ${s}`;
}

export const initials = (name?: string) => (name || '?').split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase();
