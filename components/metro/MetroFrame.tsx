import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Bell, BellOff, BellRing, LayoutGrid, Moon, MoreHorizontal, Siren, Sun } from 'lucide-react';
import GlobalSearch, { type SearchPage } from '../GlobalSearch';
import type { AppState, Task } from '../../types';
import type { PushStatus } from '../../services/push';
import { useTeamSettings } from '../../contexts/TeamSettingsContext';
import { prefersReducedMotion, setAppStyle } from '../../utils/appStyle';

/**
 * Metro mode's whole screen, in place of Classic's sidebar and header (Layout.tsx hands over
 * to it). Nothing frames the page: it runs edge to edge, with a round back button and the
 * page's name, and an app bar along the bottom (start, search, alert, theme, and "..." for the
 * rest), as on Windows Phone.
 *
 * Depth: the screen is a 3D stage. On Start, the team's name and the hub's title sit behind
 * the panorama at different distances. On a page, the page's own parts are the layers (its
 * name, its key figures, its side column, its pivots; see kit.tsx): the page scroller carries
 * the perspective, so they slide against each other as the page scrolls, and the pointer
 * shifts the point of view for both. The back button and page kicker sit in front.
 *
 * Moving: pages turn in on a hinge at the screen's left edge, each block a beat after the one
 * above (Windows Phone's turnstile feather), and turn out the same way before the next page
 * comes in. Reduced motion: none of it moves.
 */

const SECTION_NAMES: Record<string, string> = {
  'war-room': 'war room', boards: 'boards', time: 'time', scout: 'events', team: 'people',
  certifications: 'certifications', calendar: 'calendar', resources: 'resources', social: 'social',
  fundraising: 'fundraising', 'control-panel': 'control panel', feed: 'feed',
};

interface MetroFrameApi {
  /** Turn the current page out, then go. */
  go: (to: string, state?: unknown) => void;
  /** Tell the depth layers how far the content has scrolled (px across, px down). */
  setDepth: (x: number, y: number) => void;
}
export interface BarAction { icon: React.ReactNode; label: string; onClick: () => void; badge?: number; disabled?: boolean; pressed?: boolean }
const FrameContext = createContext<MetroFrameApi & { setActions: (a: BarAction[]) => void }>({ go: () => {}, setDepth: () => {}, setActions: () => {} });
export const useMetroFrame = () => useContext(FrameContext);

interface MetroFrameProps {
  children: React.ReactNode;
  user: { name?: string; roles?: string[] } | null;
  isGuest: boolean;
  notificationsCount: number;
  isSynced: boolean;
  darkMode?: boolean;
  onToggleDarkMode?: () => void;
  onLogout: () => void;
  search?: { state: AppState; onOpenTask: (task: Task) => void };
  searchPages: SearchPage[];
  push: { status: PushStatus; busy: boolean; toggle: () => void };
  /** Coaches and captains: open the push-alert form. */
  onPushAlert?: () => void;
}

const BarButton: React.FC<{ icon: React.ReactNode; label: string; onClick: () => void; badge?: number; disabled?: boolean; pressed?: boolean }> = ({ icon, label, onClick, badge, disabled, pressed }) => (
  <button type="button" className="pb-mx-btn" onClick={onClick} disabled={disabled} aria-pressed={pressed}
    aria-label={badge ? `${label}, ${badge} new` : label}>
    <span className="pb-mx-circle">{icon}</span>
    <span className="pb-mx-label">{label}</span>
    {!!badge && <span className="pb-mx-badge" aria-hidden="true">{badge}</span>}
  </button>
);

const MetroFrame: React.FC<MetroFrameProps> = ({
  children, user, isGuest, notificationsCount, isSynced, darkMode, onToggleDarkMode, onLogout,
  search, searchPages, push, onPushAlert,
}) => {
  const { settings } = useTeamSettings();
  const location = useLocation();
  const navigate = useNavigate();
  const section = location.pathname.split('/')[1] || '';
  const home = section === '';
  const title = home ? `${settings.teamName} hub`.toLowerCase() : (SECTION_NAMES[section] ?? section.replace(/-/g, ' '));

  const stageRef = useRef<HTMLDivElement>(null);
  const setDepth = useCallback((x: number, y: number) => {
    const s = stageRef.current;
    if (!s) return;
    s.style.setProperty('--sx', x.toFixed(1));
    s.style.setProperty('--sy', y.toFixed(1));
  }, []);

  // ---- Leaving: turn the page out, then go ----
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef(0);
  const go = useCallback((to: string, state?: unknown) => {
    const same = to === location.pathname;
    if (same && !state) return;
    if (same || prefersReducedMotion()) { navigate(to, { state }); return; }
    setLeaving(true);
    window.clearTimeout(leaveTimer.current);
    leaveTimer.current = window.setTimeout(() => navigate(to, { state }), 340);
  }, [navigate, location.pathname]);
  useLayoutEffect(() => { setLeaving(false); setDepth(0, 0); }, [location.key, setDepth]);
  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  // ---- The pointer moves the point of view, so the layers behind slide against each other ----
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || prefersReducedMotion() || !window.matchMedia?.('(pointer: fine)').matches) return;
    let tx = 0, ty = 0, x = 0, y = 0, raf = 0;
    const step = () => {
      x += (tx - x) * 0.07; y += (ty - y) * 0.07;
      stage.style.setProperty('--px', x.toFixed(3));
      stage.style.setProperty('--py', y.toFixed(3));
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.002 ? requestAnimationFrame(step) : 0;
    };
    const move = (e: PointerEvent) => {
      tx = (e.clientX / window.innerWidth) * 2 - 1;
      ty = (e.clientY / window.innerHeight) * 2 - 1;
      if (!raf) raf = requestAnimationFrame(step);
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => { window.removeEventListener('pointermove', move); cancelAnimationFrame(raf); };
  }, []);

  // ---- The open page's own app bar commands (kit.tsx useBarActions) ----
  const [actions, setActions] = useState<BarAction[]>([]);
  useLayoutEffect(() => { setActions([]); }, [section]);

  // ---- App bar's "..." menu ----
  const [menu, setMenu] = useState(false);
  const barRef = useRef<HTMLElement>(null);
  useEffect(() => { setMenu(false); }, [location.key]);
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => { if (!barRef.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [menu]);

  // Escape on a page (nothing else open) goes back to Start, like the phone's back key.
  useEffect(() => {
    if (home || isGuest) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || menu) return;
      if (document.querySelector('[role="dialog"]')) return;
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
      go('/');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [home, isGuest, menu, go]);

  
  const pushLabel = push.status === 'subscribed' ? 'device notifications: on'
    : push.status === 'denied' ? 'device notifications: blocked' : 'device notifications: off';

  return (
    <FrameContext.Provider value={{ go, setDepth, setActions }}>
      <div className="pb-mx" data-home={home || undefined}>
        <div className="pb-mx-stage" ref={stageRef}>
          {/* Behind Start's panorama, furthest first. Pages bring their own layers (kit.tsx). */}
          {home && (
            <div className={`pb-mx-depth${leaving ? ' is-out' : ''}`} aria-hidden="true">
              <div className="pb-mx-word">{settings.teamName.toLowerCase()}</div>
              <div className="pb-mx-title">{title}</div>
            </div>
          )}

          <div key={section || 'home'} className={`pb-mx-view${leaving ? ' is-out' : ''}`}>
            {home ? children : (
              <>
                <div className="pb-mx-page pb-page">
                  <h1 className="sr-only">{title}</h1>
                  <div className="pb-mx-content">{children}</div>
                </div>
                <div className="pb-mx-front">
                  {!isGuest && (
                    <button type="button" className="pb-mx-back" onClick={() => go('/')} aria-label="Back to start" title="Back to start (Esc)">
                      <ArrowLeft size={20} strokeWidth={1.6} />
                    </button>
                  )}
                  <span className="pb-mx-kicker">{settings.teamName} hub · team {settings.teamNumber}</span>
                </div>
              </>
            )}
          </div>

          <nav ref={barRef} className={`pb-mx-bar${menu ? ' is-open' : ''}`} aria-label="App bar">
            {menu && (
              <ul className="pb-mx-menu">
                {!isGuest && (
                  <li><button type="button" onClick={() => { setMenu(false); go('/', { pivot: 'settings' }); }}>settings</button></li>
                )}
                {!isGuest && (
                  <li>
                    <button type="button" onClick={push.toggle} disabled={push.busy || push.status === 'denied'}>
                      {push.status === 'subscribed' ? <BellRing size={16} /> : push.status === 'denied' ? <BellOff size={16} /> : <Bell size={16} />}
                      {pushLabel}
                    </button>
                  </li>
                )}
                <li><button type="button" onClick={() => setAppStyle('classic')}>switch to the classic look</button></li>
                <li><button type="button" onClick={onLogout}>sign out{user?.name ? ` · ${user.name}` : ''}</button></li>
              </ul>
            )}
            <div className="pb-mx-icons">
              <span className={`pb-mx-sync${isSynced ? ' is-on' : ''}`} title={isSynced ? 'Synced' : 'Not synced'}>
                {isSynced ? 'synced' : 'offline'}
              </span>
              {actions.map(a => <BarButton key={a.label} {...a} />)}
              {actions.length > 0 && <span className="pb-mx-gap" aria-hidden="true" />}
              {!isGuest && !home && (
                <BarButton icon={<LayoutGrid size={18} strokeWidth={1.6} />} label="start" onClick={() => go('/')} badge={notificationsCount} />
              )}
              {search && !isGuest && <GlobalSearch state={search.state} pages={searchPages} onOpenTask={search.onOpenTask} variant="metro" />}
              {onPushAlert && <BarButton icon={<Siren size={18} strokeWidth={1.6} />} label="alert" onClick={onPushAlert} />}
              {onToggleDarkMode && (
                <BarButton icon={darkMode ? <Sun size={18} strokeWidth={1.6} /> : <Moon size={18} strokeWidth={1.6} />} label={darkMode ? 'light' : 'dark'} onClick={onToggleDarkMode} />
              )}
              <button type="button" className="pb-mx-more" aria-expanded={menu} aria-label="More" onClick={() => setMenu(m => !m)}>
                <MoreHorizontal size={22} />
              </button>
            </div>
          </nav>
        </div>
      </div>
    </FrameContext.Provider>
  );
};

export default MetroFrame;
