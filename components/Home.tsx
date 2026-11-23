import { confirmDialog } from './ui/feedback';
import Modal from './ui/Modal';
import { useDirty, useGuardedClose } from './ui/unsaved';

import React, { useMemo, useState, useRef, useEffect } from 'react';
import { AppState, Task, Notification, TaskStatus, Role, Announcement, Department, Comment } from '../types';
import { Bell, CheckCircle, Clock, ArrowRight, MessageSquare, Megaphone, Send, X, AtSign, Plus, BarChart3, TrendingUp, Trash2, Calendar, Share2 } from 'lucide-react';
import { parseSocialNotification, socialLinkPath } from '../shared/social';
import { api } from '../services/api';
import { useTeamSettings } from '../contexts/TeamSettingsContext';
import { PRIORITY_COLORS, ROLE_COLORS } from '../constants';
import { parseLocalDate } from '../utils/dates';
import { onLiveBoard } from '../utils/tasks';
import { useTeamTime } from '../utils/timeFormat';
import RequirementsCard from './RequirementsCard';
import UpcomingCard from './UpcomingCard';
import TeamHoursCard from './TeamHoursCard';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useNavigate } from 'react-router-dom';

interface HomeProps {
  state: AppState;
  onTaskClick: (task: Task) => void;
  onClearNotification: (id: string) => void;
  onAddAnnouncement: (ann: Announcement) => void;
  onUpdateAnnouncement: (ann: Announcement) => void;
  onDeleteAnnouncement: (annId: string) => void;
  onNotify: (taskId: string, toUserId: string, message: string) => void;
}

const Home: React.FC<HomeProps> = ({ state, onTaskClick, onClearNotification, onAddAnnouncement, onUpdateAnnouncement, onDeleteAnnouncement, onNotify }) => {
  const { settings } = useTeamSettings();
  const { fmtDate, fmtTime, fmtDateTime } = useTeamTime();
  const user = state.currentUser;
  const navigate = useNavigate();
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<Announcement | null>(null);
  const [broadcastText, setBroadcastText] = useState('');
  const [broadcastScope, setBroadcastScope] = useState<'Global' | 'Department'>('Global');
  const [targetDept, setTargetDept] = useState<Department>(user?.departments[0] || Department.Mechanical);
  
  const [newComment, setNewComment] = useState('');
  const [mentionFilter, setMentionFilter] = useState<string | null>(null);
  const broadcastDirty = useDirty(broadcastText, isBroadcasting);
  const closeBroadcast = useGuardedClose(broadcastDirty, () => setIsBroadcasting(false));
  const threadDirty = useDirty(newComment, !!selectedAnnouncement);
  const closeThread = useGuardedClose(threadDirty, () => setSelectedAnnouncement(null), 'Your comment hasn\'t been posted.');
  const commentInputRef = useRef<HTMLInputElement>(null);

  const isMuted = user?.muted === true;
  const isCoach = user?.roles.includes(Role.Coach);

  const deleteAnnouncementComment = async (commentId: string) => {
    if (!selectedAnnouncement || !(await confirmDialog({ title: 'Delete this comment?', confirmLabel: 'Delete', danger: true }))) return;
    const updatedAnn = {
      ...selectedAnnouncement,
      comments: selectedAnnouncement.comments?.filter(c => c.id !== commentId) || []
    };
    // The server merges comments and only deletes ids it's explicitly told to.
    onUpdateAnnouncement({ ...updatedAnn, deletedCommentIds: [commentId] } as Announcement);
    setSelectedAnnouncement(updatedAnn);
  };

  const handleDeleteAnnouncement = async (annId: string) => {
    if (!(await confirmDialog({ title: 'Delete this announcement?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
    onDeleteAnnouncement(annId);
    if (selectedAnnouncement?.id === annId) {
      setSelectedAnnouncement(null);
    }
  };

  const canBroadcastGlobal = useMemo(() => 
    !isMuted && (user?.roles.includes(Role.TeamCaptain) || user?.roles.includes(Role.Coach)), 
    [user, isMuted]
  );

  const canBroadcastDept = useMemo(() => 
    !isMuted && (user?.roles.includes(Role.DepartmentHead) || 
    user?.roles.includes(Role.TeamCaptain) || 
    user?.roles.includes(Role.Coach)), 
    [user, isMuted]
  );

  // Everything on this page counts live work only — tasks on an archived board
  // are retired, and used to keep showing up in My Tasks and the velocity chart
  // long after the board was put away.
  const liveTasks = useMemo(() => onLiveBoard(state.tasks, state.projects), [state.tasks, state.projects]);

  const myTasks = useMemo(() => {
    return liveTasks.filter(t => t.assignees.includes(user?.id || '') && t.status !== TaskStatus.Complete);
  }, [liveTasks, user]);

  const visibleAnnouncements = useMemo(() => {
    return state.announcements.filter(ann => {
      if (ann.scope === 'Global') return true;
      if (ann.scope === 'Department') {
        return user?.departments.includes(ann.targetDepartment!);
      }
      return false;
    }).sort((a, b) => b.timestamp - a.timestamp);
  }, [state.announcements, user]);

  const myNotifications = useMemo(() => {
    return state.notifications
      .filter(n => String(n.toUserId) === String(user?.id))
      .sort((a, b) => b.timestamp - a.timestamp);
  }, [state.notifications, user]);

  // Ledger-backed (shop clock + competition check-ins) so this agrees with the
  // Team Hours card and Requirements — summing state.timeEntries directly
  // would miss competition hours.
  const [myTotalHours, setMyTotalHours] = useState({ hours: 0, mins: 0, totalMins: 0 });
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    api.hours.mine().then(({ totals }) => {
      if (cancelled) return;
      const totalMins = (totals as any)?.total || 0;
      setMyTotalHours({ hours: Math.floor(totalMins / 60), mins: totalMins % 60, totalMins });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [user?.id]);

  const velocityData = useMemo(() => {
    const weeks: Record<string, number> = {};
    const now = new Date();
    
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(d.getDate() - (i * 7));
        const startOfWeek = new Date(d);
        startOfWeek.setDate(d.getDate() - d.getDay());
        const weekKey = `${startOfWeek.getMonth() + 1}/${startOfWeek.getDate()}`;
        weeks[weekKey] = 0;
    }

    liveTasks.forEach(task => {
        if (task.status === TaskStatus.Complete && task.completedAt) {
            const compDate = new Date(task.completedAt);
            const startOfCompWeek = new Date(compDate);
            startOfCompWeek.setDate(compDate.getDate() - compDate.getDay());
            const weekKey = `${startOfCompWeek.getMonth() + 1}/${startOfCompWeek.getDate()}`;
            if (weeks[weekKey] !== undefined) {
                weeks[weekKey] += (task.effort || 0);
            }
        }
    });

    return Object.entries(weeks).map(([name, points]) => ({ name, points }));
  }, [liveTasks]);

  const currentWeekEffort = useMemo(() => {
    const now = new Date();
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay());
    startOfWeek.setHours(0, 0, 0, 0);

    return liveTasks.reduce((acc, t) => {
        if (t.status === TaskStatus.Complete && t.completedAt && t.completedAt >= startOfWeek.getTime()) {
            return acc + (t.effort || 0);
        }
        return acc;
    }, 0);
  }, [liveTasks]);

  const [scoutEvents, setScoutEvents] = useState<any[]>([]);
  const [countdown, setCountdown] = useState<Record<number, string>>({});
  const [mySchedule, setMySchedule] = useState<{ event: any; assignments: any[] } | null>(null);

  useEffect(() => {
    api.scout.getEvents().then(async events => {
      const now = Date.now();
      // Active: startDate <= now and (no endDate OR endDate >= now)
      const active = events.filter((e: any) => {
        if (e.archived) return false;
        const start = e.startDate ? parseLocalDate(e.startDate).getTime() : null;
        const end = e.endDate ? parseLocalDate(e.endDate).getTime() : null;
        if (start === null) return false;
        return start <= now && (end === null || end >= now);
      });
      // Upcoming: startDate in the future
      const upcoming = events.filter((e: any) => {
        if (e.archived) return false;
        const start = e.startDate ? parseLocalDate(e.startDate).getTime() : null;
        return start !== null && start > now;
      }).sort((a: any, b: any) => parseLocalDate(a.startDate).getTime() - parseLocalDate(b.startDate).getTime());
      // Prefer active event, fall back to soonest upcoming
      const candidateEvent = active[0] || upcoming[0] || null;
      // For the home countdown widget show active + upcoming
      setScoutEvents([...active, ...upcoming]);
      if (candidateEvent && user?.id) {
        try {
          const allAssignments = await api.competitionAssignments.list(candidateEvent.id);
          const mine = allAssignments.filter((a: any) => String(a.userId) === String(user.id));
          setMySchedule({ event: candidateEvent, assignments: mine });
        } catch {
          setMySchedule({ event: candidateEvent, assignments: [] });
        }
      } else {
        setMySchedule(null);
      }
    }).catch(() => {});
  }, [user?.id]);

  useEffect(() => {
    if (scoutEvents.length === 0) return;
    const updateCountdowns = () => {
      const now = Date.now();
      const countdowns: Record<number, string> = {};
      for (const evt of scoutEvents) {
        const start = parseLocalDate(evt.startDate).getTime();
        const diff = start - now;
        if (diff <= 0) {
          const end = evt.endDate ? parseLocalDate(evt.endDate).getTime() : start + 86400000 * 3;
          if (now < end) {
            countdowns[evt.id] = 'HAPPENING NOW';
          } else {
            countdowns[evt.id] = 'COMPLETED';
          }
        } else {
          const days = Math.floor(diff / 86400000);
          const hours = Math.floor((diff % 86400000) / 3600000);
          const mins = Math.floor((diff % 3600000) / 60000);
          const secs = Math.floor((diff % 60000) / 1000);
          if (days > 0) {
            countdowns[evt.id] = `${days}d ${hours}h ${mins}m`;
          } else {
            countdowns[evt.id] = `${hours}h ${mins}m ${secs}s`;
          }
        }
      }
      setCountdown(countdowns);
    };
    updateCountdowns();
    const interval = setInterval(updateCountdowns, 1000);
    return () => clearInterval(interval);
  }, [scoutEvents]);

  const handleSendBroadcast = () => {
    if (!broadcastText.trim() || isMuted) return;
    const ann: Announcement = {
      id: Date.now().toString(),
      authorId: user?.id || 'unknown',
      text: broadcastText,
      timestamp: Date.now(),
      scope: broadcastScope,
      targetDepartment: broadcastScope === 'Department' ? targetDept : undefined,
      comments: []
    };
    onAddAnnouncement(ann);
    setBroadcastText('');
    setIsBroadcasting(false);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setNewComment(val);
    
    const cursorPosition = e.target.selectionStart || 0;
    const textBeforeCursor = val.slice(0, cursorPosition);
    const words = textBeforeCursor.split(/\s/);
    const lastWord = words[words.length - 1];
    
    if (lastWord.startsWith('@')) {
      setMentionFilter(lastWord.slice(1).toLowerCase());
    } else {
      setMentionFilter(null);
    }
  };

  const insertMention = (username: string) => {
    if (!commentInputRef.current) return;
    const val = newComment;
    const cursorPosition = commentInputRef.current.selectionStart || 0;
    const textBeforeCursor = val.slice(0, cursorPosition);
    const textAfterCursor = val.slice(cursorPosition);
    
    const words = textBeforeCursor.split(/\s/);
    words[words.length - 1] = `@${username} `;
    
    const newText = words.join(' ') + textAfterCursor;
    setNewComment(newText);
    setMentionFilter(null);
    commentInputRef.current.focus();
  };

  const filteredMentionUsers = useMemo(() => {
    if (mentionFilter === null) return [];
    return state.users.filter(u => !u.archived && (
      u.username.toLowerCase().includes(mentionFilter) || 
      u.name.toLowerCase().includes(mentionFilter)
    )).slice(0, 5);
  }, [mentionFilter, state.users]);

  const handleAddComment = () => {
    if (!newComment.trim() || !selectedAnnouncement || isMuted) return;
    
    const comment: Comment = {
      id: Date.now().toString(),
      userId: user?.id || 'unknown',
      text: newComment,
      timestamp: Date.now()
    };

    const updatedAnn = {
      ...selectedAnnouncement,
      comments: [comment, ...(selectedAnnouncement.comments || [])]
    };

    const mentionRegex = /@([a-zA-Z0-9._-]+)/g;
    let match;
    while ((match = mentionRegex.exec(newComment)) !== null) {
      const username = match[1].toLowerCase();
      const mentionedUser = state.users.find(u => u.username.toLowerCase() === username);
      if (mentionedUser && String(mentionedUser.id) !== String(user?.id)) {
        onNotify('broadcast:' + selectedAnnouncement.id, String(mentionedUser.id), `Mentioned you in a broadcast thread: "${newComment}"`);
      }
    }

    onUpdateAnnouncement(updatedAnn);
    setSelectedAnnouncement(updatedAnn);
    setNewComment('');
    setMentionFilter(null);
  };

  const renderCommentText = (text: string) => {
    const parts = text.split(/(@[a-zA-Z0-9._-]+)/g);
    return parts.map((part, i) => {
      if (part.startsWith('@')) {
        const username = part.slice(1).toLowerCase();
        const exists = state.users.some(u => u.username.toLowerCase() === username);
        if (exists) {
          return <span key={i} className="text-teamColor font-black bg-teamColor/10 px-1.5 py-0.5 rounded-lg border border-teamColor/20">{part}</span>;
        }
      }
      return part;
    });
  };

  return (
    <div className="w-full h-full animate-in fade-in duration-700">
      <div className="flex flex-col lg:flex-row justify-between items-start gap-4 mb-6">
        <div className="flex-1">
          <p className="text-[10px] font-black text-teamColor uppercase tracking-[0.2em]">Operational Dashboard</p>
          <h1 className="text-3xl md:text-4xl font-black text-slate-900 dark:text-white tracking-tighter uppercase leading-tight">Welcome, {user?.name.split(' ')[0]}</h1>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mt-2">
              <p className="text-slate-400 dark:text-slate-500 font-bold uppercase tracking-widest text-xs">Team {settings.teamNumber} • {settings.teamName}</p>
              <div className="h-4 w-[1px] bg-slate-200 dark:bg-slate-700"></div>
              <div className="flex items-center gap-2">
                <TrendingUp size={14} className="text-teamColor" />
                <span className="text-[10px] font-black text-slate-950 dark:text-white uppercase tracking-widest">Wk Effort: {currentWeekEffort} PTS</span>
              </div>
              <div className="h-4 w-[1px] bg-slate-200 dark:bg-slate-700"></div>
              <div className="flex items-center gap-2">
                <Clock size={14} className="text-teamColor" />
                <span className="text-[10px] font-black text-slate-950 dark:text-white uppercase tracking-widest">
                  Total Hours: {myTotalHours.hours > 0 ? `${myTotalHours.hours}h ${myTotalHours.mins}m` : `${myTotalHours.mins}m`}
                </span>
              </div>
          </div>
        </div>
        
        {(canBroadcastGlobal || canBroadcastDept) && (
          <button 
            onClick={() => {
              setIsBroadcasting(true);
              setBroadcastScope(canBroadcastGlobal ? 'Global' : 'Department');
            }}
            className="flex items-center gap-2.5 px-6 py-3 bg-teamColor text-white font-black rounded-2xl hover:opacity-90 shadow-lg shadow-teamColor/20 transition-all uppercase text-xs tracking-widest"
          >
            <Megaphone size={16} />
            New Broadcast
          </button>
        )}
      </div>

      {/*
        Column strategy, in two halves:

        Up to `xl` the count is fixed (1 then 2) because it has to divide the
        four cards evenly — an auto-fit that happened to land on 3 tracks left
        the fourth card orphaned beside two empty cells.

        From `xl` it switches to auto-fit. RequirementsCard, UpcomingCard and
        TeamHoursCard each render null when they have nothing to show, so the
        old hard `xl:grid-cols-4` left literal empty columns whenever fewer than
        four were visible; auto-fit collapses the unused tracks so the survivors
        widen to fill the row instead. At these widths there is always room for
        all four, so it never orphans.

        No `items-start` — stretching the cells to a common height means a short
        card (Team Hours runs ~120px against a ~350px row) fills its cell rather
        than leaving a hole of page background beneath it.
      */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-4 mb-6">
        <RequirementsCard className="h-full sm:max-h-[22rem]" />
        <UpcomingCard className="h-full sm:max-h-[22rem]" />
        <TeamHoursCard className="h-full sm:max-h-[22rem]" />

        {/* Announcements Preview in a compact column */}
        {/* Bounded rather than fixed at 300px, so it stretches to match its row
            instead of dictating the height. The cap is unconditional: a long
            briefing list runs ~940px, which on a shared row squeezed every other
            card and on single-column mobile buried the rest of the page behind a
            wall of scrolling (the old fixed h-[300px] capped it there too). The
            inner list scrolls past the cap. */}
        <section className="bg-slate-950 rounded-2xl md:rounded-[28px] p-6 flex flex-col h-full min-h-[15rem] max-h-[22rem]">
          <h2 className="text-xs font-black text-teamColor uppercase tracking-[0.3em] mb-4 flex items-center gap-2">
             <Megaphone size={16} /> Team Briefings
          </h2>
          <div className="flex-1 overflow-auto space-y-4 pr-2 kanban-scroll">
            {visibleAnnouncements.map(ann => {
              const author = state.users.find(u => u.id === ann.authorId);
              return (
                <div 
                  key={ann.id} 
                  onClick={() => setSelectedAnnouncement(ann)}
                  className="bg-white/5 border border-white/10 p-6 rounded-[24px] hover:bg-white/10 transition-all cursor-pointer group relative"
                >
                  {isCoach && (
                    <button
                      onClick={(e) => { e.stopPropagation(); handleDeleteAnnouncement(ann.id); }}
                      className="absolute top-3 right-3 p-1.5 text-white/20 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-all"
                      title="Delete announcement"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                  <p className="text-white text-xs font-bold leading-relaxed line-clamp-3 mb-4 italic">"{ann.text}"</p>
                  <div className="flex justify-between items-center border-t border-white/5 pt-3">
                     <span className="text-[8px] font-black text-teamColor uppercase tracking-widest">@{author?.username}</span>
                     <span className="text-[8px] font-bold text-slate-500 uppercase">{fmtDate(ann.timestamp)}</span>
                  </div>
                </div>
              );
            })}
            {visibleAnnouncements.length === 0 && (
                <div className="h-full flex flex-col items-center justify-center text-center">
                    <Megaphone size={32} className="text-white/5 mb-4" />
                    <p className="text-[10px] font-black text-white/20 uppercase tracking-[0.2em]">Static Stream</p>
                </div>
            )}
          </div>
        </section>
      </div>

      {scoutEvents.length > 0 && (
        <div className="mb-6">
          <h2 className="text-xs font-black text-teamColor uppercase tracking-[0.2em] mb-4 flex items-center gap-2">
            <Calendar size={14} /> Upcoming Events
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] gap-4">
            {scoutEvents.slice(0, 3).map(evt => {
              const countdownText = countdown[evt.id] || '';
              const isNow = countdownText === 'HAPPENING NOW';
              const isDone = countdownText === 'COMPLETED';
              return (
                <div
                  key={evt.id}
                  onClick={() => navigate('/scout', { state: { openEventId: evt.id } })}
                  className={`relative overflow-hidden rounded-2xl border-2 p-6 cursor-pointer transition-shadow hover:shadow-md ${
                    isNow ? 'border-green-300 bg-green-50 dark:bg-green-900/30 dark:border-green-700 hover:border-green-400' : isDone ? 'border-slate-200 bg-slate-50 dark:bg-slate-700/50 dark:border-slate-700 hover:border-slate-300' : 'border-teamColor/30 bg-white dark:bg-slate-800 dark:border-teamColor/20 hover:border-teamColor/70'
                  }`}
                >
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex-1 min-w-0">
                      <h3 className="text-sm font-black text-slate-900 dark:text-white uppercase tracking-tight truncate">{evt.name}</h3>
                      {evt.location && (
                        <p className="text-[10px] text-slate-400 dark:text-slate-500 font-bold uppercase tracking-widest mt-0.5 truncate">{evt.location}</p>
                      )}
                    </div>
                    {isNow && (
                      <span className="flex-shrink-0 ml-2 px-2.5 py-1 bg-green-600 text-white text-[9px] font-black uppercase tracking-widest rounded-lg animate-pulse">
                        Live
                      </span>
                    )}
                  </div>
                  <div className="flex items-end justify-between">
                    <div>
                      <p className="text-[9px] text-slate-400 dark:text-slate-500 font-bold uppercase tracking-widest">
                        {parseLocalDate(evt.startDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                        {evt.endDate && ` – ${parseLocalDate(evt.endDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`}
                      </p>
                    </div>
                    {!isDone && (
                      <p className={`text-lg font-black tabular-nums ${isNow ? 'text-green-600' : 'text-teamColor'}`}>
                        {countdownText}
                      </p>
                    )}
                    {isDone && (
                      <p className="text-sm font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest">Done</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {mySchedule && (
        <div className="mb-6">
          <h2 className="text-xs font-black text-teamColor uppercase tracking-[0.2em] mb-4 flex items-center gap-2">
            <Calendar size={14} /> My Event Schedule
          </h2>
          <div className="bg-white dark:bg-slate-800 rounded-2xl border-2 border-slate-100 dark:border-slate-700 p-6">
            <p className="text-[10px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-4">{mySchedule.event.name}</p>
            {mySchedule.assignments.length === 0 ? (
              <p className="text-sm text-slate-400 dark:text-slate-500 font-bold italic">No role assignments found for this event yet.</p>
            ) : (
              <div className="space-y-3">
                {mySchedule.assignments.map((a: any) => {
                  const color = ROLE_COLORS[a.role] || 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300';
                  return (
                    <div key={a.id} className="flex items-center gap-4">
                      <span className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest flex-shrink-0 ${color}`}>
                        {a.role}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-700 dark:text-slate-300">Matches {a.fromMatch}–{a.toMatch}</p>
                        {a.notes && <p className="text-xs text-slate-400 dark:text-slate-500 truncate">{a.notes}</p>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-900 dark:text-white tracking-tight uppercase flex items-center gap-2">
              <Clock size={18} className="text-teamColor" /> My Active Tasks
            </h2>
            <span className="px-4 py-1 bg-teamColor text-white text-[10px] font-black rounded-full shadow-lg">
              {myTasks.length} PENDING
            </span>
          </div>

          <div className="max-h-[420px] overflow-auto pr-2 kanban-scroll space-y-4">
            {myTasks.length > 0 ? myTasks.map(task => (
              <button
                key={task.id}
                onClick={() => onTaskClick(task)}
                className="w-full text-left bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm hover:shadow-xl hover:border-teamColor/50 dark:hover:border-teamColor/50 hover:scale-[1.01] transition-all group"
              >
                <div className="flex justify-between items-start mb-4">
                  <div className="flex gap-2">
                    <span className={`text-[9px] font-black px-3 py-1 rounded-full uppercase ${PRIORITY_COLORS[task.priority]}`}>
                      {task.priority}
                    </span>
                    <span className="text-[9px] font-black px-3 py-1 bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 rounded-full uppercase">
                      {task.effort} PTS
                    </span>
                  </div>
                  {task.dueDate && (
                    <span className="text-[10px] font-black text-slate-400 dark:text-slate-500 group-hover:text-teamColor transition-colors">
                      DUE {parseLocalDate(task.dueDate).toLocaleDateString([])}
                    </span>
                  )}
                </div>
                <h3 className="text-base font-black text-slate-900 dark:text-white mb-1 group-hover:text-teamColor transition-colors">
                  {task.title.toUpperCase()}
                </h3>
                <p className="text-slate-400 dark:text-slate-500 text-sm line-clamp-1 mb-6">
                  {task.description}
                </p>
                <div className="flex items-center justify-between pt-6 border-t border-slate-50 dark:border-slate-700/50">
                  <div className="flex gap-1">
                    {task.departments.map(d => (
                      <span key={d} className="text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-tighter">{d}</span>
                    ))}
                  </div>
                  <ArrowRight size={18} className="text-slate-200 dark:text-slate-700 group-hover:text-teamColor group-hover:translate-x-2 transition-all" />
                </div>
              </button>
            )) : (
              <div className="bg-white dark:bg-slate-800 p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center text-center">
                <CheckCircle size={48} className="text-slate-100 dark:text-slate-700 mb-4" />
                <p className="text-lg font-black text-slate-300 dark:text-slate-600 uppercase tracking-widest">All Clear</p>
                <p className="text-slate-400 dark:text-slate-500 text-sm mt-1">No tasks assigned to you right now.</p>
              </div>
            )}
          </div>
        </section>

        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-900 dark:text-white tracking-tight uppercase flex items-center gap-2">
              <Bell size={18} className="text-teamColor" /> Notifications
            </h2>
            <span className="text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest">Personal Mentions</span>
          </div>

          <div className="max-h-[420px] overflow-auto pr-2 kanban-scroll space-y-4">
            {myNotifications.length > 0 ? myNotifications.map(n => {
              const isBroadcast = n.message.startsWith('[broadcast:');
              const broadcastMatch = n.message.match(/^\[broadcast:(\d+)\]\s*/);
              const displayMessage = broadcastMatch ? n.message.replace(broadcastMatch[0], '') : n.message;
              const broadcastId = broadcastMatch ? broadcastMatch[1] : null;
              // Event invites carry `[event:ID]`; older ones only have the wording.
              const eventMatch = n.message.match(/^\[event:(\d+)\]\s*/);
              const isInvite = !!eventMatch || n.message.startsWith("You've been invited to");
              const inviteEventId = eventMatch ? eventMatch[1] : null;
              // Social media notifications carry `[social:tab:postId]` and open the post.
              const social = !isBroadcast && !eventMatch ? parseSocialNotification(n.message) : null;
              const messageText = social ? social.text : eventMatch ? displayMessage.replace(eventMatch[0], '') : displayMessage;
              const openSocial = () => {
                if (!social) return;
                if (!n.read) onClearNotification(String(n.id));
                navigate(socialLinkPath(social));
              };
              const openInvite = () => {
                if (!n.read) onClearNotification(String(n.id));
                navigate(inviteEventId ? `/calendar?event=${inviteEventId}` : '/calendar');
              };
              
              return (
              <div 
                key={n.id} 
                className={`p-5 rounded-2xl border transition-all flex items-start gap-4 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 ${!n.read ? 'shadow-lg border-l-4 border-l-red-600' : 'opacity-60'}`}
              >
                <div className={`w-12 h-12 rounded-2xl flex-shrink-0 flex items-center justify-center font-black ${isBroadcast ? 'bg-slate-900 dark:bg-slate-700 text-white' : 'bg-teamColor/10 text-teamColor'}`}>
                  {isBroadcast ? <Megaphone size={20} /> : isInvite ? <Calendar size={20} /> : social ? <Share2 size={20} /> : <MessageSquare size={20} />}
                </div>
                <div className="flex-1">
                  <div className="flex justify-between items-start mb-1">
                    <p className="text-sm font-black text-slate-900 dark:text-white uppercase">
                      {isBroadcast ? 'Briefing Mention' : isInvite ? 'Event Invite' : social ? (social.tab === 'review' ? 'Post to Review' : 'Social Post') : 'Mission Mention'}
                    </p>
                    <time
                      dateTime={new Date(n.timestamp).toISOString()}
                      className="text-[10px] font-bold text-slate-400 dark:text-slate-500 whitespace-nowrap ml-2"
                    >
                      {fmtDateTime(n.timestamp, {
                        weekday: 'short', month: 'short', day: 'numeric',
                        ...(new Date(n.timestamp).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
                        hour: 'numeric', minute: '2-digit',
                      })}
                    </time>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400 text-sm mb-4 leading-relaxed italic">
                    <span className="font-bold text-slate-900 dark:text-white not-italic">@{state.users.find(u => String(u.id) === String(n.fromUserId))?.username || 'System'}</span>: "{messageText.length > 80 ? messageText.substring(0, 80) + '...' : messageText}"
                  </p>
                  <div className="flex gap-4">
                    {social ? (
                      <button
                        onClick={openSocial}
                        className="text-[10px] font-black text-teamColor uppercase tracking-widest hover:underline"
                      >
                        {social.tab === 'review' ? 'Review Post' : social.tab === 'accounts' ? 'Open Accounts' : 'View Post'}
                      </button>
                    ) : isInvite ? (
                      <button
                        onClick={openInvite}
                        className="text-[10px] font-black text-teamColor uppercase tracking-widest hover:underline"
                      >
                        View Event
                      </button>
                    ) : isBroadcast ? (
                       <button 
                        onClick={() => {
                            const ann = state.announcements.find(a => String(a.id) === broadcastId);
                            if (ann) setSelectedAnnouncement(ann);
                        }}
                        className="text-[10px] font-black text-teamColor uppercase tracking-widest hover:underline"
                      >
                        Launch Discussion
                      </button>
                    ) : (
                      <button 
                        onClick={() => {
                          const task = state.tasks.find(t => String(t.id) === String(n.taskId));
                          if (task) onTaskClick(task);
                        }}
                        className="text-[10px] font-black text-teamColor uppercase tracking-widest hover:underline"
                      >
                        Examine Task
                      </button>
                    )}
                    {/* Acknowledge only clears — for invites too. Opening the
                        event is View Event's job (which also clears). */}
                    {!n.read && (
                      <button
                        onClick={() => onClearNotification(String(n.id))}
                        className="text-[10px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest hover:text-slate-600 dark:hover:text-slate-300"
                      >
                        Acknowledge
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}) : (
              <div className="bg-white dark:bg-slate-800 p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center text-center">
                <Bell size={48} className="text-slate-100 dark:text-slate-700 mb-4" />
                <p className="text-lg font-black text-slate-300 dark:text-slate-600 uppercase tracking-widest">No Alerts</p>
                <p className="text-slate-400 dark:text-slate-500 text-sm mt-1">You're caught up with all mentions.</p>
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="mt-6 bg-white dark:bg-slate-800 rounded-2xl md:rounded-[28px] border border-slate-200 dark:border-slate-700 p-6 shadow-sm overflow-hidden flex flex-col h-[300px]">
          <div className="flex items-center justify-between mb-4">
              <div>
                  <h2 className="text-sm font-black text-slate-900 dark:text-white tracking-tight uppercase flex items-center gap-2">
                      <BarChart3 size={18} className="text-teamColor" /> System Velocity
                  </h2>
                  <p className="text-[10px] text-slate-400 dark:text-slate-500 font-bold uppercase tracking-widest mt-1">Accomplished Effort Points per Week</p>
              </div>
          </div>
          <div className="flex-1 -ml-8">
              <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={velocityData} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
                      <defs>
                          <linearGradient id="colorPoints" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor={settings.themeColor} stopOpacity={0.3}/>
                              <stop offset="95%" stopColor={settings.themeColor} stopOpacity={0}/>
                          </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" className="opacity-10" />
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10, fontWeight: 900, fill: '#94A3B8' }} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fontWeight: 900, fill: '#94A3B8' }} />
                      <Tooltip
                          contentStyle={{ backgroundColor: '#0F172A', border: 'none', borderRadius: '16px', padding: '12px 16px', boxShadow: '0 10px 25px -5px rgba(0,0,0,0.3)' }}
                          itemStyle={{ color: '#FFFFFF', fontWeight: 900, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.1em' }}
                          labelStyle={{ color: settings.themeColor, fontWeight: 900, fontSize: '8px', marginBottom: '4px', textTransform: 'uppercase' }}
                      />
                      <Area type="monotone" dataKey="points" stroke={settings.themeColor} strokeWidth={4} fillOpacity={1} fill="url(#colorPoints)" />
                  </AreaChart>
              </ResponsiveContainer>
          </div>
      </section>

      {selectedAnnouncement && (
         <Modal onClose={closeThread} z={110} label="Announcement discussion">
          <div className="bg-white dark:bg-slate-800 rounded-[40px] w-full max-w-2xl h-[80vh] flex flex-col shadow-2xl overflow-hidden border-t-8 border-teamColor">
             <div className="p-8 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between">
                <div>
                   <h2 className="text-2xl font-black text-slate-900 dark:text-white tracking-tighter uppercase">Broadcast Thread</h2>
                   <p className="text-xs text-slate-400 dark:text-slate-500 font-bold uppercase tracking-widest mt-1">Briefing Discussion Sector</p>
                </div>
                <div className="flex items-center gap-2">
                  {isCoach && (
                    <button 
                      onClick={() => handleDeleteAnnouncement(selectedAnnouncement.id)}
                      className="p-3 bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 rounded-xl transition-all"
                      title="Delete announcement"
                    >
                      <Trash2 size={20} />
                    </button>
                  )}
                  <button onClick={closeThread} aria-label="Close" className="p-3 bg-slate-50 dark:bg-slate-700 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded-xl transition-all">
                    <X size={24} />
                  </button>
                </div>
             </div>

             <div className="flex-1 overflow-auto p-8 space-y-8 kanban-scroll">
                <div className="bg-slate-950 text-white p-5 rounded-2xl shadow-xl border border-white/5">
                   <div className="flex items-center gap-3 mb-4">
                      <div className="w-8 h-8 bg-teamColor rounded-lg flex items-center justify-center font-black text-xs">
                         {state.users.find(u => u.id === selectedAnnouncement.authorId)?.name[0]}
                      </div>
                      <div>
                         <p className="text-[10px] font-black uppercase tracking-tight">{state.users.find(u => u.id === selectedAnnouncement.authorId)?.name}</p>
                         <p className="text-[8px] font-bold text-teamColor uppercase tracking-widest mt-0.5">Originator</p>
                      </div>
                   </div>
                   <p className="text-lg font-bold leading-relaxed italic">"{selectedAnnouncement.text}"</p>
                </div>

                <div className="space-y-6">
                    <h3 className="text-xs font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest flex items-center gap-2">
                       <MessageSquare size={14} /> Team Response
                    </h3>
                    <div className="space-y-4">
                       {selectedAnnouncement.comments?.map(c => {
                          const author = state.users.find(u => u.id === c.userId);
                          return (
                            <div key={c.id} className="bg-slate-50 dark:bg-slate-700/50 p-6 rounded-[24px] border border-slate-100 dark:border-slate-700 group">
                               <div className="flex justify-between items-center mb-2">
                                  <span className="text-[10px] font-black text-slate-900 dark:text-white uppercase tracking-widest">{author?.name}</span>
                                  <div className="flex items-center gap-2">
                                    <span className="text-[8px] text-slate-400 dark:text-slate-500 font-bold uppercase">{fmtTime(c.timestamp)}</span>
                                    {isCoach && (
                                      <button 
                                        onClick={() => deleteAnnouncementComment(c.id)}
                                        className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 transition-all"
                                        title="Delete comment"
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    )}
                                  </div>
                               </div>
                               <div className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed font-medium">
                                 {renderCommentText(c.text)}
                               </div>
                            </div>
                          );
                       })}
                    </div>
                </div>
             </div>

             <div className="p-8 border-t border-slate-100 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/50 relative">
                {/* Mention Dropdown */}
                {mentionFilter !== null && filteredMentionUsers.length > 0 && (
                  <div className="absolute bottom-[80px] left-8 right-8 z-20 bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-2xl shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-2">
                    {filteredMentionUsers.map(u => (
                      <button 
                        key={u.id}
                        onClick={() => insertMention(u.username)}
                        className="w-full p-4 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-600 text-left transition-colors border-b border-slate-100 dark:border-slate-600 last:border-0"
                      >
                        <div className="w-8 h-8 rounded-lg bg-teamColor text-white flex items-center justify-center font-black text-[10px]">
                          {u.name[0]}
                        </div>
                        <div>
                          <p className="text-xs font-black text-slate-900 dark:text-white uppercase">@{u.username}</p>
                          <p className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase">{u.name}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex gap-3">
                   <div className="relative flex-1">
                      <input 
                         ref={commentInputRef}
                         value={newComment}
                         onChange={handleInputChange}
                         onKeyDown={(e) => e.key === 'Enter' && handleAddComment()}
                         placeholder="Post response... @handle"
                         className="w-full text-sm p-5 bg-white dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-[24px] outline-none focus:border-teamColor dark:text-white transition-all pr-12 font-medium"
                      />
                      <AtSign size={16} className="absolute right-5 top-1/2 -translate-y-1/2 text-slate-300 dark:text-slate-500" />
                   </div>
                   <button 
                    onClick={handleAddComment}
                    className="px-8 bg-teamColor text-white rounded-[24px] hover:opacity-90 shadow-lg shadow-teamColor/20 transition-all flex items-center justify-center"
                   >
                      <Plus size={24} />
                   </button>
                </div>
             </div>
          </div>
         </Modal>
      )}

      {/* Broadcast Create Modal */}
      {isBroadcasting && (
        <Modal onClose={closeBroadcast} z={100} label="New broadcast">
          <div className="bg-white dark:bg-slate-800 rounded-[40px] w-full max-w-xl p-12 shadow-2xl border-t-8 border-teamColor">
            <div className="flex justify-between items-start mb-8">
              <div>
                <h2 className="text-3xl font-black text-slate-900 dark:text-white tracking-tighter uppercase">Initialize Broadcast</h2>
                <p className="text-xs text-slate-400 dark:text-slate-500 font-bold uppercase tracking-widest mt-1">Operational Intel Transmission</p>
              </div>
              <button onClick={closeBroadcast} aria-label="Close" className="p-3 bg-slate-50 dark:bg-slate-700 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded-xl transition-all">
                <X size={24} />
              </button>
            </div>

            <div className="space-y-6">
              <div className="flex bg-slate-100 dark:bg-slate-900/50 p-1.5 rounded-2xl border border-slate-200 dark:border-slate-700">
                {canBroadcastGlobal && (
                  <button 
                    onClick={() => setBroadcastScope('Global')}
                    className={`flex-1 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${broadcastScope === 'Global' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300'}`}
                  >
                    Global
                  </button>
                )}
                {canBroadcastDept && (
                  <button 
                    onClick={() => setBroadcastScope('Department')}
                    className={`flex-1 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${broadcastScope === 'Department' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300'}`}
                  >
                    Department
                  </button>
                )}
              </div>

              {broadcastScope === 'Department' && (
                <div className="space-y-2">
                  <label className="block text-[10px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest ml-2">Select Target Sector</label>
                  <select 
                    value={targetDept}
                    onChange={(e) => setTargetDept(e.target.value as Department)}
                    className="w-full p-5 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-[24px] outline-none font-black text-xs uppercase dark:text-white"
                  >
                    {state.currentUser?.roles.some(r => r === Role.TeamCaptain || r === Role.Coach) 
                      ? settings.departments.map(d => <option key={d.name} value={d.name} className="dark:bg-slate-800">{d.name}</option>)
                      : user?.departments.map(d => <option key={d} value={d} className="dark:bg-slate-800">{d}</option>)
                    }
                  </select>
                </div>
              )}

              <div className="space-y-2">
                <label className="block text-[10px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest ml-2">Intel Stream (Message)</label>
                <textarea 
                  autoFocus
                  value={broadcastText}
                  onChange={(e) => setBroadcastText(e.target.value)}
                  placeholder="Type briefing message..."
                  className="w-full h-40 p-8 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-[32px] outline-none focus:border-teamColor transition-all font-bold text-slate-700 dark:text-white resize-none"
                />
              </div>

              <button 
                onClick={handleSendBroadcast}
                disabled={!broadcastText.trim()}
                className="w-full py-6 bg-teamColor text-white font-black rounded-[32px] hover:opacity-90 shadow-2xl shadow-teamColor/20 transition-all uppercase tracking-[0.2em] text-sm flex items-center justify-center gap-3 disabled:opacity-50"
              >
                <Send size={18} />
                Commence Transmission
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default Home;
