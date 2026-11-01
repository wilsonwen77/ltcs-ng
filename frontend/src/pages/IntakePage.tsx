// 個案入案：單一輸入畫面流（分區不跳頁）→ 送出後 BFF 自動串接建檔。
// 🔴 Gate#11：PROD fail-closed（submitIntake 失敗即拋錯、不假建案）；去敏（姓名不落 storage、
//   結果遮罩、aria 不帶姓名、patientId opaque 才導頁且 encodeURIComponent）。即時驗證（onBlur）。
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { useApp } from '../state/AppState';
import { submitIntake, newIdempotencyKey } from '../api/intake';
import {
  useIntakeForm,
  CMS_LEVELS,
  DISABILITY_DEGREES,
  LIVING_STATUS,
  WELFARE_TYPES,
  CONTACT_RELATIONS,
  GENDERS,
} from '../state/useIntakeForm';
import type { IntakeForm } from '../state/useIntakeForm';
import { SUBSYSTEMS } from '../types';
import FieldSection from '../components/intake/FieldSection';
import { SelectField, TextField } from '../components/intake/Fields';

export default function IntakePage() {
  const { session } = useApp();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { form, errors, isValid, setField, reset } = useIntakeForm();
  // 顯示層 enum options：label 經 t()，value 一律取自 wire enum 陣列（送 backend/驗證白名單不動）。
  const genderOpts = GENDERS.map((v) => ({ value: v, label: t(`enums.gender.${v}`) }));
  const subsystemOpts = SUBSYSTEMS.map((s) => ({ value: s.key, label: t(`subsystems.${s.key}`) }));
  const cmsOpts = CMS_LEVELS.map((v) => ({ value: v, label: t(`enums.cms.${v}`) }));
  const disabilityOpts = DISABILITY_DEGREES.map((v) => ({ value: v, label: t(`enums.disability.${v}`) }));
  const livingOpts = LIVING_STATUS.map((v) => ({ value: v, label: t(`enums.living.${v}`) }));
  const welfareOpts = WELFARE_TYPES.map((v) => ({ value: v, label: t(`enums.welfare.${v}`) }));
  const relationOpts = CONTACT_RELATIONS.map((v) => ({ value: v, label: t(`enums.relation.${v}`) }));
  const [touched, setTouched] = useState<Partial<Record<keyof IntakeForm, boolean>>>({});
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // 冪等鍵：單次入案意圖產一次、重試沿用、成功後才換（防重送建兩案）。
  const idemKey = useRef(newIdempotencyKey());

  // errors[k] 現為 i18n error-key（2-F）；touched/attempted 後才顯示，並以 t() 呈現。
  const errOf = (k: keyof IntakeForm) => {
    const key = (touched[k] || attempted) ? errors[k] : undefined;
    return key ? t(key as ParseKeys) : undefined;
  };
  const isTouched = (k: keyof IntakeForm) => !!(touched[k] || attempted);
  const markTouched = (k: keyof IntakeForm) => setTouched((t) => ({ ...t, [k]: true }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAttempted(true);
    setErr(null);
    if (!isValid) return;
    setBusy(true);
    try {
      const result = await submitIntake(form, idemKey.current);
      idemKey.current = newIdempotencyKey(); // 成功才換鍵
      reset();
      // patientId 已於 submitIntake 驗為 opaque；導頁再 encodeURIComponent 防禦。
      // 開案後直接進評估；只攜帶已在開案表明確填寫、且不含姓名/識別資訊的評估欄位。
      navigate(`/cases/${encodeURIComponent(result.patientId)}/assess`, {
        state: {
          intakeAssessment: {
            cmsLevel: form.cmsLevel,
            disabilityDegree: form.disabilityDegree,
          },
        },
      });
    } catch (e2) {
      // fail-closed：顯示失敗、不導向、不留假個案；鍵不換（重試沿用，後端冪等去重）。
      setErr((e2 as Error).message || t('intake.errGeneric'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="intake-page">
      <header className="list-head">
        <h1>{t('intake.title')}</h1>
        {session?.tenant && <span className="tenant-badge">{session.tenant}</span>}
      </header>
      <p className="muted">{t('intake.intro')}</p>

      <form onSubmit={onSubmit} aria-label={t('intake.formAria')}>
        <FieldSection id="basic" title={t('intake.sections.basic')}>
          <SelectField id="subsystem" label={t('intake.fields.subsystem')} value={form.subsystem} error={errOf('subsystem')} touched={isTouched('subsystem')} options={subsystemOpts} onChange={(v) => setField('subsystem', v)} onBlur={() => markTouched('subsystem')} />
          <TextField id="name" label={t('intake.fields.name')} value={form.name} error={errOf('name')} touched={isTouched('name')} onChange={(v) => setField('name', v)} onBlur={() => markTouched('name')} placeholder={t('intake.ph.name')} />
          <SelectField id="gender" label={t('intake.fields.gender')} value={form.gender} error={errOf('gender')} touched={isTouched('gender')} options={genderOpts} onChange={(v) => setField('gender', v)} onBlur={() => markTouched('gender')} />
          <TextField id="birthDate" label={t('intake.fields.birthDate')} type="date" value={form.birthDate} error={errOf('birthDate')} touched={isTouched('birthDate')} onChange={(v) => setField('birthDate', v)} onBlur={() => markTouched('birthDate')} />
        </FieldSection>

        <FieldSection id="service" title={t('intake.sections.service')}>
          <TextField id="agencyType" label={t('intake.fields.agencyType')} value={form.agencyType} error={errOf('agencyType')} touched={isTouched('agencyType')} onChange={(v) => setField('agencyType', v)} onBlur={() => markTouched('agencyType')} placeholder={t('intake.ph.agencyType')} />
          {form.subsystem === 'livecare' && (
            <TextField id="bed" label={t('intake.fields.bed')} value={form.bed} error={errOf('bed')} touched={isTouched('bed')} onChange={(v) => setField('bed', v)} onBlur={() => markTouched('bed')} />
          )}
        </FieldSection>

        <FieldSection id="disability" title={t('intake.sections.disability')}>
          <SelectField id="cmsLevel" label={t('intake.fields.cms')} value={form.cmsLevel} error={errOf('cmsLevel')} touched={isTouched('cmsLevel')} options={cmsOpts} onChange={(v) => setField('cmsLevel', v)} onBlur={() => markTouched('cmsLevel')} />
          <p className="muted intake-note">{t('intake.noteBefore')}<strong>{t('intake.noteStrong')}</strong>{t('intake.noteAfter')}</p>
          <TextField id="barthel" label={t('intake.fields.barthel')} value={form.barthel} error={errOf('barthel')} touched={isTouched('barthel')} inputMode="numeric" onChange={(v) => setField('barthel', v)} onBlur={() => markTouched('barthel')} />
          <SelectField id="disabilityDegree" label={t('intake.fields.disability')} value={form.disabilityDegree} error={errOf('disabilityDegree')} touched={isTouched('disabilityDegree')} options={disabilityOpts} onChange={(v) => setField('disabilityDegree', v)} onBlur={() => markTouched('disabilityDegree')} />
        </FieldSection>

        <FieldSection id="living" title={t('intake.sections.living')}>
          <SelectField id="livingStatus" label={t('intake.fields.livingStatus')} value={form.livingStatus} error={errOf('livingStatus')} touched={isTouched('livingStatus')} options={livingOpts} onChange={(v) => setField('livingStatus', v)} onBlur={() => markTouched('livingStatus')} />
          <TextField id="language" label={t('intake.fields.language')} value={form.language} error={errOf('language')} touched={isTouched('language')} onChange={(v) => setField('language', v)} onBlur={() => markTouched('language')} placeholder={t('intake.ph.language')} />
          <SelectField id="welfare" label={t('intake.fields.welfare')} value={form.welfare} error={errOf('welfare')} touched={isTouched('welfare')} options={welfareOpts} onChange={(v) => setField('welfare', v)} onBlur={() => markTouched('welfare')} />
        </FieldSection>

        <FieldSection id="contact" title={t('intake.sections.contact')}>
          <TextField id="contactName" label={t('intake.fields.contactName')} value={form.contactName} error={errOf('contactName')} touched={isTouched('contactName')} onChange={(v) => setField('contactName', v)} onBlur={() => markTouched('contactName')} placeholder={t('intake.ph.contactName')} />
          <TextField id="contactPhone" label={t('intake.fields.contactPhone')} type="tel" value={form.contactPhone} error={errOf('contactPhone')} touched={isTouched('contactPhone')} inputMode="text" onChange={(v) => setField('contactPhone', v)} onBlur={() => markTouched('contactPhone')} />
          <SelectField id="primaryContactRelation" label={t('intake.fields.relation')} value={form.primaryContactRelation} error={errOf('primaryContactRelation')} touched={isTouched('primaryContactRelation')} options={relationOpts} onChange={(v) => setField('primaryContactRelation', v)} onBlur={() => markTouched('primaryContactRelation')} />
        </FieldSection>

        {err && (
          <p className="alert" role="alert">
            {err}
          </p>
        )}
        {attempted && !isValid && (
          <p className="muted" role="status">
            {t('intake.invalid')}
          </p>
        )}

        <div className="intake-actions">
          <button className="btn-primary btn-lg" type="submit" disabled={busy || (attempted && !isValid)}>
            {busy ? t('intake.submitting') : t('intake.submit')}
          </button>
          <button type="button" className="btn-cancel" onClick={() => navigate('/cases')} disabled={busy}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </div>
  );
}
