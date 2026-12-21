import React, { useMemo, useState } from 'react';
import { TaskStatus } from '../../../types';
import { onLiveBoard } from '../../../utils/tasks';
import { rememberedBoardStorageKey } from '../../../utils/boardSelection';
import { presentEntries, workingOnLabel, hasNoTask } from '../../../utils/presence';
import { summarizeBoard, byAttention, shortAgo, type BoardHealth } from '../../../utils/warRoom';
import Dashboard from '../../Dashboard';
import { MetroPage, Figures, Figure, Section, Row, Bar, Empty, Classic, initials } from '../kit';
import { useMetroFrame } from '../MetroFrame';

/**
 * War room, in Metro: the week's numbers far back, every live board at the screen sorted by
 * what needs a coach first, and the room (who's here, on what) on the middle layer. "floor"
 * is the classic war room (live task feed, timers, projector view).
 */

type Props = React.ComponentProps<typeof Dashboard> & { onTaskClick: (t: any) => void };
const HEALTH: Record<BoardHealth, string> = { red: '#e51400', amber: '#e3a21a', green: '#60a917' };
const HEALTH_WORD: Record<BoardHealth, string> = { red: 'needs help', amber: 'watch', green: 'on track' };

const MetroWarRoom: React.FC<Props> = (props) => {
  const { state, onTaskClick } = props;
  const { go } = useMetroFrame();
  const [pivot, setPivot] = useState('boards');
  const live = useMemo(() => onLiveBoard(state.tasks, state.projects), [state.tasks, state.projects]);
  const boards = useMemo(() => state.projects.filter(p => !p.archived && p.showInWarRoom)
    .map(p => summarizeBoard(p, state.tasks)).sort(byAttention), [state.projects, state.tasks]);
  const here = presentEntries(state.timeEntries);
  const name = (id: string) => state.users.find(u => u.id === id)?.name || 'someone';

  const weekStart = new Date(); weekStart.setDate(weekStart.getDate() - weekStart.getDay()); weekStart.setHours(0, 0, 0, 0);
  const points = live.reduce((a, t) => a + (t.status === TaskStatus.Complete && t.completedAt && t.completedAt >= weekStart.getTime() ? t.effort || 0 : 0), 0);
  const active = live.filter(t => t.status === TaskStatus.InProgress).length;
  const blocked = live.filter(t => t.status === TaskStatus.Blocked);
  const recent = live.filter(t => t.status === TaskStatus.Complete && t.completedAt).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0)).slice(0, 6);

  return (
    <MetroPage
      title="war room"
      pivots={['boards', 'blocked', 'floor']} pivot={pivot} onPivot={setPivot}
      hero={pivot !== 'floor' && (
        <Figures>
          <Figure value={points} label="points this week" tone="accent" />
          <Figure value={active} label="in progress" />
          <Figure value={blocked.length} label="blocked" tone={blocked.length ? 'warn' : undefined} onClick={() => setPivot('blocked')} />
          <Figure value={here.length} label="here now" tone={here.length ? 'good' : undefined} />
        </Figures>
      )}
      aside={pivot !== 'floor' && (
        <>
          <Section title={`in the room · ${here.length}`}>
            {here.length ? (
              <div className="mp-list">
                {here.map(e => (
                  <Row key={e.id} mark={initials(name(e.userId))} title={name(e.userId)}
                    sub={workingOnLabel(e) || (hasNoTask(e) ? 'not on a task yet' : '')}
                    side={shortAgo(new Date(e.checkInAt).getTime())} />
                ))}
              </div>
            ) : <Empty>nobody's clocked in.</Empty>}
          </Section>
          <Section title="just finished">
            {recent.length ? recent.map(t => (
              <Row key={t.id} title={t.title} sub={`${t.effort || 0} pt · ${shortAgo(t.completedAt!)}`} onClick={() => onTaskClick(t)} />
            )) : <Empty>nothing finished yet.</Empty>}
          </Section>
        </>
      )}
    >
      {pivot === 'boards' && (
        <Section title="boards, most in need first">
          {boards.length ? (
            <div className="mp-list">
              {boards.map(b => (
                <Row key={b.project.id} color={HEALTH[b.health]} mark={`${b.percentDone}`}
                  title={b.project.name}
                  sub={[
                    HEALTH_WORD[b.health],
                    `${b.openCount} open`,
                    b.blocked.length ? `${b.blocked.length} blocked` : '',
                    b.overdue.length ? `${b.overdue.length} late` : '',
                    b.nextDue ? `next due: ${b.nextDue.title}` : '',
                  ].filter(Boolean).join(' · ')}
                  side={b.lastActivity ? shortAgo(b.lastActivity) : 'no activity'}
                  onClick={() => { try { localStorage.setItem(rememberedBoardStorageKey(state.currentUser?.id || 'anonymous'), b.project.id); } catch { /* private mode */ } go('/boards'); }}>
                  <Bar value={b.percentDone} color={HEALTH[b.health]} label={`${b.percentDone}% done`} />
                </Row>
              ))}
            </div>
          ) : <Empty>no boards in the war room.</Empty>}
        </Section>
      )}
      {pivot === 'blocked' && (
        <Section title="blocked">
          {blocked.length ? (
            <div className="mp-list">
              {blocked.map(t => (
                <Row key={t.id} color="#e3a21a" mark="!" title={t.title}
                  sub={`${state.projects.find(p => p.id === t.projectId)?.name || ''}${t.blockedReason ? ` · ${t.blockedReason}` : ''}`}
                  side={t.assignees.map(name).join(', ')} onClick={() => onTaskClick(t)} />
              ))}
            </div>
          ) : <Empty>nothing's blocked.</Empty>}
        </Section>
      )}
      {pivot === 'floor' && <Classic><Dashboard {...props} /></Classic>}
    </MetroPage>
  );
};

export default MetroWarRoom;
