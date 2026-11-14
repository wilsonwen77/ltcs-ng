import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { listCases } from '../api/cases';
import {
  ackIncidentTask,
  listIncidentBoard,
  listIncidentTaskBoard,
  type IncidentBoardRow,
  type IncidentSeverity,
  type IncidentTaskRow,
  type IncidentType,
} from '../api/incident';

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/**
 * 單位意外看板（② 事件編排層：看板彙整）。
 * 上：待確認通知 Task（逾時標紅、可一鍵確認＝推進升級狀態機）；下：全機構意外彙整（跨住民）。
 * 僅機構員工可用（後端 patient 層 403）。
 */
export default function IncidentBoardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [incidents, setIncidents] = useState<IncidentBoardRow[]>([]);
  const [tasks, setTasks] = useState<IncidentTaskRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [acking, setAcking] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    listCases(undefined).then((cs) => { if (live) setNames(new Map(cs.map((c) => [c.id, c.displayName]))); }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    Promise.all([listIncidentBoard(), listIncidentTaskBoard()])
      .then(([inc, tk]) => { if (live) { setIncidents(inc); setTasks(tk); } })
      .catch(() => { if (live) { setIncidents([]); setTasks([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [refresh]);

  async function onAck(taskId: string) {
    if (acking) return;
    setAcking(taskId);
    try {
      await ackIncidentTask(taskId);
      setRefresh((v) => v + 1);
    } catch {
      setLoadErr(true);
    } finally {
      setAcking(null);
    }
  }

  const nameOf = (patientId: string) => names.get(patientId) ?? patientId;
  const typeLabel = (x: IncidentType | null) => (x ? t(`incident.types.${x}`) : '');
  const sevLabel = (x: IncidentSeverity | null) => (x ? t(`incident.severities.${x}`) : '');
  const pending = tasks.filter((x) => x.businessStatus === 'awaiting-ack');

  return (
    <div className="intake-page incident-board">
      <header className="list-head"><h1>{t('incident.boardTitle')}</h1></header>
      <p className="muted">{t('incident.boardIntro')}</p>
      {loadErr && <p className="alert" role="alert">{t('incident.failed')}</p>}

      <section className="card" aria-label={t('incident.boardPending')}>
        <h2>{t('incident.boardPending')}（{pending.length}）</h2>
        {pending.length === 0 ? (
          <p className="muted">{t('incident.boardNoPending')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('incident.colPatient')}</th><th>{t('incident.colTask')}</th><th>{t('incident.colStatus')}</th><th>{t('incident.colTime')}</th><th></th></tr></thead>
            <tbody>
              {pending.map((x) => (
                <tr key={x.id} className={x.overdue ? 'urgent' : ''}>
                  <td>{nameOf(x.patientId)}</td>
                  <td>{x.severity}</td>
                  <td>{x.overdue ? t('incident.overdue') : t('incident.awaitingAck')}</td>
                  <td>{formatWhen(x.authoredOn)}</td>
                  <td><button type="button" className="btn-text" disabled={acking === x.id} onClick={() => onAck(x.id)}>{t('incident.ack')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card" aria-label={t('incident.boardAll')}>
        <h2>{t('incident.boardAll')}（{incidents.length}）</h2>
        {incidents.length === 0 ? (
          <p className="muted">{t('incident.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('incident.colPatient')}</th><th>{t('incident.colType')}</th><th>{t('incident.colSeverity')}</th><th>{t('incident.colTime')}</th><th></th></tr></thead>
            <tbody>
              {incidents.map((r) => (
                <tr key={r.id} className={r.severity === 'severe' ? 'urgent' : ''}>
                  <td>{nameOf(r.patientId)}</td>
                  <td>{typeLabel(r.incidentType)}</td>
                  <td>{sevLabel(r.severity)}</td>
                  <td>{formatWhen(r.effectiveDateTime)}</td>
                  <td><button type="button" className="btn-text" onClick={() => navigate(`/cases/${encodeURIComponent(r.patientId)}/incidents`)}>{t('incident.viewCase')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
