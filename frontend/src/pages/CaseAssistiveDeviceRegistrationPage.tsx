import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import { DEVICE_TYPES, type DeviceType } from '../api/device';
import { REGISTRATION_STATUSES, listAssistiveDevices, registerAssistiveDevice, type AssistiveRegistrationRow, type RegistrationStatus } from '../api/assistiveDeviceRegistration';

export default function CaseAssistiveDeviceRegistrationPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);
  const [deviceType, setDeviceType] = useState<DeviceType>('wheelchair');
  const [status, setStatus] = useState<RegistrationStatus>('requested');
  const [assetId, setAssetId] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'ok' | 'err'>('idle');
  const [rows, setRows] = useState<AssistiveRegistrationRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listAssistiveDevices(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function submit() {
    setState('busy');
    try {
      await registerAssistiveDevice({ patientId, deviceType, applicationStatus: status, assetId: assetId.trim() || undefined });
      setState('ok');
      setAssetId('');
      setRefresh((v) => v + 1);
    } catch {
      setState('err');
    }
  }

  return (
    <div className="intake-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('assistiveRegistration.title')}</h1></header>
      <p className="muted">{t('assistiveRegistration.intro')}</p>

      <section className="card" aria-label={t('assistiveRegistration.add')}>
        <label className="field"><span>{t('assistiveRegistration.typeLabel')}</span>
          <select value={deviceType} onChange={(e) => setDeviceType(e.target.value as DeviceType)}>
            {DEVICE_TYPES.map((x) => <option key={x} value={x}>{t(`device.types.${x}`)}</option>)}
          </select>
        </label>
        <label className="field"><span>{t('assistiveRegistration.statusLabel')}</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as RegistrationStatus)}>
            {REGISTRATION_STATUSES.map((x) => <option key={x} value={x}>{t(`assistiveRegistration.statuses.${x}`)}</option>)}
          </select>
        </label>
        <label className="field"><span>{t('assistiveRegistration.assetLabel')}</span>
          <input value={assetId} maxLength={120} onChange={(e) => setAssetId(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={state === 'busy'} onClick={submit}>{state === 'busy' ? t('assistiveRegistration.adding') : t('assistiveRegistration.add')}</button>
        {state === 'ok' && <p role="status">{t('assistiveRegistration.added')}</p>}
        {state === 'err' && <p role="alert" className="alert">{t('assistiveRegistration.failed')}</p>}
      </section>

      <section className="card" aria-label={t('assistiveRegistration.listTitle')}>
        <h2>{t('assistiveRegistration.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('assistiveRegistration.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('assistiveRegistration.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('assistiveRegistration.colType')}</th><th>{t('assistiveRegistration.colStatus')}</th><th>{t('assistiveRegistration.colAsset')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.deviceType ? t(`device.types.${r.deviceType}`) : ''}</td>
                  <td>{r.status ? t(`assistiveRegistration.statuses.${r.status}`) : ''}</td>
                  <td>{r.assetId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
