import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { listCases } from '../api/cases';
import { listPersonnel } from '../api/personnel';
import {
  listTransportBoard,
  type TransportRow,
  type TransportDirection,
  type TransportStatus,
} from '../api/transport';

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/**
 * 機構接送調度看板：列全租戶接送排程（跨住民），依時間排序。
 * 機構層調度用途（非個案）；僅機構員工可用（patient 層後端 403）。
 */
export default function TransportBoardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [rows, setRows] = useState<TransportRow[]>([]);
  const [caseNames, setCaseNames] = useState<Map<string, string>>(new Map());
  const [staffNames, setStaffNames] = useState<Map<string, string>>(new Map());
  const [loadErr, setLoadErr] = useState(false);

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    listTransportBoard().then((r) => { if (live) setRows(r); }).catch(() => { if (live) setLoadErr(true); });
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

  const caseName = (pid: string): string => caseNames.get(pid) || pid || t('transportBoard.unknownSubject');
  const staffName = (sid: string): string => staffNames.get(sid) || sid;
  const directionLabel = (d: TransportDirection) => t(`transport.directions.${d}`);
  const statusLabel = (s: TransportStatus) => t(`transport.statuses.${s}`);

  return (
    <div className="intake-page transport-board-page">
      <header className="list-head"><h1>{t('transportBoard.title')}</h1></header>
      <p className="muted">{t('transportBoard.intro')}</p>
      {loadErr && <p className="alert" role="alert">{t('transportBoard.loadErr')}</p>}

      {rows.length === 0 && !loadErr ? (
        <p className="muted">{t('transportBoard.empty')}</p>
      ) : (
        !loadErr && (
          <section className="card" aria-label={t('transportBoard.title')}>
            <table className="data-table">
              <thead><tr><th>{t('transport.colWhen')}</th><th>{t('transportBoard.colResident')}</th><th>{t('transport.colDirection')}</th><th>{t('transport.colFrom')}</th><th>{t('transport.colTo')}</th><th>{t('transport.colVehicle')}</th><th>{t('transport.colDriver')}</th><th>{t('transport.colStatus')}</th><th></th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{formatWhen(r.scheduledTime)}</td>
                    <td>{caseName(r.patientId)}</td>
                    <td>{r.direction ? directionLabel(r.direction) : ''}</td>
                    <td>{r.fromText}</td>
                    <td>{r.toText}</td>
                    <td>{r.vehicle}</td>
                    <td>{r.driverId ? staffName(r.driverId) : ''}</td>
                    <td>{r.status ? statusLabel(r.status) : ''}</td>
                    <td>
                      {r.patientId && (
                        <button type="button" className="btn-text" onClick={() => navigate(`/cases/${encodeURIComponent(r.patientId)}/transport`)}>{t('transportBoard.open')}</button>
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
