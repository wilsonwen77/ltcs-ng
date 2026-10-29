import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { listAllergies, type AllergyRow } from '../api/allergy';
import { listConditions, type ConditionRow } from '../api/condition';
import { listNutritionOrders, type NutritionRow } from '../api/nutritionOrder';
import { listImmunizations, type ImmunizationRow } from '../api/immunization';
import { latestByType, listVitalSigns, VITAL_TYPES, type VitalType } from '../api/vitalSign';

/**
 * 住民臨床摘要卡：把過敏（紅字警示）、問題清單、目前飲食、最近生理量測、疫苗彙整於個案詳情頁。
 * 每區獨立載入、互不影響；任一失敗僅該區靜默略過，不影響其他。純整合既有 API。
 */
export default function ClinicalSummaryCard({ patientId }: { patientId: string }) {
  const { t } = useTranslation();
  const [allergies, setAllergies] = useState<AllergyRow[]>([]);
  const [conditions, setConditions] = useState<ConditionRow[]>([]);
  const [diets, setDiets] = useState<NutritionRow[]>([]);
  const [vitals, setVitals] = useState<Map<VitalType, { value: number; unit: string; t: number }>>(new Map());
  const [immunizations, setImmunizations] = useState<ImmunizationRow[]>([]);

  useEffect(() => {
    let live = true;
    listAllergies(patientId).then((r) => { if (live) setAllergies(r); }).catch(() => {});
    listConditions(patientId).then((r) => { if (live) setConditions(r); }).catch(() => {});
    listNutritionOrders(patientId).then((r) => { if (live) setDiets(r); }).catch(() => {});
    listVitalSigns(patientId).then((r) => { if (live) setVitals(latestByType(r)); }).catch(() => {});
    listImmunizations(patientId).then((r) => { if (live) setImmunizations(r); }).catch(() => {});
    return () => { live = false; };
  }, [patientId]);

  const vitalTypes = [...vitals.keys()];

  return (
    <section className="card clinical-summary" aria-labelledby="sec-clinical">
      <h2 id="sec-clinical">{t('clinicalSummary.title')}</h2>

      {allergies.length > 0 && (
        <div className="allergy-banner" role="alert">
          <strong>{t('clinicalSummary.allergyAlert')}</strong>
          <span>
            {allergies.map((a, i) => (
              <span key={a.id} className={a.criticality === 'high' ? 'allergy-high' : ''}>
                {i > 0 ? '、' : ''}{a.substance}{a.criticality === 'high' ? `（${t('allergy.criticalities.high')}）` : ''}
              </span>
            ))}
          </span>
        </div>
      )}

      <div className="summary-grid">
        <div className="summary-block">
          <h3>{t('clinicalSummary.conditions')}</h3>
          {conditions.length === 0 ? <p className="muted">{t('common.dash')}</p> : (
            <ul className="chip-list">{conditions.map((c) => <li key={c.id} className="chip">{c.problem}</li>)}</ul>
          )}
        </div>

        <div className="summary-block">
          <h3>{t('clinicalSummary.diet')}</h3>
          {diets.length === 0 ? <p className="muted">{t('common.dash')}</p> : (
            <ul className="chip-list">{diets.map((d) => <li key={d.id} className="chip">{d.dietType ? t(`nutrition.diets.${d.dietType}`) : ''}</li>)}</ul>
          )}
        </div>

        <div className="summary-block">
          <h3>{t('clinicalSummary.vitals')}</h3>
          {vitalTypes.length === 0 ? <p className="muted">{t('common.dash')}</p> : (
            <ul className="chip-list">
              {vitalTypes.map((k) => {
                const v = vitals.get(k)!;
                return <li key={k} className="chip">{t(`vitalSign.types.${k}`)} {v.value}{VITAL_TYPES[k].unit}</li>;
              })}
            </ul>
          )}
        </div>

        <div className="summary-block">
          <h3>{t('clinicalSummary.immunizations')}</h3>
          {immunizations.length === 0 ? <p className="muted">{t('common.dash')}</p> : (
            <ul className="chip-list">
              {immunizations.map((im) => (
                <li key={im.id} className={`chip ${im.status === 'not-done' ? 'chip-warn' : ''}`}>
                  {im.vaccine}{im.status === 'not-done' ? `（${t('immunization.statusNotGiven')}）` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
