import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import { listPersonnel, type PractitionerResource } from '../api/personnel';
import {
  createTransport,
  listTransportByPatient,
  TransportConflictError,
  TRANSPORT_DIRECTIONS,
  TRANSPORT_STATUSES,
  type TransportDirection,
  type TransportStatus,
  type TransportRow,
} from '../api/transport';

type SubmitState =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'ok'; id: string }
  | { kind: 'err' }
  | { kind: 'conflict' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** datetime-local（本地無時區）轉 ISO8601；無效回空字串。 */
function localToIso(local: string): string {
  if (!local) return '';
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

interface Staff { id: string; name: string }

function staffOf(ps: PractitionerResource[]): Staff[] {
  const out: Staff[] = [];
  for (const p of ps) {
    const id = typeof p.id === 'string' ? p.id : '';
    const name = typeof p.name?.[0]?.text === 'string' ? (p.name[0].text as string) : '';
    if (id) out.push({ id, name: name || id });
  }
  return out;
}

/**
 * 個案交通車接送排程：就醫陪同／復康巴士。住民×方向×時間×起訖×車輛×（選填）司機×狀態。
 * 病人隔離（後端 subject 綁本病人、patient 層只能查自己）。
 */
export default function CaseTransportPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [direction, setDirection] = useState<TransportDirection>('pickup');
  const [scheduledLocal, setScheduledLocal] = useState('');
  const [fromText, setFromText] = useState('');
  const [toText, setToText] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [driverId, setDriverId] = useState('');
  const [status, setStatus] = useState<TransportStatus>('booked');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<TransportRow[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listTransportByPatient(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  useEffect(() => {
    let live = true;
    listPersonnel().then((ps) => { if (live) setStaff(staffOf(ps)); }).catch(() => {});
    return () => { live = false; };
  }, []);

  if (!valid) return <Navigate to="/cases" replace />;

  const staffName = (sid: string): string => staff.find((s) => s.id === sid)?.name || sid;

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    const iso = localToIso(scheduledLocal);
    if (iso === '' || fromText.trim() === '' || toText.trim() === '') {
      setSubmit({ kind: 'err' });
      return;
    }
    setSubmit({ kind: 'busy' });
    try {
      const created = await createTransport({
        patientId,
        direction,
        scheduledTime: iso,
        fromText,
        toText,
        status,
        vehicle: vehicle.trim() || undefined,
        driverId: driverId || undefined,
        note: note.trim() || undefined,
      });
      setSubmit({ kind: 'ok', id: created.id });
      setScheduledLocal('');
      setFromText('');
      setToText('');
      setVehicle('');
      setNote('');
      setRefresh((v) => v + 1);
    } catch (err) {
      if (err instanceof TransportConflictError) setSubmit({ kind: 'conflict' });
      else setSubmit({ kind: 'err' });
    }
  }

  const directionLabel = (d: TransportDirection) => t(`transport.directions.${d}`);
  const statusLabel = (s: TransportStatus) => t(`transport.statuses.${s}`);

  return (
    <div className="intake-page transport-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('transport.title')}</h1></header>
      <p className="muted">{t('transport.intro')}</p>

      <section className="card" aria-label={t('transport.add')}>
        <label className="field">
          <span>{t('transport.directionLabel')}</span>
          <select value={direction} onChange={(e) => setDirection(e.target.value as TransportDirection)}>
            {TRANSPORT_DIRECTIONS.map((d) => <option key={d} value={d}>{directionLabel(d)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('transport.scheduledLabel')}</span>
          <input type="datetime-local" value={scheduledLocal} onChange={(e) => setScheduledLocal(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('transport.fromLabel')}</span>
          <input type="text" value={fromText} maxLength={200} onChange={(e) => setFromText(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('transport.toLabel')}</span>
          <input type="text" value={toText} maxLength={200} onChange={(e) => setToText(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('transport.vehicleLabel')}</span>
          <input type="text" value={vehicle} maxLength={64} onChange={(e) => setVehicle(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('transport.driverLabel')}</span>
          <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
            <option value="">{t('common.selectPlaceholder')}</option>
            {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('transport.statusLabel')}</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as TransportStatus)}>
            {TRANSPORT_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('transport.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('transport.adding') : t('transport.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('transport.added', { id: submit.id })}</p>}
        {submit.kind === 'conflict' && <p className="alert" role="alert">{t('transport.idempotencyConflict')}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('transport.failed')}</p>}
      </section>

      <section className="card" aria-label={t('transport.listTitle')}>
        <h2>{t('transport.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('transport.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('transport.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('transport.colWhen')}</th><th>{t('transport.colDirection')}</th><th>{t('transport.colFrom')}</th><th>{t('transport.colTo')}</th><th>{t('transport.colVehicle')}</th><th>{t('transport.colDriver')}</th><th>{t('transport.colStatus')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.status === 'cancelled' || r.status === 'noshow' ? 'urgent' : ''}>
                  <td>{formatWhen(r.scheduledTime)}</td>
                  <td>{r.direction ? directionLabel(r.direction) : ''}</td>
                  <td>{r.fromText}</td>
                  <td>{r.toText}</td>
                  <td>{r.vehicle}</td>
                  <td>{r.driverId ? staffName(r.driverId) : ''}</td>
                  <td>{r.status ? statusLabel(r.status) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
