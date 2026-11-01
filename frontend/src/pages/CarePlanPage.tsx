// Batch4 照護計畫編輯：綁個案(route :id) + 目標(Goal) + 活動/派工(Task) + 照護團隊(CareTeam)。
// 🔴 去敏：route id 須 opaque(非真名)才作業，否則 replace 導回清單；人員一律以 roster opaque 代號(英碼)
//    指派/顯示，絕不渲染真名；真名不進 URL/storage/log/aria。
// 🔴 PROD fail-closed：送出失敗不假成功、不導回。沿用 intake/assessment 的 FieldSection/Fields/即時驗證。
import { useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { isOpaquePatientId } from '../api/fhir';
import { submitCarePlan } from '../api/careplan';
import { useCarePlanForm } from '../state/useCarePlanForm';
import { CARE_TEAM_ROSTER } from '../data/careTeamRoster';
import FieldSection from '../components/intake/FieldSection';
import { TextField, SelectField } from '../components/intake/Fields';

// 🔴 去敏：label 為 roster 英碼別名＋角色標籤（roster 資料，不進 i18n、不改）；value=opaque id。
const ASSIGNEE_OPTS = CARE_TEAM_ROSTER.map((m) => ({ value: m.id, label: `${m.alias} · ${m.roleLabel}` }));

export default function CarePlanPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const cp = useCarePlanForm();
  const { form, errors, isValid } = cp;
  const [attempted, setAttempted] = useState(false);
  const [titleTouched, setTitleTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // errors.* 現為 i18n error-key（2-F）；以 t() 呈現。
  const te = (k?: string) => (k ? t(k as ParseKeys) : undefined);

  if (!isOpaquePatientId(id)) return <Navigate to="/cases" replace />;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAttempted(true);
    setErr(null);
    if (!isValid) return;
    setBusy(true);
    try {
      await submitCarePlan(id!, form); // 後端 /careplan/case 原子建立；非冪等（F1，不送 Idempotency-Key）
      cp.reset();
      // 照護計畫落地後接續排班；只傳遞完成旗標，不把表單內容或個資帶入路由狀態。
      navigate(`/cases/${encodeURIComponent(id!)}/schedule`, { state: { carePlanCompleted: true } });
    } catch {
      // 🔴 不洩技術訊息：後端 403 BUNDLE_SHAPE_REJECTED/CROSS_PATIENT、503 等一律顯示通用錯誤（fail-closed）。
      setErr(t('careplan.errGeneric'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="intake-page">
      <header className="list-head">
        <h1>{t('careplan.title')}</h1>
      </header>
      <p className="muted">{t('careplan.intro')}</p>

      <form onSubmit={onSubmit} aria-label={t('careplan.formAria')}>
        <FieldSection id="plan" title={t('careplan.sectionPlan')}>
          <TextField
            id="title"
            label={t('careplan.planTitle')}
            value={form.title}
            error={titleTouched || attempted ? te(errors.title) : undefined}
            touched={titleTouched || attempted}
            onChange={cp.setTitle}
            onBlur={() => setTitleTouched(true)}
            placeholder={t('careplan.planTitlePh')}
          />
        </FieldSection>

        <FieldSection id="goals" title={t('careplan.sectionGoals')}>
          {form.goals.map((g, i) => (
            <div className="row-with-remove" key={g.key}>
              <TextField
                id={`goal-${g.key}`}
                label={t('careplan.goalN', { n: i + 1 })}
                value={g.text}
                onChange={(v) => cp.setGoal(g.key, v)}
                placeholder={t('careplan.goalPh')}
              />
              {form.goals.length > 1 && (
                <button type="button" className="btn-cancel" onClick={() => cp.removeGoal(g.key)} aria-label={t('careplan.removeGoalAria', { n: i + 1 })}>
                  {t('careplan.remove')}
                </button>
              )}
            </div>
          ))}
          {attempted && errors.goals && (
            <p className="field-error" role="alert">{te(errors.goals._) ?? t('careplan.goalsError')}</p>
          )}
          <button type="button" className="btn-cancel" onClick={cp.addGoal}>{t('careplan.addGoal')}</button>
        </FieldSection>

        <FieldSection id="tasks" title={t('careplan.sectionTasks')}>
          {form.tasks.map((tk, i) => (
            <div className="row-with-remove" key={tk.key}>
              <TextField
                id={`task-${tk.key}`}
                label={t('careplan.taskN', { n: i + 1 })}
                value={tk.text}
                error={attempted ? te(errors.tasks?.[tk.key]) : undefined}
                touched={attempted}
                onChange={(v) => cp.setTask(tk.key, 'text', v)}
                placeholder={t('careplan.taskPh')}
              />
              <SelectField
                id={`task-assignee-${tk.key}`}
                label={t('careplan.assigneeN', { n: i + 1 })}
                value={tk.assigneeId}
                error={attempted ? te(errors.tasks?.[tk.key]) : undefined}
                touched={attempted}
                options={ASSIGNEE_OPTS}
                placeholder={t('careplan.assigneePh')}
                onChange={(v) => cp.setTask(tk.key, 'assigneeId', v)}
              />
              <button type="button" className="btn-cancel" onClick={() => cp.removeTask(tk.key)} aria-label={t('careplan.removeTaskAria', { n: i + 1 })}>
                {t('careplan.remove')}
              </button>
            </div>
          ))}
          <button type="button" className="btn-cancel" onClick={cp.addTask}>{t('careplan.addTask')}</button>
        </FieldSection>

        <FieldSection id="team" title={t('careplan.sectionTeam')}>
          <fieldset className="team-fieldset">
            <legend className="visually-hidden">{t('careplan.teamLegend')}</legend>
            {CARE_TEAM_ROSTER.map((m) => (
              <label key={m.id} className="team-option">
                <input
                  type="checkbox"
                  checked={form.teamIds.includes(m.id)}
                  onChange={() => cp.toggleTeam(m.id)}
                  aria-label={`${m.alias} ${m.roleLabel}`}
                />
                <span>{m.alias} · {m.roleLabel}</span>
              </label>
            ))}
          </fieldset>
        </FieldSection>

        {err && <p className="alert" role="alert">{err}</p>}
        {attempted && !isValid && <p className="muted" role="status">{t('careplan.invalid')}</p>}

        <div className="intake-actions">
          <button className="btn-primary btn-lg" type="submit" disabled={busy || (attempted && !isValid)}>
            {busy ? t('careplan.submitting') : t('careplan.submit')}
          </button>
          <button type="button" className="btn-cancel" onClick={() => navigate(`/cases/${encodeURIComponent(id!)}`)} disabled={busy}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </div>
  );
}
