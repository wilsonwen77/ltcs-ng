import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { listCases } from '../api/cases';
import { listPersonnel } from '../api/personnel';
import { listLocationBoard, lastSource, type LocationAlertRow } from '../api/location';

/**
 * 室內定位告警看板：接外部定位平台即時事件（住民安全＋照服員調度）。
 * 緊急意外時的人力即時調度支援用途；🔴 僅收事件與脈絡、不收原始座標。
 */
export default function LocationBoardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [alerts, setAlerts] = useState<LocationAlertRow[]>([]);
  const [caseNames, setCaseNames] = useState<Map<string, string>>(new Map());
  const [staffNames, setStaffNames] = useState<Map<string, string>>(new Map());
  const [loadErr, setLoadErr] = useState(false);
  const [source, setSource] = useState<'live' | 'mock'>('live');

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    listLocationBoard().then((r) => { if (live) { setAlerts(r); setSource(lastSource); } }).catch(() => { if (live) setLoadErr(true); });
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

  const residents = useMemo(() => alerts.filter((a) => a.subjectKind === 'patient'), [alerts]);
  const staff = useMemo(() => alerts.filter((a) => a.subjectKind === 'practitioner'), [alerts]);

  const nameOf = (a: LocationAlertRow): string => {
    const m = a.subjectKind === 'patient' ? caseNames : staffNames;
    return m.get(a.subjectId) || a.subjectId || t('locationBoard.unknownSubject');
  };

  const ctx = (a: LocationAlertRow): string => {
    const parts: string[] = [];
    if (a.floor) parts.push(`${t('locationBoard.floor')} ${a.floor}`);
    if (a.zone) parts.push(`${t('locationBoard.zone')} ${a.zone}`);
    return parts.join('・');
  };

  const row = (a: LocationAlertRow) => (
    <li key={a.id} className={`flag${a.severity === 'critical' ? ' high' : ''}`}>
      <span className={`status-pill ${a.severity === 'critical' ? 'urgent' : ''}`}>{t(`locationBoard.severity.${a.severity}`)}</span>
      {' '}
      <strong>{nameOf(a)}</strong>：{t(`locationBoard.events.${a.event}`)}
      {ctx(a) && <span className="muted">（{ctx(a)}）</span>}
      {a.subjectKind === 'patient' && (
        <button type="button" className="btn-text" onClick={() => navigate(`/cases/${encodeURIComponent(a.subjectId)}`)}>{t('locationBoard.open')}</button>
      )}
    </li>
  );

  return (
    <div className="intake-page location-board-page">
      <header className="list-head">
        <h1>{t('locationBoard.title')}</h1>
        {!loadErr && (
          <span className={`source-pill ${source}`}>
            {source === 'mock' ? t('locationBoard.sourceMock') : t('locationBoard.sourceLive')}
          </span>
        )}
      </header>
      <p className="muted">{t('locationBoard.intro')}</p>
      {loadErr && <p className="alert" role="alert">{t('locationBoard.loadErr')}</p>}

      {alerts.length === 0 && !loadErr ? (
        <p className="muted">{t('locationBoard.empty')}</p>
      ) : (
        <>
          {residents.length > 0 && (
            <section className="card" aria-label={t('locationBoard.residentSection')}>
              <h2>{t('locationBoard.residentSection')}</h2>
              <ul className="flag-list">{residents.map(row)}</ul>
            </section>
          )}
          {staff.length > 0 && (
            <section className="card" aria-label={t('locationBoard.staffSection')}>
              <h2>{t('locationBoard.staffSection')}</h2>
              <ul className="flag-list">{staff.map(row)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
