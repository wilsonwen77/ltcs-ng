import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import { createDevice, listDevices, DEVICE_TYPES, type DeviceRow, type DeviceType } from '../api/device';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}

export default function CaseDevicePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [deviceType, setDeviceType] = useState<DeviceType>('wheelchair');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<DeviceRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listDevices(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createDevice({ patientId, deviceType, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const typeLabel = (d: DeviceType) => t(`device.types.${d}`);

  return (
    <div className="intake-page device-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('device.title')}</h1></header>
      <p className="muted">{t('device.intro')}</p>

      <section className="card" aria-label={t('device.add')}>
        <label className="field">
          <span>{t('device.typeLabel')}</span>
          <select value={deviceType} onChange={(e) => setDeviceType(e.target.value as DeviceType)}>
            {DEVICE_TYPES.map((d) => <option key={d} value={d}>{typeLabel(d)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('device.noteLabel')}</span>
          <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('device.adding') : t('device.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('device.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('device.failed')}</p>}
      </section>

      <section className="card" aria-label={t('device.listTitle')}>
        <h2>{t('device.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('device.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('device.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('device.colType')}</th><th>{t('device.colNote')}</th><th>{t('device.colDate')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.deviceType ? typeLabel(r.deviceType) : ''}</td>
                  <td>{r.note}</td>
                  <td>{formatDate(r.recordedOn)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
