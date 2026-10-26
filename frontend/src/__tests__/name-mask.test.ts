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

describe('isOpaquePatientId 去敏（整合 task 1，分層裁定：語法層防注入，不辨識真名）', () => {
  // 合法 server-id 字符集：pat-<英數>(seed，含 pat-A1/pat-1a) / 純數字(HAPI) / UUID 外形。
  // 注意：pat-AliceWang 這種「看似名字的合法字符集 id」語法上也合法 → 交後端 opaque+compartment 把關，不在前端擋。
  it.each(['pat-001', 'pat-1', 'pat-A1', 'pat-B1', 'pat-1a', 'pat-AliceWang', '12345', '7', `pat-${'a'.repeat(60)}`, '550e8400-e29b-41d4-a716-446655440000'])(
    '合法 server 字符集 id %s → true（語法層；pat- 後綴 60＝總長 64 邊界）',
    async (id) => {
      const { isOpaquePatientId } = await loadFhir();
      expect(isOpaquePatientId(id)).toBe(true);
    },
  );
  // 🔴 語法層 fail-closed：CJK、注入字元(/、?、.、..)、空白、底線、超長 id 一律擋（防 URL 注入/路徑穿越）。
  it.each([
    'Alice_Wang', 'abc_123', 'Alice Smith', 'x'.repeat(128),
    '王大明', 'a/b', 'a?b', '.', '..', 'a.b', '', '   ', 'pat-', 'pat_1', 'pat-王大明',
    'pat-a/b', `pat-${'a'.repeat(61)}`, `pat-${'1'.repeat(64)}`, 'g1a2b3c4-x', '550e8400e29b41d4a716446655440000',
  ])('含 CJK / 注入字元 / 底線 / 溢位(pat- 後綴 61>60) / 畸形 %s → false（fail-closed）', async (id) => {
    const { isOpaquePatientId } = await loadFhir();
    expect(isOpaquePatientId(id)).toBe(false);
  });
  it('非字串 → false', async () => {
    const { isOpaquePatientId } = await loadFhir();
    expect(isOpaquePatientId(123 as unknown)).toBe(false);
    expect(isOpaquePatientId(null)).toBe(false);
  });
});

describe('isServerAssignedId id-space 分離（Codex Major；F4 對齊 FHIR id 字元集 [A-Za-z0-9-.]{1,64}）', () => {
  // 資源回應 id＝FHIR id 字元集（英數/連字號/點，起首 - 與 . 皆 FHIR 合法）；含 asm-1/cp-1 這類非純數字資源 id。
  it.each(['asm-1', 'cp-1', '12345', '7', 'abc123', 'a.b', '.', '..', '-lead', '550e8400-e29b-41d4-a716-446655440000', '1'.repeat(64)])(
    '合法 FHIR 資源 id %s → true（語法層；. 與 .. 於 FHIR id 合法）',
    async (id) => {
      const { isServerAssignedId } = await loadFhir();
      expect(isServerAssignedId(id)).toBe(true);
    },
  );
  // 語法違規（非 FHIR id 字元集）：CJK / 斜線 / 底線 / 空白 / 空字串 / 溢位(>64) 一律擋。
  it.each(['王大明', 'a/b', 'a_b', ' ', '', `${'1'.repeat(65)}`])(
    '含 CJK / 斜線 / 底線 / 空白 / 溢位 %s → false（fail-closed）',
    async (id) => {
      const { isServerAssignedId } = await loadFhir();
      expect(isServerAssignedId(id)).toBe(false);
    },
  );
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
