// i18n task-linked 測試：切語言 render 正確、缺 en key 自動回退 zh-Hant 不漏字、故意漏 key fallback、切換骨架。
import { cleanup, fireEvent, render, screen, act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTranslation } from 'react-i18next';
import i18n, { setLang, readSavedLang, DEFAULT_LANG } from '../i18n';
import LanguageSwitcher from '../components/LanguageSwitcher';
import { validateIntake } from '../state/useIntakeForm';
import type { IntakeForm } from '../state/useIntakeForm';
import { validateAssessment } from '../state/useAssessmentForm';
import { validateCarePlan } from '../state/useCarePlanForm';
import { validateSchedule } from '../state/useScheduleForm';

function Probe() {
  const { t } = useTranslation();
  return (
    <div>
      <span data-testid="login">{t('common.login')}</span>
      <span data-testid="missing">{t('totally.absent.key')}</span>
    </div>
  );
}

beforeEach(async () => {
  await i18n.changeLanguage(DEFAULT_LANG);
  try {
    localStorage.clear();
  } catch {
    /* ignore */
  }
});
afterEach(() => cleanup());

describe('i18n 架構 / fallback', () => {
  it('來源語系 zh-Hant → 顯示中文', async () => {
    await i18n.changeLanguage('zh-Hant');
    expect(i18n.t('common.login')).toBe('登入');
    expect(i18n.t('roles.caregiver')).toBe('照服員');
  });

  it('切 en（空殼）→ 缺 key 回退 zh-Hant、不漏字', async () => {
    await i18n.changeLanguage('en');
    // en 無此 key → fallbackLng=zh-Hant → 仍顯中文、非空字串。
    expect(i18n.t('common.login')).toBe('登入');
    expect(i18n.t('login.title')).toBe('LTCS-NG 長照平台');
    expect(i18n.t('common.login')).not.toBe('');
  });

  it('故意漏 key（兩語系皆無）→ fallback 回傳 key 字串、不崩潰/不空白', () => {
    const v = i18n.t('totally.absent.key');
    expect(v).toBe('totally.absent.key');
    expect(v).not.toBe('');
  });

  it('en key 存在但值為空字串 → returnEmptyString=false 回退 zh-Hant（不漏字）', async () => {
    // 直接在 en bundle 塞一個空字串值，證明 returnEmptyString=false 真的回退、非回空字串。
    i18n.addResourceBundle('en', 'translation', { common: { login: '' } }, true, true);
    try {
      await i18n.changeLanguage('en');
      const v = i18n.t('common.login');
      expect(v).toBe('登入'); // 回退 zh-Hant，而非 ''
      expect(v).not.toBe('');
    } finally {
      // 還原 en 空殼，避免污染其他測試。
      i18n.removeResourceBundle('en', 'translation');
      i18n.addResourceBundle('en', 'translation', {}, true, true);
      await i18n.changeLanguage(DEFAULT_LANG);
    }
  });

  it('插值：home.greeting 帶 role 參數', () => {
    expect(i18n.t('home.greeting', { role: i18n.t('roles.supervisor') })).toContain('督導');
  });
});

describe('元件切語言 render', () => {
  it('Probe 切 en 後缺 key 仍顯中文（不漏字）；漏 key 顯 key', async () => {
    render(<Probe />);
    expect(screen.getByTestId('login').textContent).toBe('登入');
    await act(async () => {
      await setLang('en');
    });
    expect(screen.getByTestId('login').textContent).toBe('登入'); // 回退
    expect(screen.getByTestId('missing').textContent).toBe('totally.absent.key');
  });
});

describe('LanguageSwitcher 切換骨架', () => {
  it('點 EN → 僅靠點擊即切換+re-render+偏好持久化（不自呼 changeLanguage）', async () => {
    render(<LanguageSwitcher />);
    // 僅觸發點擊；是否切換、是否重繪、是否持久化全由 setLang 自己負責。
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    // 等語言事件自然傳播並重繪；若 setLang 壞掉，這裡會逾時而非假綠。
    await waitFor(() => expect(i18n.language).toBe('en'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'EN' }).getAttribute('aria-pressed')).toBe('true'),
    );
    expect(localStorage.getItem('ltcs-ng.lang')).toBe('en');
    // 切回 zh-Hant 一樣只靠點擊，且 storage 必須回存 zh-Hant（非永遠寫 en）。
    fireEvent.click(screen.getByRole('button', { name: '中文' }));
    await waitFor(() => expect(i18n.language).toBe('zh-Hant'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '中文' }).getAttribute('aria-pressed')).toBe('true'),
    );
    expect(localStorage.getItem('ltcs-ng.lang')).toBe('zh-Hant');
  });
});

describe('偏好讀取與 storage 容錯', () => {
  it('readSavedLang 讀既有偏好', () => {
    localStorage.setItem('ltcs-ng.lang', 'en');
    expect(readSavedLang()).toBe('en');
    localStorage.setItem('ltcs-ng.lang', 'zh-Hant');
    expect(readSavedLang()).toBe('zh-Hant');
  });

  it('readSavedLang：無值/非法/getItem 拋錯 → 回預設 zh-Hant', () => {
    localStorage.removeItem('ltcs-ng.lang');
    expect(readSavedLang()).toBe(DEFAULT_LANG);
    localStorage.setItem('ltcs-ng.lang', 'fr'); // 非支援語系
    expect(readSavedLang()).toBe(DEFAULT_LANG);
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      expect(readSavedLang()).toBe(DEFAULT_LANG); // 不崩潰
    } finally {
      spy.mockRestore();
    }
  });

  // 重載 i18n module（讀當下 localStorage）並回傳初始語言。
  async function reloadInitialLang(): Promise<string> {
    vi.resetModules();
    const fresh = (await import('../i18n')).default;
    await new Promise<void>((resolve) => {
      if (fresh.isInitialized) resolve();
      else fresh.on('initialized', () => resolve());
    });
    return fresh.language;
  }

  it('初始語言真的接到 readSavedLang：預存 en → 初始語言 en；無值/非法 fr → 初始語言預設', async () => {
    // 同時擊殺兩種初始化行為破壞變異：
    //   lng:'zh-Hant'（硬編預設）→ 第一案(預存 en)轉紅；
    //   lng:'en'（硬編英文）→ 後兩案(無值/非法)轉紅。
    try {
      localStorage.setItem('ltcs-ng.lang', 'en');
      expect(await reloadInitialLang()).toBe('en');

      localStorage.removeItem('ltcs-ng.lang'); // 無偏好 → 走 readSavedLang → 預設
      expect(await reloadInitialLang()).toBe(DEFAULT_LANG);

      localStorage.setItem('ltcs-ng.lang', 'fr'); // 非支援語系 → 預設
      expect(await reloadInitialLang()).toBe(DEFAULT_LANG);
    } finally {
      vi.resetModules();
    }
  });

  it('setLang：localStorage.setItem 拋錯 → 不崩潰、語言仍切換', async () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      setLang('en'); // 不得因寫入拋錯而中斷
      await waitFor(() => expect(i18n.language).toBe('en')); // 語言切換照常
    } finally {
      spy.mockRestore();
    }
  });
});

describe('i18n Wave2-F：驗證訊息 error-key 重構（邏輯不動＋顯示等價）', () => {
  const EMPTY_INTAKE: IntakeForm = {
    subsystem: '', name: '', gender: '', birthDate: '', agencyType: '', bed: '',
    cmsLevel: '', barthel: '', disabilityDegree: '', livingStatus: '', language: '',
    welfare: '', primaryContactRelation: '', contactName: '', contactPhone: '',
  };

  // 每個 error-key → 原 hook 中文（逐字）。改動任一鏡像值或漏 key 皆轉紅。
  const DRIFT: [string, string][] = [
    ['errors.intake.subsystem', '請選擇子系統'],
    ['errors.intake.name', '請填個案姓名'],
    ['errors.intake.gender', '請選擇性別'],
    ['errors.intake.birthDateRequired', '請填出生日期'],
    ['errors.intake.dateFormat', '日期格式不正確'],
    ['errors.intake.birthFuture', '出生日期不可晚於今日'],
    ['errors.intake.cms', '請選擇 CMS 失能等級'],
    ['errors.intake.bed', '住宿機構須填床號'],
    ['errors.intake.barthel', '巴氏量表須為 0–100 整數'],
    ['errors.intake.disability', '身障程度不正確'],
    ['errors.intake.living', '居住狀況不正確'],
    ['errors.intake.welfare', '福利身份不正確'],
    ['errors.intake.relation', '聯絡人關係不正確'],
    ['errors.assessment.barthelRequired', '請選擇'],
    ['errors.assessment.barthelUnknown', '未知評估項目'],
    ['errors.assessment.cms', '請選擇 CMS 失能等級'],
    ['errors.assessment.disability', '請選擇身障程度'],
    ['errors.careplan.title', '請填計畫標題'],
    ['errors.careplan.goalsMin', '至少需一個照護目標'],
    ['errors.careplan.taskText', '請填活動內容'],
    ['errors.careplan.assignee', '請指派合法照護人員'],
    ['errors.careplan.team', '含非法人員'],
    ['errors.schedule.dateRequired', '請選排班日期'],
    ['errors.schedule.dateFormat', '日期格式不正確'],
    ['errors.schedule.startRequired', '請填開始時間'],
    ['errors.schedule.timeFormat', '時間格式須 HH:MM'],
    ['errors.schedule.endRequired', '請填結束時間'],
    ['errors.schedule.endOrder', '結束須晚於開始'],
    ['errors.schedule.assignee', '請指派合法照護人員'],
    ['errors.schedule.taskText', '請填派工內容'],
  ];

  it('drift 等價：每個 error-key 經 t() 皆逐字等於原 hook 中文', async () => {
    await i18n.changeLanguage('zh-Hant');
    for (const [k, zh] of DRIFT) expect(i18n.t(k)).toBe(zh);
  });

  it('切 en（空殼）→ 全部 error-key 皆回退 zh-Hant、不漏字/不洩 key', async () => {
    try {
      await i18n.changeLanguage('en');
      for (const [k, zh] of DRIFT) {
        expect(i18n.t(k)).toBe(zh); // en 缺 → 回退逐字中文
        expect(i18n.t(k)).not.toMatch(/^errors\./); // 不洩 raw key
        expect(i18n.t(k)).not.toBe(''); // 不漏字
      }
    } finally {
      await i18n.changeLanguage('zh-Hant');
    }
  });

  // near-valid 基底：只覆寫欲觸發的單一欄位。
  const vI = (o: Partial<IntakeForm> = {}): IntakeForm => ({
    ...EMPTY_INTAKE, subsystem: 'homecare', name: 'A', gender: 'female', birthDate: '1950-01-01', cmsLevel: '第4級', ...o,
  });

  it('🔴 hook 回傳 i18n error-key（全分支窮盡）：任一欄改回硬編中文即可被擊殺', () => {
    // 邏輯不動＝同輸入仍在同欄報錯；此處鎖「每個會報錯的分支」回傳值皆為對應 error-key。
    // intake（13 分支）
    expect(validateIntake(vI({ subsystem: '' })).subsystem).toBe('errors.intake.subsystem');
    expect(validateIntake(vI({ name: '' })).name).toBe('errors.intake.name');
    expect(validateIntake(vI({ gender: '' })).gender).toBe('errors.intake.gender');
    expect(validateIntake(vI({ birthDate: '' })).birthDate).toBe('errors.intake.birthDateRequired');
    expect(validateIntake(vI({ birthDate: '2024-02-30' })).birthDate).toBe('errors.intake.dateFormat');
    expect(validateIntake(vI({ birthDate: '2999-01-01' })).birthDate).toBe('errors.intake.birthFuture');
    expect(validateIntake(vI({ cmsLevel: '' })).cmsLevel).toBe('errors.intake.cms');
    expect(validateIntake(vI({ subsystem: 'livecare', bed: '' })).bed).toBe('errors.intake.bed');
    expect(validateIntake(vI({ barthel: '12.5' })).barthel).toBe('errors.intake.barthel');
    expect(validateIntake(vI({ disabilityDegree: 'X' })).disabilityDegree).toBe('errors.intake.disability');
    expect(validateIntake(vI({ livingStatus: 'X' })).livingStatus).toBe('errors.intake.living');
    expect(validateIntake(vI({ welfare: 'X' })).welfare).toBe('errors.intake.welfare');
    expect(validateIntake(vI({ primaryContactRelation: 'X' })).primaryContactRelation).toBe('errors.intake.relation');

    // assessment（4 分支）
    expect(validateAssessment({ barthel: { feeding: '' }, cmsLevel: '第4級', disabilityDegree: '重度' }).barthel?.feeding).toBe('errors.assessment.barthelRequired');
    expect(validateAssessment({ barthel: { bogus: '5' }, cmsLevel: '第4級', disabilityDegree: '重度' }).barthel?.bogus).toBe('errors.assessment.barthelUnknown');
    expect(validateAssessment({ barthel: { feeding: '10' }, cmsLevel: '', disabilityDegree: '重度' }).cmsLevel).toBe('errors.assessment.cms');
    expect(validateAssessment({ barthel: { feeding: '10' }, cmsLevel: '第4級', disabilityDegree: '' }).disabilityDegree).toBe('errors.assessment.disability');

    // careplan（5 分支）
    expect(validateCarePlan({ title: '', goals: [{ key: 'g', text: 'x' }], tasks: [], teamIds: [] }).title).toBe('errors.careplan.title');
    expect(validateCarePlan({ title: 't', goals: [{ key: 'g', text: '' }], tasks: [], teamIds: [] }).goals?._).toBe('errors.careplan.goalsMin');
    expect(validateCarePlan({ title: 't', goals: [{ key: 'g', text: 'x' }], tasks: [{ key: 'a', text: '', assigneeId: '' }], teamIds: [] }).tasks?.a).toBe('errors.careplan.taskText');
    expect(validateCarePlan({ title: 't', goals: [{ key: 'g', text: 'x' }], tasks: [{ key: 'a', text: 'do', assigneeId: 'bad' }], teamIds: [] }).tasks?.a).toBe('errors.careplan.assignee');
    expect(validateCarePlan({ title: 't', goals: [{ key: 'g', text: 'x' }], tasks: [], teamIds: ['bad'] }).team).toBe('errors.careplan.team');

    // schedule（8 分支）
    const vS = (o: Record<string, unknown> = {}) => ({ date: '2026-11-01', startTime: '09:00', endTime: '10:00', assigneeId: 'prac-7f3a', tasks: [], handover: '', ...o }) as Parameters<typeof validateSchedule>[0];
    expect(validateSchedule(vS({ date: '' })).date).toBe('errors.schedule.dateRequired');
    expect(validateSchedule(vS({ date: '2024-02-30' })).date).toBe('errors.schedule.dateFormat');
    expect(validateSchedule(vS({ startTime: '' })).startTime).toBe('errors.schedule.startRequired');
    expect(validateSchedule(vS({ startTime: '99:99' })).startTime).toBe('errors.schedule.timeFormat');
    expect(validateSchedule(vS({ endTime: '' })).endTime).toBe('errors.schedule.endRequired');
    expect(validateSchedule(vS({ endTime: '99:99' })).endTime).toBe('errors.schedule.timeFormat');
    expect(validateSchedule(vS({ startTime: '10:00', endTime: '09:00' })).endTime).toBe('errors.schedule.endOrder');
    expect(validateSchedule(vS({ assigneeId: 'bad' })).assigneeId).toBe('errors.schedule.assignee');
    expect(validateSchedule(vS({ tasks: [{ key: 't', text: '', assigneeId: 'prac-7f3a' }] })).tasks?.t?.text).toBe('errors.schedule.taskText');
    expect(validateSchedule(vS({ tasks: [{ key: 't', text: 'do', assigneeId: 'bad' }] })).tasks?.t?.assignee).toBe('errors.schedule.assignee');
  });
});

// task-linked：英文 demo 收尾新增的顯示 key（DEMO 橫幅、locale-aware 分頁標題）雙語到位、不漏字。
describe('demo 收尾 i18n（banner / docTitle）', () => {
  it('en：橫幅與分頁標題為英文（非回退 zh）', async () => {
    await i18n.changeLanguage('en');
    expect(i18n.t('demo.bannerText')).toBe('DEMO · Sample data, not real patients');
    expect(i18n.t('app.docTitle')).toBe('LTCS-NG Long-Term Care Platform');
  });

  it('zh-Hant：橫幅與分頁標題為中文', async () => {
    await i18n.changeLanguage('zh-Hant');
    expect(i18n.t('demo.bannerText')).toBe('DEMO · 示範資料，非真實住民');
    expect(i18n.t('app.docTitle')).toBe('LTCS-NG 長照平台');
  });
});
