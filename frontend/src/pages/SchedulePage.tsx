// Batch5 排班/派工/交班：綁個案(route :id) + 排班(日期/起訖/指派) + 派工(Task→roster) + 交班(備註)。
// 🔴 去敏：route id 須 opaque(非真名)才作業，否則 replace 導回；人員一律以 roster opaque 代號(英碼)
//    指派/顯示，不渲染真名；真名不進 URL/storage/log/aria。
// 🔴 PROD fail-closed：送出失敗不假成功、不導回。沿用 intake/careplan 的 FieldSection/Fields/即時驗證。
import { useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { isOpaquePatientId } from '../api/fhir';
import { submitSchedule } from '../api/schedule';
import { useScheduleForm } from '../state/useScheduleForm';
import { CARE_TEAM_ROSTER } from '../data/careTeamRoster';
import FieldSection from '../components/intake/FieldSection';
import { TextField, SelectField } from '../components/intake/Fields';

// 🔴 去敏：label 為 roster 英碼別名＋角色（roster 資料，不進 i18n、不改）；value=opaque id。
const ASSIGNEE_OPTS = CARE_TEAM_ROSTER.map((m) => ({ value: m.id, label: `${m.alias} · ${m.roleLabel}` }));

export default function SchedulePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const s = useScheduleForm();
  const { form, errors, isValid } = s;
  const [attempted, setAttempted] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!isOpaquePatientId(id)) return <Navigate to="/cases" replace />;

  const tc = (k: string) => !!(touched[k] || attempted); // touched 判斷（避免與 i18n t 衝突）
  const mark = (k: string) => setTouched((p) => ({ ...p, [k]: true }));
  // e 現為 i18n error-key（2-F）；touched/attempted 後才顯示，並以 t() 呈現。
  const show = (k: string, e?: string) => (tc(k) ? (e ? t(e as ParseKeys) : undefined) : undefined);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAttempted(true);
    setErr(null);
    if (!isValid) return;
    setBusy(true);
    try {
      await submitSchedule(id!, form);
      s.reset();
      // 排班確認後直接進床邊服務紀錄；只傳遞完成旗標，不帶個案內容或個資。
      navigate(`/cases/${encodeURIComponent(id!)}/service-records`, { state: { scheduleCompleted: true } });
    } catch (e2) {
      setErr((e2 as Error).message || t('schedule.errGeneric'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="intake-page">
      <header className="list-head">
        <h1>{t('schedule.title')}</h1>
      </header>
      <p className="muted">{t('schedule.intro')}</p>

      <form onSubmit={onSubmit} aria-label={t('schedule.formAria')}>
        <FieldSection id="shift" title={t('schedule.sectionShift')}>
          <TextField id="date" label={t('schedule.date')} type="date" value={form.date} error={show('date', errors.date)} touched={tc('date')} onChange={(v) => s.setField('date', v)} onBlur={() => mark('date')} />
          <TextField id="startTime" label={t('schedule.startTime')} type="time" value={form.startTime} error={show('startTime', errors.startTime)} touched={tc('startTime')} onChange={(v) => s.setField('startTime', v)} onBlur={() => mark('startTime')} />
          <TextField id="endTime" label={t('schedule.endTime')} type="time" value={form.endTime} error={show('endTime', errors.endTime)} touched={tc('endTime')} onChange={(v) => s.setField('endTime', v)} onBlur={() => mark('endTime')} />
          <SelectField id="assigneeId" label={t('schedule.shiftAssignee')} value={form.assigneeId} error={show('assigneeId', errors.assigneeId)} touched={tc('assigneeId')} options={ASSIGNEE_OPTS} placeholder={t('schedule.assigneePh')} onChange={(v) => s.setField('assigneeId', v)} onBlur={() => mark('assigneeId')} />
        </FieldSection>

        <FieldSection id="dispatch" title={t('schedule.sectionDispatch')}>
          {form.tasks.map((task, i) => (
            <div className="row-with-remove" key={task.key}>
              <TextField id={`disp-${task.key}`} label={t('schedule.dispatchN', { n: i + 1 })} value={task.text} error={show(`disp-text-${task.key}`, errors.tasks?.[task.key]?.text)} touched={tc(`disp-text-${task.key}`)} onChange={(v) => s.setTask(task.key, 'text', v)} onBlur={() => mark(`disp-text-${task.key}`)} placeholder={t('schedule.dispatchPh')} />
              <SelectField id={`disp-assignee-${task.key}`} label={t('schedule.dispatchAssigneeN', { n: i + 1 })} value={task.assigneeId} error={show(`disp-assignee-${task.key}`, errors.tasks?.[task.key]?.assignee)} touched={tc(`disp-assignee-${task.key}`)} options={ASSIGNEE_OPTS} placeholder={t('schedule.assigneePh')} onChange={(v) => s.setTask(task.key, 'assigneeId', v)} onBlur={() => mark(`disp-assignee-${task.key}`)} />
              <button type="button" className="btn-cancel" onClick={() => s.removeTask(task.key)} aria-label={t('schedule.removeDispatchAria', { n: i + 1 })}>{t('schedule.remove')}</button>
            </div>
          ))}
          <button type="button" className="btn-cancel" onClick={s.addTask}>{t('schedule.addDispatch')}</button>
        </FieldSection>

        <FieldSection id="handover" title={t('schedule.sectionHandover')}>
          <TextField id="handover" label={t('schedule.handover')} value={form.handover} onChange={(v) => s.setField('handover', v)} placeholder={t('schedule.handoverPh')} />
        </FieldSection>

        {err && <p className="alert" role="alert">{err}</p>}
        {attempted && !isValid && <p className="muted" role="status">{t('schedule.invalid')}</p>}

        <div className="intake-actions">
          <button className="btn-primary btn-lg" type="submit" disabled={busy || (attempted && !isValid)}>
            {busy ? t('schedule.submitting') : t('schedule.submit')}
          </button>
          <button type="button" className="btn-cancel" onClick={() => navigate(`/cases/${encodeURIComponent(id!)}`)} disabled={busy}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </div>
  );
}
