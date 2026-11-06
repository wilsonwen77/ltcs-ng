import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { listCases } from '../api/cases';
import { listAllergyBoard, type AllergyBoardRow } from '../api/allergy';
import { listWoundBoard, type WoundBoardRow } from '../api/wound';
import { listFallBoard, type FallBoardRow } from '../api/fall';
import { listRestraintBoard, type RestraintBoardRow } from '../api/restraint';
import Icon from '../components/Icon';

const SEVERE_WOUND = new Set(['stage-3', 'stage-4', 'unstageable', 'deep-tissue-injury']);

/** 住民安全警示看板：跨住民彙總高風險（約束中／壓瘡3期+／重傷跌倒／高風險藥物過敏）。 */
export default function SafetyBoardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [restraints, setRestraints] = useState<RestraintBoardRow[]>([]);
  const [wounds, setWounds] = useState<WoundBoardRow[]>([]);
  const [falls, setFalls] = useState<FallBoardRow[]>([]);
  const [allergies, setAllergies] = useState<AllergyBoardRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    listCases(undefined).then((cs) => { if (live) setNames(new Map(cs.map((c) => [c.id, c.displayName]))); }).catch(() => {});
    listRestraintBoard().then((r) => { if (live) setRestraints(r); }).catch(() => { if (live) setLoadErr(true); });
    listWoundBoard().then((r) => { if (live) setWounds(r.filter((w) => w.stage && SEVERE_WOUND.has(w.stage))); }).catch(() => { if (live) setLoadErr(true); });
    listFallBoard().then((r) => { if (live) setFalls(r.filter((f) => f.injuryLevel === 'major')); }).catch(() => { if (live) setLoadErr(true); });
    listAllergyBoard().then((r) => { if (live) setAllergies(r.filter((a) => a.criticality === 'high' && a.category === 'medication')); }).catch(() => { if (live) setLoadErr(true); });
    return () => { live = false; };
  }, []);

  const patientIds = useMemo(() => {
    const ids = new Set<string>();
    for (const r of restraints) if (r.patientId) ids.add(r.patientId);
    for (const w of wounds) if (w.patientId) ids.add(w.patientId);
    for (const f of falls) if (f.patientId) ids.add(f.patientId);
    for (const a of allergies) if (a.patientId) ids.add(a.patientId);
    return [...ids];
  }, [restraints, wounds, falls, allergies]);

  const by = <T extends { patientId: string }>(rows: T[], pid: string) => rows.filter((r) => r.patientId === pid);

  return (
    <div className="intake-page safety-board-page">
      <header className="list-head"><h1>{t('safetyBoard.title')}</h1></header>
      <p className="muted">{t('safetyBoard.intro')}</p>
      {loadErr && <p className="alert" role="alert">{t('safetyBoard.loadErr')}</p>}

      {patientIds.length === 0 ? (
        <p className="muted">{t('safetyBoard.empty')}</p>
      ) : (
        <div className="board-grid">
        {patientIds.map((pid) => {
          const pRestraints = by(restraints, pid);
          const pWounds = by(wounds, pid);
          const pFalls = by(falls, pid);
          const pAllergies = by(allergies, pid);
          return (
            <section key={pid} className="card board-resident" aria-label={names.get(pid) ?? pid}>
              <div className="list-head">
                <div className="board-resident-lead">
                  <span className="board-avatar" aria-hidden="true"><Icon name="residents" size={20} /></span>
                  <h2>{names.get(pid) ?? pid}</h2>
                </div>
                <button type="button" className="btn-text" onClick={() => navigate(`/cases/${encodeURIComponent(pid)}`)}>{t('safetyBoard.open')}</button>
              </div>
              <ul className="flag-list">
                {pAllergies.length > 0 && (
                  <li className="flag high">{t('safetyBoard.allergy')}：{pAllergies.map((a) => a.substance).join('、')}</li>
                )}
                {pRestraints.length > 0 && (
                  <li className="flag">{t('safetyBoard.restraint')}：{pRestraints.map((r) => t(`restraint.types.${r.restraintType ?? 'other'}`)).join('、')}
                    {pRestraints.some((r) => r.familyConsent === false) && <span className="status-pill urgent"> {t('safetyBoard.noConsent')}</span>}
                  </li>
                )}
                {pWounds.length > 0 && (
                  <li className="flag high">{t('safetyBoard.wound')}：{pWounds.map((w) => `${w.site ? t(`wound.sites.${w.site}`) : ''}(${w.stage ? t(`wound.stages.${w.stage}`) : ''})`).join('、')}</li>
                )}
                {pFalls.length > 0 && (
                  <li className="flag high">{t('safetyBoard.fall', { count: pFalls.length })}</li>
                )}
              </ul>
            </section>
          );
        })}
        </div>
      )}
    </div>
  );
}
