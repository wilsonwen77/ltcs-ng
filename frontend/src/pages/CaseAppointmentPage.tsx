import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import { listPersonnel, type PractitionerResource } from '../api/personnel';
import {
  createAppointment,
  listAppointmentsByPatient,
  AppointmentConflictError,
  APPOINTMENT_STATUSES,
  APPOINTMENT_SERVICES,
  type AppointmentStatus,
  type AppointmentService,
  type AppointmentRow,
} from '../api/appointment';

type SubmitState =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'ok'; id: string }
  | { kind: 'err' }
  | { kind: 'conflict'; code: AppointmentConflictError['code'] };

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

export default function CaseAppointmentPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [practitionerId, setPractitionerId] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [status, setStatus] = useState<AppointmentStatus>('booked');
  const [service, setService] = useState<AppointmentService | ''>('');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<AppointmentRow[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listAppointmentsByPatient(patientId)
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
    const startIso = localToIso(start);
    const endIso = localToIso(end);
    if (practitionerId.trim() === '' || startIso === '' || endIso === '' || Date.parse(endIso) <= Date.parse(startIso)) {
      setSubmit({ kind: 'err' });
      return;
    }
    setSubmit({ kind: 'busy' });
    try {
      const created = await createAppointment({
        patientId,
        practitionerId,
        start: startIso,
        end: endIso,
        status,
        service: service || undefined,
        note: note.trim() || undefined,
      });
      setSubmit({ kind: 'ok', id: created.id });
      setStart('');
      setEnd('');
      setNote('');
      setRefresh((v) => v + 1);
    } catch (err) {
      if (err instanceof AppointmentConflictError) {
        setSubmit({ kind: 'conflict', code: err.code });
      } else {
        setSubmit({ kind: 'err' });
      }
    }
  }

  const statusLabel = (s: AppointmentStatus) => t(`appointment.statuses.${s}`);
  const serviceLabel = (s: AppointmentService) => t(`appointment.services.${s}`);

  return (
    <div className="intake-page appointment-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('appointment.title')}</h1></header>
      <p className="muted">{t('appointment.intro')}</p>

      <section className="card" aria-label={t('appointment.add')}>
        <label className="field">
          <span>{t('appointment.practitionerLabel')}</span>
          <select value={practitionerId} onChange={(e) => setPractitionerId(e.target.value)}>
            <option value="">{t('common.selectPlaceholder')}</option>
            {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('appointment.startLabel')}</span>
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('appointment.endLabel')}</span>
          <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('appointment.statusLabel')}</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as AppointmentStatus)}>
            {APPOINTMENT_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('appointment.serviceLabel')}</span>
          <select value={service} onChange={(e) => setService(e.target.value as AppointmentService | '')}>
            <option value="">{t('common.selectPlaceholder')}</option>
            {APPOINTMENT_SERVICES.map((s) => <option key={s} value={s}>{serviceLabel(s)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('appointment.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('appointment.adding') : t('appointment.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('appointment.added', { id: submit.id })}</p>}
        {submit.kind === 'conflict' && (
          <p className="alert" role="alert">
            {submit.code === 'LTCS-APPT-409-TIME-CONFLICT' ? t('appointment.timeConflict') : t('appointment.idempotencyConflict')}
          </p>
        )}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('appointment.failed')}</p>}
      </section>

      <section className="card" aria-label={t('appointment.listTitle')}>
        <h2>{t('appointment.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('appointment.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('appointment.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('appointment.colStart')}</th><th>{t('appointment.colEnd')}</th><th>{t('appointment.colPractitioner')}</th><th>{t('appointment.colService')}</th><th>{t('appointment.colStatus')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.status === 'cancelled' || r.status === 'noshow' ? 'urgent' : ''}>
                  <td>{formatWhen(r.start)}</td>
                  <td>{formatWhen(r.end)}</td>
                  <td>{staffName(r.practitionerId)}</td>
                  <td>{r.service ? serviceLabel(r.service) : ''}</td>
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
