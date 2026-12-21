import React, { useEffect, useState } from 'react';
import { Check, PenLine, Undo2 } from 'lucide-react';
import SocialMedia from '../../SocialMedia';
import { api, type SocialPostDto, type SocialStatus } from '../../../services/api';
import { errorMessage } from '../../../utils/errors';
import { promptDialog, toast } from '../../ui/feedback';
import { MetroPage, Figures, Figure, Section, Row, Empty, MButton, Classic, relTime, useBarActions } from '../kit';

/**
 * Social, in Metro: your posts, the coach's review queue and what's scheduled, as rows with
 * their pictures at the screen; the counts behind; connected accounts on the middle layer.
 * Coaches approve (posting now) or send back from the queue here. Writing a post, uploading,
 * scheduling and connecting accounts are in "write & tools", the classic page.
 */

type Props = React.ComponentProps<typeof SocialMedia>;
const WORD: Record<string, string> = {
  draft: 'draft', submitted: 'waiting for review', changes_requested: 'changes asked for', approved: 'approved',
  publishing: 'posting…', published: 'posted', partially_published: 'partly posted', failed: 'failed', canceled: 'canceled',
};
const TONE: Record<string, string> = { submitted: 'is-accent', changes_requested: 'is-warn', approved: 'is-good', published: 'is-good', failed: 'is-warn', partially_published: 'is-warn' };

const MetroSocial: React.FC<Props> = (props) => {
  const [status, setStatus] = useState<SocialStatus | null>(null);
  const [mine, setMine] = useState<SocialPostDto[]>([]);
  const [queue, setQueue] = useState<SocialPostDto[]>([]);
  const [cal, setCal] = useState<SocialPostDto[]>([]);
  const coach = !!status?.isCoach;
  const [pivot, setPivot] = useState('mine');
  const load = () => {
    api.social.status().then(setStatus).catch(() => {});
    api.social.list('mine').then(setMine).catch(() => {});
    api.social.list('queue').then(setQueue).catch(() => {});
    api.social.list('calendar').then(setCal).catch(() => {});
  };
  useEffect(load, []);

  const approve = async (p: SocialPostDto) => {
    try { await api.social.approve(p.id, p.scheduledAt); toast.success(p.scheduledAt && new Date(p.scheduledAt).getTime() > Date.now() + 60_000 ? 'Approved and scheduled.' : 'Approved. Posting now.'); load(); }
    catch (e) { toast.error(errorMessage(e, 'Could not approve it.')); }
  };
  const sendBack = async (p: SocialPostDto) => {
    const comment = await promptDialog({ title: 'What should change?', confirmLabel: 'Send back', placeholder: 'e.g. crop the photo, add the sponsor tag', minLength: 1 });
    if (!comment) return;
    try { await api.social.sendBack(p.id, comment); load(); }
    catch (e) { toast.error(errorMessage(e, 'Could not send it back.')); }
  };

  useBarActions([{ icon: <PenLine size={18} strokeWidth={1.6} />, label: 'write', onClick: () => setPivot('write & tools') }]);

  const post = (p: SocialPostDto, actions?: boolean) => {
    const pic = p.media?.find(m => m.kind === 'image');
    return (
      <div key={p.id} className="mp-card" style={{ display: 'flex', gap: 14 }}>
        {pic ? <img src={pic.url} alt="" style={{ width: 84, height: 84, objectFit: 'cover', flexShrink: 0 }} />
          : <span className="mp-row-mark" style={{ flexBasis: 84, height: 84 }}>{p.media?.length ? 'video' : 'text'}</span>}
        <div style={{ minWidth: 0, flex: 1 }}>
          <p className="mp-text" style={{ margin: 0, fontSize: 16, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{p.caption || '(no caption)'}</p>
          <p className="mp-meta" style={{ margin: '6px 0 0' }}>
            {p.authorName} · {p.platforms.join(' + ')} · {p.scheduledAt ? `scheduled ${new Date(p.scheduledAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : relTime(new Date(p.updatedAt).getTime())}
          </p>
          <span className="mp-tags"><span className={`mp-tag ${TONE[p.status] || ''}`}>{WORD[p.status] || p.status}</span></span>
          {p.feedback && p.status === 'changes_requested' && <p className="mp-meta" style={{ margin: '6px 0 0' }}>“{p.feedback.comment}”{p.feedback.by ? ` · ${p.feedback.by}` : ''}</p>}
          {actions && (
            <div className="mp-tools" style={{ marginTop: 10 }}>
              <MButton solid onClick={() => approve(p)}><Check size={16} /> approve</MButton>
              <MButton onClick={() => sendBack(p)}><Undo2 size={16} /> send back</MButton>
            </div>
          )}
        </div>
      </div>
    );
  };

  const pivots = coach ? ['mine', 'queue', 'scheduled', 'write & tools'] : ['mine', 'scheduled', 'write & tools'];
  return (
    <MetroPage
      title="social"
      pivots={pivots} pivot={pivot} onPivot={setPivot}
      hero={pivot !== 'write & tools' && (
        <Figures>
          <Figure value={mine.length} label="my posts" tone="accent" />
          {coach && <Figure value={queue.length} label="to review" tone={queue.length ? 'warn' : undefined} onClick={() => setPivot('queue')} />}
          <Figure value={cal.filter(p => p.status === 'approved').length} label="scheduled" />
          <Figure value={mine.filter(p => p.status === 'published').length} label="posted" tone="good" />
        </Figures>
      )}
      aside={pivot !== 'write & tools' && (
        <Section title="accounts">
          {status?.accounts?.length ? status.accounts.map(a => <Row key={a.id} title={a.name} sub={`${a.platform}${a.needsReconnect ? ' · needs reconnecting' : ''}`} />)
            : <Empty>{status?.metaConfigured ? 'no accounts connected.' : 'posting isn’t set up yet; drafts and reviews still work.'}</Empty>}
        </Section>
      )}
    >
      {pivot === 'mine' && (mine.length ? <div className="mp-list" style={{ gap: 10 }}>{mine.map(p => post(p))}</div> : <Empty>you haven't written any posts. try write & tools.</Empty>)}
      {pivot === 'queue' && (queue.length ? <div className="mp-list" style={{ gap: 10 }}>{queue.map(p => post(p, true))}</div> : <Empty>nothing to review.</Empty>)}
      {pivot === 'scheduled' && (cal.length ? <div className="mp-list" style={{ gap: 10 }}>{[...cal].sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt))).map(p => post(p))}</div> : <Empty>nothing scheduled.</Empty>)}
      {pivot === 'write & tools' && <Classic><SocialMedia {...props} /></Classic>}
    </MetroPage>
  );
};

export default MetroSocial;
