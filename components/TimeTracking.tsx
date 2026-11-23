import { toast, confirmDialog } from './ui/feedback';
import { errorMessage } from '../utils/errors';
import Modal from './ui/Modal';
import { useDirty, useGuardedClose } from './ui/unsaved';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { AppState, TimeEntry, TimeEntryAudit, Role, AvailableTask, GeneralTask, TimeEntryWithTaskInfo } from '../types';
import { Clock, LogIn, LogOut, Check, X, Edit3, History, AlertCircle, ChevronDown, ChevronUp, Users, Plus, Trash2, Trophy, MapPin, Briefcase, ListChecks, CheckSquare, Square, Loader2, Pencil, Archive, Repeat, Shuffle, HardHat, Compass } from 'lucide-react';
import { api } from '../services/api';
import { liveCompetitionEvents, isClassCheckInWindowOpen, isSchoolDay } from '../utils/dates';
import { useTeamTime } from '../utils/timeFormat';
import { useTeamSettings } from '../contexts/TeamSettingsContext';
import { CategoryBadge, styleFor, HOUR_CATEGORIES } from './hourCategoryStyles';
import { TASK_LINKED_CATEGORIES } from '../shared/hourCategories';
import { LEADERSHIP_ALL, hasAnyRole, CLASS_MEMBER_ROLE } from '../shared/roles';
import { presentEntries as selectPresent, groupByCategory, untaskedCount as countUntasked, workingOnLabel, presenceDisplayNames } from '../utils/presence';
import { buildTaskSuggestions } from '../utils/taskSuggestions';
import TaskPickerModal from './TaskPickerModal';
import CrewCheckInModal from './CrewCheckInModal';
import { LEADERSHIP_DEFAULT_ROLES } from '../shared/crew';
import CompetitionAttendanceReview from './CompetitionAttendanceReview';

/** An in-flight "what are you working on?" prompt — see `taskPicker` below. */
interface TaskPickerSession {
  mode: 'checkin' | 'switch' | 'reassign';
  /**
   * The session being changed. Null at check-in: the sheet opens before any
   * session exists, and confirming creates the session with its task in one go.
   */
  entryId: number | null;
  /** Whose session is being changed — not necessarily the person clicking. */
  subjectUserId: number;
  subjectName: string;
  currentTaskId: number | null;
  currentGeneralTaskId: number | null;
}

interface TimeTrackingProps {
  state: AppState;
  onRefresh: () => void;
}

const formatDuration = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
};
const computedCompetitionMinutes = (session: any) => {
  if (!session?.checkOutAt || !session?.checkInAt) return 0;
  const duration = Math.max(0, Math.floor((new Date(session.checkOutAt).getTime() - new Date(session.checkInAt).getTime()) / 60000));
  return Math.ceil(duration / 15) * 15;
};

const toLocalDateTimeString = (date: Date | number | string) => {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};

const TimeTracking: React.FC<TimeTrackingProps> = ({ state, onRefresh }) => {
  // Device time, with home-base time shown in parens whenever they differ —
  // see utils/timeFormat.ts. Shadows the plain-function names every call
  // site below already uses. formatDate keeps its original weekday-included
  // default (the hook's own default omits weekday).
  const { fmtTime: formatTime, fmtDate: fmtDateBase, fmtDateTime } = useTeamTime();
  const formatDate = (date: Date | number | string) => fmtDateBase(date, { weekday: 'short', month: 'short', day: 'numeric' });
  const [editingEntry, setEditingEntry] = useState<TimeEntry | null>(null);
  const [auditEntry, setAuditEntry] = useState<TimeEntry | null>(null);
  const [auditLogs, setAuditLogs] = useState<TimeEntryAudit[]>([]);
  const [editForm, setEditForm] = useState({ checkInAt: '', checkOutAt: '', notes: '' });
  const [showHistory, setShowHistory] = useState(false);
  const [showBulkAdd, setShowBulkAdd] = useState(false);
  const [showCompReview, setShowCompReview] = useState(false);
  const [showNotCheckedIn, setShowNotCheckedIn] = useState(false);
  const [showAllEntries, setShowAllEntries] = useState(false);

  const [compEvents, setCompEvents] = useState<any[]>([]);
  const [selectedCompEventId, setSelectedCompEventId] = useState<number | null>(null);
  const [compAttendanceCollapsed, setCompAttendanceCollapsed] = useState(false);
  const [compCheckins, setCompCheckins] = useState<any[]>([]);
  const [myCompCheckin, setMyCompCheckin] = useState<any | null>(null);
  const [compElapsed, setCompElapsed] = useState<string>('');
  const [compLoading, setCompLoading] = useState(false);
  const [showApproveModal, setShowApproveModal] = useState<any | null>(null);
  const [approveMinutes, setApproveMinutes] = useState('');
  const [approveReason, setApproveReason] = useState('');
  const compElapsedRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [compAuditModal, setCompAuditModal] = useState<{ checkinId: number; userName: string } | null>(null);
  const [compAuditLogs, setCompAuditLogs] = useState<any[]>([]);
  const [compAuditLoading, setCompAuditLoading] = useState(false);

  // One picker serves three flows, distinguished by `mode`:
  //   checkin  — the prompt right after clocking in (dismissible: task is optional)
  //   switch   — the member moving themselves onto different work mid-session
  //   reassign — leadership moving someone else onto different work
  const [taskPicker, setTaskPicker] = useState<TaskPickerSession | null>(null);
  const [taskPickerLoading, setTaskPickerLoading] = useState(false);
  const [availableAssignedTasks, setAvailableAssignedTasks] = useState<AvailableTask[]>([]);
  const [availableOpenTasks, setAvailableOpenTasks] = useState<AvailableTask[]>([]);
  const [availableGeneralTasks, setAvailableGeneralTasks] = useState<GeneralTask[]>([]);
  const [taskPickerError, setTaskPickerError] = useState('');
  const [checkInLoading, setCheckInLoading] = useState(false);
  const [clockableEvents, setClockableEvents] = useState<any[]>([]);
  /** Which hours-type chip is chosen on the check-in sheet — see `checkInOptions`. */
  const [checkInKey, setCheckInKey] = useState('shop');
  const [myTotals, setMyTotals] = useState<Record<string, number> | null>(null);
  const [myLedgerRows, setMyLedgerRows] = useState<any[] | null>(null);
  const [eventTitles, setEventTitles] = useState<Record<number, { title: string; type: string }>>({});

  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [checkoutHandoffNote, setCheckoutHandoffNote] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [checkoutMarkComplete, setCheckoutMarkComplete] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);

  const [showGenTaskSettings, setShowGenTaskSettings] = useState(false);
  const [genTasks, setGenTasks] = useState<GeneralTask[]>([]);
  const [genTasksLoading, setGenTasksLoading] = useState(false);
  const [genTaskForm, setGenTaskForm] = useState({ name: '', description: '', forLeadership: false });
  const [showCrewCheckIn, setShowCrewCheckIn] = useState(false);
  const [editingGenTask, setEditingGenTask] = useState<GeneralTask | null>(null);
  const [bulkForm, setBulkForm] = useState<{ 
    selectedUsers: string[]; 
    minutes: number; 
    notes: string; 
    date: string;
    filterRole: string;
  }>({
    selectedUsers: [],
    minutes: 45,
    notes: 'Class time',
    date: new Date().toISOString().split('T')[0],
    filterRole: '',
  });

  /**
   * Everyone still on the roster. Every coach-facing member list on this page
   * draws from this rather than `state.users` — an archived member has left the
   * team and shouldn't be offered for bulk time, manual entry, or a check-in.
   * `getUserName` deliberately still resolves archived members, because their
   * historical entries remain and need a name.
   */
  const activeUsers = useMemo(() => state.users.filter(u => !u.archived), [state.users]);

  const filteredUsersForBulk = useMemo(() => {
    if (!bulkForm.filterRole) return activeUsers;
    return activeUsers.filter(u => u.roles.includes(bulkForm.filterRole as Role));
  }, [activeUsers, bulkForm.filterRole]);

  const isCoach = useMemo(() => state.currentUser?.roles.includes(Role.Coach), [state.currentUser]);
  const isCoachOrCaptain = useMemo(() => state.currentUser?.roles.some(r => [Role.Coach, Role.TeamCaptain].includes(r as Role)), [state.currentUser]);
  // Everyone the SERVER lets move another member onto a task (Coach, Captain,
  // Department Head, SCRUM Master). Read from the shared list rather than a
  // local role array — this gate previously said Coach/Captain only, so dept
  // heads held the permission with no button to reach it.
  const isLeadership = useMemo(
    () => hasAnyRole(state.currentUser?.roles ?? [], LEADERSHIP_ALL),
    [state.currentUser],
  );
  const currentUserId = parseInt(state.currentUser?.id || '0');

  // Class Member students only self check-in for Class hours during the
  // school day. This is a UI hint — the server (server/routes/time.ts) is the
  // authoritative gate, so this never needs to be perfectly in sync.
  const { settings } = useTeamSettings();
  const isClassMemberSubjectToWindow = useMemo(
    () => hasAnyRole(state.currentUser?.roles ?? [], [CLASS_MEMBER_ROLE]),
    [state.currentUser],
  );
  // Re-derive every minute so the disabled state clears/sets itself at the
  // 7:00am/3:10pm boundary without requiring the member to reopen the modal.
  const [windowCheckTick, setWindowCheckTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setWindowCheckTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);
  const classCheckInWindowOpen = useMemo(
    () => isClassCheckInWindowOpen(new Date(), settings.timezone),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings.timezone, windowCheckTick],
  );
  // Separate from the time window: a Class option should be offered on every
  // school day even outside 7am–3:10pm, just disabled until the window opens.
  const isSchoolDayToday = useMemo(
    () => isSchoolDay(new Date(), settings.timezone),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings.timezone, windowCheckTick],
  );

  const myOpenEntry = useMemo(() => {
    return state.timeEntries.find(e => 
      e.userId === state.currentUser?.id && 
      e.status !== 'completed' &&
      (e.status as string) !== 'rejected' &&
      !e.checkOutAt
    );
  }, [state.timeEntries, state.currentUser]);

  const pendingApprovals = useMemo(() => {
    return state.timeEntries.filter(e => 
      e.status === 'pending_check_in' || e.status === 'pending_check_out'
    );
  }, [state.timeEntries]);

  // Presence is derived in utils/presence.ts so this card and the War Room's
  // live worker chips can never disagree about who is in the room.
  const presentEntries = useMemo(() => selectPresent(state.timeEntries), [state.timeEntries]);

  // Grouped for the "Who's Here" board: one group per category, and within a
  // category one line per person.
  const presenceGroups = useMemo(() => groupByCategory(presentEntries), [presentEntries]);

  const untaskedCount = useMemo(() => countUntasked(presentEntries), [presentEntries]);

  const notCheckedInUsers = useMemo(() => {
    const activeUserIds = state.timeEntries
      .filter(e => e.status === 'checked_in' || e.status === 'pending_check_in' || e.status === 'pending_check_out')
      .map(e => e.userId);
    // Archived members have left the team — they are not "not checked in".
    return state.users.filter(u => !u.archived && !activeUserIds.includes(u.id) && !u.roles.includes(Role.Coach));
  }, [state.timeEntries, state.users]);


  const myEntries = useMemo(() => {
    return state.timeEntries
      .filter(e => e.userId === state.currentUser?.id)
      .sort((a, b) => new Date(b.checkInAt).getTime() - new Date(a.checkInAt).getTime());
  }, [state.timeEntries, state.currentUser]);

  // Totals come from the combined ledger (shop clock + competition check-ins), so
  // every category counts. Falls back to clock-only math until it loads.
  const totalHours = useMemo(() => {
    if (myTotals) return myTotals.total || 0;
    return myEntries
      .filter(e => e.status === 'completed' && e.roundedMinutes)
      .reduce((acc, e) => acc + (e.roundedMinutes || 0), 0);
  }, [myEntries, myTotals]);

  const myCategoryTotals = useMemo(
    () => HOUR_CATEGORIES
      .map(c => ({ category: c, minutes: myTotals?.[c] || 0 }))
      .filter(c => c.minutes > 0),
    [myTotals],
  );

  const loadMyTotals = async () => {
    try {
      const { totals, rows } = await api.hours.mine();
      setMyTotals(totals);
      setMyLedgerRows(rows);
    } catch {}
  };

  // Last 7 days across every category, not just the shop clock.
  const weekMinutes = useMemo(() => {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    if (myLedgerRows) {
      return myLedgerRows
        .filter(r => new Date(r.occurredAt).getTime() > weekAgo)
        .reduce((acc, r) => acc + (r.minutes || 0), 0);
    }
    return myEntries
      .filter(e => new Date(e.checkInAt).getTime() > weekAgo && e.roundedMinutes)
      .reduce((acc, e) => acc + (e.roundedMinutes || 0), 0);
  }, [myLedgerRows, myEntries]);

  useEffect(() => { loadMyTotals(); }, [state.timeEntries, currentUserId]);

  // Live "you've been here N minutes" readout. Ticks every 30s — a session is
  // measured in quarter hours, so a per-second clock would be false precision.
  const [myElapsed, setMyElapsed] = useState('');
  useEffect(() => {
    if (!myOpenEntry) { setMyElapsed(''); return; }
    const tick = () => setMyElapsed(formatDuration(Math.max(0, Math.floor((Date.now() - new Date(myOpenEntry.checkInAt).getTime()) / 60000))));
    tick();
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
  }, [myOpenEntry?.id, myOpenEntry?.checkInAt]);

  useEffect(() => {
    api.calendar.getAll().then((events: any[]) => {
      const map: Record<number, { title: string; type: string }> = {};
      for (const e of events) map[e.id] = { title: e.title, type: e.type };
      setEventTitles(map);
    }).catch(() => {});
  }, []);

  /**
   * Check-in is one sheet: hours type as chips across the top (only when there
   * is more than Shop to choose), suggested tasks below. Nothing is created
   * until the student confirms, so closing the sheet leaves no stray session.
   * It used to be up to three steps — Check In, "What are you clocking?", then
   * the task list — and the task step was the one students skipped.
   */
  const handleCheckIn = () => {
    setCheckInKey('shop');
    setClockableEvents([]);
    // Events load alongside the task list; their chips appear when they arrive.
    api.events.clockableEvents().then(setClockableEvents).catch(() => setClockableEvents([]));
    openTaskPicker({
      mode: 'checkin',
      entryId: null,
      subjectUserId: currentUserId,
      subjectName: state.currentUser?.name || 'You',
      currentTaskId: null,
      currentGeneralTaskId: null,
    });
  };

  /**
   * Open the task picker for a session. `session.subjectUserId` decides whose
   * assignments float to the top, so a coach reassigning a student sees that
   * student's own work first rather than their own.
   *
   * The server already excludes tasks on archived boards
   * (`storage.getAvailableTasksForUser`) — retired work must never come back as
   * something to clock onto.
   */
  const openTaskPicker = async (session: TaskPickerSession) => {
    setTaskPicker(session);
    setTaskPickerError('');
    setTaskPickerLoading(true);
    try {
      const [allAvailableTasks, generalTaskList] = await Promise.all([
        api.timeEntries.availableTasks(session.subjectUserId),
        api.generalTasks.getAll(false),
      ]);
      setAvailableAssignedTasks(allAvailableTasks.filter((t: AvailableTask) => t.isAssigned));
      setAvailableOpenTasks(allAvailableTasks.filter((t: AvailableTask) => !t.isAssigned));
      setAvailableGeneralTasks(generalTaskList);
    } catch (error: any) {
      setAvailableAssignedTasks([]);
      setAvailableOpenTasks([]);
      setAvailableGeneralTasks([]);
      setTaskPickerError(errorMessage(error, 'Could not load the task list.'));
    } finally {
      setTaskPickerLoading(false);
    }
  };

  /** "I've moved onto something else" — valid any time during an open session. */
  const openSwitchPicker = () => {
    if (!myOpenEntry) return;
    openTaskPicker({
      mode: 'switch',
      entryId: parseInt(myOpenEntry.id),
      subjectUserId: currentUserId,
      subjectName: state.currentUser?.name || 'You',
      currentTaskId: myOpenEntry.workingOnTaskId ?? null,
      currentGeneralTaskId: myOpenEntry.workingOnGeneralTaskId ?? null,
    });
  };

  /** Leadership moving someone else onto different work mid-class. */
  const openReassignPicker = (entry: TimeEntryWithTaskInfo) =>
    openTaskPicker({
      mode: 'reassign',
      entryId: parseInt(entry.id),
      subjectUserId: parseInt(entry.userId),
      subjectName: getUserName(entry.userId),
      currentTaskId: entry.workingOnTaskId ?? null,
      currentGeneralTaskId: entry.workingOnGeneralTaskId ?? null,
    });

  /**
   * The hours types the check-in sheet offers: Shop always; Class on a school
   * day for Class Members (unless a class event already covers it); and every
   * event open for clocking today. Class is shown but locked outside its
   * window — the server is the real gate (server/routes/time.ts).
   */
  const checkInOptions = useMemo(() => {
    const options: { key: string; kind: string; label: string; event: any | null; locked: boolean }[] = [
      { key: 'shop', kind: 'shop', label: 'Shop', event: null, locked: false },
    ];
    if (isClassMemberSubjectToWindow && isSchoolDayToday && !clockableEvents.some(ev => ev.type === 'class')) {
      options.push({ key: 'class', kind: 'class', label: 'Class', event: null, locked: !classCheckInWindowOpen });
    }
    for (const ev of clockableEvents) {
      options.push({
        key: `event-${ev.id}`,
        kind: ev.type,
        label: ev.title,
        event: ev,
        locked: ev.type === 'class' && isClassMemberSubjectToWindow && !classCheckInWindowOpen,
      });
    }
    return options;
  }, [clockableEvents, isClassMemberSubjectToWindow, isSchoolDayToday, classCheckInWindowOpen]);
  const checkInOption = checkInOptions.find(o => o.key === checkInKey && !o.locked) || checkInOptions[0];
  const checkInTakesTask = (TASK_LINKED_CATEGORIES as readonly string[]).includes(checkInOption.kind);

  /**
   * Create the session — and, for task-linked hours, attach the chosen task
   * straight after. If attaching fails the student is still checked in (the
   * clock matters more than the label) and can pick the task from the card.
   */
  const commitCheckIn = async (taskId: number | null, generalTaskId: number | null) => {
    const option = checkInOption;
    if (option.locked) return;
    setCheckInLoading(true);
    setTaskPickerError('');
    let entry: any;
    try {
      entry = await api.timeEntries.checkIn(
        currentUserId,
        option.event ? { kind: option.event.type, calendarEventId: option.event.id } : { kind: option.kind },
      );
    } catch (error: any) {
      setTaskPickerError(errorMessage(error, 'Could not check in. Try again.'));
      setCheckInLoading(false);
      return;
    }
    setTaskPicker(null);
    if (checkInTakesTask && (taskId !== null || generalTaskId !== null)) {
      try {
        await api.timeEntries.setWorkingOn(parseInt(entry.id), currentUserId, taskId, generalTaskId);
      } catch (error: any) {
        toast.error(`You're checked in, but the task couldn't be set: ${errorMessage(error, 'unknown error')}. Use Pick Task to try again.`);
      }
    }
    setCheckInLoading(false);
    onRefresh();
  };

  // Suggested groups for whichever picker is open — see utils/taskSuggestions.ts.
  const presenceNames = useMemo(() => presenceDisplayNames(presentEntries, state.users), [presentEntries, state.users]);
  const shortNameFor = (userId: string) =>
    presenceNames.get(userId) || (state.users.find(u => String(u.id) === userId)?.name || 'Member').trim().split(/\s+/)[0];
  const pickerSubject = taskPicker ? state.users.find(u => String(u.id) === String(taskPicker.subjectUserId)) : undefined;
  const pickerSuggestions = useMemo(() => {
    if (!taskPicker || taskPickerLoading) return undefined;
    return buildTaskSuggestions({
      tasks: [...availableAssignedTasks, ...availableOpenTasks],
      subjectId: String(taskPicker.subjectUserId),
      subjectDepartments: (pickerSubject?.departments || []).map(String),
      entries: state.timeEntries,
      includeResume: taskPicker.mode === 'checkin',
    });
  }, [taskPicker, taskPickerLoading, availableAssignedTasks, availableOpenTasks, pickerSubject, state.timeEntries]);
  const pickerDepartments = pickerSubject?.departments || [];
  const teammatesLabel = pickerDepartments.length === 1
    ? `${pickerDepartments[0]} is working on`
    : taskPicker?.mode === 'reassign' ? 'Their departments are working on' : 'Your departments are working on';

  /**
   * Commit the picker's choice. `subjectUserId` — not the clicker — is sent as
   * the subject, so a coach's reassignment lands on the student's session; the
   * server checks that the clicker is either that student or leadership.
   */
  const handlePickTask = async (taskId: number | null, generalTaskId: number | null) => {
    const session = taskPicker;
    if (!session) return;
    if (session.mode === 'checkin') {
      await commitCheckIn(taskId, generalTaskId);
      return;
    }
    if (session.entryId === null) return;
    try {
      await api.timeEntries.setWorkingOn(session.entryId, session.subjectUserId, taskId, generalTaskId);
      setTaskPicker(null);
    } catch (error: any) {
      setTaskPickerError(errorMessage(error, 'Could not update the task.'));
      return;
    }
    onRefresh();
  };

  // Pop-up forms: ask before throwing away edits.
  const closeApprove = useGuardedClose(useDirty({ approveMinutes, approveReason }, !!showApproveModal), () => setShowApproveModal(null));
  const closeEditEntry = useGuardedClose(useDirty(editForm, !!editingEntry), () => setEditingEntry(null));
  const closeCheckout = useGuardedClose(useDirty(checkoutHandoffNote, showCheckoutModal), () => setShowCheckoutModal(false), 'Your check-out note hasn\'t been saved.');
  const closeGenTasks = useGuardedClose(useDirty(genTaskForm, showGenTaskSettings), () => setShowGenTaskSettings(false));

  const openCheckoutModal = () => {
    if (!myOpenEntry) return;
    // Always offer the note box — a session with no task picked still gets a
    // "what did you work on" record for coaches to read.
    setCheckoutHandoffNote('');
    setCheckoutMarkComplete(false);
    setCheckoutError('');
    setShowCheckoutModal(true);
  };

  const handleCheckOut = async (handoffNote?: string, markComplete?: boolean) => {
    if (!myOpenEntry) return;
    setCheckoutLoading(true);
    try {
      await api.timeEntries.checkOut(parseInt(myOpenEntry.id), currentUserId, {
        taskHandoffNote: handoffNote,
        markTaskComplete: markComplete,
      });
      setShowCheckoutModal(false);
      onRefresh();
    } catch (error: any) {
      console.error('Check-out failed:', error);
      // Keep the modal (and the typed note) open so nothing is lost.
      setCheckoutError(errorMessage(error, 'Check-out failed — your note has not been saved yet. Try again.'));
    } finally {
      setCheckoutLoading(false);
    }
  };

  const loadGenTasks = async () => {
    setGenTasksLoading(true);
    try {
      const items = await api.generalTasks.getAll(true, currentUserId);
      setGenTasks(items);
    } catch {
      setGenTasks([]);
    } finally {
      setGenTasksLoading(false);
    }
  };

  const handleSaveGenTask = async () => {
    if (!genTaskForm.name.trim()) return;
    try {
      if (editingGenTask) {
        await api.generalTasks.update(editingGenTask.id, { name: genTaskForm.name, description: genTaskForm.description || '', forLeadership: genTaskForm.forLeadership }, currentUserId);
      } else {
        await api.generalTasks.create(genTaskForm.name, genTaskForm.description || '', currentUserId, genTaskForm.forLeadership);
      }
      setGenTaskForm({ name: '', description: '', forLeadership: false });
      setEditingGenTask(null);
      loadGenTasks();
    } catch (error) {
      console.error('Save gen task failed:', error);
    }
  };

  const handleToggleGenTaskActive = async (task: any) => {
    try {
      await api.generalTasks.update(task.id, { active: !task.active }, currentUserId);
      loadGenTasks();
    } catch (error) {
      console.error('Toggle gen task failed:', error);
    }
  };

  const handleDeleteGenTask = async (id: number) => {
    if (!(await confirmDialog({ title: 'Delete this general task?', message: 'It will be removed permanently.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api.generalTasks.delete(id, currentUserId);
      loadGenTasks();
    } catch (error) {
      console.error('Delete gen task failed:', error);
    }
  };

  const handleConfirm = async (entryId: string, confirmType: 'check_in' | 'check_out') => {
    try {
      await api.timeEntries.confirm(parseInt(entryId), currentUserId, confirmType);
      onRefresh();
    } catch (error) {
      console.error('Confirm failed:', error);
    }
  };

  const [approveAllLoading, setApproveAllLoading] = useState(false);

  /**
   * Clear the whole approval queue in one go. A coach at the end of class has
   * twenty of these to confirm and no reason to look at them one at a time.
   * Sequential rather than parallel: each confirm writes an audit row, and the
   * queue is small enough that ordering beats a burst of concurrent writes.
   */
  const handleApproveAll = async () => {
    const queue = pendingApprovals;
    if (queue.length === 0) return;
    if (!(await confirmDialog({ title: `Approve all ${queue.length} pending entr${queue.length === 1 ? 'y' : 'ies'}?`, confirmLabel: 'Approve all' }))) return;
    setApproveAllLoading(true);
    let failed = 0;
    for (const entry of queue) {
      try {
        await api.timeEntries.confirm(
          parseInt(entry.id),
          currentUserId,
          entry.status === 'pending_check_in' ? 'check_in' : 'check_out',
        );
      } catch {
        failed += 1;
      }
    }
    setApproveAllLoading(false);
    onRefresh();
    if (failed > 0) toast.error(`${failed} of ${queue.length} could not be approved. The rest went through.`);
  };

  const handleCoachCheckOut = async (entryId: string, userId: string) => {
    try {
      await api.timeEntries.checkOut(parseInt(entryId), parseInt(userId));
      onRefresh();
    } catch (error) {
      console.error('Coach check-out failed:', error);
    }
  };

  const handleCoachCheckIn = async (userId: string) => {
    try {
      await api.timeEntries.checkIn(parseInt(userId));
      onRefresh();
    } catch (error) {
      console.error('Coach check-in failed:', error);
    }
  };

  const openEditModal = (entry: TimeEntry) => {
    setEditingEntry(entry);
    setEditForm({
      checkInAt: toLocalDateTimeString(entry.checkInAt),
      checkOutAt: entry.checkOutAt ? toLocalDateTimeString(entry.checkOutAt) : '',
      notes: entry.notes || '',
    });
  };

  const handleSaveEdit = async () => {
    if (!editingEntry) return;
    try {
      await api.timeEntries.update(parseInt(editingEntry.id), currentUserId, {
        checkInAt: editForm.checkInAt !== toLocalDateTimeString(editingEntry.checkInAt) ? new Date(editForm.checkInAt).toISOString() : undefined,
        checkOutAt: editForm.checkOutAt && editForm.checkOutAt !== (editingEntry.checkOutAt ? toLocalDateTimeString(editingEntry.checkOutAt) : '') ? new Date(editForm.checkOutAt).toISOString() : undefined,
        notes: editForm.notes,
      });
      setEditingEntry(null);
      onRefresh();
    } catch (error) {
      console.error('Update failed:', error);
    }
  };

  const openAuditModal = async (entry: TimeEntry) => {
    setAuditEntry(entry);
    try {
      const logs = await api.timeEntries.getAudit(parseInt(entry.id));
      setAuditLogs(logs);
    } catch (error) {
      console.error('Failed to fetch audit:', error);
      setAuditLogs([]);
    }
  };

  const handleDelete = async (entryId: string) => {
    if (!(await confirmDialog({ title: 'Delete this time entry?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api.timeEntries.delete(parseInt(entryId), currentUserId);
      onRefresh();
    } catch (error) {
      console.error('Delete failed:', error);
    }
  };

  const getUserName = (userId: string) => {
    return state.users.find(u => u.id === userId)?.name || 'Unknown';
  };

  const handleBulkAdd = async () => {
    if (bulkForm.selectedUsers.length === 0 || bulkForm.minutes <= 0) return;
    try {
      await api.timeEntries.bulkAdd(
        currentUserId,
        bulkForm.selectedUsers.map(id => parseInt(id)),
        bulkForm.minutes,
        bulkForm.notes,
        bulkForm.date
      );
      setBulkForm({ selectedUsers: [], minutes: 45, notes: 'Class time', date: new Date().toISOString().split('T')[0], filterRole: '' });
      setShowBulkAdd(false);
      onRefresh();
    } catch (error) {
      console.error('Bulk add failed:', error);
    }
  };

  const toggleUserSelection = (userId: string) => {
    setBulkForm(prev => ({
      ...prev,
      selectedUsers: prev.selectedUsers.includes(userId)
        ? prev.selectedUsers.filter(id => id !== userId)
        : [...prev.selectedUsers, userId]
    }));
  };

  const selectAllUsers = () => {
    const usersToSelect = filteredUsersForBulk;
    const allSelected = usersToSelect.every(u => bulkForm.selectedUsers.includes(u.id));
    setBulkForm(prev => ({
      ...prev,
      selectedUsers: allSelected 
        ? prev.selectedUsers.filter(id => !usersToSelect.some(u => u.id === id))
        : [...new Set([...prev.selectedUsers, ...usersToSelect.map(u => u.id)])]
    }));
  };

  const selectByRole = (role: string) => {
    const usersWithRole = activeUsers.filter(u => u.roles.includes(role as Role));
    const allSelected = usersWithRole.every(u => bulkForm.selectedUsers.includes(u.id));
    setBulkForm(prev => ({
      ...prev,
      selectedUsers: allSelected
        ? prev.selectedUsers.filter(id => !usersWithRole.some(u => u.id === id))
        : [...new Set([...prev.selectedUsers, ...usersWithRole.map(u => u.id)])]
    }));
  };

  useEffect(() => {
    const loadEvents = async () => {
      try {
        const events = await api.scout.getEvents(true);
        const active = liveCompetitionEvents(events);
        setCompEvents(active);
        setSelectedCompEventId(previousId => {
          if (active.some(event => event.id === previousId)) return previousId;
          return active[0]?.id ?? null;
        });
        if (active.length === 0) {
          setCompCheckins([]);
          setMyCompCheckin(null);
        }
      } catch {}
    };
    loadEvents();
  }, [state.timeEntries]);

  const fetchCompCheckins = async (eventId: number) => {
    if (!eventId) return;
    try {
      const checkins = await api.competitionCheckins.listByEvent(eventId);
      setCompCheckins(checkins);
      const mine = checkins.find((c: any) =>
        c.userId === currentUserId &&
        (c.status === 'checked_in' || c.status === 'pending_check_in') &&
        !c.checkOutAt
      );
      setMyCompCheckin(mine || null);
    } catch {}
  };

  useEffect(() => {
    if (!selectedCompEventId) return;
    fetchCompCheckins(selectedCompEventId);
    const interval = setInterval(() => fetchCompCheckins(selectedCompEventId!), 15000);
    return () => clearInterval(interval);
  }, [selectedCompEventId, currentUserId]);

  useEffect(() => {
    if (compElapsedRef.current) clearInterval(compElapsedRef.current);
    if (!myCompCheckin || (myCompCheckin.status !== 'checked_in' && myCompCheckin.status !== 'pending_check_in')) { setCompElapsed(''); return; }
    const tick = () => {
      const ms = Date.now() - new Date(myCompCheckin.checkInAt).getTime();
      const totalMinutes = Math.floor(ms / 60000);
      const h = Math.floor(totalMinutes / 60);
      const m = totalMinutes % 60;
      setCompElapsed(h > 0 ? `${h}h ${m}m` : `${m}m`);
    };
    tick();
    compElapsedRef.current = setInterval(tick, 30000);
    return () => { if (compElapsedRef.current) clearInterval(compElapsedRef.current); };
  }, [myCompCheckin]);

  const handleCompCheckOut = async () => {
    const openCheckin = compCheckins.find((c: any) =>
      c.userId === currentUserId &&
      (c.status === 'checked_in' || c.status === 'pending_check_in') &&
      !c.checkOutAt
    );
    if (!openCheckin) return;
    setCompLoading(true);
    try {
      await api.competitionCheckins.checkOut(openCheckin.id);
      await fetchCompCheckins(selectedCompEventId!);
      onRefresh();
    } catch (e: any) {
      toast.error(errorMessage(e, 'Check-out failed'));
    } finally {
      setCompLoading(false);
    }
  };

  const handleCompApprove = async () => {
    if (!showApproveModal) return;
    const mins = approveMinutes.trim() ? Number(approveMinutes) : undefined;
    if (mins !== undefined && (!Number.isFinite(mins) || !Number.isInteger(mins) || mins < 0)) return;
    const computedMinutes = computedCompetitionMinutes(showApproveModal);
    const isOverride = mins !== undefined && mins !== computedMinutes;
    if (isOverride && approveReason.trim().length < 8) return;
    try {
      await api.competitionCheckins.approve(showApproveModal.id, currentUserId, mins, isOverride ? approveReason.trim() : undefined);
      setShowApproveModal(null);
      setApproveMinutes('');
      setApproveReason('');
      if (selectedCompEventId) await fetchCompCheckins(selectedCompEventId);
      loadMyTotals();
      onRefresh();
    } catch (e: any) {
      toast.error(errorMessage(e, 'Approve failed'));
    }
  };

  const handleCompDelete = async (id: number) => {
    if (!(await confirmDialog({ title: 'Delete this competition check-in record?', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api.competitionCheckins.delete(id, currentUserId);
      if (selectedCompEventId) await fetchCompCheckins(selectedCompEventId);
      onRefresh();
    } catch (e: any) { toast.error(errorMessage(e, 'Delete failed')); }
  };

  const openCompAudit = async (checkinId: number, userName: string) => {
    setCompAuditModal({ checkinId, userName });
    setCompAuditLoading(true);
    try {
      const logs = await api.competitionCheckins.getAudit(checkinId);
      setCompAuditLogs(logs);
    } catch { setCompAuditLogs([]); }
    finally { setCompAuditLoading(false); }
  };

  const selectedCompEvent = compEvents.find(e => e.id === selectedCompEventId);
  const hasLegacyCompSession = compCheckins.some((c: any) =>
    c.userId === currentUserId && !['approved', 'rejected'].includes(c.status));

  return (
    <div className="space-y-4 animate-in fade-in duration-500">
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 p-4 md:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <Clock size={15} className="text-slate-400" />
            <h2 className="text-sm font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Time Clock</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 bg-slate-100 dark:bg-slate-700 rounded-lg text-[10px] font-bold text-slate-500 dark:text-slate-400">
              Week — <span className="text-slate-700 dark:text-slate-200 font-black">{formatDuration(weekMinutes)}</span>
            </span>
            <span className="px-2.5 py-1 bg-slate-100 dark:bg-slate-700 rounded-lg text-[10px] font-bold text-slate-500 dark:text-slate-400">
              Sessions — <span className="text-slate-700 dark:text-slate-200 font-black">{myLedgerRows ? myLedgerRows.length : myEntries.filter(e => e.status === 'completed').length}</span>
            </span>
            <span className="px-2.5 py-1 bg-teamColor/5 dark:bg-teamColor/10 rounded-lg text-[10px] font-black text-teamColor">
              Total — {formatDuration(totalHours)}
            </span>
          </div>
        </div>

        {myCategoryTotals.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 mb-4">
            {myCategoryTotals.map(({ category, minutes }) => {
              const s = styleFor(category);
              return (
                <span key={category} className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] font-bold ${s.bg} ${s.text}`}>
                  {s.icon} {s.label} <span className="font-black">{formatDuration(minutes)}</span>
                </span>
              );
            })}
          </div>
        )}

        {myOpenEntry ? (
          <div className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-xl p-4 mb-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 bg-green-500 text-white rounded-xl flex items-center justify-center animate-pulse shrink-0">
                  <Clock size={16} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="text-xs font-black text-green-800 dark:text-green-100 uppercase">On the Clock</p>
                    <CategoryBadge category={myOpenEntry.kind} />
                    {myOpenEntry.calendarEventId && eventTitles[myOpenEntry.calendarEventId] && (
                      <span className="text-[10px] font-bold text-green-700 dark:text-green-300 truncate">
                        {eventTitles[myOpenEntry.calendarEventId].title}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-green-600 dark:text-green-400 font-bold">
                    Since {formatTime(myOpenEntry.checkInAt)} on {formatDate(myOpenEntry.checkInAt)}
                  </p>
                  {myOpenEntry.status === 'pending_check_in' && (
                    <p className="text-[9px] text-orange-600 dark:text-orange-400 font-bold uppercase mt-1">Awaiting coach confirmation — you can still check out</p>
                  )}
                </div>
              </div>
              <div className="text-right shrink-0">
                <p className="text-[8px] font-black text-green-600/70 dark:text-green-400/70 uppercase tracking-widest">Elapsed</p>
                <p className="text-lg font-black text-green-700 dark:text-green-300 tabular-nums leading-none">{myElapsed}</p>
              </div>
            </div>

            {/* Working-on row. A member may change this at any point in the
                session — they routinely finish one thing and pick up another
                without clocking out, and the record should follow them. */}
            <div className="flex items-center justify-between gap-2 p-2.5 bg-white/70 dark:bg-slate-800/50 rounded-xl border border-green-200/70 dark:border-green-800/50">
              <div className="flex items-center gap-2 min-w-0">
                {myOpenEntry.workingOnGeneralTaskName
                  ? <ListChecks size={13} className="text-violet-500 shrink-0" />
                  : <Briefcase size={13} className={myOpenEntry.workingOnTaskTitle ? 'text-blue-500 shrink-0' : 'text-slate-400 shrink-0'} />}
                <div className="min-w-0">
                  <p className="text-[8px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest">Working On</p>
                  <p className={`text-xs font-black truncate ${myOpenEntry.workingOnTaskTitle || myOpenEntry.workingOnGeneralTaskName ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'}`}>
                    {myOpenEntry.workingOnTaskTitle || myOpenEntry.workingOnGeneralTaskName || 'Nothing picked yet'}
                  </p>
                </div>
              </div>
              <button
                onClick={openSwitchPicker}
                className="shrink-0 flex items-center gap-1.5 px-3 py-2 bg-slate-900 dark:bg-slate-700 text-white rounded-lg font-black text-[9px] uppercase tracking-widest hover:bg-slate-700 dark:hover:bg-slate-600 transition-all"
              >
                <Repeat size={11} />
                {myOpenEntry.workingOnTaskTitle || myOpenEntry.workingOnGeneralTaskName ? 'Switch' : 'Pick Task'}
              </button>
            </div>

            <button
              onClick={openCheckoutModal}
              disabled={checkoutLoading}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-black text-[11px] uppercase tracking-widest transition-all bg-teamColor text-white hover:opacity-90 shadow-lg shadow-teamColor/20 disabled:opacity-60"
            >
              <LogOut size={14} /> Check Out
            </button>
          </div>
        ) : (
          <button
            onClick={handleCheckIn}
            disabled={checkInLoading}
            className="w-full flex items-center justify-center gap-3 py-4 bg-green-600 text-white font-black rounded-xl hover:bg-green-700 shadow-lg shadow-green-600/20 transition-all uppercase tracking-widest text-sm mb-4 disabled:opacity-70"
          >
            {checkInLoading ? <Loader2 size={18} className="animate-spin" /> : <LogIn size={18} />}
            Check In
          </button>
        )}

        <button 
          onClick={() => setShowHistory(!showHistory)}
          className="w-full flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-700/50 rounded-xl text-slate-500 dark:text-slate-400 font-bold text-xs uppercase tracking-widest"
        >
          <span>My Time History</span>
          {showHistory ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>

        {showHistory && (
          <div className="mt-3 space-y-2 max-h-64 overflow-auto">
            {myEntries.slice(0, 20).map(entry => (
              <div key={entry.id} className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-700/50 rounded-xl border border-slate-100 dark:border-slate-600">
                <div>
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs font-black text-slate-800 dark:text-slate-100">{formatDate(entry.checkInAt)}</p>
                    <CategoryBadge category={entry.kind} />
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold">
                    {formatTime(entry.checkInAt)} - {entry.checkOutAt ? formatTime(entry.checkOutAt) : 'In Progress'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {entry.status === 'completed' && entry.roundedMinutes && (
                    <span className="text-xs font-black text-green-600 dark:text-green-400">{formatDuration(entry.roundedMinutes)}</span>
                  )}
                  <span className={`text-[8px] font-black px-2 py-1 rounded-lg uppercase ${
                    entry.status === 'completed' ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' :
                    entry.status === 'checked_in' ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300' :
                    'bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300'
                  }`}>
                    {entry.status.replace('_', ' ')}
                  </span>
                </div>
              </div>
            ))}
            {myEntries.length === 0 && (
              <p className="text-center text-slate-400 dark:text-slate-500 py-6 text-sm font-bold">No time entries yet</p>
            )}
          </div>
        )}
      </div>

      {/* Scouting-event check-in is retired (competitions are calendar events
          now). This card remains so coaches can resolve existing scouting-event
          sessions, and so a member still in one can check out of it. */}
      {compEvents.length > 0 && (isCoach || hasLegacyCompSession) && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 border-l-4 border-l-violet-400 p-4 md:p-5">
          <div className="flex items-center justify-between gap-3">
            <button
              onClick={() => setCompAttendanceCollapsed(c => !c)}
              className="flex items-center gap-2 text-left flex-1 min-w-0"
            >
              <Trophy size={15} className="text-violet-500 flex-shrink-0" />
              <h3 className="text-sm font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Scouting Event Attendance (Legacy)</h3>
              {compAttendanceCollapsed
                ? <ChevronDown size={14} className="text-slate-400 flex-shrink-0" />
                : <ChevronUp size={14} className="text-slate-400 flex-shrink-0" />}
            </button>
            {!compAttendanceCollapsed && compEvents.length > 1 && (
              <select
                value={selectedCompEventId || ''}
                onChange={(e) => setSelectedCompEventId(parseInt(e.target.value))}
                className="p-2 bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-lg text-xs font-bold outline-none focus:border-violet-500 dark:text-white flex-shrink-0"
              >
                {compEvents.map(e => (
                  <option key={e.id} value={e.id}>{e.name}</option>
                ))}
              </select>
            )}
          </div>

          {!compAttendanceCollapsed && (
          <>
          {selectedCompEvent && (
            <div className="flex items-center gap-2 mt-4 mb-4 px-3 py-1.5 bg-slate-50 dark:bg-slate-700/50 rounded-lg">
              <MapPin size={11} className="text-slate-400 flex-shrink-0" />
              <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 truncate">
                {selectedCompEvent.name}{selectedCompEvent.location ? ` • ${selectedCompEvent.location}` : ''}
              </span>
            </div>
          )}

          {!isCoach && (
            <div className="space-y-4">
              {(() => {
                const myCheckins = compCheckins.filter((c: any) => c.userId === currentUserId);
                const openCheckin = myCheckins.find((c: any) => (c.status === 'checked_in' || c.status === 'pending_check_in') && !c.checkOutAt);
                const pendingCheckin = myCheckins.find((c: any) => c.status === 'pending_approval');
                return (
                  <>
                    {openCheckin && (
                      <div className="bg-violet-50 dark:bg-violet-900/20 border border-violet-200 dark:border-violet-800 rounded-xl p-4">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 bg-violet-500 text-white rounded-lg flex items-center justify-center animate-pulse">
                              <Trophy size={15} />
                            </div>
                            <div>
                              <p className="text-xs font-black text-violet-800 dark:text-violet-100 uppercase">{openCheckin.status === 'pending_check_in' ? 'Check-in pending' : 'At Competition'}</p>
                              <p className="text-[10px] text-violet-600 dark:text-violet-400 font-bold">Since {formatTime(openCheckin.checkInAt)}</p>
                              {compElapsed && <p className="text-xs font-black text-violet-700 dark:text-violet-300 mt-0.5">{compElapsed} elapsed</p>}
                            </div>
                          </div>
                          <button
                            onClick={handleCompCheckOut}
                            disabled={compLoading}
                            className="flex items-center gap-2 px-4 py-2 bg-teamColor text-white rounded-xl font-black text-xs uppercase hover:opacity-90 shadow-lg shadow-teamColor/20 transition-all disabled:opacity-50"
                          >
                            <LogOut size={14} /> Check Out
                          </button>
                        </div>
                      </div>
                    )}
                    {pendingCheckin && (
                      <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-xl p-4 text-center">
                        <p className="text-xs font-black text-orange-700 dark:text-orange-300 uppercase">Checked Out — Awaiting Coach Approval</p>
                        <p className="text-[10px] text-orange-500 font-bold mt-1">
                          {formatTime(pendingCheckin.checkInAt)} – {pendingCheckin.checkOutAt ? formatTime(pendingCheckin.checkOutAt) : ''}
                        </p>
                      </div>
                    )}
                    {myCheckins.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500 mb-1">Your Sessions This Event</p>
                        {myCheckins.map((c: any) => (
                          <div key={c.id} className="flex items-center justify-between px-3 py-2 bg-slate-50 dark:bg-slate-700/50 rounded-lg">
                            <p className="text-[10px] font-bold text-slate-600 dark:text-slate-300">
                              {formatTime(c.checkInAt)}{c.checkOutAt ? ` → ${formatTime(c.checkOutAt)}` : ' (open)'}
                              {c.roundedMinutes ? ` • ${formatDuration(c.roundedMinutes)}` : ''}
                            </p>
                            <span className={`text-[9px] font-black px-2 py-0.5 rounded-md uppercase ${
                              c.status === 'approved' ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' :
                              (c.status === 'pending_approval' || c.status === 'pending_check_in') ? 'bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300' :
                              c.status === 'rejected' ? 'bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400' :
                              'bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300'
                            }`}>
                              {c.status === 'checked_in' ? 'Present' : c.status === 'pending_check_in' ? 'Check-in pending' : c.status === 'pending_approval' ? 'Pending checkout' : c.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {isCoach && (() => {
            const memberRows = activeUsers.map(user => {
              const uid = parseInt(user.id);
              const sessions = compCheckins.filter((c: any) => c.userId === uid);
              const openSession = sessions.find((c: any) => (c.status === 'checked_in' || c.status === 'pending_check_in') && !c.checkOutAt);
              const pendingSession = sessions.find((c: any) => c.status === 'pending_approval');
              const latestApproved = sessions.filter((c: any) => c.status === 'approved').sort(
                (a: any, b: any) => new Date(b.checkInAt).getTime() - new Date(a.checkInAt).getTime()
              )[0];
              const activeSession = openSession || pendingSession;
              const displayStatus = openSession ? openSession.status : pendingSession ? 'pending_approval' : latestApproved ? 'approved' : 'not_checked_in';
              return { user, uid, sessions, openSession, pendingSession, latestApproved, activeSession, displayStatus };
            });
            const present = memberRows.filter(r => r.displayStatus === 'checked_in' || r.displayStatus === 'pending_check_in');
            const pending = memberRows.filter(r => r.displayStatus === 'pending_approval');
            const approved = memberRows.filter(r => r.displayStatus === 'approved');
            const absent = memberRows.filter(r => r.displayStatus === 'not_checked_in');

            return (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex gap-3 text-[10px] font-black uppercase">
                    <span className="text-violet-600 dark:text-violet-400">{present.length} present</span>
                    <span className="text-orange-500">{pending.length} pending</span>
                    <span className="text-green-600 dark:text-green-400">{approved.length} approved</span>
                    <span className="text-slate-400">{absent.length} absent</span>
                  </div>
                </div>

                {memberRows.length === 0 && (
                  <p className="text-center text-slate-400 dark:text-slate-500 py-6 text-sm font-bold">No team members found</p>
                )}

                {memberRows.map(({ user, openSession, pendingSession, latestApproved, displayStatus }) => (
                  <div key={user.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2 px-1 border-b border-slate-100 dark:border-slate-700 last:border-b-0">
                    <div className="flex items-center gap-2.5">
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center font-black text-xs flex-shrink-0 ${
                        displayStatus === 'checked_in' ? 'bg-violet-500 text-white' :
                        displayStatus === 'pending_check_in' ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300' :
                        displayStatus === 'pending_approval' ? 'bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300' :
                        displayStatus === 'approved' ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300' :
                        'bg-slate-200 dark:bg-slate-600 text-slate-500 dark:text-slate-400'
                      }`}>
                        {(user.name || user.username || 'U')[0].toUpperCase()}
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-800 dark:text-slate-100">{user.name || user.username}</p>
                        <p className="text-[9px] text-slate-500 dark:text-slate-400 font-medium">
                          {openSession ? `${openSession.status === 'pending_check_in' ? 'Check-in pending · ' : 'Since '}${formatTime(openSession.checkInAt)}` :
                           pendingSession ? `${formatTime(pendingSession.checkInAt)} → ${pendingSession.checkOutAt ? formatTime(pendingSession.checkOutAt) : '?'}` :
                           latestApproved ? `${formatDuration(latestApproved.roundedMinutes)} approved` :
                           'Not checked in'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`text-[9px] font-black px-2 py-1 rounded-lg uppercase ${
                        displayStatus === 'checked_in' ? 'bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300' :
                        displayStatus === 'pending_check_in' ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300' :
                        displayStatus === 'pending_approval' ? 'bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300' :
                        displayStatus === 'approved' ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' :
                        'bg-slate-100 dark:bg-slate-600 text-slate-500 dark:text-slate-400'
                      }`}>
                        {displayStatus === 'checked_in' ? 'Present' :
                         displayStatus === 'pending_check_in' ? 'Check-in pending' :
                         displayStatus === 'pending_approval' ? 'Pending' :
                         displayStatus === 'approved' ? 'Approved' : 'Absent'}
                      </span>
                      {pendingSession && (
                        <>
                          <button
                            onClick={() => {
                              setApproveMinutes(String(computedCompetitionMinutes(pendingSession)));
                              setApproveReason('');
                              setShowApproveModal({ ...pendingSession, userName: user.name || user.username });
                            }}
                            className="flex items-center gap-1 px-3 py-2 bg-green-600 text-white rounded-lg font-bold text-[10px] uppercase hover:bg-green-700 transition-all shadow-lg shadow-green-600/20"
                          >
                            <Check size={12} /> Approve
                          </button>
                          <button
                            onClick={async () => {
                              try {
                                await api.competitionCheckins.reject(pendingSession.id, currentUserId);
                                if (selectedCompEventId) await fetchCompCheckins(selectedCompEventId);
                                onRefresh();
                              } catch (e: any) { toast.error(errorMessage(e, 'Reject failed')); }
                            }}
                            className="flex items-center gap-1 px-3 py-2 bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 rounded-lg font-bold text-[10px] uppercase hover:bg-red-200 dark:hover:bg-red-900/60 transition-all"
                          >
                            <X size={12} /> Reject
                          </button>
                        </>
                      )}
                      {openSession && (
                        <button
                          onClick={async () => {
                            try {
                              await api.competitionCheckins.checkOut(openSession.id);
                              if (selectedCompEventId) await fetchCompCheckins(selectedCompEventId);
                              onRefresh();
                            } catch (e) {
                              toast.error(errorMessage(e, 'Check-out failed'));
                            }
                          }}
                          className="flex items-center gap-1 px-3 py-2 bg-orange-500 text-white rounded-lg font-bold text-[10px] uppercase hover:bg-orange-600 transition-all"
                        >
                          <LogOut size={12} /> Check Out
                        </button>
                      )}
                      {(openSession || pendingSession || latestApproved) && (
                        <>
                          <button
                            onClick={() => openCompAudit(
                              (openSession || pendingSession || latestApproved)!.id,
                              user.name || user.username || 'Member'
                            )}
                            className="p-2 bg-slate-100 dark:bg-slate-600 text-slate-500 dark:text-slate-300 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-500 transition-all"
                            title="View audit trail"
                          >
                            <History size={14} />
                          </button>
                          <button
                            onClick={() => handleCompDelete((openSession || pendingSession || latestApproved)!.id)}
                            className="p-2 bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 rounded-lg hover:bg-red-200 dark:hover:bg-red-900/60 transition-all"
                            title="Delete record"
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
          </>
          )}
        </div>
      )}

      {showApproveModal && (
        <Modal onClose={closeApprove} z={100} label="Approve competition time">
          <div className="bg-white dark:bg-slate-800 rounded-2xl w-full max-w-sm p-6 shadow-2xl border-t-8 border-green-500">
            <div className="flex justify-between items-start mb-5">
              <div>
                <h3 className="text-lg font-black text-slate-900 dark:text-white uppercase">Approve Attendance</h3>
                <p className="text-[10px] text-slate-400 font-bold uppercase">{showApproveModal.userName}</p>
              </div>
              <button onClick={closeApprove} aria-label="Close" className="p-2 bg-slate-100 dark:bg-slate-700 rounded-xl hover:text-red-600 transition-colors"><X size={16} /></button>
            </div>
            <div>
                <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Approved Minutes (rounded to 15; whole numbers only)</label>
              <input
                type="number"
                value={approveMinutes}
                onChange={(e) => setApproveMinutes(e.target.value)}
                step="15"
                min="0"
                inputMode="numeric"
                className="w-full p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-green-500 dark:text-white font-bold"
              />
            </div>
            {(() => {
              const computed = computedCompetitionMinutes(showApproveModal);
              const isOverride = approveMinutes !== '' && Number(approveMinutes) !== computed;
              return isOverride ? (
                <div className="mt-4">
                  <label htmlFor="competition-approval-reason" className="block text-[9px] font-black text-amber-700 dark:text-amber-300 uppercase tracking-widest mb-2">Reason for overriding computed {computed} minutes · at least 8 characters <span aria-hidden="true">*</span></label>
                  <textarea id="competition-approval-reason" value={approveReason} onChange={e => setApproveReason(e.target.value)} rows={2} required className="w-full rounded-xl border-2 border-amber-200 bg-amber-50 p-3 text-sm outline-none focus:border-amber-500 dark:border-amber-900 dark:bg-slate-700 dark:text-white" placeholder="Explain the evidence for the adjustment" />
                  <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">{approveReason.trim().length}/8 characters</p>
                </div>
              ) : <p className="mt-2 text-[10px] text-slate-500 dark:text-slate-400">Computed from the recorded duration: {computed} minutes.</p>;
            })()}
            <div className="flex gap-3 mt-5">
              <button onClick={closeApprove} className="flex-1 py-3 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-black rounded-xl text-xs uppercase hover:bg-slate-200 transition-all">Cancel</button>
              <button onClick={handleCompApprove} disabled={(approveMinutes !== '' && (!Number.isFinite(Number(approveMinutes)) || !Number.isInteger(Number(approveMinutes)) || Number(approveMinutes) < 0)) || (approveMinutes !== '' && Number(approveMinutes) !== computedCompetitionMinutes(showApproveModal) && approveReason.trim().length < 8)} className="flex-1 py-3 bg-green-600 text-white font-black rounded-xl text-xs uppercase hover:bg-green-700 shadow-lg shadow-green-600/20 transition-all disabled:opacity-50">Approve</button>
            </div>
          </div>
        </Modal>
      )}

      {compAuditModal && (
        <Modal onClose={() => setCompAuditModal(null)} z={100} label="Competition time history">
          <div className="bg-white dark:bg-slate-800 rounded-2xl w-full max-w-md p-6 shadow-2xl border-t-8 border-slate-500">
            <div className="flex justify-between items-start mb-5">
              <div>
                <h3 className="text-lg font-black text-slate-900 dark:text-white uppercase">Competition Audit Trail</h3>
                <p className="text-[10px] text-slate-400 font-bold uppercase">{compAuditModal.userName}</p>
              </div>
              <button onClick={() => setCompAuditModal(null)} aria-label="Close" className="p-2 bg-slate-100 dark:bg-slate-700 rounded-xl hover:text-red-600 transition-colors"><X size={16} /></button>
            </div>
            {compAuditLoading ? (
              <div className="flex items-center justify-center py-8">
                <div className="w-6 h-6 border-2 border-violet-600 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : compAuditLogs.length === 0 ? (
              <p className="text-center text-slate-400 dark:text-slate-500 py-6 text-sm font-bold">No audit records found</p>
            ) : (
              <div className="space-y-3 max-h-80 overflow-y-auto">
                {compAuditLogs.map((log: any) => (
                  <div key={log.id} className="p-3 bg-slate-50 dark:bg-slate-700/50 rounded-xl border border-slate-100 dark:border-slate-600">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[9px] font-black uppercase tracking-widest text-violet-600 dark:text-violet-400">
                          {log.actionType.replace(/_/g, ' ')}
                        </p>
                        <p className="text-[10px] font-bold text-slate-600 dark:text-slate-300 mt-0.5">
                          by {log.actorName}
                        </p>
                        {log.newValues && Object.keys(log.newValues).length > 0 && (
                          <p className="text-[10px] text-slate-400 mt-1">
                            {Object.entries(log.newValues).map(([k, v]) => `${k}: ${v}`).join(' • ')}
                          </p>
                        )}
                      </div>
                      <p className="text-[9px] text-slate-400 font-bold whitespace-nowrap flex-shrink-0">
                        {fmtDateTime(log.createdAt, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}

      {isCoach && pendingApprovals.length > 0 && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 p-4 md:p-5">
          <div className="flex items-center gap-2 mb-4">
            <AlertCircle size={15} className="text-orange-500" />
            <h3 className="text-sm font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Pending Approvals</h3>
            <span className="ml-auto text-[9px] font-black px-2 py-0.5 bg-orange-100 dark:bg-orange-900/40 text-orange-600 dark:text-orange-400 rounded-md uppercase">{pendingApprovals.length} pending</span>
            <button
              onClick={handleApproveAll}
              disabled={approveAllLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-green-600 text-white rounded-lg font-black text-[9px] uppercase tracking-widest hover:bg-green-700 transition-all shadow-lg shadow-green-600/20 disabled:opacity-60"
            >
              {approveAllLoading ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />} Approve All
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-700">
            {pendingApprovals.map(entry => (
              <div key={entry.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 bg-slate-200 dark:bg-slate-600 rounded-lg flex items-center justify-center font-black text-xs text-slate-600 dark:text-slate-300 flex-shrink-0">
                    {getUserName(entry.userId)[0]}
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100">{getUserName(entry.userId)}</p>
                      <CategoryBadge category={entry.kind} />
                    </div>
                    <p className="text-[9px] text-slate-500 dark:text-slate-400 font-medium">
                      {formatDate(entry.checkInAt)} • {formatTime(entry.checkInAt)}
                      {entry.checkOutAt && ` - ${formatTime(entry.checkOutAt)}`}
                      {entry.calendarEventId && eventTitles[entry.calendarEventId] && ` • ${eventTitles[entry.calendarEventId].title}`}
                    </p>
                    {(entry.workingOnTaskTitle || entry.workingOnGeneralTaskName) && (
                      <p className="text-[9px] font-bold text-slate-400 dark:text-slate-500 truncate">
                        {entry.workingOnTaskTitle || entry.workingOnGeneralTaskName}
                      </p>
                    )}
                    {entry.taskHandoffNote && (
                      <p className="text-[10px] italic text-slate-600 dark:text-slate-300 mt-0.5 whitespace-pre-wrap break-words">“{entry.taskHandoffNote}”</p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-[9px] font-black px-2 py-1 rounded-lg uppercase ${
                    entry.status === 'pending_check_in' ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300' : 'bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300'
                  }`}>
                    {entry.status === 'pending_check_in' ? 'Check-In' : !entry.checkInConfirmedBy ? 'In + Out' : 'Check-Out'}
                  </span>
                  <button
                    onClick={() => handleConfirm(entry.id, entry.status === 'pending_check_in' ? 'check_in' : 'check_out')}
                    className="flex items-center gap-1 px-3 py-2 bg-green-600 text-white rounded-lg font-bold text-[10px] uppercase hover:bg-green-700 transition-all shadow-lg shadow-green-600/20"
                  >
                    <Check size={12} /> Approve
                  </button>
                  <button
                    onClick={() => openEditModal(entry)}
                    className="p-2 bg-slate-200 dark:bg-slate-600 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-500 transition-all"
                  >
                    <Edit3 size={14} />
                  </button>
                  <button
                    onClick={() => openAuditModal(entry)}
                    className="p-2 bg-slate-200 dark:bg-slate-600 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-500 transition-all"
                  >
                    <History size={14} />
                  </button>
                  <button
                    onClick={() => handleDelete(entry.id)}
                    className="p-2 bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 rounded-lg hover:bg-red-200 dark:hover:bg-red-900/60 transition-all"
                    title="Delete Entry"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Who's Here — the live floor. Everyone sees who is on the clock and
          what they're on; leadership additionally gets the controls to move
          someone onto different work, check them out, or fix their entry. */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 p-4 md:p-5">
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <Users size={15} className="text-green-500" />
          <h3 className="text-sm font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Who's Here</h3>
          <span className="ml-auto text-[9px] font-black px-2 py-0.5 bg-green-100 dark:bg-green-900/40 text-green-600 dark:text-green-400 rounded-md uppercase">{presentEntries.length} on the clock</span>
          {presentEntries.length > 0 && (
            <span className={`text-[9px] font-black px-2 py-0.5 rounded-md uppercase ${
              untaskedCount > 0
                ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-400'
                : 'bg-slate-100 dark:bg-slate-700 text-slate-400 dark:text-slate-500'
            }`}>
              {untaskedCount} without a task
            </span>
          )}
          {isLeadership && (
            <button
              onClick={() => setShowCrewCheckIn(true)}
              className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-900 rounded-lg font-black text-[9px] uppercase tracking-widest hover:opacity-90 transition-all"
            >
              <HardHat size={12} /> Check In a Crew
            </button>
          )}
        </div>

        {presenceGroups.length === 0 ? (
          <p className="text-center text-slate-400 dark:text-slate-500 py-6 text-sm font-bold">Nobody is clocked in right now</p>
        ) : (
          <div className="space-y-4">
            {presenceGroups.map(({ category, entries }) => {
              const s = styleFor(category);
              return (
                <div key={category}>
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">{s.label}</p>
                    <span className="text-[9px] font-black text-slate-400">{entries.length}</span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-700">
                    {entries.map(entry => {
                      const event = entry.calendarEventId ? eventTitles[entry.calendarEventId] : null;
                      const workingOn = workingOnLabel(entry);
                      const isMe = entry.userId === state.currentUser?.id;
                      // Leadership can move anyone; a member can move themselves
                      // straight from this board rather than scrolling back up.
                      const canRetask = isLeadership || isMe;
                      return (
                        <div key={entry.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className={`w-7 h-7 rounded-lg flex items-center justify-center font-black text-xs flex-shrink-0 ${s.bg} ${s.text}`}>
                              {getUserName(entry.userId)[0]}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                                {getUserName(entry.userId)}
                                {isMe && <span className="ml-1.5 text-[8px] font-black text-teamColor uppercase tracking-widest">You</span>}
                              </p>
                              <p className="text-[9px] text-slate-500 dark:text-slate-400 font-medium truncate">
                                Since {formatTime(entry.checkInAt)}
                                {event ? ` • ${event.title}` : ''}
                              </p>
                              <p className={`text-[9px] font-bold mt-0.5 flex items-center gap-1 truncate ${
                                workingOn
                                  ? (entry.workingOnGeneralTaskName ? 'text-violet-600 dark:text-violet-400' : 'text-blue-600 dark:text-blue-400')
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}>
                                {entry.workingOnGeneralTaskName ? <ListChecks size={9} className="shrink-0" /> : <Briefcase size={9} className="shrink-0" />}
                                <span className="truncate">{workingOn || 'No task picked'}</span>
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 flex-shrink-0 flex-wrap">
                            <span className={`text-[9px] font-black px-2 py-1 rounded-lg uppercase ${
                              entry.status === 'pending_check_in'
                                ? 'bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300'
                                : 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300'
                            }`}>
                              {entry.status === 'pending_check_in' ? 'Unconfirmed' : 'Active'}
                            </span>
                            {canRetask && (
                              <button
                                onClick={() => (isMe ? openSwitchPicker() : openReassignPicker(entry))}
                                title={isMe ? 'Switch your task' : `Move ${getUserName(entry.userId)} onto another task`}
                                className="flex items-center gap-1 px-2.5 py-2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg font-black text-[9px] uppercase tracking-widest hover:bg-slate-900 hover:text-white dark:hover:bg-slate-600 transition-all"
                              >
                                <Shuffle size={11} /> {workingOn ? 'Retask' : 'Assign'}
                              </button>
                            )}
                            {isCoach && (entry.status === 'checked_in' || entry.status === 'pending_check_in') && (
                              <button
                                onClick={() => handleCoachCheckOut(entry.id, entry.userId)}
                                className="flex items-center gap-1 px-3 py-2 bg-teamColor text-white rounded-lg font-bold text-[10px] uppercase hover:opacity-90 transition-all shadow-lg shadow-teamColor/20"
                              >
                                <LogOut size={12} /> Check Out
                              </button>
                            )}
                            {isCoach && (
                              <button
                                onClick={() => openEditModal(entry)}
                                title="Edit this entry"
                                className="p-2 bg-slate-200 dark:bg-slate-600 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-500 transition-all"
                              >
                                <Edit3 size={14} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {isCoach && notCheckedInUsers.length > 0 && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 overflow-hidden">
          <button
            onClick={() => setShowNotCheckedIn(v => !v)}
            className="w-full flex items-center justify-between p-4 hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors"
          >
            <div className="flex items-center gap-2">
              <Users size={15} className="text-slate-400 flex-shrink-0" />
              <h3 className="text-sm font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Not Checked In</h3>
              <span className="text-[9px] font-black px-2 py-0.5 bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 rounded-md uppercase">{notCheckedInUsers.length}</span>
            </div>
            {showNotCheckedIn ? <ChevronUp size={14} className="text-slate-400 flex-shrink-0" /> : <ChevronDown size={14} className="text-slate-400 flex-shrink-0" />}
          </button>

          {showNotCheckedIn && (
            <div className="px-4 pb-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 animate-in slide-in-from-top-1 fade-in duration-200">
              {notCheckedInUsers.map(user => (
                <div key={user.id} className="flex items-center justify-between gap-2 p-3 bg-slate-50 dark:bg-slate-700/50 rounded-xl border border-slate-100 dark:border-slate-600">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-8 h-8 bg-slate-200 dark:bg-slate-600 rounded-lg flex items-center justify-center font-black text-sm text-slate-600 dark:text-slate-300 flex-shrink-0">
                      {user.name[0]}
                    </div>
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{user.name.split(' ')[0]}</p>
                  </div>
                  <button
                    onClick={() => handleCoachCheckIn(user.id)}
                    className="p-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-all flex-shrink-0 shadow-lg shadow-green-600/20"
                    title="Check In"
                  >
                    <LogIn size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {isCoachOrCaptain && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 p-4 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-0">
            <div className="flex items-center gap-2">
              <Users size={15} className="text-slate-400" />
              <h3 className="text-sm font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Coach Tools</h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => { setShowGenTaskSettings(true); loadGenTasks(); }}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg font-bold text-xs uppercase hover:bg-violet-100 dark:hover:bg-violet-900/40 hover:text-violet-700 dark:hover:text-violet-300 transition-all"
              >
                <ListChecks size={13} /> Manage Tasks
              </button>
              {isCoach && (
                <button
                  onClick={() => setShowCompReview(v => !v)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg font-bold text-xs uppercase hover:bg-violet-100 dark:hover:bg-violet-900/40 hover:text-violet-700 dark:hover:text-violet-300 transition-all"
                >
                  <Trophy size={13} /> Competition Review
                </button>
              )}
              {isCoach && (
                <button
                  onClick={() => setShowBulkAdd(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white rounded-lg font-bold text-xs uppercase hover:bg-blue-700 transition-all"
                >
                  <Plus size={13} /> Bulk Add Time
                </button>
              )}
            </div>
          </div>

          {/* Links calendar competitions to scouting events and reviews
              competition credit that was recorded against both. */}
          {isCoach && showCompReview && (
            <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-700">
              <div className="flex justify-end mb-2">
                <button onClick={() => setShowCompReview(false)} className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors" title="Close"><X size={14} /></button>
              </div>
              <CompetitionAttendanceReview onMutation={onRefresh} />
            </div>
          )}

          {isCoach && showBulkAdd && (
            <div className="space-y-4 mt-4 pt-4 border-t border-slate-100 dark:border-slate-700">
              <div className="flex items-center justify-between">
                <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest">Quick Select by Role</label>
                <button onClick={() => setShowBulkAdd(false)} className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors" title="Close"><X size={14} /></button>
              </div>
              <div className="flex flex-wrap gap-2">
                  {[Role.ClassMember, Role.TeamMember, Role.DepartmentHead, Role.TeamCaptain, Role.ScrumMaster].map(role => {
                    const usersWithRole = activeUsers.filter(u => u.roles.includes(role));
                    const allSelected = usersWithRole.length > 0 && usersWithRole.every(u => bulkForm.selectedUsers.includes(u.id));
                    return (
                      <button
                        key={role}
                        onClick={() => selectByRole(role)}
                        disabled={usersWithRole.length === 0}
                        className={`px-3 py-2 rounded-lg text-[10px] font-black uppercase transition-all ${
                          usersWithRole.length === 0
                            ? 'bg-slate-100 dark:bg-slate-700 text-slate-300 dark:text-slate-500 cursor-not-allowed'
                            : allSelected
                              ? 'bg-green-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-blue-100 dark:hover:bg-blue-900/40 hover:text-blue-700 dark:hover:text-blue-300'
                        }`}
                      >
                        {role} ({usersWithRole.length})
                      </button>
                    );
                  })}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <button
                  onClick={selectAllUsers}
                  className={`p-3 rounded-xl border-2 text-xs font-black uppercase transition-all ${
                    bulkForm.selectedUsers.length === activeUsers.length
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-white dark:bg-slate-700 border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-blue-400'
                  }`}
                >
                  {bulkForm.selectedUsers.length === activeUsers.length ? 'Deselect All' : 'Select All'}
                </button>
                {activeUsers.map(user => (
                  <button
                    key={user.id}
                    onClick={() => toggleUserSelection(user.id)}
                    className={`p-3 rounded-xl border-2 text-xs font-bold transition-all truncate ${
                      bulkForm.selectedUsers.includes(user.id)
                        ? 'bg-blue-100 dark:bg-blue-900/30 border-blue-400 dark:border-blue-600 text-blue-700 dark:text-blue-300'
                        : 'bg-white dark:bg-slate-700 border-slate-100 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-slate-200'
                    }`}
                  >
                    {user.name.split(' ')[0]}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Minutes</label>
                  <input
                    type="number"
                    value={bulkForm.minutes}
                    onChange={(e) => setBulkForm({ ...bulkForm, minutes: parseInt(e.target.value) || 0 })}
                    className="w-full p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-blue-600 dark:text-white font-bold"
                    min="1"
                    step="15"
                  />
                </div>
                <div>
                  <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Date</label>
                  <input
                    type="date"
                    value={bulkForm.date}
                    onChange={(e) => setBulkForm({ ...bulkForm, date: e.target.value })}
                    className="w-full p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-blue-600 dark:text-white font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Notes</label>
                  <input
                    type="text"
                    value={bulkForm.notes}
                    onChange={(e) => setBulkForm({ ...bulkForm, notes: e.target.value })}
                    className="w-full p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-blue-600 dark:text-white font-bold"
                    placeholder="Class time"
                  />
                </div>
              </div>

              <button
                onClick={handleBulkAdd}
                disabled={bulkForm.selectedUsers.length === 0 || bulkForm.minutes <= 0}
                className={`w-full py-4 font-black rounded-xl uppercase tracking-widest text-sm transition-all ${
                  bulkForm.selectedUsers.length === 0 || bulkForm.minutes <= 0
                    ? 'bg-slate-200 dark:bg-slate-700 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                    : 'bg-blue-600 text-white hover:bg-blue-700 shadow-lg shadow-blue-600/20'
                }`}
              >
                Add {bulkForm.minutes} Minutes to {bulkForm.selectedUsers.length} Members
              </button>
            </div>
          )}
        </div>
      )}

      {isCoach && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 overflow-hidden">
          <button
            onClick={() => setShowAllEntries(v => !v)}
            className="w-full flex items-center justify-between p-4 hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors"
          >
            <div className="flex items-center gap-2">
              <History size={15} className="text-slate-400 flex-shrink-0" />
              <h3 className="text-sm font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">All Time Entries</h3>
              <span className="text-[9px] font-black px-2 py-0.5 bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 rounded-md uppercase">{state.timeEntries.length}</span>
            </div>
            {showAllEntries ? <ChevronUp size={14} className="text-slate-400 flex-shrink-0" /> : <ChevronDown size={14} className="text-slate-400 flex-shrink-0" />}
          </button>

          {showAllEntries && (
          <div className="px-4 pb-4 animate-in slide-in-from-top-1 fade-in duration-200">
          <div className="space-y-2 max-h-96 overflow-auto">
            {state.timeEntries.map(entry => (
              <div key={entry.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 md:p-4 bg-slate-50 dark:bg-slate-700/50 rounded-xl border border-slate-100 dark:border-slate-600 hover:border-slate-200 dark:hover:border-slate-500 transition-all">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 bg-slate-200 dark:bg-slate-600 rounded-lg flex items-center justify-center font-bold text-sm text-slate-600 dark:text-slate-300">
                    {getUserName(entry.userId)[0]}
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <p className="text-xs md:text-sm font-bold text-slate-800 dark:text-slate-100">{getUserName(entry.userId)}</p>
                      <CategoryBadge category={entry.kind} />
                    </div>
                    <p className="text-[9px] md:text-[10px] text-slate-500 dark:text-slate-400">
                      {formatDate(entry.checkInAt)} • {formatTime(entry.checkInAt)}
                      {entry.checkOutAt && ` - ${formatTime(entry.checkOutAt)}`}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {entry.roundedMinutes && (
                    <span className="text-xs font-black text-green-600 dark:text-green-400">{formatDuration(entry.roundedMinutes)}</span>
                  )}
                  <span className={`text-[8px] font-black px-2 py-1 rounded uppercase ${
                    entry.status === 'completed' ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' :
                    entry.status === 'checked_in' ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300' :
                    'bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300'
                  }`}>
                    {entry.status.replace('_', ' ')}
                  </span>
                  <button onClick={() => openEditModal(entry)} className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300">
                    <Edit3 size={12} />
                  </button>
                  <button onClick={() => openAuditModal(entry)} className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300">
                    <History size={12} />
                  </button>
                  <button onClick={() => handleDelete(entry.id)} className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400">
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
            {state.timeEntries.length === 0 && (
              <p className="text-center text-slate-400 dark:text-slate-500 py-8 font-bold">No time entries recorded yet</p>
            )}
          </div>
          </div>
          )}
        </div>
      )}

      {editingEntry && (
        <Modal onClose={closeEditEntry} z={100} label="Edit time entry">
          <div className="bg-white dark:bg-slate-800 rounded-2xl md:rounded-[32px] w-full max-w-lg p-6 md:p-10 shadow-2xl border-t-8 border-teamColor">
            <div className="flex justify-between items-start mb-6">
              <div>
                <h2 className="text-xl md:text-2xl font-black text-slate-900 dark:text-white uppercase tracking-tight">Edit Time Entry</h2>
                <p className="text-slate-400 dark:text-slate-500 text-xs font-bold uppercase">{getUserName(editingEntry.userId)}</p>
              </div>
              <button onClick={closeEditEntry} aria-label="Close" className="p-2 bg-slate-100 dark:bg-slate-700 rounded-xl hover:text-red-600 transition-colors">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Check In</label>
                <input
                  type="datetime-local"
                  value={editForm.checkInAt}
                  onChange={(e) => setEditForm({ ...editForm, checkInAt: e.target.value })}
                  className="w-full p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor dark:text-white font-bold"
                />
              </div>
              <div>
                <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Check Out</label>
                <input
                  type="datetime-local"
                  value={editForm.checkOutAt}
                  onChange={(e) => setEditForm({ ...editForm, checkOutAt: e.target.value })}
                  className="w-full p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor dark:text-white font-bold"
                />
              </div>
              <div>
                <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Notes</label>
                <textarea
                  value={editForm.notes}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                  className="w-full p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor dark:text-white font-medium h-20 resize-none"
                  placeholder="Optional notes..."
                />
              </div>
              <button
                onClick={handleSaveEdit}
                className="w-full py-4 bg-teamColor text-white font-black rounded-xl hover:opacity-90 shadow-lg shadow-teamColor/20 uppercase tracking-widest text-sm"
              >
                Save Changes
              </button>
            </div>
          </div>
        </Modal>
      )}

      {showCrewCheckIn && state.currentUser && (
        <CrewCheckInModal state={state} onClose={() => setShowCrewCheckIn(false)} onDone={onRefresh} />
      )}

      {taskPicker && (
        <>
          <TaskPickerModal
            title={taskPicker.mode === 'reassign' ? 'Move Them Onto' : taskPicker.mode === 'switch' ? 'Switch Task' : 'Check In'}
            subtitle={
              taskPicker.mode === 'reassign'
                ? taskPicker.subjectName
                : taskPicker.mode === 'switch'
                  ? 'Your clock keeps running — only the task changes'
                  : 'Your clock starts when you check in'
            }
            loading={taskPickerLoading}
            assignedTasks={availableAssignedTasks}
            openTasks={availableOpenTasks}
            generalTasks={availableGeneralTasks.filter(g => !g.forLeadership)}
            pinnedGeneralTasks={
              taskPicker.mode !== 'reassign' && hasAnyRole(state.currentUser?.roles ?? [], LEADERSHIP_DEFAULT_ROLES)
                ? availableGeneralTasks.filter(g => g.forLeadership)
                : []
            }
            userNameFor={(id) => getUserName(String(id))}
            selectedTaskId={taskPicker.currentTaskId}
            selectedGeneralTaskId={taskPicker.currentGeneralTaskId}
            confirmLabel={taskPicker.mode === 'reassign' ? 'Move Them' : taskPicker.mode === 'switch' ? 'Switch' : 'Check In'}
            dismissLabel="Cancel"
            allowClear={taskPicker.mode !== 'checkin'}
            onDismiss={() => setTaskPicker(null)}
            onConfirm={handlePickTask}
            suggestions={pickerSuggestions}
            teammatesLabel={teammatesLabel}
            shortNameFor={shortNameFor}
            {...(taskPicker.mode === 'checkin' ? {
              preselectResume: true,
              busy: checkInLoading,
              header: checkInOptions.length > 1 ? (
                <CheckInKindChips options={checkInOptions} selectedKey={checkInOption.key} onSelect={setCheckInKey} />
              ) : undefined,
              hideTasksNote: checkInTakesTask ? undefined : `${checkInOption.label} doesn't need a task. Check in to start your clock.`,
              allowEmptyConfirm: !checkInTakesTask,
              confirmLabelFor: (title: string | null) => (checkInTakesTask && title ? `Start on ${title}` : 'Check In'),
              skip: checkInTakesTask ? { label: 'Check in without a task', onClick: () => commitCheckIn(null, null) } : undefined,
            } : {})}
          />
          {taskPickerError && (
            <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[110] px-4 py-2.5 bg-red-600 text-white rounded-xl shadow-2xl text-xs font-bold max-w-[90vw] text-center">
              {taskPickerError}
            </div>
          )}
        </>
      )}

      {showCheckoutModal && myOpenEntry && (() => { const hasCheckoutTask = !!(myOpenEntry.workingOnTaskId || myOpenEntry.workingOnGeneralTaskId); return (
        <Modal onClose={closeCheckout} z={100} sheet label="Check out">
          <div className="bg-white dark:bg-slate-800 rounded-t-3xl sm:rounded-2xl w-full sm:max-w-lg p-6 shadow-2xl">
            <div className="flex justify-between items-start mb-5">
              <div>
                <h2 className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight">Check Out</h2>
                <p className="text-slate-400 dark:text-slate-500 text-[10px] font-bold uppercase mt-0.5 flex items-center gap-1">
                  {myOpenEntry.workingOnTaskTitle && <><Briefcase size={9} /> {myOpenEntry.workingOnTaskTitle}</>}
                  {myOpenEntry.workingOnGeneralTaskName && <><ListChecks size={9} /> {myOpenEntry.workingOnGeneralTaskName}</>}
                </p>
              </div>
              <button onClick={closeCheckout} aria-label="Close" className="p-2 bg-slate-100 dark:bg-slate-700 rounded-xl hover:text-red-600 transition-colors">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4">
              {myOpenEntry.workingOnTaskId && (
                <button
                  onClick={() => setCheckoutMarkComplete(!checkoutMarkComplete)}
                  className={`w-full flex items-center gap-3 p-3.5 rounded-xl border-2 transition-all text-left ${
                    checkoutMarkComplete
                      ? 'border-green-500 bg-green-50 dark:bg-green-900/30'
                      : 'border-slate-200 dark:border-slate-700 hover:border-green-300'
                  }`}
                >
                  {checkoutMarkComplete ? <CheckSquare size={18} className="text-green-600 shrink-0" /> : <Square size={18} className="text-slate-400 shrink-0" />}
                  <span className={`text-sm font-black uppercase tracking-wide ${checkoutMarkComplete ? 'text-green-700 dark:text-green-300' : 'text-slate-700 dark:text-slate-300'}`}>
                    Mark task as complete
                  </span>
                </button>
              )}

              <div>
                <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">
                  {hasCheckoutTask ? 'Where did you leave off?' : 'What did you work on today?'} {hasCheckoutTask && !checkoutMarkComplete && <span className="text-red-500">*</span>}
                </label>
                <textarea
                  value={checkoutHandoffNote}
                  onChange={e => setCheckoutHandoffNote(e.target.value)}
                  rows={3}
                  placeholder={!hasCheckoutTask ? 'Optional — a quick summary for your coaches...' : checkoutMarkComplete ? 'Optional completion notes...' : 'What did you get done, and what\'s next? Whoever checks in on this task next will see this.'}
                  className="w-full p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor dark:text-white font-medium resize-none text-sm"
                />
              </div>

              {(() => {
                const noteRequired = hasCheckoutTask && !checkoutMarkComplete && !checkoutHandoffNote.trim();
                return (
                  <>
                  {checkoutError && (
                    <p className="text-xs font-bold text-red-500 text-center">{checkoutError}</p>
                  )}
                  <button
                    onClick={() => handleCheckOut(checkoutHandoffNote.trim() || undefined, checkoutMarkComplete)}
                    disabled={checkoutLoading || noteRequired}
                    className={`w-full py-3.5 font-black rounded-xl text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all ${
                      checkoutLoading || noteRequired
                        ? 'bg-slate-200 dark:bg-slate-700 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                        : 'bg-teamColor text-white hover:opacity-90 shadow-lg shadow-teamColor/20'
                    }`}
                  >
                    {checkoutLoading ? <Loader2 size={14} className="animate-spin" /> : <LogOut size={14} />}
                    {noteRequired ? 'Add a handoff note to continue' : 'Confirm Check Out'}
                  </button>
                  </>
                );
              })()}
            </div>
          </div>
        </Modal>
      ); })()}

      {showGenTaskSettings && (
        <Modal onClose={closeGenTasks} z={100} label="General tasks">
          <div className="bg-white dark:bg-slate-800 rounded-2xl w-full max-w-lg p-6 shadow-2xl max-h-[85vh] flex flex-col">
            <div className="flex justify-between items-start mb-5">
              <div>
                <h2 className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight">General Tasks</h2>
                <p className="text-slate-400 dark:text-slate-500 text-[10px] font-bold uppercase mt-0.5">Always-available recurring tasks for check-in</p>
              </div>
              <button onClick={closeGenTasks} aria-label="Close" className="p-2 bg-slate-100 dark:bg-slate-700 rounded-xl hover:text-red-600 transition-colors">
                <X size={18} />
              </button>
            </div>

            <div className="mb-4 p-4 bg-slate-50 dark:bg-slate-700/50 rounded-xl space-y-3">
              <input
                type="text"
                value={genTaskForm.name}
                onChange={e => setGenTaskForm(f => ({ ...f, name: e.target.value }))}
                placeholder="Task name (e.g. Scouting matches)"
                className="w-full p-2.5 bg-white dark:bg-slate-700 border-2 border-slate-200 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor dark:text-white font-bold text-sm"
              />
              <input
                type="text"
                value={genTaskForm.description}
                onChange={e => setGenTaskForm(f => ({ ...f, description: e.target.value }))}
                placeholder="Description (optional)"
                className="w-full p-2.5 bg-white dark:bg-slate-700 border-2 border-slate-200 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor dark:text-white font-medium text-sm"
              />
              <label className="flex items-start gap-2 text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genTaskForm.forLeadership}
                  onChange={e => setGenTaskForm(f => ({ ...f, forLeadership: e.target.checked }))}
                  className="mt-0.5"
                />
                <span>Managing-work default — pinned at the top of Coach and Captain check-ins, hidden from everyone else</span>
              </label>
              <div className="flex gap-2">
                {editingGenTask && (
                  <button onClick={() => { setEditingGenTask(null); setGenTaskForm({ name: '', description: '', forLeadership: false }); }} className="flex-1 py-2.5 bg-slate-200 dark:bg-slate-600 text-slate-700 dark:text-slate-300 rounded-xl font-black text-xs uppercase">Cancel</button>
                )}
                <button
                  onClick={handleSaveGenTask}
                  disabled={!genTaskForm.name.trim()}
                  className="flex-1 py-2.5 bg-teamColor text-white rounded-xl font-black text-xs uppercase hover:opacity-90 disabled:opacity-40"
                >
                  {editingGenTask ? 'Save Changes' : 'Add Task'}
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto space-y-2">
              {genTasksLoading ? (
                <div className="flex justify-center py-8"><Loader2 size={24} className="animate-spin text-teamColor" /></div>
              ) : genTasks.length === 0 ? (
                <p className="text-center text-slate-400 dark:text-slate-500 py-8 text-sm font-bold">No general tasks yet</p>
              ) : (
                genTasks.map(gt => (
                  <div key={gt.id} className={`flex items-center gap-3 p-3 rounded-xl border-2 ${gt.active ? 'border-slate-100 dark:border-slate-700' : 'border-dashed border-slate-200 dark:border-slate-700 opacity-60'}`}>
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm font-black truncate flex items-center gap-1.5 ${gt.active ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400 line-through'}`}>
                        {gt.forLeadership && <Compass size={12} className="text-teal-600 shrink-0" aria-label="Managing-work default" />}
                        <span className="truncate">{gt.name}</span>
                      </p>
                      {gt.description && <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400">{gt.description}</p>}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button onClick={() => { setEditingGenTask(gt); setGenTaskForm({ name: gt.name, description: gt.description || '', forLeadership: !!gt.forLeadership }); }} className="p-1.5 hover:bg-blue-100 dark:hover:bg-blue-900/30 rounded-lg text-blue-600 transition-colors">
                        <Pencil size={13} />
                      </button>
                      <button onClick={() => handleToggleGenTaskActive(gt)} className={`p-1.5 rounded-lg transition-colors ${gt.active ? 'hover:bg-amber-100 dark:hover:bg-amber-900/30 text-amber-600' : 'hover:bg-green-100 dark:hover:bg-green-900/30 text-green-600'}`}>
                        <Archive size={13} />
                      </button>
                      {isCoach && (
                        <button onClick={() => handleDeleteGenTask(gt.id)} className="p-1.5 hover:bg-red-100 dark:hover:bg-red-900/30 rounded-lg text-red-500 transition-colors">
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </Modal>
      )}

      {auditEntry && (
        <Modal onClose={() => setAuditEntry(null)} z={100} label="Time entry history">
          <div className="bg-white dark:bg-slate-800 rounded-2xl md:rounded-[32px] w-full max-w-lg p-6 md:p-10 shadow-2xl max-h-[80vh] flex flex-col">
            <div className="flex justify-between items-start mb-6">
              <div>
                <h2 className="text-xl md:text-2xl font-black text-slate-900 dark:text-white uppercase tracking-tight">Audit Log</h2>
                <p className="text-slate-400 dark:text-slate-500 text-xs font-bold uppercase">{getUserName(auditEntry.userId)} - {formatDate(auditEntry.checkInAt)}</p>
              </div>
              <button onClick={() => setAuditEntry(null)} aria-label="Close" className="p-2 bg-slate-100 dark:bg-slate-700 rounded-xl hover:text-red-600 transition-colors">
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-auto space-y-3">
              {auditLogs.map(log => (
                <div key={log.id} className="p-4 bg-slate-50 dark:bg-slate-700/50 rounded-xl border border-slate-100 dark:border-slate-600">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-black text-red-600 uppercase">{log.actionType.replace('_', ' ')}</span>
                    <span className="text-[9px] text-slate-400 dark:text-slate-500 font-bold">
                      {fmtDateTime(log.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-600 dark:text-slate-300">By: {getUserName(log.actorId)}</p>
                  {log.deltaMinutes !== undefined && log.deltaMinutes !== null && (
                    <p className={`text-xs font-black mt-1 ${log.deltaMinutes >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                      {log.deltaMinutes >= 0 ? '+' : ''}{log.deltaMinutes} minutes
                    </p>
                  )}
                  {log.previousValues && Object.keys(log.previousValues).length > 0 && (
                    <div className="mt-2 text-[10px] text-slate-500 dark:text-slate-400">
                      <span className="font-bold">Previous:</span> {JSON.stringify(log.previousValues)}
                    </div>
                  )}
                </div>
              ))}
              {auditLogs.length === 0 && (
                <p className="text-center text-slate-400 dark:text-slate-500 py-6 font-bold">No audit records</p>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

/**
 * The check-in sheet's hours-type chips, in the calendar's colors and icons
 * (components/hourCategoryStyles.tsx) so Shop and Class look the same here as
 * on the calendar. A locked chip (Class outside its window) stays visible.
 */
const CheckInKindChips: React.FC<{
  options: { key: string; kind: string; label: string; locked: boolean }[];
  selectedKey: string;
  onSelect: (key: string) => void;
}> = ({ options, selectedKey, onSelect }) => (
  <div className="space-y-1.5">
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Hours type">
      {options.map(option => {
        const s = styleFor(option.kind);
        const selected = option.key === selectedKey;
        return (
          <button
            key={option.key}
            onClick={() => !option.locked && onSelect(option.key)}
            disabled={option.locked}
            aria-pressed={selected}
            title={option.locked ? 'Class check-in is only available 7:00am–3:10pm, Monday–Friday' : undefined}
            className={`inline-flex items-center gap-1.5 max-w-full px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-wide border-2 transition-all ${s.bg} ${s.text} ${
              option.locked ? 'opacity-40 cursor-not-allowed border-transparent'
                : selected ? 'border-current' : 'border-transparent opacity-70 hover:opacity-100'
            }`}
          >
            <span className="flex-shrink-0">{s.icon}</span>
            <span className="truncate">{option.label}</span>
          </button>
        );
      })}
    </div>
    {options.some(o => o.locked) && (
      <p className="text-[9px] text-amber-600 dark:text-amber-400 font-bold">Class check-in opens 7:00am–3:10pm, Mon–Fri</p>
    )}
  </div>
);

export default TimeTracking;
