import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import Calendar from '../../Calendar';
import { api } from '../../../services/api';
import { eventOccursOn, todayLocalStr, parseLocalDate } from '../../../utils/dates';
import { errorMessage } from '../../../utils/errors';
import { toast } from '../../ui/feedback';
import { MetroPage, Figures, Figure, Section, Row, Empty, MButton, Classic, relTime } from '../kit';

/**
 * Calendar, in Metro: the month at the screen as flat day squares, the next weeks' counts
 * behind, and the day you pick on the middle layer with its events and a sign-up button.
 * "agenda" lists what's coming. "tools" is the classic calendar: making and editing events,
 * shifts, rosters, attendance, imports and the subscription feed.
 */

type Props = React.ComponentProps<typeof Calendar>;
const TYPE_COLOR: Record<string, string> = {
  shop: 'var(--m-accent)', competition: '#e51400', meeting: '#1ba1e2', volunteer: '#60a917',
  outreach: '#aa00ff', fundraising: '#f0a30a', class: '#647687', other: '#825a2c',
};
const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const iso = (d: Date) => todayLocalStr(d);
const addDays = (s: string, n: number) => { const d = parseLocalDate(s); d.setDate(d.getDate() + n); return iso(d); };
const time = (t?: string | null) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};

const MetroCalendar: React.FC<Props> = (props) => {
  const [pivot, setPivot] = useState('month');
  const [events, setEvents] = useState<any[]>([]);
  const [mine, setMine] = useState<any[]>([]);
  const today = todayLocalStr();
  const [picked, setPicked] = useState(today);
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const load = () => {
    api.calendar.getAll().then(l => setEvents((l || []).filter((e: any) => !e.archived))).catch(() => {});
    api.events.myUpcoming().then(l => setMine(l || [])).catch(() => {});
  };
  useEffect(load, []);

  // A changed or moved day of a weekly series is its own row (parentEventId + instanceDate) and replaces the series that day.
  const exceptions = useMemo(() => new Set(events.filter(e => e.parentEventId && e.instanceDate).map(e => `${e.parentEventId}::${e.instanceDate}`)), [events]);
  const on = (date: string) => events
    .filter(e => e.parentEventId ? e.instanceDate === date : eventOccursOn(e, date) && !exceptions.has(`${e.id}::${date}`))
    .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));
  const days = useMemo(() => {
    const first = new Date(month); first.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(first); d.setDate(first.getDate() + i); return d; });
  }, [month]);
  const next30 = useMemo(() => Array.from({ length: 30 }, (_, i) => addDays(today, i)).map(d => ({ d, list: on(d) })).filter(x => x.list.length),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events, exceptions, today]);
  const weekCount = next30.filter(x => x.d < addDays(today, 7)).reduce((a, x) => a + x.list.length, 0);
  const nextComp = next30.find(x => x.list.some(e => e.type === 'competition'));
  const signedUp = new Set(mine.map(m => m.id));

  const signup = async (ev: any) => {
    try { await api.events.signup(ev.id); toast.success(`Signed up for ${ev.title}.`); load(); }
    catch (e) { toast.error(errorMessage(e, 'Could not sign up.')); }
  };

  const eventRow = (e: any, date: string) => (
    <Row key={`${e.id}-${date}`} color={TYPE_COLOR[e.type] || 'var(--m-accent)'} mark=""
      title={e.title}
      sub={[e.startTime ? `${time(e.startTime)}${e.endTime ? `–${time(e.endTime)}` : ''}` : 'all day', e.location, e.type].filter(Boolean).join(' · ')}
      side={signedUp.has(e.id) ? <span className="mp-tag is-good">signed up</span> : undefined} />
  );

  const dayList = on(picked);
  return (
    <MetroPage
      title="calendar"
      pivots={['month', 'agenda', 'tools']} pivot={pivot} onPivot={setPivot}
      hero={pivot !== 'tools' && (
        <Figures>
          <Figure value={weekCount} label="this week" tone="accent" />
          <Figure value={mine.length} label="my sign-ups" />
          <Figure value={next30.reduce((a, x) => a + x.list.length, 0)} label="next 30 days" />
          {nextComp && <Figure value={relTime(parseLocalDate(nextComp.d).getTime()).replace('in ', '')} label="to the next competition" tone="warn" />}
        </Figures>
      )}
      aside={pivot === 'month' && (
        <Section title={parseLocalDate(picked).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).toLowerCase()}>
          {dayList.length ? (
            <div className="mp-list">
              {dayList.map(e => (
                <div key={e.id}>
                  {eventRow(e, picked)}
                  {e.description && <p className="mp-meta" style={{ margin: '0 0 6px 58px' }}>{e.description}</p>}
                  {e.signupEnabled && !signedUp.has(e.id) && picked >= today && (
                    <div style={{ marginLeft: 58 }}>
                      {e.shifts?.length
                        ? <button type="button" className="mp-link" onClick={() => setPivot('tools')}>pick shifts in tools</button>
                        : <MButton onClick={() => signup(e)}>sign up</MButton>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : <Empty>nothing on this day.</Empty>}
        </Section>
      )}
    >
      {pivot === 'month' && (
        <Section
          title={month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }).toLowerCase()}
          action={
            <span className="mp-tools">
              <MButton aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft size={16} /></MButton>
              <MButton onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setPicked(today); }}>today</MButton>
              <MButton aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight size={16} /></MButton>
            </span>
          }>
          <div className="mp-month">
            {DOW.map(d => <span key={d} className="mp-dow">{d}</span>)}
            {days.map(d => {
              const s = iso(d), list = on(s);
              return (
                <button key={s} type="button" onClick={() => setPicked(s)} aria-pressed={s === picked}
                  aria-label={`${d.toDateString()}, ${list.length} events`}
                  className={`mp-day${d.getMonth() !== month.getMonth() ? ' is-other' : ''}${s === today ? ' is-today' : ''}${s === picked ? ' is-picked' : ''}${list.length ? ' has-ev' : ''}`}>
                  <b>{d.getDate()}</b>
                  {list.slice(0, 3).map(e => <i key={e.id} style={{ ['--mp-ev' as any]: TYPE_COLOR[e.type] }}>{e.title}</i>)}
                  {list.length > 3 && <i>+{list.length - 3}</i>}
                </button>
              );
            })}
          </div>
        </Section>
      )}
      {pivot === 'agenda' && (
        next30.length ? next30.map(({ d, list }) => (
          <Section key={d} title={d === today ? 'today' : parseLocalDate(d).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }).toLowerCase()}>
            <div className="mp-list">{list.map(e => eventRow(e, d))}</div>
          </Section>
        )) : <Empty>nothing in the next 30 days.</Empty>
      )}
      {pivot === 'tools' && <Classic><Calendar {...props} /></Classic>}
    </MetroPage>
  );
};

export default MetroCalendar;
