import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getPushStatus, enablePush, disablePush, type PushStatus } from '../../services/push';
import { toast } from '../ui/feedback';
import { errorMessage } from '../../utils/errors';
import { METRO_ACCENTS, setAppStyle, setMetroAccent, useAppStyle } from '../../utils/appStyle';
import { useTeamSettings } from '../../contexts/TeamSettingsContext';

/**
 * Metro's "settings" pivot: this person's own display and device choices, laid out like the
 * Windows Phone settings list (a big light label, its value beneath, a flat switch). Team-wide
 * settings stay in Control Panel; nothing here goes to the server except the push subscription,
 * which the sidebar's notifications button already manages the same way.
 */
const Switch: React.FC<{ on: boolean; label: string; onChange: () => void; disabled?: boolean }> = ({ on, label, onChange, disabled }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className="pb-m-switch" onClick={onChange}>
    <span className="pb-m-switchtrack"><span className="pb-m-switchknob" /></span>
    <span className="pb-m-switchtext">{on ? 'on' : 'off'}</span>
  </button>
);

const Row: React.FC<{ label: string; value?: string; children?: React.ReactNode }> = ({ label, value, children }) => (
  <div className="pb-m-set">
    <div className="pb-m-settext">
      <span className="pb-m-setlabel">{label}</span>
      {value && <span className="pb-m-setvalue">{value}</span>}
    </div>
    {children}
  </div>
);

const MetroSettings: React.FC<{
  darkMode?: boolean;
  onToggleDarkMode?: () => void;
  onResetTiles: () => void;
  tilesCustomized: boolean;
}> = ({ darkMode, onToggleDarkMode, onResetTiles, tilesCustomized }) => {
  const { accent } = useAppStyle();
  const { settings } = useTeamSettings();
  const navigate = useNavigate();
  const [push, setPush] = useState<PushStatus>('default');
  const [pushBusy, setPushBusy] = useState(false);
  useEffect(() => { getPushStatus().then(setPush).catch(() => {}); }, []);

  const togglePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    try {
      if (push === 'subscribed') { await disablePush(); setPush('granted'); }
      else { await enablePush(); setPush('subscribed'); }
    } catch (e) {
      toast.error(errorMessage(e, 'Could not update notifications.'));
      setPush(await getPushStatus());
    } finally { setPushBusy(false); }
  };

  const accentName = METRO_ACCENTS.find(a => a.id === accent)?.label.toLowerCase() ?? 'cobalt';

  return (
    <div className="pb-m-settings">
      <h2 className="pb-m-h2" style={{ marginTop: 0 }}>this device</h2>
      {onToggleDarkMode && (
        <Row label="dark theme" value={darkMode ? 'black background' : 'white background'}>
          <Switch on={!!darkMode} label="Dark theme" onChange={onToggleDarkMode} />
        </Row>
      )}
      <Row label="metro look" value="tiles and big type; off goes back to the classic Hub">
        <Switch on label="Metro look" onChange={() => setAppStyle('classic')} />
      </Row>
      <div className="pb-m-set is-stacked">
        <div className="pb-m-settext">
          <span className="pb-m-setlabel">accent color</span>
          <span className="pb-m-setvalue">{accentName} · tiles, buttons and highlights everywhere</span>
        </div>
        <div className="pb-m-accentgrid" role="radiogroup" aria-label="Accent color">
          {METRO_ACCENTS.map(a => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={accent === a.id}
              aria-label={a.id === 'team' ? `Team color (${settings.themeColor})` : a.label}
              title={a.label}
              onClick={() => setMetroAccent(a.id)}
              style={{ background: a.id === 'team' ? settings.themeColor : a.color }}
            >
              <span>{a.id === 'team' ? 'team' : a.label.toLowerCase()}</span>
            </button>
          ))}
        </div>
      </div>
      {push !== 'unsupported' && (
        <Row
          label="notifications"
          value={push === 'denied' ? 'blocked in this browser’s settings' : push === 'subscribed' ? 'this device gets alerts' : 'this device gets no alerts'}
        >
          <Switch on={push === 'subscribed'} label="Notifications on this device" onChange={togglePush} disabled={pushBusy || push === 'denied'} />
        </Row>
      )}
      <Row label="start tiles" value={tilesCustomized ? 'customized' : 'default layout'}>
        <button type="button" className="pb-m-button" onClick={onResetTiles} disabled={!tilesCustomized}>reset</button>
      </Row>

      <h2 className="pb-m-h2">account</h2>
      <Row label="password" value="use Change Password at the top of the Team page">
        <button type="button" className="pb-m-button" onClick={() => navigate('/team')}>open team</button>
      </Row>
    </div>
  );
};

export default MetroSettings;
