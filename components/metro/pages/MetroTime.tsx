import React, { useEffect, useMemo, useState } from 'react';
import { LogIn, LogOut } from 'lucide-react';
import TimeTracking from '../../TimeTracking';
import { api } from '../../../services/api';
import { hasAnyRole, LEADERSHIP_ALL, CLASS_MEMBER_ROLE } from '../../../shared/roles';
import { HOUR_CATEGORY_LABELS, type HourCategory } from '../../../shared/hourCategories';
import { isClassCheckInWindowOpen, isSchoolDay } from '../../../utils/dates';
import { presentEntries, workingOnLabel } from '../../../utils/presence';
import { errorMessage } from '../../../utils/errors';
import { toast } from '../../ui/feedback';
import { MetroPage, Figures, Figure, Section, Row, Empty, MButton, Classic, Chips, initials, useBarActions } from '../kit';

/**
 * Time, in Metro: your clock at the screen (in, out, and how long), your hours and the room's
 * size behind it, and who's here on the middle layer. Leaders get the check-ins waiting for
 * them. "tools" is the classic page: picking a task while clocking in, crew moves, edits,
 * bulk hours, general tasks and the team's tables.
 */

type Props = React.ComponentProps<typeof TimeTracking>;
const hrs = (min: number) => (min / 60).toFixed(min >= 600 ? 0 : 1);
const fmtClock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`;
};

const MetroTime: React.FC<Props> = (props) => {
  const { state, onRefresh } = props;
  const me = state.currentUser;
  const myId = parseInt(me?.id || '0');
  const leader = hasAnyRole(me?.roles ?? [], LEADERSHIP_ALL);
  const classMember = hasAnyRole(me?.roles ?? [], [CLASS_MEMBER_ROLE]);
  const [pivot, setPivot] = useState('clock');
  const name = (id: string) => state.users.find(u => String(u.id) === String(id))?.name || 'someone';

  const mine = state.timeEntries.find(e => String(e.userId) === String(me?.id) && e.status !== 'completed');
  const here = presentEntries(state.timeEntries);
  const waiting = state.timeEntries.filter(e => e.status === 'pending_check_in' || e.status === 'pending_check_out');

  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!mine) return; const id = window.setInterval(() => setNow(Date.now()), 15000); return () => window.clearInterval(id); }, [mine]);
  const since = mine ? new Date(mine.checkInAt).getTime() : 0;

  const [hours, setHours] = useState<{ rows: any[]; totals: Record<string, number> } | null>(null);
  const loadHours = () => api.hours.mine().then(setHours).catch(() => {});
  useEffect(() => { loadHours(); }, []);

  // ---- Clocking in: shop, class (in its window), or an event open for clocking today ----
  const [choosing, setChoosing] = useState(false);
  const [events, setEvents] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const openChooser = () => { setChoosing(true); api.events.clockableEvents().then(l => setEvents(l || [])).catch(() => setEvents([])); };
  const options = useMemo(() => {
    const o: { key: string; label: string; kind: string; event?: any; locked?: boolean }[] = [{ key: 'shop', label: 'shop', kind: 'shop' }];
    if (classMember && isSchoolDay() && !events.some(e => e.type === 'class')) o.push({ key: 'class', label: 'class', kind: 'class', locked: !isClassCheckInWindowOpen() });
    events.forEach(e => o.push({ key: `ev-${e.id}`, label: e.title, kind: e.type, event: e, locked: e.type === 'class' && classMember && !isClassCheckInWindowOpen() }));
    return o;
  }, [events, classMember]);
  const [choice, setChoice] = useState('shop');
  const checkIn = async () => {
    const opt = options.find(o => o.label === choice && !o.locked) || options[0];
    setBusy(true);
    try {
      await api.timeEntries.checkIn(myId, opt.event ? { kind: opt.event.type, calendarEventId: opt.event.id } : { kind: opt.kind });
      setChoosing(false);
      onRefresh();
    } catch (e) { toast.error(errorMessage(e, 'Could not check in. Try again.')); }
    setBusy(false);
  };
  const checkOut = async () => {
    if (!mine) return;
    setBusy(true);
    try { await api.timeEntries.checkOut(parseInt(mine.id), myId); onRefresh(); loadHours(); }
    catch (e) { toast.error(errorMessage(e, 'Could not check out. Try again.')); }
    setBusy(false);
  };
  const confirm = async (id: string, type: 'check_in' | 'check_out') => {
    try { await api.timeEntries.confirm(parseInt(id), myId, type); onRefresh(); }
    catch (e) { toast.error(errorMessage(e, 'Could not confirm.')); }
  };

  useBarActions(pivot === 'clock' ? [
    mine && mine.status !== 'pending_check_out'
      ? { icon: <LogOut size={18} strokeWidth={1.6} />, label: 'check out', onClick: checkOut, disabled: busy || mine.status === 'pending_check_in' }
      : { icon: <LogIn size={18} strokeWidth={1.6} />, label: 'check in', onClick: openChooser, disabled: busy || !!mine },
  ] : null);

  const statusWord = !mine ? 'not checked in'
    : mine.status === 'pending_check_in' ? 'waiting for a coach to confirm your check-in'
    : mine.status === 'pending_check_out' ? 'waiting for a coach to confirm your check-out'
    : `checked in${mine.kind ? ` · ${HOUR_CATEGORY_LABELS[mine.kind as HourCategory]?.toLowerCase() || mine.kind}` : ''}`;
  const totals = hours?.totals || {};
  const cats = Object.entries(totals).filter(([k, v]) => k !== 'total' && v > 0).sort((a, b) => b[1] - a[1]);

  return (
    <MetroPage
      title="time"
      pivots={leader ? ['clock', 'approve', 'my hours', 'tools'] : ['clock', 'my hours', 'tools']} pivot={pivot} onPivot={setPivot}
      hero={pivot !== 'tools' && (
        <Figures>
          <Figure value={mine && mine.status === 'checked_in' ? fmtClock(now - since) : '—'} label="this session" tone={mine ? 'accent' : undefined} />
          <Figure value={hrs(totals.total || 0)} label="my hours" />
          <Figure value={here.length} label="here now" tone={here.length ? 'good' : undefined} />
          {leader && <Figure value={waiting.length} label="to confirm" tone={waiting.length ? 'warn' : undefined} onClick={() => setPivot('approve')} />}
        </Figures>
      )}
      aside={pivot !== 'tools' && (
        <Section title={`here now · ${here.length}`}>
          {here.length ? <div className="mp-list">{here.map(e => (
            <Row key={e.id} mark={initials(name(e.userId))} title={name(e.userId)} sub={workingOnLabel(e) || 'not on a task'}
              side={new Date(e.checkInAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} />
          ))}</div> : <Empty>the shop is empty.</Empty>}
        </Section>
      )}
    >
      {pivot === 'clock' && (
        <Section title="your clock">
          <p className="mp-text" style={{ fontSize: 26, fontWeight: 300, margin: '0 0 6px' }}>{statusWord}</p>
          {mine && <p className="mp-meta" style={{ margin: '0 0 14px' }}>since {new Date(since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}{workingOnLabel(mine) ? ` · on ${workingOnLabel(mine)}` : ''}</p>}
          {!mine && !choosing && <MButton solid onClick={openChooser}><LogIn size={16} /> check in</MButton>}
          {!mine && choosing && (
            <div style={{ display: 'grid', gap: 14 }}>
              <Chips label="What are you clocking?" options={options.filter(o => !o.locked).map(o => o.label)} value={choice} onChange={setChoice} />
              {options.some(o => o.locked) && <p className="mp-meta">class check-in opens 7:00am–3:10pm on school days.</p>}
              <div className="mp-tools">
                <MButton solid disabled={busy} onClick={checkIn}>check in</MButton>
                <MButton onClick={() => setChoosing(false)}>cancel</MButton>
                <button type="button" className="mp-link" onClick={() => setPivot('tools')}>check in on a task instead</button>
              </div>
            </div>
          )}
          {mine && mine.status === 'checked_in' && (
            <div className="mp-tools">
              <MButton solid disabled={busy} onClick={checkOut}><LogOut size={16} /> check out</MButton>
              <button type="button" className="mp-link" onClick={() => setPivot('tools')}>pick a task or leave a hand-off note</button>
            </div>
          )}
        </Section>
      )}

      {pivot === 'approve' && (
        <Section title="waiting for you">
          {waiting.length ? <div className="mp-list">{waiting.map(e => {
            const type = e.status === 'pending_check_in' ? 'check_in' : 'check_out';
            return (
              <div key={e.id} className="mp-rowwrap">
                <Row mark={initials(name(e.userId))} title={name(e.userId)}
                  sub={`${type === 'check_in' ? 'checking in' : 'checking out'} · ${new Date(type === 'check_in' ? e.checkInAt : (e.checkOutAt || e.checkInAt)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`} />
                <MButton solid onClick={() => confirm(e.id, type)}>confirm</MButton>
              </div>
            );
          })}</div> : <Empty>nothing waiting.</Empty>}
        </Section>
      )}

      {pivot === 'my hours' && (
        <>
          <Section title="by kind">
            {cats.length ? <div className="mp-figs">{cats.map(([k, v]) => <Figure key={k} value={hrs(v)} label={HOUR_CATEGORY_LABELS[k as HourCategory] || k} />)}</div> : <Empty>no hours yet.</Empty>}
          </Section>
          <Section title="recent">
            {hours?.rows?.length ? <div className="mp-list">{[...hours.rows].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30).map((r: any, i: number) => (
              <Row key={`${r.sourceId}-${i}`} title={HOUR_CATEGORY_LABELS[r.category as HourCategory] || r.category} sub={r.date} side={`${hrs(r.minutes)} h`} />
            ))}</div> : <Empty>nothing logged yet.</Empty>}
          </Section>
        </>
      )}

      {pivot === 'tools' && <Classic><TimeTracking {...props} /></Classic>}
    </MetroPage>
  );
};

export default MetroTime;
