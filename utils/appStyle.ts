import { useEffect, useSyncExternalStore } from 'react';

/**
 * The Hub's look: "classic" (the default) or "metro", a flat tile-and-type look in the
 * style of the old Windows Phone / Windows 8 Start screen. A per-browser display
 * preference like dark mode (localStorage `piobyte_style`), so each person picks their own.
 *
 * Metro paints with one accent, red unless the person picks another; "team" uses the team
 * color from Control Panel. While Metro is on, the accent replaces the team color everywhere.
 */
export type AppStyle = 'classic' | 'metro';
/**
 * The Windows Phone accent palette (all but lime, amber and yellow, which can't carry white
 * text), plus the team color from Control Panel. Metro starts on red, listed first.
 */
export const METRO_ACCENTS = [
  { id: 'red', label: 'Red', color: '#E51400' },
  { id: 'cobalt', label: 'Cobalt', color: '#0050EF' },
  { id: 'cyan', label: 'Cyan', color: '#1BA1E2' },
  { id: 'teal', label: 'Teal', color: '#00ABA9' },
  { id: 'emerald', label: 'Emerald', color: '#008A00' },
  { id: 'green', label: 'Green', color: '#60A917' },
  { id: 'indigo', label: 'Indigo', color: '#6A00FF' },
  { id: 'violet', label: 'Violet', color: '#AA00FF' },
  { id: 'pink', label: 'Pink', color: '#F472D0' },
  { id: 'magenta', label: 'Magenta', color: '#D80073' },
  { id: 'crimson', label: 'Crimson', color: '#A20025' },
  { id: 'orange', label: 'Orange', color: '#FA6800' },
  { id: 'brown', label: 'Brown', color: '#825A2C' },
  { id: 'olive', label: 'Olive', color: '#6D8764' },
  { id: 'steel', label: 'Steel', color: '#647687' },
  { id: 'mauve', label: 'Mauve', color: '#76608A' },
  { id: 'taupe', label: 'Taupe', color: '#87794E' },
  { id: 'team', label: 'Team color', color: '' },
] as const;
export type MetroAccent = (typeof METRO_ACCENTS)[number]['id'];

const KEY = 'piobyte_style';
const DEFAULT = 'classic:red';
const listeners = new Set<() => void>();
let current: string | null = null;

function read(): string {
  try {
    const [style, accent] = (localStorage.getItem(KEY) ?? '').split(':');
    const s = style === 'metro' ? 'metro' : 'classic';
    const a = METRO_ACCENTS.some(x => x.id === accent) ? accent : 'red';
    return `${s}:${a}`;
  } catch { return DEFAULT; }
}

function save(style: AppStyle, accent: MetroAccent) {
  current = `${style}:${accent}`;
  try {
    if (current === DEFAULT) localStorage.removeItem(KEY); else localStorage.setItem(KEY, current);
  } catch { /* storage off: still switch for this visit */ }
  listeners.forEach(l => l());
}

const snapshot = () => (current ??= read());
function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY || e.key === null) { current = null; l(); } };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(l); window.removeEventListener('storage', onStorage); };
}

export function useAppStyle(): { style: AppStyle; accent: MetroAccent; metro: boolean } {
  const [style, accent] = useSyncExternalStore(subscribe, snapshot, () => DEFAULT).split(':') as [AppStyle, MetroAccent];
  return { style, accent, metro: style === 'metro' };
}
export const setAppStyle = (style: AppStyle) => save(style, snapshot().split(':')[1] as MetroAccent);
export const setMetroAccent = (accent: MetroAccent) => save(snapshot().split(':')[0] as AppStyle, accent);

/** Puts the choice on <html> (data-style / data-accent), where index.css's Metro rules read it. */
export function useApplyAppStyle() {
  const { style, accent } = useAppStyle();
  useEffect(() => {
    const root = document.documentElement;
    if (style === 'metro') {
      root.dataset.style = 'metro';
      root.dataset.accent = accent;
    } else {
      delete root.dataset.style;
      delete root.dataset.accent;
    }
  }, [style, accent]);
}

/** True while the person asks for less motion; checked at the moment it matters. */
export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
