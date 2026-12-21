import React, { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import TeamManagement from '../../TeamManagement';
import { api } from '../../../services/api';
import { useTeamSettings } from '../../../contexts/TeamSettingsContext';
import { presentEntries, workingOnLabel } from '../../../utils/presence';
import { HOUR_CATEGORY_LABELS, type HourCategory } from '../../../shared/hourCategories';
import type { User } from '../../../types';
import { MetroPage, Figures, Figure, Section, Row, Empty, Classic, Chips, initials } from '../kit';

/**
 * People, in Metro: the roster at the screen, grouped by department (search, filter), the
 * team's size behind it, and the person you pick on the middle layer: roles, departments,
 * hours by kind, and what they're on right now. "manage" is the classic page (adding people,
 * roles, badges, requirements, productivity).
 */

type Props = React.ComponentProps<typeof TeamManagement>;
const hrs = (min: number) => (min / 60).toFixed(min >= 600 ? 0 : 1);

const MetroPeople: React.FC<Props> = (props) => {
  const { state } = props;
  const { settings } = useTeamSettings();
  const [pivot, setPivot] = useState('roster');
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('all');
  const [picked, setPicked] = useState<User | null>(null);
  const [totals, setTotals] = useState<Record<string, Record<string, number>>>({});
  useEffect(() => { api.hours.totalsByUser().then(t => setTotals(t || {})).catch(() => {}); }, []);

  const people = state.users.filter(u => !u.archived && !u.guestEventId);
  const here = presentEntries(state.timeEntries);
  const hereById = new Map(here.map(e => [String(e.userId), e]));
  const deptNames = settings.departments.map(d => d.name);
  const color = (d: string) => settings.departments.find(x => x.name === d)?.color;
  const hoursOf = (u: User) => totals[u.id]?.total ?? 0;

  const shown = useMemo(() => people
    .filter(u => dept === 'all' || (u.departments as string[]).includes(dept))
    .filter(u => !q.trim() || `${u.name} ${u.username} ${u.roles.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name)), [people, dept, q]);

  const groups = useMemo(() => {
    if (dept !== 'all') return [{ name: dept, list: shown }];
    const g = deptNames.map(d => ({ name: d, list: shown.filter(u => (u.departments[0] as string) === d) })).filter(x => x.list.length);
    const none = shown.filter(u => !u.departments.length || !deptNames.includes(u.departments[0] as string));
    return none.length ? [...g, { name: 'no department', list: none }] : g;
  }, [shown, dept, deptNames]);

  const coaches = people.filter(u => (u.roles as string[]).some(r => r === 'Coach' || r === 'Mentor')).length;
  const sel = picked && people.find(u => u.id === picked.id);
  const selTotals = sel ? Object.entries(totals[sel.id] || {}).filter(([k, v]) => k !== 'total' && v > 0).sort((a, b) => b[1] - a[1]) : [];

  return (
    <MetroPage
      title="people"
      pivots={['roster', 'manage']} pivot={pivot} onPivot={setPivot}
      hero={pivot === 'roster' && (
        <Figures>
          <Figure value={people.length} label="on the team" tone="accent" />
          <Figure value={here.length} label="here now" tone={here.length ? 'good' : undefined} />
          <Figure value={coaches} label="coaches & mentors" />
          <Figure value={deptNames.length} label="departments" />
        </Figures>
      )}
      aside={pivot === 'roster' && (
        sel ? (
          <Section title="profile">
            <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 14 }}>
              <span className="mp-row-mark" style={{ flexBasis: 72, height: 72, fontSize: 26, fontWeight: 300, background: color(sel.departments[0] as string) || 'var(--m-accent)' }}>{initials(sel.name)}</span>
              <div>
                <p className="mp-text" style={{ margin: 0, fontSize: 26, fontWeight: 300 }}>{sel.name}</p>
                <p className="mp-meta" style={{ margin: 0 }}>@{sel.username}</p>
              </div>
            </div>
            <div className="mp-tags">{sel.roles.map(r => <span key={r} className="mp-tag is-accent">{r}</span>)}{sel.departments.map(d => <span key={d} className="mp-tag">{d}</span>)}</div>
            <p className="mp-meta" style={{ margin: '14px 0 4px' }}>
              {hereById.has(sel.id) ? `here now${workingOnLabel(hereById.get(sel.id)!) ? ` · on ${workingOnLabel(hereById.get(sel.id)!)}` : ''}` : 'not checked in'}
            </p>
            <div className="mp-figs" style={{ marginTop: 14 }}>
              <Figure value={hrs(hoursOf(sel))} label="hours" />
              {selTotals.slice(0, 3).map(([k, v]) => <Figure key={k} value={hrs(v)} label={HOUR_CATEGORY_LABELS[k as HourCategory] || k} />)}
            </div>
          </Section>
        ) : (
          <Section title="here now">
            {here.length ? here.map(e => {
              const u = people.find(x => String(x.id) === String(e.userId));
              return u ? <Row key={e.id} mark={initials(u.name)} title={u.name} sub={workingOnLabel(e) || 'not on a task'} onClick={() => setPicked(u)} /> : null;
            }) : <Empty>nobody's clocked in. pick someone to see their profile.</Empty>}
          </Section>
        )
      )}
    >
      {pivot === 'roster' && (
        <>
          <div style={{ display: 'grid', gap: 12 }}>
            <label style={{ position: 'relative', display: 'block', maxWidth: 420 }}>
              <Search size={16} style={{ position: 'absolute', left: 12, top: 14, opacity: .6 }} aria-hidden="true" />
              <input className="mp-field" style={{ paddingLeft: 36 }} value={q} onChange={e => setQ(e.target.value)} placeholder="find someone" aria-label="Find someone" />
            </label>
            <Chips label="Department" options={['all', ...deptNames]} value={dept} onChange={setDept} />
          </div>
          {groups.length ? groups.map(g => (
            <Section key={g.name} title={`${g.name} · ${g.list.length}`}>
              <div className="mp-cards">
                {g.list.map(u => (
                  <button key={u.id} type="button" className="mp-card" onClick={() => setPicked(u)} aria-pressed={sel?.id === u.id}
                    style={sel?.id === u.id ? { outline: '3px solid var(--m-accent)', outlineOffset: -3 } : undefined}>
                    <span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                      <span className="mp-row-mark" style={{ background: color(u.departments[0] as string) || 'var(--m-accent)' }}>{initials(u.name)}</span>
                      <span style={{ minWidth: 0 }}>
                        <span className="mp-card-title">{u.name}</span>
                        <span className="mp-card-sub">{u.roles.join(', ').toLowerCase()}{totals[u.id] ? ` · ${hrs(hoursOf(u))} h` : ''}</span>
                      </span>
                    </span>
                    {hereById.has(u.id) && <span className="mp-tags"><span className="mp-tag is-good">here now</span></span>}
                  </button>
                ))}
              </div>
            </Section>
          )) : <Empty>nobody matches.</Empty>}
        </>
      )}
      {pivot === 'manage' && <Classic><TeamManagement {...props} /></Classic>}
    </MetroPage>
  );
};

export default MetroPeople;
