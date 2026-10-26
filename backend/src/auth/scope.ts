/**
 * SMART on FHIR v2 scope 語法解析/驗證。
 * 語法：{patient|user|system}/{Resource}.{cruds}[?param=value...]
 *   - level  : patient | user | system (授權脈絡/compartment 意圖)
 *   - resource: FHIR resourceType 或 '*'
 *   - cruds  : c(create) r(read) u(update) d(delete) s(search) 的子集
 * 相容 SMART v1：.read → {r,s}，.write → {c,u,d}，.* → 全部。
 * 非資源 scope (openid/fhirUser/launch/offline_access/profile) 回傳 null，不參與資源授權。
 */

export type ScopeLevel = 'patient' | 'user' | 'system';
export type CrudOp = 'c' | 'r' | 'u' | 'd' | 's';

export interface ParsedScope {
  level: ScopeLevel;
  resourceType: string; // '*' 代表萬用
  ops: Set<CrudOp>;
  /** v2 query 約束 (如 ?category=laboratory)，PoC 保留原字串不展開。 */
  query?: string;
  raw: string;
}

const RESOURCE_SCOPE = /^(patient|user|system)\/([A-Za-z]+|\*)\.([cruds]+|read|write|\*)(\?.+)?$/;
const V1_READ: CrudOp[] = ['r', 's'];
const V1_WRITE: CrudOp[] = ['c', 'u', 'd'];
const ALL_OPS: CrudOp[] = ['c', 'r', 'u', 'd', 's'];

/** 解析單一 scope 字串；非資源 scope 或語法錯誤回傳 null。 */
export function parseScope(raw: string): ParsedScope | null {
  const token = raw.trim();
  if (!token) return null;
  const m = RESOURCE_SCOPE.exec(token);
  if (!m) return null;

  const level = m[1] as ScopeLevel;
  const resourceType = m[2];
  const crudsRaw = m[3];
  const query = m[4] ? m[4].slice(1) : undefined;

  let ops: CrudOp[];
  if (crudsRaw === 'read') ops = V1_READ;
  else if (crudsRaw === 'write') ops = V1_WRITE;
  else if (crudsRaw === '*') ops = ALL_OPS;
  else {
    // v2 cruds：必須是 c,r,u,d,s 子集且無重複才算合法
    const chars = crudsRaw.split('') as CrudOp[];
    const uniq = new Set(chars);
    if (uniq.size !== chars.length) return null;
    ops = chars;
  }

  return { level, resourceType, ops: new Set(ops), query, raw: token };
}

/** 解析空白分隔的 scope 字串，過濾掉非資源 scope。 */
export function parseScopeList(scopeStr: string | undefined | null): ParsedScope[] {
  if (!scopeStr) return [];
  return scopeStr
    .split(/\s+/)
    .map(parseScope)
    .filter((s): s is ParsedScope => s !== null);
}

/**
 * 判斷一組已解析 scope 是否允許對 resourceType 執行 op。
 * fail-closed：沒有任一 scope 命中即拒絕。'*' resource 與對應 op 均可命中。
 */
export function scopesAllow(scopes: ParsedScope[], resourceType: string, op: CrudOp): boolean {
  return scopes.some(
    (s) => (s.resourceType === '*' || s.resourceType === resourceType) && s.ops.has(op),
  );
}

/** 此 scope 清單是否「只」要求 patient-level (需要 patient context 才成立)。 */
export function requiresPatientContext(scopes: ParsedScope[]): boolean {
  if (scopes.length === 0) return false;
  return scopes.every((s) => s.level === 'patient');
}

/**
 * 是否「含有任一」patient-level scope。
 * 🔴 修正(Codex 模組審)：混合 scope(patient/* + user/*) 不得因有 user scope 就跳過 patient 綁定；
 * 只要帶 patient scope，一律綁定到 launch patient(保守、least-privilege)。
 * 需要跨病人者不得夾帶 patient scope。
 */
export function hasPatientScope(scopes: ParsedScope[]): boolean {
  return scopes.some((s) => s.level === 'patient');
}
