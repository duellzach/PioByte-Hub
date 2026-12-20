import React, { useEffect, useState } from 'react';
import { prefersReducedMotion } from '../../utils/appStyle';

/**
 * Pictures drawn on Metro live tiles (MetroHome.tsx). All are flat, white-on-accent and
 * sized by their tile, so they work at any accent color, light or dark.
 */

/** Columns, e.g. points finished each day this week. The last bar is "today". */
export const TileBars: React.FC<{ values: number[]; labels?: string[]; className?: string }> = ({ values, labels, className }) => {
  const max = Math.max(1, ...values);
  const w = 100 / values.length;
  return (
    <div className={`pb-m-bars ${className ?? ''}`} aria-hidden="true">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none">
        {values.map((v, i) => {
          const h = Math.max(1.5, (v / max) * 38);
          return (
            <rect
              key={i}
              className="pb-m-bar"
              x={i * w + w * 0.14}
              y={40 - h}
              width={w * 0.72}
              height={h}
              style={{ '--i': i } as React.CSSProperties}
              fill="#fff"
              fillOpacity={i === values.length - 1 ? 1 : 0.55}
            />
          );
        })}
      </svg>
      {labels && <div className="pb-m-barlabels">{labels.map((l, i) => <span key={i}>{l}</span>)}</div>}
    </div>
  );
};

/** A ring that fills to `value` (0..1), with text in the middle. */
export const TileRing: React.FC<{ value: number; children?: React.ReactNode }> = ({ value, children }) => {
  const r = 40;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className="pb-m-ring" aria-hidden="true">
      <svg viewBox="0 0 100 100">
        <circle cx="50" cy="50" r={r} fill="none" stroke="#fff" strokeOpacity=".25" strokeWidth="9" />
        <circle
          className="pb-m-ringfill"
          cx="50" cy="50" r={r} fill="none" stroke="#fff" strokeWidth="9"
          strokeDasharray={c}
          style={{ '--off': c * (1 - v), '--full': c } as React.CSSProperties}
          transform="rotate(-90 50 50)"
        />
      </svg>
      <div className="pb-m-ringtext">{children}</div>
    </div>
  );
};

/** One bar split into colored parts, e.g. tasks by status or department. */
export const TileStack: React.FC<{ parts: { label: string; value: number; color: string }[]; legend?: boolean }> = ({ parts, legend }) => {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  const shown = parts.filter(p => p.value > 0);
  return (
    <div className="pb-m-stack" aria-hidden="true">
      <div className="pb-m-stackbar">
        {shown.map(p => (
          <span key={p.label} style={{ flexGrow: p.value / total, background: p.color }} title={`${p.label}: ${p.value}`} />
        ))}
      </div>
      {legend && (
        <div className="pb-m-legend">
          {shown.slice(0, 4).map(p => (
            <span key={p.label}><i style={{ background: p.color }} />{p.label.toLowerCase()} {p.value}</span>
          ))}
        </div>
      )}
    </div>
  );
};

/** Horizontal progress rows: one per project. */
export const TileProgress: React.FC<{ rows: { label: string; value: number }[] }> = ({ rows }) => (
  <div className="pb-m-prog" aria-hidden="true">
    {rows.map(r => (
      <div key={r.label} className="pb-m-progrow">
        <span className="pb-m-proglabel">{r.label}</span>
        <span className="pb-m-progbar"><b style={{ width: `${Math.round(r.value * 100)}%` }} /></span>
        <span className="pb-m-progpct">{Math.round(r.value * 100)}%</span>
      </div>
    ))}
  </div>
);

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('') || '?';

/** A shade for a person's square, stable per name: the accent darkened or lightened a little. */
const shade = (name: string) => {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return [0.0, 0.12, 0.22, 0.32, -0.12][h % 5];
};

/**
 * The People tile: a grid of squares, one per person, where one square at a time
 * turns over to show someone else, like the Windows Phone People hub.
 */
export const TileMosaic: React.FC<{ names: string[]; cols?: number; rows?: number; live?: boolean }> = ({ names, cols = 3, rows = 3, live = true }) => {
  const cells = cols * rows;
  const [offsets, setOffsets] = useState<number[]>(() => Array.from({ length: cells }, () => 0));
  useEffect(() => {
    if (!live || names.length <= cells || prefersReducedMotion()) return;
    let n = 0;
    const timer = window.setInterval(() => {
      const cell = (n++ * 5 + 2) % cells;
      setOffsets(o => o.map((v, i) => (i === cell ? v + cells : v)));
    }, 1700);
    return () => window.clearInterval(timer);
  }, [live, names.length, cells]);
  if (!names.length) return null;
  return (
    <div className="pb-m-mosaic" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }} aria-hidden="true">
      {Array.from({ length: cells }, (_, i) => {
        const name = names[(i + offsets[i]) % names.length];
        if (i >= names.length && names.length <= cells) return <span key={i} className="pb-m-cell is-empty" />;
        const s = shade(name);
        return (
          <span
            key={`${i}-${offsets[i]}`}
            className="pb-m-cell"
            style={{ background: s >= 0 ? `rgba(0,0,0,${s})` : `rgba(255,255,255,${-s})` }}
          >
            {initials(name)}
          </span>
        );
      })}
    </div>
  );
};

/** A radar sweep for the events tile. */
export const TileRadar: React.FC = () => (
  <div className="pb-m-radar" aria-hidden="true">
    <svg viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="46" fill="none" stroke="#fff" strokeOpacity=".35" />
      <circle cx="50" cy="50" r="30" fill="none" stroke="#fff" strokeOpacity=".35" />
      <circle cx="50" cy="50" r="14" fill="none" stroke="#fff" strokeOpacity=".35" />
      <line x1="50" y1="4" x2="50" y2="96" stroke="#fff" strokeOpacity=".2" />
      <line x1="4" y1="50" x2="96" y2="50" stroke="#fff" strokeOpacity=".2" />
      <g className="pb-m-sweep">
        <path d="M50 50 L50 4 A46 46 0 0 1 82.5 17.5 Z" fill="#fff" fillOpacity=".28" />
      </g>
      <circle cx="68" cy="34" r="3" fill="#fff" className="pb-m-blip" />
      <circle cx="30" cy="62" r="2.5" fill="#fff" className="pb-m-blip" style={{ animationDelay: '1.4s' }} />
    </svg>
  </div>
);

/** A clock face that keeps time. */
export const TileClock: React.FC = () => {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const h = (now.getHours() % 12) * 30 + now.getMinutes() / 2;
  const m = now.getMinutes() * 6;
  const s = now.getSeconds() * 6;
  return (
    <div className="pb-m-clock" aria-hidden="true">
      <svg viewBox="0 0 100 100">
        {Array.from({ length: 12 }, (_, i) => (
          <line key={i} x1="50" y1="6" x2="50" y2={i % 3 ? 11 : 15} stroke="#fff" strokeWidth={i % 3 ? 1.5 : 3} transform={`rotate(${i * 30} 50 50)`} />
        ))}
        <line x1="50" y1="50" x2="50" y2="27" stroke="#fff" strokeWidth="5" transform={`rotate(${h} 50 50)`} />
        <line x1="50" y1="50" x2="50" y2="16" stroke="#fff" strokeWidth="3" transform={`rotate(${m} 50 50)`} />
        <line x1="50" y1="56" x2="50" y2="12" stroke="#fff" strokeOpacity=".7" strokeWidth="1.2" transform={`rotate(${s} 50 50)`} />
        <circle cx="50" cy="50" r="3.5" fill="#fff" />
      </svg>
    </div>
  );
};
