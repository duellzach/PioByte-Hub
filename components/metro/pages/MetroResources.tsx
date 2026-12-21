import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, Pencil, Pin, PinOff, Plus, Search, Trash2 } from 'lucide-react';
import Resources from '../../Resources';
import { api } from '../../../services/api';
import { errorMessage } from '../../../utils/errors';
import { confirmDialog, toast } from '../../ui/feedback';
import Modal from '../../ui/Modal';
import { MetroPage, Figures, Figure, Section, Empty, MButton, useBarActions } from '../kit';

/**
 * Resources, in Metro, all of it native: links as cards at the screen (pinned first), the
 * library's size behind, and categories on the middle layer. Add, edit, pin and delete
 * follow the same rules as the classic page (coaches pin; leaders and a link's owner edit).
 */

type Props = React.ComponentProps<typeof Resources>;
interface Item { id: number; title: string; url: string; description: string; category: string; addedBy: number; pinned: boolean; createdAt: string }
const EMPTY = { title: '', url: '', description: '', category: '', pinned: false };
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

const MetroResources: React.FC<Props> = ({ currentUser, users }) => {
  const [items, setItems] = useState<Item[]>([]);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [editing, setEditing] = useState<Item | null>(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const roles: string[] = currentUser?.roles || [];
  const isCoach = roles.includes('Coach');
  const privileged = roles.some(r => ['Coach', 'Team Captain', 'Department Head'].includes(r));
  const canEdit = (r: Item) => privileged || (currentUser && r.addedBy === parseInt(currentUser.id));
  const who = (id: number) => users.find((u: any) => parseInt(u.id) === id)?.name || 'someone';

  const load = useCallback(() => api.resources.getAll().then(d => setItems(d || [])).catch(() => setItems([])), []);
  useEffect(() => { load(); }, [load]);
  const cats = useMemo(() => [...new Set(items.map(i => i.category))].sort(), [items]);
  const shown = items.filter(r => (cat === 'all' || r.category === cat) &&
    (!q.trim() || `${r.title} ${r.description} ${r.category}`.toLowerCase().includes(q.trim().toLowerCase())));
  const pinned = shown.filter(r => r.pinned), rest = shown.filter(r => !r.pinned);

  const openAdd = () => { setEditing(null); setForm({ ...EMPTY, category: cat !== 'all' ? cat : cats[0] || '' }); setErr(''); };
  const openEdit = (r: Item) => { setEditing(r); setForm({ title: r.title, url: r.url, description: r.description, category: r.category, pinned: r.pinned }); setErr(''); };
  const save = async () => {
    if (!form) return;
    if (!form.title.trim()) return setErr('A title is needed.');
    if (!form.url.trim()) return setErr('A link is needed.');
    if (!form.category.trim()) return setErr('A category is needed.');
    const url = /^https?:\/\//.test(form.url.trim()) ? form.url.trim() : `https://${form.url.trim()}`;
    setSaving(true); setErr('');
    try {
      const data = { ...form, url, category: form.category.trim() };
      if (editing) await api.resources.update(editing.id, parseInt(currentUser.id), data);
      else await api.resources.create(parseInt(currentUser.id), data);
      setForm(null); await load();
    } catch (e) { setErr(errorMessage(e, 'Could not save it.')); }
    setSaving(false);
  };
  const remove = async (r: Item) => {
    if (!(await confirmDialog({ title: `Delete “${r.title}”?`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.resources.delete(r.id, parseInt(currentUser.id)); await load(); }
    catch (e) { toast.error(errorMessage(e, 'Could not delete it.')); }
  };
  const pin = async (r: Item) => {
    try { await api.resources.update(r.id, parseInt(currentUser.id), { pinned: !r.pinned }); await load(); }
    catch (e) { toast.error(errorMessage(e, 'Could not change the pin.')); }
  };

  useBarActions([{ icon: <Plus size={18} strokeWidth={1.6} />, label: 'add link', onClick: openAdd }]);

  const card = (r: Item) => (
    <div key={r.id} className="mp-card" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <a href={r.url} target="_blank" rel="noopener noreferrer" className="mp-res-link">
        <span className="mp-card-title">{r.title} <ExternalLink size={13} style={{ display: 'inline', opacity: .5 }} aria-hidden="true" /></span>
        <span className="mp-card-sub">{host(r.url)} · {r.category.toLowerCase()}</span>
      </a>
      {r.description && <p className="mp-meta" style={{ margin: '4px 0 0' }}>{r.description}</p>}
      <div className="mp-tools" style={{ marginTop: 'auto', paddingTop: 8, gap: 14 }}>
        <span className="mp-meta" style={{ marginRight: 'auto' }}>added by {who(r.addedBy)}</span>
        {isCoach && <button type="button" className="mp-link" onClick={() => pin(r)} aria-label={r.pinned ? 'Unpin' : 'Pin'}>{r.pinned ? <PinOff size={15} /> : <Pin size={15} />}</button>}
        {canEdit(r) && <button type="button" className="mp-link" onClick={() => openEdit(r)} aria-label="Edit"><Pencil size={15} /></button>}
        {canEdit(r) && <button type="button" className="mp-link" onClick={() => remove(r)} aria-label="Delete"><Trash2 size={15} /></button>}
      </div>
    </div>
  );

  return (
    <MetroPage
      title="resources"
      hero={
        <Figures>
          <Figure value={items.length} label="links" tone="accent" />
          <Figure value={items.filter(i => i.pinned).length} label="pinned" />
          <Figure value={cats.length} label="categories" />
        </Figures>
      }
      aside={
        <Section title="categories">
          <div className="mp-list">
            {['all', ...cats].map(c => (
              <button key={c} type="button" className={`mp-row is-hit${c === cat ? ' is-on' : ''}`} onClick={() => setCat(c)} aria-pressed={c === cat}>
                <span className="mp-row-text"><span className="mp-row-title" style={c === cat ? { color: 'var(--m-accent)' } : undefined}>{c.toLowerCase()}</span></span>
                <span className="mp-row-side">{c === 'all' ? items.length : items.filter(i => i.category === c).length}</span>
              </button>
            ))}
          </div>
        </Section>
      }
    >
      <div className="mp-tools">
        <label style={{ position: 'relative', flex: '1 1 260px', maxWidth: 420 }}>
          <Search size={16} style={{ position: 'absolute', left: 12, top: 14, opacity: .6 }} aria-hidden="true" />
          <input className="mp-field" style={{ paddingLeft: 36 }} value={q} onChange={e => setQ(e.target.value)} placeholder="search links" aria-label="Search links" />
        </label>
        <MButton solid onClick={openAdd}><Plus size={16} /> add link</MButton>
      </div>
      {pinned.length > 0 && <Section title="pinned"><div className="mp-cards">{pinned.map(card)}</div></Section>}
      <Section title={cat === 'all' ? 'everything' : cat.toLowerCase()}>
        {rest.length ? <div className="mp-cards">{rest.map(card)}</div> : <Empty>{items.length ? 'nothing matches.' : 'no links yet.'}</Empty>}
      </Section>

      {form && (
        <Modal onClose={() => setForm(null)} label={editing ? 'Edit link' : 'Add a link'}>
          <div className="mp-dialog">
            <h2>{editing ? 'edit link' : 'add a link'}</h2>
            <input className="mp-field" autoFocus placeholder="title" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
            <input className="mp-field" placeholder="link, e.g. docs.wpilib.org" value={form.url} onChange={e => setForm({ ...form, url: e.target.value })} />
            <input className="mp-field" placeholder="category" list="mp-res-cats" value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} />
            <datalist id="mp-res-cats">{cats.map(c => <option key={c} value={c} />)}</datalist>
            <textarea className="mp-field" placeholder="what it's for (optional)" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
            {isCoach && (
              <label className="mp-meta" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={form.pinned} onChange={e => setForm({ ...form, pinned: e.target.checked })} /> pin it to the top
              </label>
            )}
            {err && <p style={{ margin: 0, color: '#e51400' }}>{err}</p>}
            <div className="mp-tools">
              <MButton solid disabled={saving} onClick={save}>{editing ? 'save' : 'add'}</MButton>
              <MButton onClick={() => setForm(null)}>cancel</MButton>
            </div>
          </div>
        </Modal>
      )}
    </MetroPage>
  );
};

export default MetroResources;
