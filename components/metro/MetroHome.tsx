import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Bell, BookOpen, CalendarDays, Clock, Crosshair, DollarSign, Kanban, LayoutDashboard, ListChecks,
  ClipboardCheck, Maximize2, Megaphone, Pin, PinOff, Settings, ShieldCheck, SlidersHorizontal, Users,
} from 'lucide-react';
import TeamLogo from '../TeamLogo';
import type { AppState, Announcement, Task } from '../../types';
import { Role, TaskStatus } from '../../types';
import { useTeamSettings } from '../../contexts/TeamSettingsContext';
import { api } from '../../services/api';
import { onLiveBoard } from '../../utils/tasks';
import { presentEntries } from '../../utils/presence';
import { parseLocalDate } from '../../utils/dates';
import { hasAnyRole } from '../../shared/roles';
import { SOCIAL_SUBMIT_ROLES } from '../../shared/social';
import { prefersReducedMotion } from '../../utils/appStyle';
import MetroSettings from './MetroSettings';
import { useMetroFrame } from './MetroFrame';
import { TileBars, TileClock, TileMosaic, TileProgress, TileRing, TileStack } from './tileArt';

/**
 * Metro mode's Home (utils/appStyle.ts): a panorama, as on Windows Phone. One long canvas
 * runs off to the right in sections (start's live tiles, my work, apps, settings), and the
 * next one always peeks in at the edge. It scrolls sideways (swipe, trackpad, the mouse wheel
 * where a section has nothing to scroll down, arrow keys, or a section's name); as it does,
 * MetroFrame's layers behind it slide by less, the further back they are. "apps" lists every
 * page this person can open, in place of Classic's sidebar. The classic Home's feed is the
 * /feed page (the announcements tile opens it).
 *
 * Tiles show charts, people and pictures drawn from the same AppState Home reads; they flip
 * or peek to a second face, tilt toward where they're pressed, and turnstile out round the
 * grid's left edge before navigating. "Customize" resizes and unpins tiles; the layout is a
 * per-browser preference (localStorage `piobyte_metro_tiles`), like the Metro switch itself.
 */
interface MetroHomeProps {
  state: AppState;
  onTaskClick: (task: Task) => void;
  onClearNotification: (id: string) => void;
  onAddAnnouncement: (ann: Announcement) => void;
  onUpdateAnnouncement: (ann: Announcement) => void;
  onDeleteAnnouncement: (annId: string) => void;
  onNotify: (taskId: string, toUserId: string, message: string) => void;
  /** The app's light/dark switch, for the settings pivot. */
  darkMode?: boolean;
  onToggleDarkMode?: () => void;
}

type Size = 's' | 'm' | 'w';
type Face = {
  kicker?: string; big?: string; title?: string; sub?: string;
  /** A centred icon or picture behind the text. */
  icon?: React.ReactNode;
  /** A chart or picture that takes the tile's free middle. */
  art?: React.ReactNode;
  /** Art that covers the whole face (people mosaic). */
  cover?: React.ReactNode;
  tone?: 'alt' | 'dark' | 'warn';
};
interface TileSpec {
  id: string;
  name: string;
  /** Sizes this tile can take; the first is its default. */
  sizes: Size[];
  /** The small (1x1) face: an icon. */
  icon: React.ReactNode;
  to?: string;
  pivot?: Pivot;
  /** How the second face shows: turn over (flip) or slide up (peek). */
  motion?: 'flip' | 'peek';
  count?: number;
  /** Words for a screen reader: what the tile currently says. */
  says?: string;
  faces: (size: Size) => { front: Face; back?: Face };
}

const PIVOTS = ['start', 'my work', 'apps', 'settings'] as const;
type Pivot = (typeof PIVOTS)[number];

const STATUS_ORDER: Record<string, number> = {
  [TaskStatus.Blocked]: 0, [TaskStatus.InProgress]: 1, [TaskStatus.NotStarted]: 2, [TaskStatus.Backlog]: 3,
};
const DAY = 86400000;

// ---- Saved layout (sizes + unpinned tiles), per browser ----
const LAYOUT_KEY = 'piobyte_metro_tiles';
type TileLayout = { sizes: Record<string, Size>; hidden: string[] };
function readLayout(): TileLayout {
  try {
    const v = JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}');
    return { sizes: v && typeof v.sizes === 'object' ? v.sizes : {}, hidden: Array.isArray(v?.hidden) ? v.hidden : [] };
  } catch { return { sizes: {}, hidden: [] }; }
}
function writeLayout(l: TileLayout) {
  try {
    if (!Object.keys(l.sizes).length && !l.hidden.length) localStorage.removeItem(LAYOUT_KEY);
    else localStorage.setItem(LAYOUT_KEY, JSON.stringify(l));
  } catch { /* storage off: keep it for this visit */ }
}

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
  // Who approves what (the same rules the pages and the server use).
  const approvesCerts = hasAnyRole(roles, [Role.Coach, Role.TeamCaptain, Role.Trainer, Role.DepartmentHead]);

  const { go, setDepth } = useMetroFrame();

  // ---- The panorama: sections side by side, scrolled across ----
  const panoRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Partial<Record<Pivot, HTMLElement | null>>>({});
  const [pivot, setPivot] = useState<Pivot>('start');
  const scrollToSection = (p: Pivot, smooth = true) => {
    const pano = panoRef.current, sec = sectionRefs.current[p];
    if (!pano || !sec) return;
    const left = sec.offsetLeft - parseFloat(getComputedStyle(pano).paddingLeft || '0');
    pano.scrollTo({ left, behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' });
  };
  const onPanoScroll = () => {
    const pano = panoRef.current;
    if (!pano) return;
    setDepth(pano.scrollLeft, 0);
    const pad = parseFloat(getComputedStyle(pano).paddingLeft || '0');
    let best: Pivot = 'start', dist = Infinity;
    for (const p of PIVOTS) {
      const sec = sectionRefs.current[p];
      if (!sec) continue;
      const d = Math.abs(sec.offsetLeft - pad - pano.scrollLeft);
      if (d < dist) { dist = d; best = p; }
    }
    if (best !== pivot) setPivot(best);
  };
  // App bar's "settings" (router state) opens straight onto that section.
  const location = useLocation();
  const askedPivot = (location.state as { pivot?: Pivot } | null)?.pivot;
  useEffect(() => {
    if (!askedPivot || !PIVOTS.includes(askedPivot)) return;
    const raf = requestAnimationFrame(() => scrollToSection(askedPivot, false));
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedPivot, location.key]);
  // A vertical wheel moves across where the section under it has nothing to scroll down.
  useEffect(() => {
    const pano = panoRef.current;
    if (!pano) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const sec = (e.target as HTMLElement).closest<HTMLElement>('.pb-m-secbody');
      if (sec && sec.scrollHeight > sec.clientHeight + 2) {
        const atEnd = e.deltaY > 0 ? sec.scrollTop + sec.clientHeight >= sec.scrollHeight - 2 : sec.scrollTop <= 0;
        if (!atEnd) return;
      }
      e.preventDefault();
      pano.scrollLeft += e.deltaY;
    };
    pano.addEventListener('wheel', onWheel, { passive: false });
    return () => pano.removeEventListener('wheel', onWheel);
  }, []);
  const onPanoKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    if ((e.target as HTMLElement).closest('input, textarea, select, [role="radiogroup"], [role="switch"]')) return;
    e.preventDefault();
    const i = PIVOTS.indexOf(pivot) + (e.key === 'ArrowRight' ? 1 : -1);
    if (i >= 0 && i < PIVOTS.length) scrollToSection(PIVOTS[i]);
  };

  // The next event this person can sign up for (the calendar tile's back).
  const [nextEvent, setNextEvent] = useState<any | null>(null);
  useEffect(() => {
    let live = true;
    api.events.myUpcoming().then(list => { if (live) setNextEvent(list?.[0] ?? null); }).catch(() => {});
    return () => { live = false; };
  }, []);

  // The competition the events tile counts down to: one on now, else the soonest ahead.
  const [competition, setCompetition] = useState<{ name: string; location?: string; start: Date; end: Date } | null>(null);
  useEffect(() => {
    let live = true;
    api.scout.getEvents().then(list => {
      if (!live || !Array.isArray(list)) return;
      const d0 = new Date(); d0.setHours(0, 0, 0, 0);
      const upcoming = list
        .filter(e => !e.archived && e.startDate)
        .map(e => {
          const start = parseLocalDate(e.startDate);
          const end = e.endDate ? parseLocalDate(e.endDate) : start;
          return { name: e.name as string, location: e.location as string | undefined, start, end };
        })
        .filter(e => !isNaN(e.start.getTime()) && e.end.getTime() >= d0.getTime())
        .sort((a, b) => a.start.getTime() - b.start.getTime());
      setCompetition(upcoming[0] ?? null);
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  // Queues waiting on this person: cert requests (coach/captain/trainer/dept head), and for
  // coaches unverified fundraising and social posts submitted for approval.
  const [queues, setQueues] = useState<{ certs?: number; funds?: number; social?: number }>({});
  useEffect(() => {
    let live = true;
    const count = (p: Promise<any[]>, key: 'certs' | 'funds' | 'social') =>
      p.then(list => { if (live && Array.isArray(list)) setQueues(q => ({ ...q, [key]: list.length })); }).catch(() => {});
    if (approvesCerts) count(api.certRequests.getAll({ statuses: ['pending'] }), 'certs');
    if (isCoach) {
      count(api.fundraising.list({ status: 'pending' }), 'funds');
      if (canUseSocial) count(api.social.list('queue'), 'social');
    }
    return () => { live = false; };
  }, [approvesCerts, isCoach, canUseSocial]);

  // ---- Numbers and series the tiles draw ----
  const live = useMemo(() => onLiveBoard(state.tasks, state.projects), [state.tasks, state.projects]);
  const usersById = useMemo(() => new Map(state.users.map(u => [u.id, u])), [state.users]);
  const projectsById = useMemo(() => new Map(state.projects.map(p => [p.id, p])), [state.projects]);
  const byStatus = (s: TaskStatus) => live.filter(t => t.status === s);
  const inProgress = byStatus(TaskStatus.InProgress);
  const blocked = byStatus(TaskStatus.Blocked);
  const activeProjects = state.projects.filter(p => !p.archived && p.showInWarRoom !== false);
  const myOpen = useMemo(
    () => live
      .filter(t => user && t.assignees.includes(user.id) && t.status !== TaskStatus.Complete)
      .sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9)),
    [live, user],
  );
  const myUnread = state.notifications
    .filter(n => n.toUserId === user?.id && !n.read)
    .sort((a, b) => b.timestamp - a.timestamp);
  const here = presentEntries(state.timeEntries);
  const hereNames = here.map(e => usersById.get(e.userId)?.name).filter((n): n is string => !!n);
  const amHere = here.some(e => e.userId === user?.id);
  const members = state.users.filter(u => !u.archived && !(u.roles as string[]).includes('Guest'));

  const today0 = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }, []);
  const startOfWeek = today0 - new Date(today0).getDay() * DAY;
  // Effort points finished on each of the last 7 days, oldest first.
  const week = useMemo(() => {
    const pts = Array(7).fill(0);
    for (const t of live) {
      if (t.status !== TaskStatus.Complete || !t.completedAt) continue;
      const back = Math.floor((today0 + DAY - 1 - t.completedAt) / DAY);
      if (back >= 0 && back < 7) pts[6 - back] += t.effort || 0;
    }
    return pts;
  }, [live, today0]);
  const weekLabels = Array.from({ length: 7 }, (_, i) =>
    new Date(today0 - (6 - i) * DAY).toLocaleDateString([], { weekday: 'narrow' }));
  const weeklyEffort = live.reduce((acc, t) =>
    t.status === TaskStatus.Complete && t.completedAt && t.completedAt >= startOfWeek ? acc + (t.effort || 0) : acc, 0);
  const myDoneThisWeek = live.filter(t =>
    user && t.assignees.includes(user.id) && t.status === TaskStatus.Complete && (t.completedAt ?? 0) >= startOfWeek).length;
  const projectRows = activeProjects
    .map(p => {
      const ts = live.filter(t => t.projectId === p.id);
      return { label: p.name, value: ts.length ? ts.filter(t => t.status === TaskStatus.Complete).length / ts.length : 0, n: ts.length };
    })
    .filter(r => r.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, 3);
  const statusParts = [
    { label: 'Done', value: byStatus(TaskStatus.Complete).length, color: 'rgba(255,255,255,1)' },
    { label: 'Doing', value: inProgress.length, color: 'rgba(255,255,255,.7)' },
    { label: 'To do', value: byStatus(TaskStatus.NotStarted).length + byStatus(TaskStatus.Backlog).length, color: 'rgba(255,255,255,.35)' },
    { label: 'Blocked', value: blocked.length, color: '#f0a30a' },
  ];
  const deptParts = settings.departments.map(d => ({
    label: d.name, color: d.color, value: inProgress.filter(t => t.departments.includes(d.name as any)).length,
  }));
  const latest = useMemo(
    () => [...state.announcements]
      .filter(a => a.scope === 'Global' || (a.targetDepartment && user?.departments.includes(a.targetDepartment)))
      .sort((a, b) => b.timestamp - a.timestamp)[0],
    [state.announcements, user],
  );
  const today = new Date();
  const timePending = state.timeEntries.filter(e => e.status === 'pending_check_in' || e.status === 'pending_check_out').length;
  const approvals = [
    ...(isCoach ? [{ id: 'time', label: 'time check-ins', n: timePending, to: '/time' }] : []),
    ...(approvesCerts ? [{ id: 'certs', label: 'certification requests', n: queues.certs ?? 0, to: '/certifications' }] : []),
    ...(isCoach ? [{ id: 'funds', label: 'fundraising to verify', n: queues.funds ?? 0, to: '/fundraising' }] : []),
    ...(isCoach && canUseSocial ? [{ id: 'social', label: 'social posts', n: queues.social ?? 0, to: '/social' }] : []),
  ];
  const approvalTotal = approvals.reduce((a, r) => a + r.n, 0);
  const compDays = competition ? Math.max(0, Math.round((competition.start.getTime() - today0) / DAY)) : null;
  const eventDate = nextEvent?.startDate ? parseLocalDate(nextEvent.startDate) : null;

  const ic = (Icon: React.ComponentType<{ size?: number; strokeWidth?: number }>) => <Icon size={34} strokeWidth={1.4} />;

  const allTiles: TileSpec[] = [
    {
      id: 'boards', name: 'boards', sizes: ['w', 'm', 's'], icon: ic(Kanban), to: '/boards', motion: 'flip',
      says: `${inProgress.length} in progress, ${blocked.length} blocked`,
      faces: size => ({
        front: {
          kicker: 'in progress', big: String(inProgress.length),
          art: <TileStack parts={statusParts} legend={size === 'w'} />,
          sub: size === 'w' ? `${blocked.length} blocked · ${activeProjects.length} projects` : undefined,
        },
        back: blocked[0]
          ? { kicker: `blocked · ${blocked.length}`, title: blocked[0].title, sub: blocked[0].blockedReason || projectsById.get(blocked[0].projectId)?.name, tone: 'warn' }
          : { kicker: 'by department', art: <TileStack parts={deptParts} legend />, tone: 'dark' },
      }),
    },
    {
      id: 'calendar', name: 'calendar', sizes: ['m', 'w', 's'], icon: ic(CalendarDays), to: '/calendar', motion: nextEvent ? 'flip' : undefined,
      says: nextEvent ? `next: ${nextEvent.title}` : undefined,
      faces: size => ({
        front: { big: String(today.getDate()), title: today.toLocaleDateString([], { weekday: 'long' }), sub: today.toLocaleDateString([], { month: 'long' }) },
        back: nextEvent ? {
          kicker: eventDate ? eventDate.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : 'next up',
          title: nextEvent.title,
          sub: [nextEvent.startTime, size === 'w' ? nextEvent.location : null].filter(Boolean).join(' · ') || undefined,
          tone: 'alt',
        } : undefined,
      }),
    },
    {
      id: 'notifications', name: 'notifications', sizes: ['s', 'm'], icon: <Bell size={30} strokeWidth={1.5} className={myUnread.length ? 'pb-m-ring-bell' : ''} />,
      pivot: 'my work', count: myUnread.length, motion: myUnread[0] ? 'peek' : undefined,
      faces: () => ({
        front: { icon: <Bell size={48} strokeWidth={1.2} className={myUnread.length ? 'pb-m-ring-bell' : ''} /> },
        back: myUnread[0] ? { kicker: usersById.get(myUnread[0].fromUserId)?.name || 'team', title: myUnread[0].message } : undefined,
      }),
    },
    {
      id: 'team', name: 'people', sizes: ['m', 'w', 's'], icon: ic(Users), to: '/team',
      says: `${members.length} members`,
      faces: size => ({
        front: { cover: <TileMosaic names={members.map(m => m.name)} cols={size === 'w' ? 6 : 3} rows={3} /> },
      }),
    },
    { id: 'resources', name: 'resources', sizes: ['s', 'm'], icon: ic(BookOpen), to: '/resources', faces: () => ({ front: { icon: <BookOpen size={52} strokeWidth={1.1} /> } }) },
    { id: 'certs', name: 'certifications', sizes: ['s', 'm'], icon: ic(ShieldCheck), to: '/certifications', faces: () => ({ front: { icon: <ShieldCheck size={52} strokeWidth={1.1} /> } }) },
    {
      id: 'feed', name: 'announcements', sizes: ['w', 'm', 's'], icon: ic(Megaphone), to: '/feed', motion: latest ? 'peek' : undefined,
      says: latest?.text,
      faces: () => ({
        front: latest
          ? { kicker: latest.scope === 'Global' ? 'whole team' : (latest.targetDepartment || '').toLowerCase(), title: latest.text, tone: 'alt', icon: <Megaphone size={110} strokeWidth={.8} className="pb-m-watermark" /> }
          : { kicker: 'announcements', title: 'Nothing posted yet', tone: 'alt' },
        back: latest ? {
          kicker: 'posted by', title: usersById.get(latest.authorId)?.name || 'Team',
          sub: `${ago(latest.timestamp)}${latest.comments?.length ? ` · ${latest.comments.length} comment${latest.comments.length === 1 ? '' : 's'}` : ''}`,
          tone: 'alt',
        } : undefined,
      }),
    },
    {
      id: 'war-room', name: 'war room', sizes: ['m', 'w', 's'], icon: ic(LayoutDashboard), to: '/war-room', motion: projectRows.length ? 'flip' : undefined,
      says: `${weeklyEffort} points this week`,
      faces: size => ({
        front: {
          kicker: 'points this week', big: String(weeklyEffort),
          art: <TileBars values={week} labels={size === 'w' ? weekLabels : undefined} />,
        },
        back: projectRows.length ? { kicker: 'projects', art: <TileProgress rows={projectRows.slice(0, size === 'w' ? 3 : 2)} /> } : undefined,
      }),
    },
    {
      id: 'time', name: 'time', sizes: ['m', 'w', 's'], icon: ic(Clock), to: '/time', motion: hereNames.length ? 'flip' : undefined,
      says: `${here.length} here now`,
      faces: size => ({
        front: {
          icon: <TileClock />,
          kicker: amHere ? "you're checked in" : 'not checked in',
          sub: `${here.length} here now`,
        },
        back: hereNames.length ? { cover: <TileMosaic names={hereNames} cols={size === 'w' ? 6 : 3} rows={3} live={false} />, tone: 'alt' } : undefined,
      }),
    },
    {
      id: 'events', name: 'events', sizes: ['w', 'm', 's'], icon: ic(Crosshair), to: '/scout', motion: competition ? 'flip' : undefined,
      says: competition ? `${competition.name}, ${compDays! > 0 ? `in ${compDays} day${compDays === 1 ? '' : 's'}` : 'on now'}` : undefined,
      faces: size => {
        const logo: Face = {
          icon: <TeamLogo className="pb-m-logo" />,
          kicker: `team ${settings.teamNumber}`, title: size === 'w' ? 'scouting, pits & competitions' : undefined, tone: 'dark',
        };
        if (!competition) return { front: logo };
        const days = compDays!;
        return {
          // A countdown to the next competition; "on now" while it runs.
          front: {
            kicker: days > 0 ? 'next competition' : 'on now',
            big: days > 0 ? String(days) : undefined,
            title: days > 0 ? (days === 1 ? 'day to go' : 'days to go') : competition.name,
            sub: [
              days > 0 ? competition.name : competition.location,
              size === 'w' && days > 0 ? competition.start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : null,
            ].filter(Boolean).join(' · ') || undefined,
            tone: 'dark',
          },
          back: logo,
        };
      },
    },
    {
      id: 'my-work', name: 'my work', sizes: ['m', 'w', 's'], icon: ic(ListChecks), pivot: 'my work', motion: myOpen[0] ? 'flip' : undefined,
      says: `${myOpen.length} tasks on you`,
      faces: size => ({
        front: {
          art: (
            <TileRing value={myDoneThisWeek + myOpen.length ? myDoneThisWeek / (myDoneThisWeek + myOpen.length) : 0}>
              <b>{myOpen.length}</b><span>open</span>
            </TileRing>
          ),
          sub: size === 'w' ? `${myDoneThisWeek} done this week` : undefined,
          tone: 'alt',
        },
        back: myOpen[0] ? { kicker: myOpen[0].status.toLowerCase(), title: myOpen[0].title, sub: dueLabel(myOpen[0]) ?? undefined, tone: myOpen[0].status === TaskStatus.Blocked ? 'warn' : 'alt' } : undefined,
      }),
    },
    ...(approvals.length ? [{
      id: 'approvals', name: 'approvals', sizes: ['m', 'w', 's'] as Size[], icon: ic(ClipboardCheck), pivot: 'my work' as Pivot,
      count: approvalTotal, says: `${approvalTotal} waiting for you to approve`,
      faces: (size: Size) => ({
        front: {
          kicker: approvalTotal ? 'waiting on you' : 'approvals',
          big: String(approvalTotal),
          title: approvalTotal ? undefined : 'all caught up',
          art: approvalTotal ? (
            <div className="pb-m-qlist">
              {approvals.filter(r => r.n > 0 || size === 'w').slice(0, size === 'w' ? 4 : 3).map(r => (
                <span key={r.id} className={r.n ? '' : 'is-zero'}><b>{r.n}</b>{r.label}</span>
              ))}
            </div>
          ) : undefined,
          tone: approvalTotal ? 'warn' : undefined,
        } as Face,
      }),
    }] : []),
    {
      id: 'settings', name: 'settings', sizes: ['s', 'm'] as Size[], icon: ic(SlidersHorizontal), pivot: 'settings' as Pivot,
      faces: () => ({ front: { icon: <SlidersHorizontal size={52} strokeWidth={1.1} />, tone: 'dark' } as Face }),
    },
    ...(canUseSocial ? [{ id: 'social', name: 'social', sizes: ['s', 'm'] as Size[], icon: ic(Megaphone), to: '/social', faces: () => ({ front: { icon: <Megaphone size={52} strokeWidth={1.1} /> } }) }] : []),
    ...(isCoach ? [{ id: 'fundraising', name: 'fundraising', sizes: ['s', 'm'] as Size[], icon: ic(DollarSign), to: '/fundraising', faces: () => ({ front: { icon: <DollarSign size={52} strokeWidth={1.1} /> } }) }] : []),
    ...(isCoachOrCaptain ? [{ id: 'control', name: 'control panel', sizes: ['s', 'm'] as Size[], icon: ic(Settings), to: '/control-panel', faces: () => ({ front: { icon: <Settings size={52} strokeWidth={1.1} className="pb-m-spin" /> } }) }] : []),
  ];

  // ---- Customize: sizes and unpinned tiles ----
  const [layout, setLayout] = useState<TileLayout>(readLayout);
  const [editing, setEditing] = useState(false);
  const updateLayout = (f: (l: TileLayout) => TileLayout) => setLayout(l => { const n = f(l); writeLayout(n); return n; });
  const sizeOf = (t: TileSpec): Size => (t.sizes.includes(layout.sizes[t.id]) ? layout.sizes[t.id] : t.sizes[0]);
  const cycleSize = (t: TileSpec) => updateLayout(l => {
    const next = t.sizes[(t.sizes.indexOf(sizeOf(t)) + 1) % t.sizes.length];
    const sizes = { ...l.sizes };
    if (next === t.sizes[0]) delete sizes[t.id]; else sizes[t.id] = next;
    return { ...l, sizes };
  });
  const unpin = (id: string) => updateLayout(l => ({ ...l, hidden: [...l.hidden.filter(h => h !== id), id] }));
  const pin = (id: string) => updateLayout(l => ({ ...l, hidden: l.hidden.filter(h => h !== id) }));
  const tiles = allTiles.filter(t => !layout.hidden.includes(t.id));
  const unpinned = allTiles.filter(t => layout.hidden.includes(t.id));

  // Small tiles travel in fours, as one medium-sized cell.
  type Cell = { kind: 'tile'; tile: TileSpec } | { kind: 'quad'; tiles: TileSpec[] };
  const cells: Cell[] = [];
  let pending: TileSpec[] = [];
  for (const t of tiles) {
    if (sizeOf(t) !== 's') { cells.push({ kind: 'tile', tile: t }); continue; }
    pending.push(t);
    if (pending.length === 4) { cells.push({ kind: 'quad', tiles: pending }); pending = []; }
  }
  if (pending.length) cells.push({ kind: 'quad', tiles: pending });

  // ---- Live tiles: every few seconds one tile with a second face turns or peeks ----
  const moving = tiles.filter(t => t.motion && sizeOf(t) !== 's').map(t => t.id).join(',');
  const [flipped, setFlipped] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (pivot !== 'start' || editing || prefersReducedMotion()) return;
    const ids = moving.split(',').filter(Boolean);
    if (!ids.length) return;
    let i = 0;
    const timer = window.setInterval(() => {
      const id = ids[(i++ * 7 + 3) % ids.length];
      setFlipped(f => ({ ...f, [id]: !f[id] }));
    }, 2400);
    return () => window.clearInterval(timer);
  }, [pivot, editing, moving]);

  // ---- Press: the tile tilts toward the finger ----
  const tilt = (e: React.PointerEvent<HTMLElement>) => {
    if (prefersReducedMotion() || editing) return;
    const el = e.currentTarget.parentElement as HTMLElement;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty('--tx', `${(-y * 14).toFixed(1)}deg`);
    el.style.setProperty('--ty', `${(x * 14).toFixed(1)}deg`);
    el.classList.add('is-pressed');
  };
  const untilt = (e: React.PointerEvent<HTMLElement>) => e.currentTarget.parentElement?.classList.remove('is-pressed');

  // ---- Turnstile out, then go ----
  const gridRef = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  const open = (t: TileSpec) => {
    if (editing) { cycleSize(t); return; }
    if (t.pivot) { scrollToSection(t.pivot); return; }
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

  const renderFace = (f: Face, which: 'front' | 'back', motion?: 'flip' | 'peek') => (
    <div className={`pb-m-side${which === 'back' ? (motion === 'peek' ? ' pb-m-under' : ' pb-m-back') : ''}${f.tone ? ` is-${f.tone}` : ''}${f.art ? ' has-art' : ''}`}>
      {f.cover && <div className="pb-m-cover">{f.cover}</div>}
      {f.icon && <div className="pb-m-icon">{f.icon}</div>}
      {f.kicker && <div className="pb-m-kicker">{f.kicker}</div>}
      {f.big && <div className="pb-m-big">{f.big}</div>}
      {f.art && <div className="pb-m-art">{f.art}</div>}
      {f.title && <div className="pb-m-title">{f.title}</div>}
      {f.sub && <div className="pb-m-sub">{f.sub}</div>}
    </div>
  );
  let order = 0;
  const renderTile = (t: TileSpec) => {
    const size = sizeOf(t);
    const delay = (order++) * 35;
    const { front, back } = size === 's' ? { front: { icon: t.icon } as Face, back: undefined } : t.faces(size);
    const motion = back ? t.motion ?? 'flip' : undefined;
    const turned = !!(back && flipped[t.id]);
    // The face showing is amber: its name and count go black to stay readable.
    const onLight = (turned ? back : front)?.tone === 'warn';
    const label = editing
      ? `${t.name}: ${size === 's' ? 'small' : size === 'm' ? 'medium' : 'wide'}. Press to resize.`
      : [t.name, t.count ? `${t.count} new` : '', t.says].filter(Boolean).join(', ');
    return (
      <div
        key={t.id}
        data-tile={t.id}
        className={`pb-m-tile is-${size}${leaving ? ' is-out' : ''}${editing ? ' is-editing' : ''}${onLight ? ' is-onlight' : ''}${(turned ? back : front)?.cover ? ' has-cover' : ''}`}
        style={{ '--delay': `${delay}ms` } as React.CSSProperties}
      >
        <button
          type="button"
          className="pb-m-hit"
          aria-label={label}
          onClick={() => open(t)}
          onPointerDown={tilt}
          onPointerUp={untilt}
          onPointerLeave={untilt}
          onPointerCancel={untilt}
        >
          <div className={`pb-m-card${motion === 'peek' ? ' is-peek' : ''}${turned ? ' is-turned' : ''}`}>
            {renderFace(front, 'front')}
            {back && renderFace(back, 'back', motion)}
          </div>
          {size !== 's' && <span className="pb-m-name" aria-hidden="true">{t.name}</span>}
          {!!t.count && <span className="pb-m-count" aria-hidden="true">{t.count}</span>}
        </button>
        {editing && (
          <>
            <button type="button" className="pb-m-edit is-unpin" aria-label={`Unpin ${t.name}`} title="Unpin" onClick={() => unpin(t.id)}>
              <PinOff size={14} />
            </button>
            {t.sizes.length > 1 && (
              <button type="button" className="pb-m-edit is-resize" aria-label={`Resize ${t.name}`} title="Resize" onClick={() => cycleSize(t)}>
                <Maximize2 size={14} />
              </button>
            )}
          </>
        )}
      </div>
    );
  };

  // Every page this person can open, A to Z: Metro's stand-in for Classic's sidebar.
  const apps = [
    { name: 'boards', to: '/boards', icon: Kanban },
    { name: 'calendar', to: '/calendar', icon: CalendarDays },
    { name: 'certifications', to: '/certifications', icon: ShieldCheck },
    ...(isCoachOrCaptain ? [{ name: 'control panel', to: '/control-panel', icon: Settings }] : []),
    { name: 'events', to: '/scout', icon: Crosshair },
    { name: 'feed', to: '/feed', icon: Megaphone },
    ...(isCoach ? [{ name: 'fundraising', to: '/fundraising', icon: DollarSign }] : []),
    { name: 'people', to: '/team', icon: Users },
    { name: 'resources', to: '/resources', icon: BookOpen },
    ...(canUseSocial ? [{ name: 'social', to: '/social', icon: Megaphone }] : []),
    { name: 'time', to: '/time', icon: Clock },
    { name: 'war room', to: '/war-room', icon: LayoutDashboard },
  ];

  const sectionId = (p: Pivot) => `pb-m-sec-${PIVOTS.indexOf(p)}`;
  const section = (p: Pivot, content: React.ReactNode) => (
    <section
      key={p}
      ref={el => { sectionRefs.current[p] = el; }}
      className={`pb-m-sec is-${p.replace(' ', '-')}${p === pivot ? ' is-current' : ''}`}
      aria-labelledby={sectionId(p)}
    >
      <h2 className="pb-m-sechead" id={sectionId(p)}>
        <button type="button" onClick={() => scrollToSection(p)} tabIndex={p === pivot ? -1 : 0}>{p}</button>
      </h2>
      <div className="pb-m-secbody">{content}</div>
    </section>
  );

  return (
    <div className="pb-m-hub">
      <div className="pb-m-brand">
        {user?.name ? `${user.name.toLowerCase()} · ` : ''}team {settings.teamNumber}
      </div>
      <div className="pb-m-pano" ref={panoRef} onScroll={onPanoScroll} onKeyDown={onPanoKey}>
        {section('start', (
          <>
          <div className="pb-m-tiles" ref={gridRef}>
            {cells.map((c, i) => c.kind === 'tile'
              ? renderTile(c.tile)
              : <div key={`q${i}`} className="pb-m-quad">{c.tiles.map(renderTile)}</div>)}
          </div>
          <div className="pb-m-tools">
            <button type="button" className="pb-m-button" onClick={() => setEditing(e => !e)} aria-pressed={editing}>
              {editing ? 'done' : 'customize'}
            </button>
            {editing && <span className="pb-m-hint">Press a tile to resize it, or unpin it.</span>}
            {editing && (layout.hidden.length > 0 || Object.keys(layout.sizes).length > 0) && (
              <button type="button" className="pb-m-link" onClick={() => updateLayout(() => ({ sizes: {}, hidden: [] }))}>reset layout</button>
            )}
          </div>
          {editing && unpinned.length > 0 && (
            <div className="pb-m-unpinned">
              <h2 className="pb-m-h2">unpinned</h2>
              <div className="pb-m-pinlist">
                {unpinned.map(t => (
                  <button key={t.id} type="button" className="pb-m-pinback" onClick={() => pin(t.id)} aria-label={`Pin ${t.name} to start`}>
                    <span className="pb-m-chip is-lit">{t.icon}</span>
                    <span>{t.name}</span>
                    <Pin size={14} />
                  </button>
                ))}
              </div>
            </div>
          )}
          </>
        ))}
        {section('my work', (
          <>
          {approvals.length > 0 && (
            <>
              <h2 className="pb-m-h2" style={{ marginTop: 0 }}>to approve</h2>
              <ul className="pb-m-list">
                {approvals.map(r => (
                  <li key={r.id}>
                    <button type="button" className="pb-m-row" onClick={() => go(r.to)}>
                      <span className={`pb-m-chip${r.n ? ' is-warn' : ''}`}>{r.n}</span>
                      <span className="pb-m-rowtext">
                        <span className="pb-m-rowtitle">{r.label}</span>
                        <span className="pb-m-rowsub">{r.n ? 'open to review' : 'nothing waiting'}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {myUnread.length > 0 && (
            <>
              <h2 className="pb-m-h2" style={approvals.length ? undefined : { marginTop: 0 }}>new for you</h2>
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
          <h2 className="pb-m-h2" style={myUnread.length || approvals.length ? undefined : { marginTop: 0 }}>on you</h2>
          {myOpen.length === 0
            ? <p className="pb-m-empty">Nothing assigned to you right now.</p>
            : (
              <ul className="pb-m-list">
                {myOpen.map(t => {
                  const done = t.successCriteria?.length ? t.successCriteria.filter(c => c.completed).length / t.successCriteria.length : null;
                  return (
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
                          {done !== null && (
                            <span className="pb-m-rowbar" title={`${Math.round(done * 100)}% of success criteria met`}><b style={{ width: `${done * 100}%` }} /></span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        ))}
        {section('apps', (
          <ul className="pb-m-list pb-m-apps">
            {apps.map(a => (
              <li key={a.to}>
                <button type="button" className="pb-m-row" onClick={() => go(a.to)}>
                  <span className="pb-m-chip is-lit"><a.icon size={24} strokeWidth={1.5} /></span>
                  <span className="pb-m-rowtext"><span className="pb-m-apptitle">{a.name}</span></span>
                </button>
              </li>
            ))}
          </ul>
        ))}
        {section('settings', (
          <MetroSettings
            darkMode={props.darkMode}
            onToggleDarkMode={props.onToggleDarkMode}
            tilesCustomized={layout.hidden.length > 0 || Object.keys(layout.sizes).length > 0}
            onResetTiles={() => updateLayout(() => ({ sizes: {}, hidden: [] }))}
          />
        ))}
      </div>
    </div>
  );
};

export default MetroHome;
