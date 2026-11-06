import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { listCases } from '../api/cases';
import { listHandoverBoard, type HandoverBoardRow, type Shift } from '../api/handover';
import { listTaskBoard, setTaskStatus, type TaskBoardRow } from '../api/handoverTask';
import Icon from '../components/Icon';

export default function HandoverBoardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [handovers, setHandovers] = useState<HandoverBoardRow[]>([]);
  const [tasks, setTasks] = useState<TaskBoardRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    Promise.all([listCases(undefined), listHandoverBoard(), listTaskBoard('requested')])
      .then(([cases, hs, ts]) => {
        if (!live) return;
        setNames(new Map(cases.map((c) => [c.id, c.displayName])));
        setHandovers(hs);
        setTasks(ts);
      })
      .catch(() => { if (live) { setHandovers([]); setTasks([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [refresh]);

  // 以住民彙整：每位住民的未完成待辦 + 最近交班。
  const patientIds = useMemo(() => {
    const ids = new Set<string>();
    for (const t of tasks) if (t.patientId) ids.add(t.patientId);
    for (const h of handovers) if (h.patientId) ids.add(h.patientId);
    return [...ids];
  }, [tasks, handovers]);

  const tasksByPatient = useMemo(() => {
    const m = new Map<string, TaskBoardRow[]>();
    for (const t of tasks) {
      if (!t.patientId) continue;
      (m.get(t.patientId) ?? m.set(t.patientId, []).get(t.patientId)!).push(t);
    }
    return m;
  }, [tasks]);
  const handoversByPatient = useMemo(() => {
    const m = new Map<string, HandoverBoardRow[]>();
    for (const h of handovers) {
      if (!h.patientId) continue;
      (m.get(h.patientId) ?? m.set(h.patientId, []).get(h.patientId)!).push(h);
    }
    return m;
  }, [handovers]);

  const shiftLabel = (s: Shift | null) => (s ? t(`handover.shifts.${s}`) : '');

  async function onComplete(id: string) {
    try { await setTaskStatus(id, 'completed'); setRefresh((v) => v + 1); } catch { setLoadErr(true); }
  }

  return (
    <div className="intake-page handover-board-page">
      <header className="list-head"><h1>{t('handoverBoard.title')}</h1></header>
      <p className="muted">{t('handoverBoard.intro')}</p>
      {loadErr && <p className="alert" role="alert">{t('handoverBoard.loadErr')}</p>}

      {patientIds.length === 0 ? (
        <p className="muted">{t('handoverBoard.empty')}</p>
      ) : (
        <div className="board-grid">
        {patientIds.map((pid) => {
          const pTasks = tasksByPatient.get(pid) ?? [];
          const pHandovers = (handoversByPatient.get(pid) ?? []).slice(0, 2);
          return (
            <section key={pid} className="card board-resident" aria-label={names.get(pid) ?? pid}>
              <div className="list-head">
                <div className="board-resident-lead">
                  <span className="board-avatar" aria-hidden="true"><Icon name="residents" size={20} /></span>
                  <h2>{names.get(pid) ?? pid}</h2>
                </div>
                <button type="button" className="btn-text" onClick={() => navigate(`/cases/${encodeURIComponent(pid)}/handovers`)}>
                  {t('handoverBoard.open')}
                </button>
              </div>

              <h3 className="board-sub">{t('handoverBoard.openTasks', { count: pTasks.length })}</h3>
              {pTasks.length === 0 ? (
                <p className="muted">{t('handoverBoard.noTasks')}</p>
              ) : (
                <ul className="task-list">
                  {pTasks.map((tk) => (
                    <li key={tk.id} className={`task-item ${tk.priority === 'urgent' ? 'urgent' : ''}`}>
                      {tk.priority === 'urgent' && <span className="status-pill urgent">{t('handover.urgentTag')}</span>}
                      <span className="task-desc">{tk.description}</span>
                      <button type="button" className="btn-text" onClick={() => onComplete(tk.id)}>{t('handover.taskComplete')}</button>
                    </li>
                  ))}
                </ul>
              )}

              <h3 className="board-sub">{t('handoverBoard.recentHandover')}</h3>
              {pHandovers.length === 0 ? (
                <p className="muted">{t('handoverBoard.noHandover')}</p>
              ) : (
                <ul className="handover-list">
                  {pHandovers.map((h) => (
                    <li key={h.id} className={`handover-item ${h.priority === 'urgent' ? 'urgent' : ''}`}>
                      <span className="shift-pill">{shiftLabel(h.shift)}</span>
                      {h.priority === 'urgent' && <span className="status-pill urgent">{t('handover.urgentTag')}</span>}
                      <span className="handover-note">{h.note}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
        </div>
      )}
    </div>
  );
}
