import React, { useEffect, useMemo, useState } from 'react';
import { Megaphone, Trash2 } from 'lucide-react';
import { Announcement, Comment, Department, Role, Task, TaskStatus } from '../../../types';
import { onLiveBoard } from '../../../utils/tasks';
import { api } from '../../../services/api';
import { confirmDialog } from '../../ui/feedback';
import Home from '../../Home';
import { MetroPage, Figures, Figure, Section, Row, Empty, MButton, Classic, Chips, relTime, initials, useBarActions } from '../kit';

/**
 * The feed, in Metro: announcements and their threads at the screen, the counts behind, and
 * your own tasks and next events on the middle layer. "classic" is the old home page (charts,
 * team progress, requirements).
 */

type Props = React.ComponentProps<typeof Home>;

const MetroFeed: React.FC<Props> = (props) => {
  const { state, onTaskClick, onClearNotification, onAddAnnouncement, onUpdateAnnouncement, onDeleteAnnouncement, onNotify } = props;
  const me = state.currentUser;
  const roles = (me?.roles || []) as Role[];
  const muted = !!me?.muted;
  const canGlobal = !muted && (roles.includes(Role.TeamCaptain) || roles.includes(Role.Coach));
  const canDept = canGlobal || (!muted && roles.includes(Role.DepartmentHead));
  const [pivot, setPivot] = useState('news');
  const name = (id: string) => state.users.find(u => String(u.id) === String(id))?.name || 'someone';

  const news = useMemo(() => state.announcements
    .filter(a => a.scope === 'Global' || (a.scope === 'Department' && me?.departments.includes(a.targetDepartment!)))
    .sort((a, b) => b.timestamp - a.timestamp), [state.announcements, me]);
  const unread = state.notifications.filter(n => !n.read && String(n.toUserId) === String(me?.id));
  const mine = useMemo(() => onLiveBoard(state.tasks, state.projects)
    .filter(t => t.assignees.includes(me?.id || '') && t.status !== TaskStatus.Complete), [state.tasks, state.projects, me]);

  const [upcoming, setUpcoming] = useState<any[]>([]);
  useEffect(() => { api.events.myUpcoming().then(l => setUpcoming(l || [])).catch(() => {}); }, []);

  // ---- Writing ----
  const [composing, setComposing] = useState(false);
  const [text, setText] = useState('');
  const [scope, setScope] = useState<'everyone' | 'my department'>(canGlobal ? 'everyone' : 'my department');
  const myDept = (me?.departments[0] || '') as Department;
  const post = () => {
    if (!text.trim()) return;
    const dept = scope === 'my department';
    onAddAnnouncement({ id: String(Date.now()), authorId: me?.id || 'unknown', text: text.trim(), timestamp: Date.now(),
      scope: dept ? 'Department' : 'Global', targetDepartment: dept ? myDept : undefined, comments: [] });
    setText(''); setComposing(false);
  };

  // ---- Threads ----
  const [open, setOpen] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const sendReply = (ann: Announcement) => {
    if (!reply.trim() || muted) return;
    const c: Comment = { id: String(Date.now()), userId: me?.id || 'unknown', text: reply.trim(), timestamp: Date.now() };
    for (const m of reply.matchAll(/@([a-zA-Z0-9._-]+)/g)) {
      const u = state.users.find(x => x.username.toLowerCase() === m[1].toLowerCase());
      if (u && String(u.id) !== String(me?.id)) onNotify('broadcast:' + ann.id, String(u.id), `Mentioned you in a broadcast thread: "${reply.trim()}"`);
    }
    onUpdateAnnouncement({ ...ann, comments: [c, ...(ann.comments || [])] });
    setReply('');
  };
  const remove = async (ann: Announcement) => {
    if (await confirmDialog({ title: 'Delete this announcement?', confirmLabel: 'Delete', danger: true })) onDeleteAnnouncement(ann.id);
  };

  useBarActions(canDept && pivot === 'news' ? [
    { icon: <Megaphone size={18} strokeWidth={1.6} />, label: 'announce', onClick: () => setComposing(true) },
  ] : null);

  const openTaskFromAlert = (taskId: string, id: string) => {
    const t = state.tasks.find(x => x.id === String(taskId));
    if (t) onTaskClick(t);
    onClearNotification(id);
  };

  return (
    <MetroPage
      title="feed"
      pivots={['news', 'alerts', 'classic']} pivot={pivot} onPivot={setPivot}
      hero={pivot !== 'classic' && (
        <Figures>
          <Figure value={news.length} label="announcements" />
          <Figure value={unread.length} label="unread alerts" tone={unread.length ? 'accent' : undefined} onClick={() => setPivot('alerts')} />
          <Figure value={mine.length} label="my open tasks" />
          <Figure value={upcoming.length} label="events signed up" />
        </Figures>
      )}
      aside={pivot !== 'classic' && (
        <>
          <Section title="my tasks">
            {mine.length ? mine.slice(0, 6).map((t: Task) => (
              <Row key={t.id} title={t.title} sub={`${t.status.toLowerCase()}${t.dueDate ? ` · due ${t.dueDate}` : ''}`} onClick={() => onTaskClick(t)} />
            )) : <Empty>nothing assigned to you.</Empty>}
          </Section>
          <Section title="coming up">
            {upcoming.length ? upcoming.slice(0, 5).map((e: any) => (
              <Row key={`${e.id}-${e.startDate}`} title={e.title} sub={[e.startDate, e.startTime, e.location].filter(Boolean).join(' · ')} />
            )) : <Empty>no sign-ups yet.</Empty>}
          </Section>
        </>
      )}
    >
      {pivot === 'news' && (
        <>
          {composing && (
            <Section title="new announcement">
              <div style={{ display: 'grid', gap: 12 }}>
                <textarea className="mp-field" autoFocus value={text} onChange={e => setText(e.target.value)} placeholder="what does the team need to know?" />
                {canGlobal && myDept && <Chips label="Who sees it" options={['everyone', 'my department'] as const} value={scope} onChange={v => setScope(v as typeof scope)} />}
                <div className="mp-tools">
                  <MButton solid disabled={!text.trim()} onClick={post}>post</MButton>
                  <MButton onClick={() => { setComposing(false); setText(''); }}>cancel</MButton>
                </div>
              </div>
            </Section>
          )}
          <Section title="announcements">
            {news.length ? (
              <div className="mp-list" style={{ gap: 18 }}>
                {news.map(a => {
                  const isOpen = open === a.id;
                  const mineToDelete = String(a.authorId) === String(me?.id) || roles.includes(Role.Coach);
                  return (
                    <article key={a.id} className="mp-card">
                      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
                        <span className="mp-row-mark" style={{ background: 'var(--m-accent)' }}>{initials(name(a.authorId))}</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <p className="mp-meta">{name(a.authorId)} · {a.scope === 'Global' ? 'everyone' : a.targetDepartment?.toLowerCase()} · {relTime(a.timestamp)}</p>
                          <p className="mp-text" style={{ margin: '4px 0 8px' }}>{a.text}</p>
                          <div className="mp-tools">
                            <button type="button" className="mp-link" onClick={() => { setOpen(isOpen ? null : a.id); setReply(''); }}>
                              {isOpen ? 'hide thread' : `${a.comments?.length || 0} ${a.comments?.length === 1 ? 'reply' : 'replies'}`}
                            </button>
                            {mineToDelete && <button type="button" className="mp-link" onClick={() => remove(a)} aria-label="Delete announcement"><Trash2 size={14} /></button>}
                          </div>
                        </div>
                      </div>
                      {isOpen && (
                        <div style={{ display: 'grid', gap: 10, marginTop: 14, paddingLeft: 58 }}>
                          {!muted && (
                            <div style={{ display: 'flex', gap: 8 }}>
                              <input className="mp-field" value={reply} onChange={e => setReply(e.target.value)} placeholder="reply… @username to mention"
                                onKeyDown={e => { if (e.key === 'Enter') sendReply(a); }} />
                              <MButton solid disabled={!reply.trim()} onClick={() => sendReply(a)}>send</MButton>
                            </div>
                          )}
                          {(a.comments || []).map(c => (
                            <div key={c.id}>
                              <p className="mp-meta">{name(c.userId)} · {relTime(c.timestamp)}</p>
                              <p className="mp-text" style={{ margin: 0, fontSize: 15 }}>{c.text}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : <Empty>no announcements yet.</Empty>}
          </Section>
        </>
      )}
      {pivot === 'alerts' && (
        <Section title="alerts">
          {unread.length ? (
            <div className="mp-list">
              {unread.sort((a, b) => b.timestamp - a.timestamp).map(n => (
                <div key={n.id} className="mp-rowwrap">
                  <Row mark={initials(name(n.fromUserId))} title={n.message} sub={`${name(n.fromUserId)} · ${relTime(n.timestamp)}`}
                    onClick={() => openTaskFromAlert(n.taskId, n.id)} />
                  <button type="button" className="mp-link" onClick={() => onClearNotification(n.id)}>clear</button>
                </div>
              ))}
            </div>
          ) : <Empty>you're all caught up.</Empty>}
        </Section>
      )}
      {pivot === 'classic' && <Classic><Home {...props} /></Classic>}
    </MetroPage>
  );
};

export default MetroFeed;
