// Batch3 開案後評估：巴氏量表(10 項) + CMS 失能等級 + 身障程度，綁個案(route :id)。
// 🔴 去敏：route id 須 opaque（非真名）才作業；不顯示/不送真名；id 進 URL 前 encodeURIComponent。
// 🔴 PROD fail-closed：送出失敗不假成功、不導回。沿用 intake 的 FieldSection/Fields/即時驗證模式。
import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { isOpaquePatientId } from '../api/fhir';
import { submitAssessment, newIdempotencyKey } from '../api/assessment';
import {
  useAssessmentForm,
  BARTHEL_ITEMS,
  CMS_LEVELS,
  DISABILITY_DEGREES,
} from '../state/useAssessmentForm';
import FieldSection from '../components/intake/FieldSection';
import { SelectField } from '../components/intake/Fields';

export default function AssessmentPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { form, errors, isValid, total, setBarthel, setField, reset } = useAssessmentForm();
  // 顯示層：CMS/身障重用 enums.* 映射（wire 值不動）。
  const cmsOpts = CMS_LEVELS.map((v) => ({ value: v, label: t(`enums.cms.${v}`) }));
  const disabilityOpts = DISABILITY_DEGREES.map((v) => ({ value: v, label: t(`enums.disability.${v}`) }));
  // 巴氏 item/選項為 hook 的 runtime 資料（key:string），動態 i18n key 以 as ParseKeys 局部放行；
  // 靜態 key 仍全檢，且 locale 與 hook 的 label 等價由 2-C drift 測兜底。
  const itemLabel = (k: string) => t(`assessment.items.${k}` as ParseKeys);
  const barthelOpts = (it: (typeof BARTHEL_ITEMS)[number]) =>
    it.options.map((o) => ({ value: o.value, label: t(`assessment.opts.${it.key}.${o.value}` as ParseKeys) }));
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const idemKey = useRef(newIdempotencyKey());

  // 開案→評估只接受受控 enum；不把自由文字、姓名或任何識別資訊帶入下一頁。
  useEffect(() => {
    const state = location.state as { intakeAssessment?: { cmsLevel?: unknown; disabilityDegree?: unknown } } | null;
    const next = state?.intakeAssessment;
    if (!next) return;
    if (typeof next.cmsLevel === 'string' && (CMS_LEVELS as readonly string[]).includes(next.cmsLevel)) {
      setField('cmsLevel', next.cmsLevel as (typeof CMS_LEVELS)[number]);
    }
    if (typeof next.disabilityDegree === 'string' && (DISABILITY_DEGREES as readonly string[]).includes(next.disabilityDegree)) {
      setField('disabilityDegree', next.disabilityDegree as (typeof DISABILITY_DEGREES)[number]);
    }
  }, [location.state, setField]);

  // 🔴 去敏守衛：非 opaque id（可能是真名）→ 直接 replace 導回清單，將真名從 URL 清除（不回顯）。
  if (!isOpaquePatientId(id)) {
    return <Navigate to="/cases" replace />;
  }

  // e 現為 i18n error-key（2-F）；touched/attempted 後才顯示，並以 t() 呈現。
  const show = (key: string, e?: string) => (touched[key] || attempted ? (e ? t(e as ParseKeys) : undefined) : undefined);
  const mark = (key: string) => setTouched((t) => ({ ...t, [key]: true }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAttempted(true);
    setErr(null);
    if (!isValid) return;
    setBusy(true);
    try {
      await submitAssessment(id!, form, idemKey.current);
      idemKey.current = newIdempotencyKey();
      reset();
      // 評估完成後直接接續照護計畫；只傳遞完成旗標，不把臨床姓名或自由文字帶入路由狀態。
      navigate(`/cases/${encodeURIComponent(id!)}/careplan`, { state: { assessmentCompleted: true } });
    } catch (e2) {
      setErr((e2 as Error).message || t('assessment.errGeneric')); // fail-closed：不假成功、不導回
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="intake-page">
      <header className="list-head">
        <h1>{t('assessment.title')}</h1>
      </header>
      <p className="muted">{t('assessment.intro')}</p>

      <form onSubmit={onSubmit} aria-label={t('assessment.formAria')}>
        <FieldSection id="barthel" title={t('assessment.sectionBarthel')}>
          {BARTHEL_ITEMS.map((it) => (
            <SelectField
              key={it.key}
              id={`barthel-${it.key}`}
              label={itemLabel(it.key)}
              value={form.barthel[it.key] ?? ''}
              error={show(`barthel-${it.key}`, errors.barthel?.[it.key])}
              touched={!!(touched[`barthel-${it.key}`] || attempted)}
              options={barthelOpts(it)}
              placeholder={t('assessment.scorePlaceholder')}
              onChange={(v) => setBarthel(it.key, v)}
              onBlur={() => mark(`barthel-${it.key}`)}
            />
          ))}
          <p className="muted intake-note" role="status">
            {t('assessment.totalBefore')}<strong>{total}</strong>{t('assessment.totalAfter')}
          </p>
        </FieldSection>

        <FieldSection id="disability" title={t('assessment.sectionDisability')}>
          <SelectField
            id="cmsLevel"
            label={t('assessment.cms')}
            value={form.cmsLevel}
            error={show('cmsLevel', errors.cmsLevel)}
            touched={!!(touched.cmsLevel || attempted)}
            options={cmsOpts}
            onChange={(v) => setField('cmsLevel', v)}
            onBlur={() => mark('cmsLevel')}
          />
          <SelectField
            id="disabilityDegree"
            label={t('assessment.disability')}
            value={form.disabilityDegree}
            error={show('disabilityDegree', errors.disabilityDegree)}
            touched={!!(touched.disabilityDegree || attempted)}
            options={disabilityOpts}
            onChange={(v) => setField('disabilityDegree', v)}
            onBlur={() => mark('disabilityDegree')}
          />
        </FieldSection>

        {err && (
          <p className="alert" role="alert">
            {err}
          </p>
        )}
        {attempted && !isValid && (
          <p className="muted" role="status">
            {t('assessment.invalid')}
          </p>
        )}

        <div className="intake-actions">
          <button className="btn-primary btn-lg" type="submit" disabled={busy || (attempted && !isValid)}>
            {busy ? t('assessment.submitting') : t('assessment.submit')}
          </button>
          <button type="button" className="btn-cancel" onClick={() => navigate(`/cases/${encodeURIComponent(id!)}`)} disabled={busy}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </div>
  );
}
