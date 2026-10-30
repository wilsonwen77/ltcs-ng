import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { listCases } from '../api/cases';
import { listPersonnel } from '../api/personnel';
import {
  listAppointmentBoard,
  type AppointmentRow,
  type AppointmentStatus,
  type AppointmentService,
} from '../api/appointment';

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/**
 * 機構排班看板：列全租戶生效預約（proposed/booked/arrived），依時間排序。
 * 機構層調度用途（非個案）；僅機構員工可用（patient 層後端 403）。
 */
export default function AppointmentBoardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [rows, setRows] = useState<AppointmentRow[]>([]);
  const [caseNames, setCaseNames] = useState<Map<string, string>>(new Map());
  const [staffNames, setStaffNames] = useState<Map<string, string>>(new Map());
  const [loadErr, setLoadErr] = useState(false);

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    listAppointmentBoard().then((r) => { if (live) setRows(r); }).catch(() => { if (live) setLoadErr(true); });
    listCases(undefined).then((cs) => { if (live) setCaseNames(new Map(cs.map((c) => [c.id, c.displayName]))); }).catch(() => {});
    listPersonnel().then((ps) => {
      if (!live) return;
      const m = new Map<string, string>();
      for (const p of ps) {
        const id = typeof p.id === 'string' ? p.id : '';
        const nm = typeof p.name?.[0]?.text === 'string' ? (p.name[0].text as string) : '';
        if (id) m.set(id, nm);
      }
      setStaffNames(m);
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  const caseName = (pid: string): string => caseNames.get(pid) || pid || t('appointmentBoard.unknownSubject');
  const staffName = (sid: string): string => staffNames.get(sid) || sid || t('appointmentBoard.unknownSubject');
  const statusLabel = (s: AppointmentStatus) => t(`appointment.statuses.${s}`);
  const serviceLabel = (s: AppointmentService) => t(`appointment.services.${s}`);

  return (
    <div className="intake-page appointment-board-page">
      <header className="list-head"><h1>{t('appointmentBoard.title')}</h1></header>
      <p className="muted">{t('appointmentBoard.intro')}</p>
      {loadErr && <p className="alert" role="alert">{t('appointmentBoard.loadErr')}</p>}

      {rows.length === 0 && !loadErr ? (
        <p className="muted">{t('appointmentBoard.empty')}</p>
      ) : (
        !loadErr && (
          <section className="card" aria-label={t('appointmentBoard.title')}>
            <table className="data-table">
              <thead><tr><th>{t('appointment.colStart')}</th><th>{t('appointment.colEnd')}</th><th>{t('appointmentBoard.colResident')}</th><th>{t('appointment.colPractitioner')}</th><th>{t('appointment.colService')}</th><th>{t('appointment.colStatus')}</th><th></th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{formatWhen(r.start)}</td>
                    <td>{formatWhen(r.end)}</td>
                    <td>{caseName(r.patientId)}</td>
                    <td>{staffName(r.practitionerId)}</td>
                    <td>{r.service ? serviceLabel(r.service) : ''}</td>
                    <td>{r.status ? statusLabel(r.status) : ''}</td>
                    <td>
                      {r.patientId && (
                        <button type="button" className="btn-text" onClick={() => navigate(`/cases/${encodeURIComponent(r.patientId)}/appointments`)}>{t('appointmentBoard.open')}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )
      )}
    </div>
  );
}
