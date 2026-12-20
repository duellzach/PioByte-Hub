import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell, BookOpen, Clock, Crosshair, DollarSign, LayoutDashboard,
  Megaphone, Settings, ShieldCheck, Users,
} from 'lucide-react';
import Home from '../Home';
import type { AppState, Announcement, Task } from '../../types';
import { Role, TaskStatus } from '../../types';
import { useTeamSettings } from '../../contexts/TeamSettingsContext';
import { onLiveBoard } from '../../utils/tasks';
import { presentEntries } from '../../utils/presence';
import { parseLocalDate } from '../../utils/dates';
import { hasAnyRole } from '../../shared/roles';
import { SOCIAL_SUBMIT_ROLES } from '../../shared/social';
import { prefersReducedMotion } from '../../utils/appStyle';

/**
 * Metro mode's Home (utils/appStyle.ts): a Start screen of live tiles that flip in 3D and
 * turnstile out round the grid's left edge before navigating, with three pivots — start,
 * my work, and feed (the classic Home, re-skinned, so nothing Home does is lost).
 * Reads the same AppState as Home; everything is derived on the client.
 */
interface MetroHomeProps {
  state: AppState;
  onTaskClick: (task: Task) => void;
  onClearNotification: (id: string) => void;
  onAddAnnouncement: (ann: Announcement) => void;
  onUpdateAnnouncement: (ann: Announcement) => void;
  onDeleteAnnouncement: (annId: string) => void;
  onNotify: (taskId: string, toUserId: string, message: string) => void;
}

type Size = 's' | 'm' | 'w';
type Face = { kicker?: string; big?: string; title?: string; sub?: string; icon?: React.ReactNode; tone?: 'alt' | 'dark' | 'warn' };
interface TileSpec {
  id: string;
  name: string;
  size: Size;
  /** A route to open, or a pivot of this screen to switch to. */
  to?: string;
  pivot?: Pivot;
  front: Face;
  back?: Face;
  count?: number;
}

const PIVOTS = ['start', 'my work', 'feed'] as const;
type Pivot = (typeof PIVOTS)[number];

const STATUS_ORDER: Record<string, number> = {
  [TaskStatus.Blocked]: 0, [TaskStatus.InProgress]: 1, [TaskStatus.NotStarted]: 2, [TaskStatus.Backlog]: 3,
};

function ago(ts: number): string {
  const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (m < 60) return m <= 1 ? 'just now' : `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

function dueLabel(task: Task): string | null {
  if (!task.dueDate) return null;
  const d = parseLocalDate(task.dueDate);
  if (isNaN(d.getTime())) return null;
  return `due ${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

const MetroHome: React.FC<MetroHomeProps> = (props) => {
  const { state, onTaskClick } = props;
  const { settings } = useTeamSettings();
  const navigate = useNavigate();
  const user = state.currentUser;
  const roles = (user?.roles as string[]) || [];
  const isCoach = roles.includes(Role.Coach);
  const isCoachOrCaptain = isCoach || roles.includes(Role.TeamCaptain);
  const canUseSocial = hasAnyRole(roles, SOCIAL_SUBMIT_ROLES);

  const [pivot, setPivot] = useState<Pivot>('start');
  const [dx, setDx] = useState(110);
  const pivotIndex = PIVOTS.indexOf(pivot);
  const choosePivot = (p: Pivot) => {
    if (p === pivot) return;
    setDx(PIVOTS.indexOf(p) > pivotIndex ? 110 : -110);
    setPivot(p);
  };

  // ---- Numbers the tiles show ----
  const live = useMemo(() => onLiveBoard(state.tasks, state.projects), [state.tasks, state.projects]);
  const usersById = useMemo(() => new Map(state.users.map(u => [u.id, u])), [state.users]);
  const projectsById = useMemo(() => new Map(state.projects.map(p => [p.id, p])), [state.projects]);
  const inProgress = live.filter(t => t.status === TaskStatus.InProgress);
  const blocked = live.filter(t => t.status === TaskStatus.Blocked);
  const activeProjects = state.projects.filter(p => !p.archived && p.showInWarRoom !== false);
  const myTasks = useMemo(
    () => live
      .filter(t => user && t.assignees.includes(user.id) && t.status !== TaskStatus.Complete)
      .sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9)),
    [live, user],
  );
  const myUnread = state.notifications
    .filter(n => n.toUserId === user?.id && !n.read)
    .sort((a, b) => b.timestamp - a.timestamp);
  const here = presentEntries(state.timeEntries);
  const amHere = here.some(e => e.userId === user?.id);
  const startOfWeek = useMemo(() => {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - d.getDay()); return d.getTime();
  }, []);
  const weeklyEffort = live.reduce((acc, t) =>
    t.status === TaskStatus.Complete && t.completedAt && t.completedAt >= startOfWeek ? acc + (t.effort || 0) : acc, 0);
  const latest = useMemo(
    () => [...state.announcements]
      .filter(a => a.scope === 'Global' || (a.targetDepartment && user?.departments.includes(a.targetDepartment)))
      .sort((a, b) => b.timestamp - a.timestamp)[0],
    [state.announcements, user],
  );
  const members = state.users.filter(u => !u.archived);
  const today = new Date();

  const tiles: TileSpec[] = [
    {
      id: 'boards', name: 'boards', size: 'w', to: '/boards',
      front: { kicker: 'in progress', big: String(inProgress.length), sub: `${blocked.length} blocked · ${activeProjects.length} projects` },
      back: blocked[0]
        ? { kicker: 'blocked', title: blocked[0].title, sub: blocked[0].blockedReason || projectsById.get(blocked[0].projectId)?.name, tone: 'warn' }
        : inProgress[0] ? { kicker: 'now building', title: inProgress[0].title, sub: projectsById.get(inProgress[0].projectId)?.name } : undefined,
    },
    {
      id: 'calendar', name: 'calendar', size: 'm', to: '/calendar',
      front: { big: String(today.getDate()), title: today.toLocaleDateString([], { weekday: 'long' }), sub: today.toLocaleDateString([], { month: 'long' }) },
    },
    { id: 'notifications', name: 'notifications', size: 's', pivot: 'my work', front: { icon: <Bell size={30} strokeWidth={1.5} /> }, count: myUnread.length },
    { id: 'team', name: 'team', size: 's', to: '/team', front: { icon: <Users size={30} strokeWidth={1.5} /> } },
    { id: 'resources', name: 'resources', size: 's', to: '/resources', front: { icon: <BookOpen size={30} strokeWidth={1.5} /> } },
    { id: 'certs', name: 'certifications', size: 's', to: '/certifications', front: { icon: <ShieldCheck size={30} strokeWidth={1.5} /> } },
    {
      id: 'feed', name: 'announcements', size: 'w', pivot: 'feed',
      front: latest
        ? { kicker: latest.scope === 'Global' ? 'team' : (latest.targetDepartment || '').toLowerCase(), title: latest.text, tone: 'alt' }
        : { kicker: 'announcements', title: 'Nothing posted yet', tone: 'alt' },
      back: latest ? { title: usersById.get(latest.authorId)?.name || 'Team', sub: ago(latest.timestamp), tone: 'alt' } : undefined,
    },
    {
      id: 'war-room', name: 'war room', size: 'm', to: '/war-room',
      front: { big: String(weeklyEffort), title: 'points this week' },
      back: { icon: <LayoutDashboard size={44} strokeWidth={1.25} />, sub: `${activeProjects.length} projects on the board` },
    },
    {
      id: 'time', name: 'time', size: 'm', to: '/time',
      front: { big: String(here.length), title: here.length === 1 ? 'person here now' : 'people here now' },
      back: { icon: <Clock size={44} strokeWidth={1.25} />, sub: amHere ? "you're checked in" : 'tap to check in' },
    },
    {
      id: 'events', name: 'events', size: 'w', to: '/scout',
      front: { icon: <Crosshair size={56} strokeWidth={1.1} />, tone: 'dark' },
      back: { kicker: `team ${settings.teamNumber}`, title: 'scouting, pits & competitions', tone: 'dark' },
    },
    {
      id: 'my-work', name: 'my work', size: 'm', pivot: 'my work',
      front: { big: String(myTasks.length), title: myTasks.length === 1 ? 'task on you' : 'tasks on you', tone: 'alt' },
      back: myTasks[0] ? { kicker: myTasks[0].status.toLowerCase(), title: myTasks[0].title, tone: 'alt' } : undefined,
    },
    ...(canUseSocial ? [{ id: 'social', name: 'social', size: 's' as Size, to: '/social', front: { icon: <Megaphone size={30} strokeWidth={1.5} /> } }] : []),
    ...(isCoach ? [{ id: 'fundraising', name: 'fundraising', size: 's' as Size, to: '/fundraising', front: { icon: <DollarSign size={30} strokeWidth={1.5} /> } }] : []),
    ...(isCoachOrCaptain ? [{ id: 'control', name: 'control panel', size: 's' as Size, to: '/control-panel', front: { icon: <Settings size={30} strokeWidth={1.5} /> } }] : []),
  ];

  // Small tiles travel in fours, as one medium-sized cell.
  type Cell = { kind: 'tile'; tile: TileSpec } | { kind: 'quad'; tiles: TileSpec[] };
  const cells: Cell[] = [];
  let pending: TileSpec[] = [];
  for (const t of tiles) {
    if (t.size !== 's') { cells.push({ kind: 'tile', tile: t }); continue; }
    pending.push(t);
    if (pending.length === 4) { cells.push({ kind: 'quad', tiles: pending }); pending = []; }
  }
  if (pending.length) cells.push({ kind: 'quad', tiles: pending });

  // ---- Live tiles: every few seconds one tile with a back flips over ----
  const flippable = tiles.filter(t => t.back).map(t => t.id).join(',');
  const [flipped, setFlipped] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (pivot !== 'start' || prefersReducedMotion()) return;
    const ids = flippable.split(',').filter(Boolean);
    if (!ids.length) return;
    let i = 0;
    const timer = window.setInterval(() => {
      const id = ids[(i++ * 7 + 3) % ids.length];
      setFlipped(f => ({ ...f, [id]: !f[id] }));
    }, 2600);
    return () => window.clearInterval(timer);
  }, [pivot, flippable]);

  // ---- Turnstile out, then go ----
  const gridRef = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  const open = (t: TileSpec) => {
    if (t.pivot) { choosePivot(t.pivot); return; }
    if (!t.to || leaving) return;
    const grid = gridRef.current;
    if (!grid || prefersReducedMotion()) { navigate(t.to); return; }
    const left = grid.getBoundingClientRect().left;
    grid.querySelectorAll<HTMLElement>('.pb-m-tile').forEach(el => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--hinge', `${left - r.left}px`);
      // Tiles further right and lower leave a beat later; the one tapped goes last.
      const delay = el.dataset.tile === t.id ? 160 : Math.round((r.left - left) / 8 + (r.top % 400) / 10);
      el.style.setProperty('--delay', `${Math.min(delay, 140)}ms`);
    });
    setLeaving(true);
    window.setTimeout(() => navigate(t.to!), 420);
  };

  // ---- Pivot headers slide so the chosen one sits at the left ----
  const pivotRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const first = pivotRefs.current[0];
    const el = pivotRefs.current[pivotIndex];
    if (first && el) setShift(el.offsetLeft - first.offsetLeft);
  }, [pivotIndex]);
  const onPivotKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = PIVOTS[(pivotIndex + (e.key === 'ArrowRight' ? 1 : PIVOTS.length - 1)) % PIVOTS.length];
    choosePivot(next);
    pivotRefs.current[PIVOTS.indexOf(next)]?.focus();
  };

  const renderFace = (f: Face, back = false) => (
    <div className={`pb-m-side${back ? ' pb-m-back' : ''}${f.tone ? ` is-${f.tone}` : ''}`}>
      {f.icon && <div className="pb-m-icon">{f.icon}</div>}
      {f.kicker && <div className="pb-m-kicker">{f.kicker}</div>}
      {f.big && <div className="pb-m-big">{f.big}</div>}
      {f.title && <div className="pb-m-title">{f.title}</div>}
      {f.sub && <div className="pb-m-sub">{f.sub}</div>}
    </div>
  );
  let order = 0;
  const renderTile = (t: TileSpec) => {
    const delay = (order++) * 35;
    const label = [t.name, t.count ? `${t.count} new` : '', t.front.big && t.front.title ? `${t.front.big} ${t.front.title}` : ''].filter(Boolean).join(', ');
    return (
      <button
        key={t.id}
        type="button"
        data-tile={t.id}
        aria-label={label}
        className={`pb-m-tile is-${t.size}${leaving ? ' is-out' : ''}`}
        style={{ '--delay': `${delay}ms` } as React.CSSProperties}
        onClick={() => open(t)}
      >
        <div className="pb-m-card" style={{ transform: flipped[t.id] ? 'rotateX(180deg)' : undefined }}>
          {renderFace(t.front)}
          {t.back && renderFace(t.back, true)}
        </div>
        <span className="pb-m-name" aria-hidden="true">{t.name}</span>
        {!!t.count && <span className="pb-m-count" aria-hidden="true">{t.count}</span>}
      </button>
    );
  };

  return (
    <div className="pb-m-hub">
      <div className="pb-m-bgword" aria-hidden="true" style={{ transform: `translateX(${-pivotIndex * 18}vw)` }}>
        {settings.teamName.toLowerCase()}
      </div>
      <div className="pb-m-brand" style={{ transform: `translateX(${-pivotIndex * 12}px)` }}>
        {settings.teamName} hub · team {settings.teamNumber}
      </div>
      <div className="pb-m-pivots" role="tablist" aria-label="Home" onKeyDown={onPivotKey} style={{ transform: `translateX(${-shift}px)` }}>
        {PIVOTS.map((p, i) => (
          <button
            key={p}
            ref={el => { pivotRefs.current[i] = el; }}
            role="tab"
            id={`pb-m-tab-${i}`}
            aria-selected={p === pivot}
            aria-controls="pb-m-panel"
            tabIndex={p === pivot ? 0 : -1}
            onClick={() => choosePivot(p)}
          >
            {p}
          </button>
        ))}
      </div>

      <div id="pb-m-panel" role="tabpanel" aria-labelledby={`pb-m-tab-${pivotIndex}`} className="pb-m-panel">
        <div key={pivot} className="pb-m-st" style={{ '--dx': `${dx}px` } as React.CSSProperties}>
          {pivot === 'start' && (
            <div className="pb-m-tiles" ref={gridRef}>
              {cells.map((c, i) => c.kind === 'tile'
                ? renderTile(c.tile)
                : <div key={`q${i}`} className="pb-m-quad">{c.tiles.map(renderTile)}</div>)}
            </div>
          )}

          {pivot === 'my work' && (
            <>
              {myUnread.length > 0 && (
                <>
                  <h2 className="pb-m-h2" style={{ marginTop: 0 }}>new for you</h2>
                  <ul className="pb-m-list">
                    {myUnread.slice(0, 5).map(n => {
                      const task = state.tasks.find(t => t.id === n.taskId);
                      return (
                        <li key={n.id}>
                          <button type="button" className="pb-m-row" onClick={() => { if (task) onTaskClick(task); props.onClearNotification(n.id); }}>
                            <span className="pb-m-chip is-lit"><Bell size={24} strokeWidth={1.5} /></span>
                            <span className="pb-m-rowtext">
                              <span className="pb-m-rowtitle">{n.message}</span>
                              <span className="pb-m-rowsub">{usersById.get(n.fromUserId)?.name || 'Team'} · {ago(n.timestamp)}</span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
              <h2 className="pb-m-h2" style={myUnread.length ? undefined : { marginTop: 0 }}>on you</h2>
              {myTasks.length === 0
                ? <p className="pb-m-empty">Nothing assigned to you right now.</p>
                : (
                  <ul className="pb-m-list">
                    {myTasks.map(t => (
                      <li key={t.id}>
                        <button type="button" className="pb-m-row" onClick={() => onTaskClick(t)}>
                          <span className={`pb-m-chip${t.status === TaskStatus.Blocked ? ' is-warn' : t.status === TaskStatus.InProgress ? ' is-lit' : ''}`} title="Effort points">
                            {t.effort ?? '–'}
                          </span>
                          <span className="pb-m-rowtext">
                            <span className="pb-m-rowtitle">{t.title}</span>
                            <span className="pb-m-rowsub">
                              {[projectsById.get(t.projectId)?.name, t.status.toLowerCase(), dueLabel(t)].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
            </>
          )}

          {pivot === 'feed' && (
            <div className="pb-m-feed">
              <Home {...props} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default MetroHome;
