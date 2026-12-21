import React, { useEffect, useMemo, useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import Fundraising from '../../Fundraising';
import { api } from '../../../services/api';
import { useTeamSettings } from '../../../contexts/TeamSettingsContext';
import { todayLocalStr } from '../../../utils/dates';
import { errorMessage } from '../../../utils/errors';
import { confirmDialog } from '../../ui/feedback';
import { MetroPage, Figures, Figure, Section, Row, Bar, Empty, MButton, Chips, useBarActions } from '../kit';

/**
 * Fundraising, in Metro, all native (coaches only, as before): the totals behind, the ledger
 * at the screen with verify and delete, the form to add a contribution, and the totals by
 * category and the top students on the middle layer.
 */

type Props = React.ComponentProps<typeof Fundraising>;
const money = (c: number) => `$${(c / 100).toLocaleString(undefined, { maximumFractionDigits: c % 100 ? 2 : 0 })}`;

const MetroFundraising: React.FC<Props> = ({ currentUser, users }) => {
  const { settings } = useTeamSettings();
  const isCoach = (currentUser?.roles || []).includes('Coach');
  const categories: string[] = (settings as any).fundraisingCategories || ['Concessions', 'Farmers Market', 'Parent Night Out', 'Sponsorship', 'Other'];
  const [entries, setEntries] = useState<any[]>([]);
  const [view, setView] = useState<'all' | 'pending' | 'verified'>('all');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ userId: '', amount: '', category: categories[0] || 'Other', description: '', occurredOn: todayLocalStr() });
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const name = (id: number) => users.find((u: any) => String(u.id) === String(id))?.name || 'someone';

  const load = () => api.fundraising.list().then(e => setEntries(e || [])).catch(() => {});
  useEffect(() => { load(); }, []);

  const verified = entries.filter(e => e.status !== 'pending');
  const pending = entries.filter(e => e.status === 'pending');
  const sum = (l: any[]) => l.reduce((a, e) => a + (e.amountCents || 0), 0);
  const byCat = useMemo(() => categories.map(c => ({ c, cents: sum(verified.filter(e => e.category === c)) })).filter(x => x.cents > 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    .sort((a, b) => b.cents - a.cents), [entries]);
  const top = useMemo(() => {
    const m = new Map<number, number>();
    verified.forEach(e => m.set(e.userId, (m.get(e.userId) || 0) + e.amountCents));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries]);
  const shown = view === 'all' ? entries : view === 'pending' ? pending : verified;

  const add = async () => {
    setErr('');
    const cents = Math.round(parseFloat(form.amount) * 100);
    if (!cents || cents <= 0) return setErr('Enter an amount above zero.');
    setSaving(true);
    try {
      await api.fundraising.create({ userId: isCoach && form.userId ? parseInt(form.userId) : undefined, amountCents: cents, category: form.category, description: form.description, occurredOn: form.occurredOn });
      setForm({ ...form, amount: '', description: '' }); setAdding(false); await load();
    } catch (e) { setErr(errorMessage(e, 'Could not add it.')); }
    setSaving(false);
  };
  const verify = async (id: number) => { await api.fundraising.update(id, { status: 'verified' }).catch(() => {}); load(); };
  const remove = async (id: number) => {
    if (await confirmDialog({ title: 'Delete this contribution?', confirmLabel: 'Delete', danger: true })) { await api.fundraising.delete(id).catch(() => {}); load(); }
  };

  useBarActions([{ icon: <Plus size={18} strokeWidth={1.6} />, label: 'add', onClick: () => setAdding(true) }]);

  return (
    <MetroPage
      title="fundraising"
      hero={
        <Figures>
          <Figure value={money(sum(verified))} label="raised" tone="accent" />
          <Figure value={money(sum(pending))} label="waiting to verify" tone={pending.length ? 'warn' : undefined} onClick={() => setView('pending')} />
          <Figure value={entries.length} label="contributions" />
        </Figures>
      }
      aside={
        <>
          <Section title="by category">
            {byCat.length ? byCat.map(x => (
              <Row key={x.c} title={x.c.toLowerCase()} side={money(x.cents)}><Bar value={x.cents} max={byCat[0].cents} /></Row>
            )) : <Empty>nothing verified yet.</Empty>}
          </Section>
          <Section title="top students">
            {top.length ? top.map(([id, c], i) => <Row key={id} mark={String(i + 1)} title={name(id)} side={money(c)} />) : <Empty>nobody yet.</Empty>}
          </Section>
        </>
      }
    >
      {adding && (
        <Section title="add a contribution">
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            {isCoach && (
              <select className="mp-field" style={{ gridColumn: '1 / -1' }} value={form.userId} onChange={e => setForm({ ...form, userId: e.target.value })} aria-label="Credit which student">
                <option value="">credit which student?</option>
                {users.filter((u: any) => !u.archived).map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            )}
            <input className="mp-field" type="number" min="0" step="0.01" placeholder="amount, $" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} aria-label="Amount in dollars" />
            <input className="mp-field" type="date" value={form.occurredOn} onChange={e => setForm({ ...form, occurredOn: e.target.value })} aria-label="Date" />
            <input className="mp-field" placeholder="reason" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} aria-label="Reason" />
          </div>
          <div style={{ margin: '12px 0' }}><Chips label="Category" options={categories} value={form.category} onChange={c => setForm({ ...form, category: c })} /></div>
          {err && <p style={{ color: '#e51400', margin: '0 0 10px' }}>{err}</p>}
          <div className="mp-tools"><MButton solid disabled={saving} onClick={add}>add</MButton><MButton onClick={() => setAdding(false)}>cancel</MButton></div>
        </Section>
      )}
      <Section title="ledger" action={<Chips label="Show" options={['all', 'pending', 'verified'] as const} value={view} onChange={v => setView(v as typeof view)} />}>
        {shown.length ? (
          <div className="mp-list">
            {shown.map(e => (
              <div key={e.id} className="mp-rowwrap">
                <Row color={e.status === 'pending' ? '#e3a21a' : '#60a917'} mark="$" title={`${money(e.amountCents)} · ${e.category.toLowerCase()}`}
                  sub={`${name(e.userId)} · ${e.occurredOn}${e.description ? ` · ${e.description}` : ''}`}
                  side={e.status === 'pending' ? 'pending' : 'verified'} />
                {isCoach && e.status === 'pending' && <MButton onClick={() => verify(e.id)} aria-label="Verify"><Check size={16} /></MButton>}
                {isCoach && <button type="button" className="mp-link" onClick={() => remove(e.id)} aria-label="Delete"><Trash2 size={15} /></button>}
              </div>
            ))}
          </div>
        ) : <Empty>no contributions{view !== 'all' ? ` ${view}` : ''} yet.</Empty>}
      </Section>
    </MetroPage>
  );
};

export default MetroFundraising;
