import React, { useEffect, useMemo, useState } from 'react';
import Certifications from '../../Certifications';
import { api } from '../../../services/api';
import { hasAnyRole } from '../../../shared/roles';
import { errorMessage } from '../../../utils/errors';
import { toast } from '../../ui/feedback';
import { MetroPage, Figures, Figure, Section, Row, Bar, Empty, MButton, Classic, Chips, relTime } from '../kit';

/**
 * Certifications, in Metro: each department's levels at the screen, every cert as a card with
 * where you stand on it (held, in training, requested, open to you, locked) and a request
 * button when it's open; your counts behind; the trainers' queue on the middle layer. "tools"
 * is the classic page: quizzes, sign-off checklists, the trainer workflow and editing.
 */

type Props = React.ComponentProps<typeof Certifications>;
type Prog = { id: number; state: 'held' | 'in_training' | 'requested' | 'available' | 'locked'; missing: number[]; quizRequired: boolean; quizPassed: boolean };
const STATE_WORD: Record<Prog['state'], string> = { held: 'held', in_training: 'in training', requested: 'requested', available: 'open to you', locked: 'locked' };
const STATE_TONE: Record<Prog['state'], string> = { held: 'is-good', in_training: 'is-accent', requested: 'is-accent', available: '', locked: 'is-warn' };

const MetroCertifications: React.FC<Props> = (props) => {
  const me = props.currentUser;
  const myId = parseInt(me?.id || '0');
  const trainer = hasAnyRole(me?.roles ?? [], ['Coach', 'Team Captain', 'Trainer']);
  const [pivot, setPivot] = useState('mine');
  const [certs, setCerts] = useState<any[]>([]);
  const [prog, setProg] = useState<{ certs: Prog[]; levels: any[] } | null>(null);
  const [queue, setQueue] = useState<any[]>([]);
  const [filter, setFilter] = useState('all');
  const load = () => {
    api.certifications.getAll().then(c => setCerts(c || [])).catch(() => {});
    api.certifications.getProgress().then(setProg).catch(() => {});
    if (trainer) api.certRequests.getAll({ statuses: ['pending', 'in_progress'] }).then(q => setQueue(q || [])).catch(() => {});
  };
  useEffect(load, [trainer]);

  const byId = useMemo(() => new Map((prog?.certs || []).map(p => [p.id, p])), [prog]);
  const count = (s: Prog['state']) => (prog?.certs || []).filter(p => p.state === s).length;
  const depts = useMemo(() => [...new Set(certs.map(c => c.department || 'general'))], [certs]);
  const groups = useMemo(() => {
    const list = certs.filter(c => filter === 'all' || (c.department || 'general') === filter);
    const map = new Map<string, any[]>();
    list.forEach(c => { const k = `${c.department || 'general'} · level ${c.level}`; map.set(k, [...(map.get(k) || []), c]); });
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [certs, filter]);

  const request = async (c: any) => {
    try { await api.certRequests.create(myId, c.id); toast.success(`Asked for ${c.name}. A trainer will pick it up.`); load(); }
    catch (e) { toast.error(errorMessage(e, 'Could not send the request.')); }
  };
  const name = (id: number) => (props as any).users?.find?.((u: any) => String(u.id) === String(id))?.name;
  const certName = (id: number) => certs.find(c => c.id === id)?.name || 'a certification';

  const card = (c: any) => {
    const p = byId.get(c.id);
    const st = p?.state || 'locked';
    const needsQuiz = p?.quizRequired && !p?.quizPassed;
    return (
      <div key={c.id} className="mp-card">
        <span className="mp-card-title">{c.name}</span>
        {c.equipment && <span className="mp-card-sub">{c.equipment}</span>}
        <span className="mp-tags">
          <span className={`mp-tag ${STATE_TONE[st]}`}>{STATE_WORD[st]}</span>
          {needsQuiz && st === 'available' && <span className="mp-tag">quiz first</span>}
        </span>
        {st === 'locked' && p?.missing?.length ? <p className="mp-meta" style={{ margin: '8px 0 0' }}>needs {p.missing.map(certName).join(', ')}</p> : null}
        {st === 'available' && (
          <div style={{ marginTop: 10 }}>
            {needsQuiz
              ? <button type="button" className="mp-link" onClick={() => setPivot('tools')}>take the quiz in tools</button>
              : <MButton onClick={() => request(c)}>ask for sign-off</MButton>}
          </div>
        )}
      </div>
    );
  };

  const levels = prog?.levels || [];
  return (
    <MetroPage
      title="certifications"
      pivots={['mine', 'catalog', 'tools']} pivot={pivot} onPivot={setPivot}
      hero={pivot !== 'tools' && (
        <Figures>
          <Figure value={count('held')} label="held" tone="accent" />
          <Figure value={count('available')} label="open to you" />
          <Figure value={count('in_training') + count('requested')} label="in progress" />
          <Figure value={levels.filter(l => l.earned).length} label="level badges" tone="good" />
          {trainer && <Figure value={queue.length} label="waiting on trainers" tone={queue.length ? 'warn' : undefined} />}
        </Figures>
      )}
      aside={pivot !== 'tools' && (
        <>
          {trainer && (
            <Section title="trainer queue">
              {queue.length ? queue.slice(0, 8).map(r => (
                <Row key={r.id} title={certName(r.certificationId)} sub={`${r.userName || name(r.userId) || 'a member'} · ${r.status === 'in_progress' ? 'in training' : 'waiting'} · ${relTime(new Date(r.createdAt).getTime())}`} onClick={() => setPivot('tools')} />
              )) : <Empty>nobody's waiting.</Empty>}
            </Section>
          )}
          <Section title="levels">
            {levels.length ? levels.map(l => (
              <Row key={`${l.department}-${l.level}`} title={`${l.department || 'general'} · level ${l.level}`} sub={`${l.heldCount} of ${l.total}${l.earned ? ' · badge earned' : ''}`}>
                <Bar value={l.heldCount} max={l.total} color={l.earned ? '#60a917' : undefined} />
              </Row>
            )) : <Empty>no levels yet.</Empty>}
          </Section>
        </>
      )}
    >
      {pivot === 'mine' && (
        <>
          {(['held', 'in_training', 'requested', 'available'] as const).map(s => {
            const list = certs.filter(c => byId.get(c.id)?.state === s);
            return list.length ? <Section key={s} title={`${STATE_WORD[s]} · ${list.length}`}><div className="mp-cards">{list.map(card)}</div></Section> : null;
          })}
          {!certs.length && <Empty>no certifications set up yet.</Empty>}
        </>
      )}
      {pivot === 'catalog' && (
        <>
          <Chips label="Department" options={['all', ...depts]} value={filter} onChange={setFilter} />
          {groups.length ? groups.map(([k, list]) => <Section key={k} title={k}><div className="mp-cards">{list.map(card)}</div></Section>) : <Empty>no certifications set up yet.</Empty>}
        </>
      )}
      {pivot === 'tools' && <Classic><Certifications {...props} /></Classic>}
    </MetroPage>
  );
};

export default MetroCertifications;
