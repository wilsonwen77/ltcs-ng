// Gate#11 姓名遮罩 端到端驗證（去敏鐵規：不得顯真名）。
// 覆蓋 maskName 與 live FHIR → 領域模型 的遮罩路徑（顯真名風險只在 live 路徑）。
import { afterEach, describe, expect, it, vi } from 'vitest';

type EnvMap = Record<string, string | boolean>;

async function loadFhir(env: EnvMap = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as never);
  return import('../api/fhir');
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('isOpaquePatientId 去敏（個案 id 進 URL 前的守衛）', () => {
  it.each(['pat-001', 'abc_123', 'A1', 'x'.repeat(128)])('合法 opaque %s → true', async (id) => {
    const { isOpaquePatientId } = await loadFhir();
    expect(isOpaquePatientId(id)).toBe(true);
  });
  it.each(['王大明', 'Alice Smith', 'a/b', '.', '..', 'a.b', '', '   ', 'x'.repeat(129)])(
    '非 opaque %s → false（擋真名/路徑/空白）',
    async (id) => {
      const { isOpaquePatientId } = await loadFhir();
      expect(isOpaquePatientId(id)).toBe(false);
    },
  );
  it('非字串 → false', async () => {
    const { isOpaquePatientId } = await loadFhir();
    expect(isOpaquePatientId(123 as unknown)).toBe(false);
    expect(isOpaquePatientId(null)).toBe(false);
  });
});

describe('maskName：隱私優先預設遮罩', () => {
  it('預設（未設旗標）→ 保留姓、其餘以 ○ 遮罩', async () => {
    const { maskName } = await loadFhir();
    // 故意違規：期望「顯真名」→ 應被擋（遮罩）。
    expect(maskName('王小明')).toBe('王○○');
    expect(maskName('王小明')).not.toBe('王小明');
    expect(maskName('陳美玲鳳')).toBe('陳○○○');
  });

  it('空值 / 單字邊界', async () => {
    const { maskName } = await loadFhir();
    expect(maskName('')).toBe('（去敏）');
    expect(maskName(null)).toBe('（去敏）');
    // 單字名原樣回傳＝完整洩漏，故全遮（Codex R 退修 M2）。
    expect(maskName('王')).toBe('○');
  });

  it('DEV 逃生閥：VITE_DISPLAY_MASK_NAMES=false 才顯真名（僅 DEV，應綁角色/稽核）', async () => {
    const { maskName } = await loadFhir({ PROD: false, VITE_DISPLAY_MASK_NAMES: 'false' });
    expect(maskName('王小明')).toBe('王小明');
  });

  it('PROD 強制遮罩：即使 VITE_DISPLAY_MASK_NAMES=false 仍遮罩（Codex R 退修 C2）', async () => {
    // 故意違規：試圖用 env 在 PROD 關遮罩 → 應被忽略、仍遮罩。
    const { maskName } = await loadFhir({ PROD: true, VITE_DISPLAY_MASK_NAMES: 'false' });
    expect(maskName('王小明')).toBe('王○○');
  });
});

describe('live FHIR → 領域模型：顯真名路徑被遮罩', () => {
  it('Patient.name.text 真名 → displayName 遮罩', async () => {
    const { patientToDomain } = await loadFhir();
    const p = {
      resourceType: 'Patient' as const,
      id: 'p1',
      name: [{ text: '林志明' }],
      gender: 'male',
      birthDate: '1950-03-01',
    };
    const domain = patientToDomain(p);
    expect(domain.displayName).toBe('林○○');
    expect(domain.displayName).not.toContain('志');
  });

  it('Patient.name.family 真名 → displayName 遮罩', async () => {
    const { patientToDomain } = await loadFhir();
    const p = {
      resourceType: 'Patient' as const,
      id: 'p2',
      name: [{ family: '張文華' }],
    };
    const domain = patientToDomain(p);
    expect(domain.displayName).toBe('張○○');
  });

  it('無姓名 → （去敏），不得空白外洩', async () => {
    const { patientToDomain } = await loadFhir();
    const domain = patientToDomain({ resourceType: 'Patient' as const, id: 'p3' });
    expect(domain.displayName).toBe('（去敏）');
  });
});
