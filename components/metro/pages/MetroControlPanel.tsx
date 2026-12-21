import React, { useEffect, useState } from 'react';
import ControlPanel from '../../ControlPanel';
import { api } from '../../../services/api';
import { useTeamSettings } from '../../../contexts/TeamSettingsContext';
import { useAppStyle } from '../../../utils/appStyle';
import { MetroPage, Figures, Figure, Section, Row, Empty, Classic } from '../kit';
import { useMetroFrame } from '../MetroFrame';

/**
 * Control panel, in Metro: the team's identity and the shape of the hub at a glance (the
 * team behind, departments and what uses them at the screen, integrations on the middle
 * layer). Changing any of it happens in "settings", the classic control panel, so every
 * rule about who may change what stays where it was.
 */

type Props = React.ComponentProps<typeof ControlPanel>;
type Usage = Record<string, { users: number; projects: number; tasks: number; total: number }>;

const MetroControlPanel: React.FC<Props> = (props) => {
  const { settings } = useTeamSettings();
  const { accent } = useAppStyle();
  const { go } = useMetroFrame();
  const [pivot, setPivot] = useState('overview');
  const [usage, setUsage] = useState<Usage>({});
  const [apis, setApis] = useState<{ tba: boolean; toa: boolean; nexus: boolean } | null>(null);
  useEffect(() => {
    api.settings.departmentUsage().then(u => setUsage((u || {}) as Usage)).catch(() => {});
    api.settings.getApiStatus().then(setApis).catch(() => {});
  }, []);
  const members = props.users.filter(u => !u.archived && !u.guestEventId).length;

  return (
    <MetroPage
      title="control panel"
      pivots={['overview', 'settings']} pivot={pivot} onPivot={setPivot}
      hero={pivot === 'overview' && (
        <Figures>
          <Figure value={settings.teamNumber} label={`${settings.teamProgram} team`} tone="accent" />
          <Figure value={members} label="members" />
          <Figure value={settings.departments.length} label="departments" />
          <Figure value={settings.roles?.length ?? 0} label="roles" />
        </Figures>
      )}
      aside={pivot === 'overview' && (
        <>
          <Section title="integrations">
            {apis ? (
              <div className="mp-list">
                <Row title="the blue alliance" side={apis.tba ? <span className="mp-tag is-good">connected</span> : <span className="mp-tag">off</span>} />
                <Row title="the orange alliance" side={apis.toa ? <span className="mp-tag is-good">connected</span> : <span className="mp-tag">off</span>} />
                <Row title="nexus" side={apis.nexus ? <span className="mp-tag is-good">connected</span> : <span className="mp-tag">off</span>} />
              </div>
            ) : <Empty>checking…</Empty>}
          </Section>
          <Section title="this browser">
            <Row title="metro look" sub={`accent: ${accent}`} onClick={() => go('/', { pivot: 'settings' })} />
          </Section>
        </>
      )}
    >
      {pivot === 'overview' && (
        <>
          <Section title="team">
            <div style={{ display: 'flex', gap: 18, alignItems: 'center' }}>
              {settings.logoUrl
                ? <img src={settings.logoUrl} alt="" style={{ width: 72, height: 72, objectFit: 'contain' }} />
                : <span className="mp-row-mark" style={{ flexBasis: 72, height: 72, background: settings.themeColor, fontSize: 24 }}>{settings.teamName.slice(0, 2).toUpperCase()}</span>}
              <div>
                <p className="mp-text" style={{ margin: 0, fontSize: 30, fontWeight: 300 }}>{settings.teamName}</p>
                <p className="mp-meta" style={{ margin: 0 }}>team {settings.teamNumber} · {settings.teamProgram} · {settings.timezone}</p>
              </div>
            </div>
          </Section>
          <Section title="departments" action={<button type="button" className="mp-link" onClick={() => setPivot('settings')}>change</button>}>
            <div className="mp-list">
              {settings.departments.map(d => {
                const u = usage[d.name];
                return <Row key={d.name} color={d.color} mark="" title={d.name} sub={u ? `${u.users} people · ${u.projects} boards · ${u.tasks} tasks` : undefined} />;
              })}
            </div>
          </Section>
          {settings.roles?.length > 0 && (
            <Section title="roles">
              <div className="mp-tags">{settings.roles.map((r: any) => <span key={r.name} className="mp-tag" style={r.color ? { background: r.color, color: '#fff' } : undefined}>{r.name}</span>)}</div>
            </Section>
          )}
        </>
      )}
      {pivot === 'settings' && <Classic><ControlPanel {...props} /></Classic>}
    </MetroPage>
  );
};

export default MetroControlPanel;
