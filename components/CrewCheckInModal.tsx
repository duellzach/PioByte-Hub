import { errorMessage } from '../utils/errors';
import Modal from './ui/Modal';
import { useGuardedClose } from './ui/unsaved';
import React, { useEffect, useMemo, useState } from 'react';
import { X, Search, Briefcase, ListChecks, Users, ArrowLeft, Loader2, Check, CheckSquare, Square, LogIn, Shuffle, CircleSlash, UserCheck, HardHat } from 'lucide-react';
import type { AppState, AvailableTask, GeneralTask, TimeEntryWithTaskInfo } from '../types';
import { api } from '../services/api';
import { PRIORITY_COLORS } from '../constants';
import { presentEntries, workingOnLabel } from '../utils/presence';
import { TASK_LINKED_CATEGORIES } from '../shared/hourCategories';
import { oversees, MAX_CREW_SIZE, type CrewOutcome } from '../shared/crew';

interface Props {
  state: AppState;
  onClose: () => void;
  /** Called after a successful submit so the page refetches the live floor. */
  onDone: () => void;
}

type Target = { kind: 'task'; task: AvailableTask } | { kind: 'general'; task: GeneralTask };
type MemberFilter = 'suggested' | 'here' | 'everyone';

/** Where a member stands right now, relative to the chosen task. */
type Standing =
  | { kind: 'out' }                                          // not clocked in → will be checked in
  | { kind: 'here'; entry: TimeEntryWithTaskInfo; on: string | null } // clocked in → will be moved
  | { kind: 'on_it'; entry: TimeEntryWithTaskInfo }           // already on this task
  | { kind: 'locked'; entry: TimeEntryWithTaskInfo };         // on hours that don't take a task

/**
 * Crew check-in: a student leader picks a task they oversee, then ticks the
 * members who'll work on it. Anyone not clocked in is checked in onto it (a
 * coach still confirms the session, same as a self check-in); anyone already
 * here is moved onto it. Server: POST /api/time-entries/crew.
 *
 * Two steps rather than one split screen so it works one-handed on a phone on
 * the shop floor: Task → Crew → result.
 */
const CrewCheckInModal: React.FC<Props> = ({ state, onClose, onDone }) => {
  const me = state.currentUser!;
  const meId = Number(me.id);

  const [step, setStep] = useState<'task' | 'crew' | 'done'>('task');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [tasks, setTasks] = useState<AvailableTask[]>([]);
  const [generalTasks, setGeneralTasks] = useState<GeneralTask[]>([]);
  const [taskQuery, setTaskQuery] = useState('');
  const [target, setTarget] = useState<Target | null>(null);

  const [memberQuery, setMemberQuery] = useState('');
  const [filter, setFilter] = useState<MemberFilter>('suggested');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [result, setResult] = useState<{ title: string; outcomes: CrewOutcome[] } | null>(null);
  const guardedClose = useGuardedClose(step === 'crew' && selected.size > 0 && !result, onClose, 'The crew you picked hasn\'t been checked in.');
  const close = () => { if (!submitting) guardedClose(); };

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.timeEntries.availableTasks(meId), api.generalTasks.getAll(false)])
      .then(([t, g]) => {
        if (cancelled) return;
        setTasks(t);
        setGeneralTasks(g.filter(gt => !gt.forLeadership));
      })
      .catch(e => { if (!cancelled) setLoadError(errorMessage(e, 'Could not load tasks.')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [meId]);

  const nameOf = (id: number | string) => state.users.find(u => String(u.id) === String(id))?.name || 'Member';
  const boardFor = (t: AvailableTask) => state.projects.find(p => String(p.id) === String(t.projectId));

  // Live floor: who's clocked in, keyed by user id.
  const openByUser = useMemo(() => {
    const map = new Map<number, TimeEntryWithTaskInfo>();
    for (const e of presentEntries(state.timeEntries)) map.set(Number(e.userId), e);
    return map;
  }, [state.timeEntries]);

  const workersOn = (taskId: number) =>
    [...openByUser.values()].filter(e => Number(e.workingOnTaskId) === taskId).length;

  // ---- Step 1: which task -------------------------------------------------

  const leaderShape = { id: meId, roles: me.roles, departments: me.departments };
  const overseen = useMemo(() => {
    const mine = tasks.filter(t => oversees(leaderShape, t, boardFor(t)));
    // Tasks you're personally on first, then whatever's already moving.
    const rank = (t: AvailableTask) => (t.isAssigned ? 0 : 2) + (t.status === 'In Progress' ? 0 : 1);
    return mine.sort((a, b) => rank(a) - rank(b));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, state.projects, me]);

  const tq = taskQuery.trim().toLowerCase();
  const taskMatches = (...hay: (string | undefined)[]) => !tq || hay.some(h => (h || '').toLowerCase().includes(tq));
  const shownTasks = overseen.filter(t => taskMatches(t.title, t.projectName, ...(t.departments || [])));
  const shownGeneral = generalTasks.filter(g => taskMatches(g.name, g.description));

  const chooseTarget = (t: Target) => {
    setTarget(t);
    setSelected(new Set());
    setMemberQuery('');
    setSubmitError('');
    setStep('crew');
  };

  // ---- Step 2: who's on it ------------------------------------------------

  const standingOf = (userId: number): Standing => {
    const entry = openByUser.get(userId);
    if (!entry) return { kind: 'out' };
    if (!(TASK_LINKED_CATEGORIES as readonly string[]).includes(entry.kind || 'shop')) return { kind: 'locked', entry };
    const onIt = target?.kind === 'task'
      ? Number(entry.workingOnTaskId) === target.task.id
      : target?.kind === 'general' && Number(entry.workingOnGeneralTaskId) === target.task.id;
    return onIt ? { kind: 'on_it', entry } : { kind: 'here', entry, on: workingOnLabel(entry) };
  };

  const members = useMemo(
    () => state.users.filter(u => !u.archived && Number(u.id) !== meId),
    [state.users, meId],
  );

  // "Suggested" = the task's own people plus anyone in its departments.
  const isSuggested = (u: (typeof members)[number]) => {
    if (target?.kind !== 'task') return (u.departments || []).some(d => (me.departments || []).includes(d));
    const t = target.task;
    const id = Number(u.id);
    if ((t.assignees || []).some(a => Number(a) === id) || (t.contributors || []).some(c => Number(c) === id)) return true;
    return (u.departments || []).some(d => (t.departments || []).includes(d));
  };

  const suggestedCount = useMemo(() => members.filter(isSuggested).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [members, target]);
  useEffect(() => { if (step === 'crew') setFilter(suggestedCount > 0 ? 'suggested' : 'everyone'); }, [step, suggestedCount]);

  const mq = memberQuery.trim().toLowerCase();
  const shownMembers = useMemo(() => {
    const order: Record<Standing['kind'], number> = { here: 0, out: 1, on_it: 2, locked: 3 };
    return members
      .filter(u => !mq || u.name.toLowerCase().includes(mq) || (u.departments || []).some(d => d.toLowerCase().includes(mq)))
      .filter(u => mq || filter === 'everyone' || (filter === 'here' ? openByUser.has(Number(u.id)) : isSuggested(u)))
      .map(u => ({ user: u, standing: standingOf(Number(u.id)) }))
      .sort((a, b) => order[a.standing.kind] - order[b.standing.kind] || a.user.name.localeCompare(b.user.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, mq, filter, openByUser, target]);

  const toggle = (id: number) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else if (next.size < MAX_CREW_SIZE) next.add(id);
    return next;
  });

  const selectable = shownMembers.filter(m => m.standing.kind === 'out' || m.standing.kind === 'here');
  const allShownSelected = selectable.length > 0 && selectable.every(m => selected.has(Number(m.user.id)));
  const toggleAllShown = () => setSelected(prev => {
    const next = new Set(prev);
    if (allShownSelected) selectable.forEach(m => next.delete(Number(m.user.id)));
    else selectable.forEach(m => { if (next.size < MAX_CREW_SIZE) next.add(Number(m.user.id)); });
    return next;
  });

  const counts = useMemo(() => {
    let checkIn = 0, move = 0;
    selected.forEach(id => { if (openByUser.has(id)) move++; else checkIn++; });
    return { checkIn, move };
  }, [selected, openByUser]);

  const targetTitle = target ? (target.kind === 'task' ? target.task.title : target.task.name) : '';

  const submit = async () => {
    if (!target || selected.size === 0) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      const res = await api.timeEntries.crew(
        target.kind === 'task' ? { taskId: target.task.id } : { generalTaskId: target.task.id },
        [...selected],
      );
      setResult(res);
      setStep('done');
      onDone();
    } catch (e: any) {
      setSubmitError(errorMessage(e, 'Could not check in the crew.'));
    } finally {
      setSubmitting(false);
    }
  };

  // ---- Render -------------------------------------------------------------

  const heading = step === 'task' ? 'Check In a Crew' : step === 'crew' ? 'Who’s On It?' : 'Crew Is Set';
  const sub = step === 'task'
    ? 'Pick a task you’re overseeing'
    : step === 'crew' ? targetTitle : result?.title || '';

  const SectionLabel = ({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) => (
    <p className="text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2 flex items-center gap-1.5">{icon} {children}</p>
  );

  const searchBox = (value: string, set: (v: string) => void, placeholder: string) => (
    <div className="relative">
      <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
      <input
        value={value}
        onChange={e => set(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor dark:text-white font-bold text-xs"
      />
    </div>
  );

  return (
    <Modal onClose={close} z={100} sheet label="Crew check-in">
      <div className="bg-white dark:bg-slate-800 rounded-t-3xl sm:rounded-2xl w-full sm:max-w-lg shadow-2xl max-h-[88vh] flex flex-col">
        <div className="flex justify-between items-start gap-3 p-5 pb-3">
          <div className="min-w-0 flex items-start gap-2">
            {step === 'crew' && (
              <button onClick={() => setStep('task')} aria-label="Back to tasks" className="p-1.5 -ml-1.5 mt-0.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
                <ArrowLeft size={16} />
              </button>
            )}
            <div className="min-w-0">
              <h2 className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight">{heading}</h2>
              {sub && <p className="text-slate-400 dark:text-slate-500 text-[10px] font-bold uppercase mt-0.5 truncate">{sub}</p>}
            </div>
          </div>
          <button onClick={close} aria-label="Close" className="p-2 bg-slate-100 dark:bg-slate-700 rounded-xl text-slate-500 hover:text-red-600 transition-colors flex-shrink-0">
            <X size={18} />
          </button>
        </div>

        {/* ---------------- Step 1: task ---------------- */}
        {step === 'task' && (
          <>
            <div className="px-5 pb-3">{searchBox(taskQuery, setTaskQuery, 'Search your tasks...')}</div>
            <div className="flex-1 overflow-auto px-5 pb-5 space-y-4">
              {loading ? (
                <div className="flex items-center justify-center py-16"><Loader2 size={28} className="animate-spin text-teamColor" /></div>
              ) : loadError ? (
                <p className="text-center text-red-600 py-10 text-xs font-bold">{loadError}</p>
              ) : (
                <>
                  <div>
                    <SectionLabel icon={<Briefcase size={10} />}>Tasks you oversee ({shownTasks.length})</SectionLabel>
                    {shownTasks.length === 0 ? (
                      <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500 py-3">
                        {overseen.length === 0
                          ? 'No live tasks you oversee. You oversee tasks you’re assigned to, boards you run as SCRUM Master, and your department’s tasks as Department Head.'
                          : 'Nothing matches that search.'}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {shownTasks.map(t => {
                          const working = workersOn(t.id);
                          return (
                            <button
                              key={t.id}
                              onClick={() => chooseTarget({ kind: 'task', task: t })}
                              className="w-full text-left p-3 rounded-xl border-2 border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-700 hover:border-blue-300 dark:hover:border-blue-700 hover:shadow-sm transition-all"
                            >
                              <p className="text-[11px] font-black text-slate-900 dark:text-white leading-tight line-clamp-2">{t.title}</p>
                              <p className="text-[9px] font-bold text-slate-400 dark:text-slate-500 truncate mt-0.5 flex items-center gap-1.5">
                                <span className={`text-[7px] font-black px-1.5 py-0.5 rounded uppercase ${PRIORITY_COLORS[t.priority as keyof typeof PRIORITY_COLORS] ?? 'bg-slate-100 text-slate-600'}`}>{t.priority}</span>
                                <span className="truncate">{t.projectName} • {t.status}</span>
                              </p>
                              <div className="flex flex-wrap gap-x-2.5 mt-1.5 text-[9px] font-bold text-slate-500 dark:text-slate-400">
                                {t.isAssigned && <span className="text-blue-600 dark:text-blue-400">You’re on this</span>}
                                <span className={`flex items-center gap-1 ${working > 0 ? 'text-green-600 dark:text-green-400' : ''}`}>
                                  <Users size={10} /> {working} working now
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {shownGeneral.length > 0 && (
                    <div>
                      <SectionLabel icon={<ListChecks size={10} />}>General tasks</SectionLabel>
                      <div className="space-y-2">
                        {shownGeneral.map(g => (
                          <button
                            key={g.id}
                            onClick={() => chooseTarget({ kind: 'general', task: g })}
                            className="w-full text-left p-3 rounded-xl border-2 border-slate-100 dark:border-slate-700 hover:border-violet-300 dark:hover:border-violet-700 transition-all"
                          >
                            <p className="text-xs font-black text-slate-900 dark:text-white">{g.name}</p>
                            {g.description && <p className="text-[9px] font-bold text-slate-500 dark:text-slate-400 mt-0.5">{g.description}</p>}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}

        {/* ---------------- Step 2: crew ---------------- */}
        {step === 'crew' && target && (
          <>
            <div className="px-5 pb-3 space-y-2">
              {searchBox(memberQuery, setMemberQuery, 'Search members...')}
              {!mq && (
                <div className="flex items-center gap-1.5">
                  {([
                    ['suggested', `Suggested (${suggestedCount})`],
                    ['here', `Here now (${[...openByUser.keys()].filter(id => id !== meId).length})`],
                    ['everyone', 'Everyone'],
                  ] as [MemberFilter, string][]).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setFilter(key)}
                      aria-pressed={filter === key}
                      className={`px-2.5 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest transition-colors ${
                        filter === key ? 'bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-900' : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
                      }`}
                    >{label}</button>
                  ))}
                  {selectable.length > 0 && (
                    <button onClick={toggleAllShown} className="ml-auto text-[9px] font-black uppercase tracking-widest text-teamColor">
                      {allShownSelected ? 'Clear' : 'Select all'}
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-auto px-5 divide-y divide-slate-100 dark:divide-slate-700">
              {shownMembers.length === 0 && (
                <p className="text-center text-slate-400 dark:text-slate-500 py-10 text-xs font-black uppercase tracking-widest">
                  {filter === 'here' && !mq ? 'Nobody else is clocked in' : 'No members match'}
                </p>
              )}
              {shownMembers.map(({ user, standing }) => {
                const id = Number(user.id);
                const disabled = standing.kind === 'on_it' || standing.kind === 'locked';
                const isOn = selected.has(id) || standing.kind === 'on_it';
                const status =
                  standing.kind === 'out' ? { text: 'Not checked in', tone: 'text-slate-400 dark:text-slate-500' }
                  : standing.kind === 'here' ? { text: standing.on ? `Here · on ${standing.on}` : 'Here · no task', tone: standing.on ? 'text-slate-500 dark:text-slate-400' : 'text-amber-600 dark:text-amber-400' }
                  : standing.kind === 'on_it' ? { text: 'Already on this', tone: 'text-green-600 dark:text-green-400' }
                  : { text: `On ${standing.entry.kind} hours`, tone: 'text-slate-400 dark:text-slate-500' };
                return (
                  <button
                    key={user.id}
                    onClick={() => !disabled && toggle(id)}
                    disabled={disabled}
                    aria-pressed={isOn}
                    className="w-full flex items-center gap-3 py-2.5 text-left disabled:opacity-60"
                  >
                    {isOn
                      ? <CheckSquare size={18} className={standing.kind === 'on_it' ? 'text-green-500 shrink-0' : 'text-teamColor shrink-0'} />
                      : disabled ? <CircleSlash size={18} className="text-slate-300 dark:text-slate-600 shrink-0" /> : <Square size={18} className="text-slate-300 dark:text-slate-500 shrink-0" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-black text-slate-900 dark:text-white truncate">{user.name}</p>
                      <p className={`text-[10px] font-bold truncate ${status.tone}`}>
                        {status.text}{(user.departments || []).length > 0 && <span className="text-slate-400 dark:text-slate-500"> · {user.departments.join(', ')}</span>}
                      </p>
                    </div>
                    {selected.has(id) && (
                      <span className={`shrink-0 text-[8px] font-black uppercase px-1.5 py-0.5 rounded ${
                        standing.kind === 'out' ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300' : 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                      }`}>
                        {standing.kind === 'out' ? 'Check in' : 'Move'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="p-5 pt-4 space-y-2">
              {submitError && <p className="text-[11px] font-bold text-red-600 text-center">{submitError}</p>}
              <button
                onClick={submit}
                disabled={submitting || selected.size === 0}
                className="w-full py-3.5 bg-green-600 text-white font-black rounded-xl hover:bg-green-700 shadow-lg shadow-green-600/20 text-xs uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-40 disabled:shadow-none"
              >
                {submitting ? <Loader2 size={14} className="animate-spin" /> : <HardHat size={14} />}
                {selected.size === 0
                  ? 'Pick your crew'
                  : [counts.checkIn > 0 && `Check in ${counts.checkIn}`, counts.move > 0 && `Move ${counts.move}`].filter(Boolean).join(' · ')}
              </button>
              <p className="text-[9px] font-bold text-slate-400 dark:text-slate-500 text-center">
                New check-ins start as Shop time and still need a coach to confirm them.
              </p>
            </div>
          </>
        )}

        {/* ---------------- Step 3: result ---------------- */}
        {step === 'done' && result && (
          <>
            <div className="flex-1 overflow-auto px-5 space-y-2">
              {result.outcomes.map(o => {
                const icon = o.result === 'checked_in' ? <LogIn size={13} className="text-green-600" />
                  : o.result === 'moved' ? <Shuffle size={13} className="text-blue-600" />
                  : o.result === 'already_on' ? <UserCheck size={13} className="text-green-600" />
                  : <CircleSlash size={13} className="text-amber-600" />;
                const text = o.result === 'checked_in' ? 'Checked in'
                  : o.result === 'moved' ? (o.fromTitle ? `Moved off ${o.fromTitle}` : 'Moved onto it')
                  : o.result === 'already_on' ? 'Was already on it'
                  : o.reason;
                return (
                  <div key={o.userId} className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-700/50">
                    {icon}
                    <p className="text-xs font-black text-slate-800 dark:text-slate-100 truncate">{nameOf(o.userId)}</p>
                    <p className={`ml-auto text-[10px] font-bold truncate ${o.result === 'skipped' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}`}>{text}</p>
                  </div>
                );
              })}
            </div>
            <div className="p-5 pt-4 flex gap-2.5">
              <button
                onClick={() => { setStep('task'); setTarget(null); setResult(null); }}
                className="flex-1 py-3 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-black rounded-xl hover:bg-slate-200 dark:hover:bg-slate-600 text-xs uppercase tracking-widest"
              >
                Another crew
              </button>
              <button
                onClick={onClose}
                className="flex-1 py-3 bg-green-600 text-white font-black rounded-xl hover:bg-green-700 text-xs uppercase tracking-widest flex items-center justify-center gap-2"
              >
                <Check size={14} /> Done
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};

export default CrewCheckInModal;
