import React, { useEffect, useMemo, useState } from 'react';
import Scout from '../../Scout';
import { api } from '../../../services/api';
import { todayLocalStr, parseLocalDate } from '../../../utils/dates';
import { MetroPage, Figures, Figure, Section, Row, Empty, Classic } from '../kit';

/**
 * Events, in Metro: the season's competitions at the screen, a countdown to the next one on
 * the layer behind, and the event you pick on the middle layer with its scouting so far.
 * "scouting" is the classic scouting app (pit and match scouting, schedules, picklists,
 * imports, guest PINs), which guests open straight into.
 */

type Props = React.ComponentProps<typeof Scout>;

function useCountdown(target: number | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!target) return; const id = window.setInterval(() => setNow(Date.now()), 30000); return () => window.clearInterval(id); }, [target]);
  if (!target) return null;
  const ms = Math.max(0, target - now);
  return { d: Math.floor(ms / 86400000), h: Math.floor(ms / 3600000) % 24, m: Math.floor(ms / 60000) % 60 };
}

const MetroEvents: React.FC<Props> = (props) => {
  const guest = (props.currentUser?.roles as string[] | undefined)?.includes('Guest');
  const [pivot, setPivot] = useState(guest ? 'scouting' : 'season');
  const [events, setEvents] = useState<any[]>([]);
  const [picked, setPicked] = useState<any | null>(null);
  const [counts, setCounts] = useState<{ pit: number; match: number } | null>(null);
  useEffect(() => { if (!guest) api.scout.getEvents().then(l => setEvents((l || []).filter((e: any) => !e.archived))).catch(() => {}); }, [guest]);

  const today = todayLocalStr();
  const sorted = useMemo(() => [...events].sort((a, b) => String(a.startDate).localeCompare(String(b.startDate))), [events]);
  const live = sorted.find(e => e.startDate <= today && (e.endDate || e.startDate) >= today);
  const next = sorted.find(e => e.startDate > today);
  const focus = picked || live || next || sorted[sorted.length - 1] || null;
  const cd = useCountdown(next ? parseLocalDate(next.startDate).getTime() : null);
  useEffect(() => {
    if (!focus) return;
    setCounts(null);
    Promise.all([api.scout.getPitScouts(focus.id).catch(() => []), api.scout.getMatchScouts(focus.id).catch(() => [])])
      .then(([p, m]) => setCounts({ pit: p.length, match: m.length }));
  }, [focus?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const range = (e: any) => {
    const s = parseLocalDate(e.startDate), f = e.endDate ? parseLocalDate(e.endDate) : null;
    const o: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
    return f && e.endDate !== e.startDate ? `${s.toLocaleDateString(undefined, o)} – ${f.toLocaleDateString(undefined, o)}` : s.toLocaleDateString(undefined, o);
  };

  return (
    <MetroPage
      title="events"
      pivots={guest ? undefined : ['season', 'scouting']} pivot={pivot} onPivot={setPivot}
      hero={pivot === 'season' && (live ? (
        <div>
          <p className="mp-fig-l" style={{ margin: '0 0 4px' }}>happening now</p>
          <p className="mp-fig-v" style={{ margin: 0, fontSize: 'clamp(34px, 4.4vw, 56px)' }}>{live.name}</p>
        </div>
      ) : next && cd ? (
        <div>
          <p className="mp-fig-l" style={{ margin: '0 0 8px' }}>{next.name} · {next.location}</p>
          <div className="mp-count">
            <div><b>{cd.d}</b><span>days</span></div>
            <div><b>{String(cd.h).padStart(2, '0')}</b><span>hours</span></div>
            <div><b>{String(cd.m).padStart(2, '0')}</b><span>minutes</span></div>
          </div>
        </div>
      ) : (
        <Figures><Figure value={events.length} label="events this season" /></Figures>
      ))}
      aside={pivot === 'season' && focus && (
        <Section title={focus === live ? 'live event' : 'event'}>
          <p className="mp-text" style={{ margin: 0, fontSize: 26, fontWeight: 300 }}>{focus.name}</p>
          <p className="mp-meta" style={{ margin: '4px 0 16px' }}>{[range(focus), focus.location].filter(Boolean).join(' · ')}</p>
          <div className="mp-figs">
            <Figure value={counts ? counts.pit : '…'} label="pit reports" />
            <Figure value={counts ? counts.match : '…'} label="match reports" />
          </div>
          <div style={{ marginTop: 16 }}><button type="button" className="mp-link" onClick={() => setPivot('scouting')}>open scouting</button></div>
        </Section>
      )}
    >
      {pivot === 'season' && (
        sorted.length ? (
          <Section title="this season">
            <div className="mp-list">
              {sorted.map(e => {
                const past = (e.endDate || e.startDate) < today, now = e === live;
                return (
                  <Row key={e.id} color={now ? '#60a917' : past ? undefined : 'var(--m-accent)'} mark={parseLocalDate(e.startDate).getDate()}
                    title={e.name} sub={[range(e), e.location].filter(Boolean).join(' · ')}
                    side={now ? 'now' : past ? 'done' : `in ${Math.ceil((parseLocalDate(e.startDate).getTime() - Date.now()) / 86400000)}d`}
                    onClick={() => setPicked(e)} />
                );
              })}
            </div>
          </Section>
        ) : <Empty>no events yet. add them in scouting.</Empty>
      )}
      {pivot === 'scouting' && <Classic><Scout {...props} /></Classic>}
    </MetroPage>
  );
};

export default MetroEvents;
