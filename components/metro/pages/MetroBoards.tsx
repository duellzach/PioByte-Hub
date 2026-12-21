import React, { useMemo, useState } from 'react';
import { LifeBuoy, Plus, Settings2 } from 'lucide-react';
import { Department, Priority, Role, Task, TaskStatus } from '../../../types';
import { useTeamSettings } from '../../../contexts/TeamSettingsContext';
import { canCreateTaskOnBoard, rememberedBoardStorageKey, resolveBoardSelection } from '../../../utils/boardSelection';
import { getUnmetDepNames } from '../../../utils/deps';
import { todayLocalStr, parseLocalDate } from '../../../utils/dates';
import { summarizeBoard, shortAgo } from '../../../utils/warRoom';
import { workersByTaskId, presentEntries } from '../../../utils/presence';
import { toast } from '../../ui/feedback';
import Modal from '../../ui/Modal';
import TaskModal from '../../TaskModal';
import KanbanBoard from '../../KanbanBoard';
import { MetroPage, Figures, Figure, Section, Row, Bar, Empty, MButton, Classic, useBarActions, initials } from '../kit';

/**
 * Boards, in Metro: the board's status columns at the screen, cards you drag between them,
 * its numbers on the layer behind, and who's on it on the middle layer. "tools" holds the
 * full classic board (new boards, board settings, recurring tasks, import/export, archive).
 */

type Props = React.ComponentProps<typeof KanbanBoard> & { onTaskClick: (t: Task) => void };

const COLUMNS: TaskStatus[] = [TaskStatus.Backlog, TaskStatus.NotStarted, TaskStatus.InProgress, TaskStatus.Blocked, TaskStatus.Complete];
const PRI: Record<Priority, string> = { [Priority.Urgent]: '#e51400', [Priority.High]: '#fa6800', [Priority.Medium]: 'var(--m-accent)', [Priority.Low]: 'var(--m-unlit)' };
const PIVOTS = ['board', 'help', 'tools'] as const;

const MetroBoards: React.FC<Props> = (props) => {
  const { state, onUpdateTask, onAddTask, onTaskClick } = props;
  const { settings } = useTeamSettings();
  const deptNames = settings.departments.map(d => d.name);
  const me = state.currentUser;
  const roles = (me?.roles || []) as Role[];
  const coachOrCaptain = roles.some(r => r === Role.Coach || r === Role.TeamCaptain || r === Role.ScrumMaster);
  const leader = coachOrCaptain || roles.includes(Role.DepartmentHead);

  const [pivot, setPivot] = useState<string>('board');
  const projects = useMemo(() => state.projects.filter(p =>
    !p.department || coachOrCaptain || me?.departments.includes(p.department as Department)), [state.projects, coachOrCaptain, me]);

  const storageKey = rememberedBoardStorageKey(me?.id || 'anonymous');
  const [boardKey, setBoardKey] = useState(() => { try { return localStorage.getItem(storageKey) || ''; } catch { return ''; } });
  const sel = resolveBoardSelection(boardKey, projects, deptNames);
  const choose = (key: string) => { setBoardKey(key); try { localStorage.setItem(storageKey, key); } catch { /* private mode */ } };
  const dept = sel.isDepartment ? sel.key.slice(5) as Department : null;
  const project = sel.project;

  const tasks = useMemo(() => {
    if (!sel.isResolved) return [];
    if (dept) return state.tasks.filter(t => !state.projects.find(p => p.id === t.projectId)?.archived && t.departments.includes(dept));
    return project ? state.tasks.filter(t => t.projectId === project.id && !t.deptOnly) : [];
  }, [sel.isResolved, dept, project, state.tasks, state.projects]);

  const byStatus = useMemo(() => {
    const m = Object.fromEntries(COLUMNS.map(s => [s, [] as Task[]])) as Record<TaskStatus, Task[]>;
    tasks.forEach(t => m[t.status]?.push(t));
    return m;
  }, [tasks]);
  const summary = project ? summarizeBoard(project, state.tasks) : null;
  const total = tasks.length;
  const done = byStatus[TaskStatus.Complete].length;
  const pct = summary ? summary.percentDone : total ? Math.round((done / total) * 100) : 0;
  const workers = useMemo(() => workersByTaskId(presentEntries(state.timeEntries)), [state.timeEntries]);
  const onThis = tasks.flatMap(t => (workers.get(t.id) || []).map(e => ({ e, t })));
  const help = state.tasks.filter(t => t.helpRequested && !state.projects.find(p => p.id === t.projectId)?.archived);
  const userName = (id: string) => state.users.find(u => u.id === id)?.name || 'someone';

  // ---- Moving cards ----
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);
  const [blocking, setBlocking] = useState<{ task: Task; reason: string } | null>(null);
  const move = (task: Task, to: TaskStatus) => {
    if (task.status === to) return;
    if (to === TaskStatus.InProgress) {
      const unmet = getUnmetDepNames(task, state.tasks);
      if (unmet.length) { toast.error(`Can't start yet. Finish these first:\n• ${unmet.join('\n• ')}`); return; }
    }
    if (to === TaskStatus.Blocked) { setBlocking({ task, reason: '' }); return; }
    onUpdateTask({ ...task, status: to, blockedReason: '' });
  };
  const submitBlock = () => {
    if (!blocking?.reason.trim()) return;
    const { task, reason } = blocking;
    const history = [{ id: Date.now().toString(), userId: me?.id || 'system', action: `BLOCKED: ${reason}`, timestamp: Date.now() }, ...task.history];
    onUpdateTask({ ...task, status: TaskStatus.Blocked, blockedReason: reason, history });
    setBlocking(null);
  };

  // ---- New task, as the classic board makes it ----
  const canCreate = canCreateTaskOnBoard(sel, leader, projects);
  const [draft, setDraft] = useState<{ task: Task; label: string } | null>(null);
  const newTask = () => {
    const open = projects.filter(p => !p.archived);
    const home = dept ? (open.find(p => p.department === dept) || open[0]) : project;
    if (!canCreate || !home) return;
    const now = Date.now();
    const sector = dept || (project?.department as Department | undefined);
    setDraft({
      label: dept ? `${dept} department board · ${home.name}` : home.name,
      task: {
        id: Math.random().toString(36).slice(2, 11), projectId: home.id, title: '', description: '',
        status: TaskStatus.Backlog, priority: Priority.Medium, effort: 1, departments: sector ? [sector] : [],
        assignees: [], contributors: [], successCriteria: [], attachments: [], comments: [],
        history: [{ id: String(now), userId: me?.id || 'system', action: 'Task Created', timestamp: now }],
        startDate: todayLocalStr(), dueDate: '', dependencies: [], deptOnly: !!dept, createdAt: now,
      },
    });
  };

  useBarActions(pivot === 'board' ? [
    { icon: <Plus size={18} strokeWidth={1.6} />, label: 'new task', onClick: newTask, disabled: !canCreate },
    { icon: <LifeBuoy size={18} strokeWidth={1.6} />, label: 'help', onClick: () => setPivot('help'), badge: help.length || undefined },
    { icon: <Settings2 size={18} strokeWidth={1.6} />, label: 'tools', onClick: () => setPivot('tools') },
  ] : null);

  const boardName = dept ? `${dept.toLowerCase()} board` : project?.name || 'boards';
  const today = todayLocalStr();

  const card = (t: Task) => {
    const late = t.dueDate && t.status !== TaskStatus.Complete && t.dueDate < today;
    const here = workers.get(t.id) || [];
    return (
      <button key={t.id} type="button" className={`mp-card mp-task${dragId === t.id ? ' is-dragging' : ''}`}
        style={{ ['--mp-pri' as any]: PRI[t.priority] }}
        draggable onDragStart={e => { e.dataTransfer.setData('text/plain', t.id); setDragId(t.id); }} onDragEnd={() => { setDragId(null); setOver(null); }}
        onClick={() => onTaskClick(t)}>
        <span className="mp-card-title">{t.title || 'untitled'}</span>
        <span className="mp-card-sub">
          {t.assignees.length ? t.assignees.map(userName).join(', ') : 'unassigned'}
          {t.effort ? ` · ${t.effort} pt` : ''}
        </span>
        {(late || t.helpRequested || t.status === TaskStatus.Blocked || here.length > 0 || t.dueDate) && (
          <span className="mp-tags">
            {here.length > 0 && <span className="mp-tag is-good">{here.length} here now</span>}
            {t.helpRequested && <span className="mp-tag is-accent">help wanted</span>}
            {t.status === TaskStatus.Blocked && t.blockedReason && <span className="mp-tag is-warn">{t.blockedReason.slice(0, 40)}</span>}
            {t.dueDate && <span className={`mp-tag${late ? ' is-warn' : ''}`}>{late ? 'late · ' : 'due '}{parseLocalDate(t.dueDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>}
          </span>
        )}
      </button>
    );
  };

  const pickerKeys = [...projects.filter(p => !p.archived).map(p => p.id), ...deptNames.map(d => `dept:${d}`)];
  const label = (k: string) => k.startsWith('dept:') ? k.slice(5).toLowerCase() : projects.find(p => p.id === k)?.name || k;

  return (
    <MetroPage
      title={pivot === 'tools' ? 'boards' : boardName.toLowerCase()}
      pivots={PIVOTS} pivot={pivot} onPivot={setPivot}
      wide={pivot === 'board'}
      hero={pivot !== 'tools' && (
        <Figures>
          <Figure value={`${pct}%`} label="done" tone="accent" />
          <Figure value={byStatus[TaskStatus.InProgress].length} label="in progress" />
          <Figure value={byStatus[TaskStatus.Blocked].length} label="blocked" tone={byStatus[TaskStatus.Blocked].length ? 'warn' : undefined} />
          <Figure value={summary?.overdue.length ?? tasks.filter(t => t.dueDate && t.status !== TaskStatus.Complete && t.dueDate < today).length} label="late" />
          <Figure value={help.length} label="asking for help" onClick={() => setPivot('help')} />
        </Figures>
      )}
      aside={pivot === 'help' && (
        <>
          <Section title="on this board now">
            {onThis.length ? onThis.map(({ e, t }) => <Row key={e.id} mark={initials(userName(e.userId))} title={userName(e.userId)} sub={t.title} />) : <Empty>nobody's clocked in on it.</Empty>}
          </Section>
          {summary && (
            <Section title="board">
              <Bar value={pct} label={`${pct}% done`} />
              <p className="mp-meta" style={{ marginTop: 8 }}>
                {summary.totalPoints ? `${summary.donePoints} of ${summary.totalPoints} points` : `${done} of ${total} tasks`}
                {summary.lastActivity ? ` · last change ${shortAgo(summary.lastActivity)}` : ''}
              </p>
            </Section>
          )}
        </>
      )}
    >
      {pivot === 'board' && (
        <>
          <div className="mp-chips" role="radiogroup" aria-label="Board">
            {pickerKeys.map(k => (
              <button key={k} type="button" role="radio" aria-checked={k === sel.key} className={k === sel.key ? 'is-on' : ''} onClick={() => choose(k)}>
                {k.startsWith('dept:') ? `${label(k)} dept` : label(k)}
              </button>
            ))}
          </div>
          {!sel.isResolved ? <Empty>no boards yet. make one under tools.</Empty> : (
            <div className="mp-board">
              {COLUMNS.map(s => (
                <div key={s} className={`mp-col${over === s ? ' is-over' : ''}`}
                  onDragOver={e => { e.preventDefault(); if (over !== s) setOver(s); }}
                  onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
                  onDrop={e => { e.preventDefault(); setOver(null); const t = state.tasks.find(x => x.id === e.dataTransfer.getData('text/plain')); if (t) move(t, s); }}>
                  <div className="mp-colhead">{s}<span>{byStatus[s].length}</span></div>
                  {byStatus[s].map(card)}
                  {s === TaskStatus.Backlog && canCreate && <MButton onClick={newTask}><Plus size={16} /> new task</MButton>}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {pivot === 'help' && (
        <Section title="asking for help">
          {help.length ? (
            <div className="mp-list">
              {help.map(t => (
                <Row key={t.id} color="#e51400" mark={<LifeBuoy size={18} />} title={t.title}
                  sub={`${state.projects.find(p => p.id === t.projectId)?.name || ''} · ${t.assignees.map(userName).join(', ') || 'unassigned'}`}
                  side={t.status.toLowerCase()} onClick={() => onTaskClick(t)} />
              ))}
            </div>
          ) : <Empty>nobody's asking for help right now.</Empty>}
        </Section>
      )}

      {pivot === 'tools' && <Classic><KanbanBoard {...props} /></Classic>}

      {blocking && (
        <Modal onClose={() => setBlocking(null)} label="Why is it blocked?">
          <div className="mp-dialog">
            <h2>what's blocking “{blocking.task.title}”?</h2>
            <textarea className="mp-field" autoFocus value={blocking.reason} onChange={e => setBlocking({ ...blocking, reason: e.target.value })} placeholder="waiting on parts, needs a decision…" />
            <div className="mp-tools">
              <MButton solid disabled={!blocking.reason.trim()} onClick={submitBlock}>block it</MButton>
              <MButton onClick={() => setBlocking(null)}>cancel</MButton>
            </div>
          </div>
        </Modal>
      )}
      {draft && (
        <TaskModal task={draft.task} isNewTask originBoardLabel={draft.label} users={state.users} allTasks={state.tasks} currentUser={me}
          onClose={() => setDraft(null)}
          onNotify={(to, msg) => props.onNotify('new', to, msg)}
          onSave={async t => { await onAddTask(t); setDraft(null); }} />
      )}
    </MetroPage>
  );
};

export default MetroBoards;
