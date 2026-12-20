import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search, X, CheckSquare, Kanban, User as UserIcon, ShieldCheck, CalendarDays, BookOpen, CornerDownLeft, LayoutGrid,
} from 'lucide-react';
import Modal from './ui/Modal';
import { api } from '../services/api';
import type { AppState, Task } from '../types';
import { onLiveBoard } from '../utils/tasks';

/**
 * Search everything from one box: header button or Ctrl/⌘-K.
 * Tasks, boards and people come from what the app already has loaded;
 * certifications, calendar events and resources are fetched the first time
 * search opens (and refreshed each time it opens again).
 */

export interface SearchPage { label: string; path: string; keywords?: string }

interface Props {
  state: AppState;
  pages: SearchPage[];
  onOpenTask: (task: Task) => void;
  /** Metro's app bar draws the button as a round icon with a word under it. */
  variant?: 'metro';
}

type Kind = 'page' | 'task' | 'board' | 'person' | 'cert' | 'event' | 'resource';
interface Result { id: string; kind: Kind; title: string; detail?: string; run: () => void; score: number }

const KIND_META: Record<Kind, { label: string; icon: React.ReactNode }> = {
  page: { label: 'Pages', icon: <LayoutGrid size={15} /> },
  task: { label: 'Tasks', icon: <CheckSquare size={15} /> },
  board: { label: 'Boards', icon: <Kanban size={15} /> },
  person: { label: 'People', icon: <UserIcon size={15} /> },
  cert: { label: 'Certifications', icon: <ShieldCheck size={15} /> },
  event: { label: 'Calendar', icon: <CalendarDays size={15} /> },
  resource: { label: 'Resources', icon: <BookOpen size={15} /> },
};
const ORDER: Kind[] = ['page', 'task', 'board', 'person', 'cert', 'event', 'resource'];
const PER_KIND = 6;

/** 0 = no match; higher = better. Every word of the query must appear somewhere. */
function score(query: string, title: string, extra = ''): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = title.toLowerCase();
  const hay = `${t} ${extra.toLowerCase()}`;
  const words = q.split(/\s+/);
  if (!words.every(w => hay.includes(w))) return 0;
  if (t === q) return 100;
  if (t.startsWith(q)) return 80;
  if (t.split(/[\s\-_/:]+/).some(w => w.startsWith(words[0]))) return 60;
  if (t.includes(q)) return 50;
  return 20;
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const GlobalSearch: React.FC<Props> = ({ state, pages, onOpenTask, variant }) => {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<{ certs: any[]; events: any[]; resources: any[] }>({ certs: [], events: [], resources: [] });
  const [remoteLoading, setRemoteLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Ctrl/⌘-K anywhere opens search (and closes it again).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(o => !o);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    setRemoteLoading(true);
    // Each source is optional: one failing (or not allowed) doesn't hide the rest.
    Promise.allSettled([api.certifications.getAll(), api.calendar.getAll(), api.resources.getAll()])
      .then(([c, e, r]) => setRemote({
        certs: c.status === 'fulfilled' ? c.value || [] : [],
        events: e.status === 'fulfilled' ? e.value || [] : [],
        resources: r.status === 'fulfilled' ? r.value || [] : [],
      }))
      .finally(() => setRemoteLoading(false));
  }, [open]);

  const close = () => setOpen(false);
  const go = (path: string) => { close(); navigate(path); };

  const results = useMemo<Result[]>(() => {
    const q = query.trim();
    if (!q) return [];
    const out: Result[] = [];
    const push = (r: Omit<Result, 'score'>, s: number) => { if (s > 0) out.push({ ...r, score: s }); };

    for (const p of pages) push({ id: `page:${p.path}`, kind: 'page', title: p.label, detail: 'Go to page', run: () => go(p.path) }, score(q, p.label, p.keywords));

    const projectName = new Map(state.projects.map(p => [String(p.id), p.name]));
    for (const t of onLiveBoard(state.tasks, state.projects)) {
      push({
        id: `task:${t.id}`, kind: 'task', title: t.title || 'Untitled task',
        detail: [projectName.get(String(t.projectId)), t.status].filter(Boolean).join(' · '),
        run: () => { close(); onOpenTask(t); },
      }, score(q, t.title || '', `${t.description || ''} ${projectName.get(String(t.projectId)) || ''}`) * (t.status === 'Complete' ? 0.8 : 1));
    }
    for (const p of state.projects) {
      if (p.archived) continue;
      push({ id: `board:${p.id}`, kind: 'board', title: p.name, detail: p.department || 'Board', run: () => go(`/boards?board=${encodeURIComponent(String(p.id))}`) }, score(q, p.name, p.description || ''));
    }
    for (const u of state.users as any[]) {
      if (u.archived) continue;
      const name = u.name || u.username;
      push({
        id: `person:${u.id}`, kind: 'person', title: name,
        detail: [`@${u.username}`, (u.roles || [])[0], (u.departments || []).join(', ')].filter(Boolean).join(' · '),
        run: () => go('/team'),
      }, score(q, name, `${u.username} ${(u.roles || []).join(' ')} ${(u.departments || []).join(' ')}`));
    }
    for (const c of remote.certs) {
      push({
        id: `cert:${c.id}`, kind: 'cert', title: c.name,
        detail: [c.department || 'General', c.level ? `Level ${c.level}` : '', c.kind === 'skill' ? 'Skill' : 'Tool'].filter(Boolean).join(' · '),
        run: () => go(`/certifications?cert=${c.id}`),
      }, score(q, c.name || '', `${c.equipment || ''} ${c.description || ''} ${c.department || ''}`));
    }
    for (const e of remote.events) {
      push({
        id: `event:${e.id}`, kind: 'event', title: e.title,
        detail: [e.startDate, e.location].filter(Boolean).join(' · '),
        run: () => go(`/calendar?event=${e.id}`),
      }, score(q, e.title || '', `${e.location || ''} ${e.type || ''}`));
    }
    for (const r of remote.resources) {
      push({
        id: `resource:${r.id}`, kind: 'resource', title: r.title,
        detail: [r.category, r.url ? 'Opens link' : ''].filter(Boolean).join(' · '),
        run: () => {
          if (r.url) { close(); window.open(r.url, '_blank', 'noopener,noreferrer'); }
          else go('/resources');
        },
      }, score(q, r.title || '', `${r.description || ''} ${r.category || ''}`));
    }

    // Best few per kind, kinds in a fixed order so the list doesn't reshuffle while typing.
    return ORDER.flatMap(kind => out.filter(r => r.kind === kind).sort((a, b) => b.score - a.score).slice(0, PER_KIND));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, state.tasks, state.projects, state.users, remote, pages]);

  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onInputKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter' && results[active]) { e.preventDefault(); results[active].run(); }
  };

  return (
    <>
      {variant === 'metro' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="pb-mx-btn"
          aria-label="Search"
          aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
        >
          <span className="pb-mx-circle"><Search size={18} strokeWidth={1.6} /></span>
          <span className="pb-mx-label">search</span>
        </button>
      ) : (
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-2 px-2.5 py-1.5 sm:pr-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 text-slate-500 dark:text-slate-300 hover:border-teamColor hover:text-slate-700 dark:hover:text-white transition-colors"
        aria-label="Search"
        aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
      >
        <Search size={15} />
        <span className="hidden lg:inline text-xs font-semibold w-28 text-left">Search…</span>
        <kbd className="hidden lg:inline text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      )}

      {open && (
        <Modal onClose={close} z={250} label="Search the hub">
          <div className="bg-white dark:bg-slate-800 rounded-2xl w-full max-w-xl shadow-2xl self-start mt-[8vh] flex flex-col max-h-[75vh] overflow-hidden">
            <div className="flex items-center gap-3 px-4 border-b border-slate-100 dark:border-slate-700">
              <Search size={18} className="text-slate-400 shrink-0" />
              <input
                ref={inputRef}
                autoFocus
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={onInputKey}
                placeholder="Search tasks, boards, people, certifications, events…"
                className="flex-1 py-4 bg-transparent outline-none text-sm text-slate-900 dark:text-white placeholder:text-slate-400"
                role="combobox"
                aria-expanded={results.length > 0}
                aria-controls="global-search-results"
                aria-activedescendant={results[active] ? `gs-${results[active].id}` : undefined}
                aria-autocomplete="list"
              />
              <button onClick={close} aria-label="Close search" className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"><X size={16} /></button>
            </div>

            <div className="overflow-y-auto">
              {!query.trim() ? (
                <p className="px-4 py-6 text-sm text-slate-500 dark:text-slate-400">
                  Type to search. Use <kbd className="px-1 rounded border border-slate-200 dark:border-slate-600">↑</kbd> <kbd className="px-1 rounded border border-slate-200 dark:border-slate-600">↓</kbd> and <kbd className="px-1 rounded border border-slate-200 dark:border-slate-600">Enter</kbd> to open a result.
                </p>
              ) : results.length === 0 ? (
                <p className="px-4 py-6 text-sm text-slate-500 dark:text-slate-400" role="status">
                  {remoteLoading ? 'Searching…' : `Nothing matches "${query.trim()}".`}
                </p>
              ) : (
                <ul ref={listRef} id="global-search-results" role="listbox" className="py-2">
                  {results.map((r, i) => {
                    const firstOfKind = i === 0 || results[i - 1].kind !== r.kind;
                    return (
                      <React.Fragment key={r.id}>
                        {firstOfKind && (
                          <li role="presentation" className="px-4 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">{KIND_META[r.kind].label}</li>
                        )}
                        <li
                          id={`gs-${r.id}`}
                          role="option"
                          aria-selected={i === active}
                          data-index={i}
                          onMouseMove={() => setActive(i)}
                          onClick={r.run}
                          className={`mx-2 px-3 py-2.5 rounded-xl flex items-center gap-3 cursor-pointer ${i === active ? 'bg-teamColor/10' : ''}`}
                        >
                          <span className={`shrink-0 ${i === active ? 'text-teamColor' : 'text-slate-400'}`}>{KIND_META[r.kind].icon}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold text-slate-900 dark:text-white truncate">{r.title}</span>
                            {r.detail && <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">{r.detail}</span>}
                          </span>
                          {i === active && <CornerDownLeft size={14} className="text-slate-400 shrink-0" />}
                        </li>
                      </React.Fragment>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
};

export default GlobalSearch;
