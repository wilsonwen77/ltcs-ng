import { Inject, Injectable } from '@nestjs/common';
import { createHmac } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { FhirResource } from '../tenant/tenant-authz.service';

/**
 * 🔴 M3 去識別 Gate：ingestion 落地時對「自由文字」欄位去識別。
 *
 * 目的：避免人名等 PII 從自由文字欄位 (clinician 手打) 洩漏進 canonical FHIR 儲存。
 * 對齊去敏鐵規——自由文字裡的人名抹成穩定英文亂碼假名；臨床值 (120/72、量表分數) 不破壞。
 *
 * 契約 (Codex 二輪複審後 FHIR-aware 版)：
 * - 只對「自由文字鍵」做去識別 (TARGET_KEYS + 任意 *String)，且不論巢狀深度一律套用——
 *   含 CodeableConcept.text、Annotation.text、identifier.type.text、contact.relationship.text 等。
 * - 「不碰」結構/機器欄位：reference / code / system / url / id / value …(非自由文字鍵) →
 *   保留 FHIR 關聯完整性 (例：subject.reference='Patient/A123456789' 不被當身分證抹掉)。
 * - 「保留」HumanName：鍵名 name 且值為物件/陣列 (HumanName 結構化身分) → 整棵保留；
 *   但 name 若為「字串」(非 HumanName、疑似藏值) → 仍抹，杜絕繞過。
 * - 偵測：人名 deny-list → keyed 穩定假名 (HMAC-salt，不可逆、防字典反查)；
 *   PII 樣式 (台灣身分證含小寫/電話多格式+886/email) → [REDACTED-*]。保留其餘 (臨床值/量表)。冪等。
 *
 * ⚠️ 已知限制：不在 deny-list、非結構化的「任意未知第三方人名」需 NLP NER 才能通抓，
 *    不在本 P0 範圍 (列殘留)。config/service 啟動驗證強制「啟用則名單與 salt 必填」。
 */
@Injectable()
export class DeidentificationService {
  // 🔴 Batch1-2 去敏鐵規：人員(staff) 身分型別的 HumanName → 英文亂碼假名。
  // 病人(Patient) 姓名保留(照護需求，M3)；僅「人員」身分亂碼，避免真名落地/外洩。
  private readonly STAFF_RESOURCE_TYPES = new Set(['Practitioner', 'PractitionerRole']);
  /** 同 contained id 對應衝突型別的哨兵：fail-closed 視為員工(英碼 display)，不信攻擊者翻轉。 */
  private readonly CONTAINED_CONFLICT = '\u0000conflict';

  // 自由文字鍵 (到處套用)；另凡以 String/Markdown 結尾者 (valueString/valueMarkdown/contentString…) 亦視為自由文字。
  private readonly TARGET_KEYS = new Set([
    'text', 'display', 'div', 'conclusion', 'description', 'patientInstruction', 'comment', 'title', 'label',
    'diagnostics', 'outcomeDesc',
  ]);

  // PII 樣式：台灣身分證(含小寫)、行動/市話(含 +886、分隔符)、email。
  private readonly PII_PATTERNS: Array<{ re: RegExp; tag: string }> = [
    { re: /\b[A-Za-z][12]\d{8}\b/g, tag: '[REDACTED-ID]' },
    { re: /(?:\+886[-\s]?|0)9\d{2}[-\s]?\d{3}[-\s]?\d{3}\b/g, tag: '[REDACTED-PHONE]' },
    { re: /\b0\d{1,2}[-\s]?\d{3,4}[-\s]?\d{4}\b/g, tag: '[REDACTED-PHONE]' },
    { re: /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, tag: '[REDACTED-EMAIL]' },
  ];

  /** 是否為自由文字鍵 (套去識別)。*String/*Markdown 一律視為自由文字 (valueString/valueMarkdown/contentString…)。 */
  private isFreeTextKey(k: string): boolean {
    return this.TARGET_KEYS.has(k) || k.endsWith('String') || k.endsWith('Markdown');
  }

  /**
   * 🔴 M3 型別驅動去識別：由 Lane-G `fhir-type-table.json`(IG differential+ext 展開) 建
   * `resourceType|path → 'staff' | 'patient'` 查表——僅收「無歧義」參照元素(targetBaseType 全為
   * Practitioner/PractitionerRole=staff;僅含 Patient=patient)。多目標(如 actor:[Patient,Practitioner])
   * 或查無者不存 → 回退既有 ref-string/鍵名啟發式。取代「鍵名猜測哪個 Reference 指人員」的打地鼠。
   * ⚠️ 覆蓋限制(誠實標)：型別表＝differential+ext、非完整 R4 snapshot;base 繼承元素
   * (Practitioner.name HumanName、Quantity 劑量)不在表 → 仍由 resourceType-HumanName 英碼＋
   * 臨床值保留(非自由文字鍵不抹)啟發式處理(完整 snapshot＝官方 validator 職責，殘留)。
   */
  private readonly refPathClass = new Map<string, 'staff' | 'patient'>();

  /**
   * 讀型別表原始內容（抽成 seam）：正式路徑＝從打包進 dist 的 `fhir-type-table.json` 讀取。
   * 抽成 protected 方法僅為可測性——讓 fail-closed 測試能以子類覆寫模擬「缺表/壞表」，
   * 直接驗真正的 catch/fail-closed 邏輯，而不需 mock fs（fs.readFileSync 屬性不可重定義）。
   */
  protected readTypeTableRaw(): string {
    return readFileSync(join(__dirname, 'fhir-type-table.json'), 'utf8');
  }

  private loadTypeTable(): void {
    try {
      const raw = this.readTypeTableRaw();
      const flat = (JSON.parse(raw) as { flat?: Array<Record<string, unknown>> }).flat ?? [];
      // 🔴 同一 resourceType|path 可被「多個 profile」各自約束(如 LtcsAppointment vs LtcsTransport 的
      // participant.actor)。de-id 僅知 resourceType、不知實例符合哪 profile → 取 targetBaseType「聯集」
      // 保守判定(任一 profile 允許 Patient/其他 → 不當純員工)，杜絕 last-write 覆蓋致漏英碼。
      const union = new Map<string, Set<string>>();
      for (const row of flat) {
        const rt = row.resourceType as string | undefined;
        const path = row.path as string | undefined;
        const types = (row.types as Array<{ code?: string; targetBaseType?: string[] }> | undefined) ?? [];
        if (!rt || !path) continue;
        const tb = types.filter((t) => t.code === 'Reference').flatMap((t) => t.targetBaseType ?? []);
        if (tb.length === 0) continue;
        const key = `${rt}|${path}`;
        const set = union.get(key) ?? new Set<string>();
        tb.forEach((b) => set.add(b));
        union.set(key, set);
      }
      for (const [key, set] of union) {
        const tb = [...set];
        const staff = tb.every((b) => this.STAFF_RESOURCE_TYPES.has(b));
        const patientOnly = tb.includes('Patient') && !tb.some((b) => this.STAFF_RESOURCE_TYPES.has(b));
        if (staff) this.refPathClass.set(key, 'staff');
        else if (patientOnly) this.refPathClass.set(key, 'patient');
        // 其餘(聯集後多目標含混/Location/Org…)不存 → 回退 ref-string 啟發式。
      }
    } catch (e) {
      // 🔴 Major(Codex b9m3 M1)：prod 不得靜默退回舊啟發式(M3 失效、display-only 員工名漏出)。
      // 非本機(非 development/test)環境型別表缺/壞 → 建構期 fail-closed 拋錯，逼正式包帶入型別表
      // (nest-cli assets 已設複製 dist/deid/fhir-type-table.json)。本機/測試環境則容忍退回(現有保護)。
      const env = process.env.NODE_ENV ?? 'development';
      if (env !== 'development' && env !== 'test') {
        throw new Error(`[deid] M3 型別表載入失敗(${String((e as Error).message)})；正式環境不得靜默退回舊啟發式(fail-closed)`);
      }
    }
  }

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.loadTypeTable();
    // 🔴 fail-closed 啟動驗證 (Codex Major)：啟用卻無名單/salt → 拒絕啟動，
    // 杜絕「預設空名單→人名去識別靜默失效」與「無 salt→假名可被姓名字典反查」。
    if (config.deid.enabled) {
      if (config.deid.nameDenyList.length === 0) {
        throw new Error('[deid] 去識別已啟用但 nameDenyList 為空：需要人名登錄名單 (fail-closed)');
      }
      if (!config.deid.salt) {
        throw new Error('[deid] 去識別已啟用但 salt 為空：keyed pseudonym 需要祕鑰 salt (防字典反查)');
      }
    }
  }

  /** 對寫入資源去識別 (回傳同一物件；就地改)。Bundle 逐 entry 遞迴 (walk 為泛用遞迴)。 */
  deidentify(resource: FhirResource): FhirResource {
    if (!this.config.deid.enabled || !resource || typeof resource !== 'object') return resource;
    const rt = typeof (resource as Record<string, unknown>).resourceType === 'string'
      ? ((resource as Record<string, unknown>).resourceType as string) : '';
    this.walk(resource, {}, rt, rt);
    return resource;
  }

  /**
   * 🔴 Major(Codex b4)：判斷 Reference.reference 是否指向「人員(Practitioner/PractitionerRole)」。
   * 指向人員的 Reference.display 定義上即員工姓名 → 須與 staff HumanName 同規無條件英碼
   * (deny-list 外之真名亦擋)。支援相對/絕對 `Type/id` 與 contained `#id`(就近 contained 型別表解析)。
   */
  /** 🔴 Major(Codex m3-conf)：contained/fullUrl 查表用 own-property，杜絕 `#constructor`/`#__proto__`
   * 等命中 Object.prototype 而被誤判「已解析」。 */
  private cref(m: Record<string, string>, k: string): string | undefined {
    return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : undefined;
  }

  private isStaffReference(obj: Record<string, unknown>, contained: Record<string, string>): boolean {
    // 🔴 Major(Codex b5)：FHIR R4 Reference 可用 logical `type`(含 display-only、+identifier) 無 literal reference。
    // Reference.type 字串為資源型別名；指向人員即員工身分 → 其 display 須英碼。
    if (obj.type === 'Practitioner' || obj.type === 'PractitionerRole') return true;
    const ref = obj.reference;
    if (typeof ref !== 'string') return false;
    if (ref.startsWith('#')) {
      const t = this.cref(contained, ref.slice(1));
      if (t === this.CONTAINED_CONFLICT) return true; // 衝突 → fail-closed 當員工英碼
      return !!t && this.STAFF_RESOURCE_TYPES.has(t);
    }
    // 🔴 Major(Codex b5)：Bundle 內 `urn:` 參照依相同 fullUrl 解析目標資源(FHIR R4)——
    // 以就近 fullUrl→resourceType 表判定；可解析依型別，不可解析(standalone urn)→ fail-closed
    // 視為員工(英碼其 display)，杜絕 urn+display 夾帶員工明碼。(intake 交易 urn 無 display，不受影響。)
    if (ref.startsWith('urn:')) {
      const t = this.cref(contained, ref);
      if (t) return this.STAFF_RESOURCE_TYPES.has(t);
      return true; // 不可解析 urn → fail-closed
    }
    // 去版本尾段(`/_history/x`)後比對資源型別段 → 版本化 reference 亦正確分類為人員。
    const noHistory = ref.replace(/\/_history\/[^/?#]+$/, '');
    const m = noHistory.match(/(?:^|\/)([A-Za-z]+)\/[^/?#]+$/);
    return !!m && this.STAFF_RESOURCE_TYPES.has(m[1]);
  }

  /** 亂碼人員資源的 name(HumanName 或其陣列)：family/given/text → keyed 英文亂碼假名 (穩定、不可逆)。 */
  private garbleStaffNames(resource: Record<string, unknown>): void {
    const names = resource.name;
    if (Array.isArray(names)) names.forEach((n) => this.garbleHumanName(n));
    else if (names && typeof names === 'object') this.garbleHumanName(names);
  }

  private garbleHumanName(n: unknown): void {
    if (!n || typeof n !== 'object') return;
    const hn = n as Record<string, unknown>;
    // 🔴 Critical(Codex)：無條件亂碼(不以 '~' 前綴判斷冪等)——攻擊者可自備 '~' 開頭真名繞過。
    // 假名以 keyed HMAC 決定，同名穩定；re-write 已假名再亂碼仍為假名(無真名洩漏)。
    const garble = (s: unknown): unknown => (typeof s === 'string' && s !== '' ? this.pseudonym(s) : s);
    if (typeof hn.text === 'string') hn.text = garble(hn.text);
    if (typeof hn.family === 'string') hn.family = garble(hn.family);
    if (Array.isArray(hn.given)) hn.given = hn.given.map((g) => garble(g));
    // 🔴 Major(Codex b6)：prefix/suffix 亦英碼——雖多為頭銜，但可夾帶真名(如 suffix:["王大明 RN"])，
    // fail-closed 一律英碼(頭銜被英碼為可接受代價，杜絕姓名藏頭銜欄位洩漏)。
    if (Array.isArray(hn.prefix)) hn.prefix = hn.prefix.map((p) => garble(p));
    if (Array.isArray(hn.suffix)) hn.suffix = hn.suffix.map((s) => garble(s));
    // use/period 保留(非身分)。
  }

  /** keyed 穩定假名：HMAC(salt, name) → base36；同名→同假名、不可逆、無 salt 無法以字典反查。 */
  private pseudonym(name: string): string {
    const h = createHmac('sha256', this.config.deid.salt).update(name).digest('hex');
    return '~' + BigInt('0x' + h.slice(0, 16)).toString(36).slice(0, 8);
  }

  /** 對單一自由文字字串去識別。 */
  redact(input: string): string {
    let out = input;
    // 1) deny-list 人名 → keyed 穩定假名 (全域取代)。
    for (const name of this.config.deid.nameDenyList) {
      if (name && out.includes(name)) {
        out = out.split(name).join(this.pseudonym(name));
      }
    }
    // 2) 結構化 PII 樣式 → REDACTED。
    for (const { re, tag } of this.PII_PATTERNS) {
      out = out.replace(re, tag);
    }
    return out;
  }

  private walk(node: unknown, contained: Record<string, string>, rootType: string, path: string): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((n) => this.walk(n, contained, rootType, path)); // 陣列不增 index(對齊 FHIR element path)
      return;
    }
    const obj = node as Record<string, unknown>;
    // 🔴 Critical(Codex)：依「此節點自身 resourceType」判定是否人員身分——遞迴涵蓋 Bundle.entry、
    // contained 等「巢狀」人員資源，杜絕頂層型別判斷漏抹巢狀 Practitioner 真名。
    const rt = obj.resourceType;
    const isStaff = typeof rt === 'string' && this.STAFF_RESOURCE_TYPES.has(rt);
    // 資源邊界(contained/entry.resource 有自身 resourceType)→ 重設型別路徑起點。
    const curRoot = typeof rt === 'string' ? rt : rootType;
    const curPath = typeof rt === 'string' ? rt : path;
    // 本資源的 contained id→resourceType（供 `#id` 解析）與 Bundle fullUrl→resourceType（供 `urn:` 解析）
    // 就近併入子節點查表。
    let childContained = contained;
    const ensureOwn = (): void => { if (childContained === contained) childContained = { ...contained }; };
    if (Array.isArray(obj.contained)) {
      for (const c of obj.contained as unknown[]) {
        if (c && typeof c === 'object') {
          const cr = c as Record<string, unknown>;
          if (typeof cr.id === 'string' && typeof cr.resourceType === 'string') {
            ensureOwn();
            const prev = this.cref(childContained, cr.id);
            // 🔴 P1(Codex m3-conf2)：同 id 不同 resourceType → 衝突哨兵(fail-closed)，杜絕攻擊者以
            // 重複 contained(Patient 蓋 Practitioner)翻轉分類、讓員工 display 明碼落地。
            childContained[cr.id] = (prev !== undefined && prev !== cr.resourceType) ? this.CONTAINED_CONFLICT : cr.resourceType;
          }
        }
      }
    }
    if (Array.isArray(obj.entry)) {
      for (const e of obj.entry as unknown[]) {
        if (e && typeof e === 'object') {
          const ee = e as Record<string, unknown>;
          const res = ee.resource as Record<string, unknown> | undefined;
          if (typeof ee.fullUrl === 'string' && res && typeof res.resourceType === 'string') { ensureOwn(); childContained[ee.fullUrl] = res.resourceType; }
        }
      }
    }
    // 🔴 M3 型別驅動(優先序修正，Codex b9m3 Major)：**實際 reference/type 可解析時以「實際參照」為準**——
    // FHIR R4 允許同一欄位指不同型別(如 Communication.sender 可指 Patient、MeasureReport.subject 可指
    // Practitioner)，且通用端點不驗 meta.profile，故 profile 窄化型別「不得」無條件套到任意實例，否則
    // 病人誤遮/員工漏遮。僅「display-only / 型別不可解析」(無 reference 亦無 type)時，才用型別表(element
    // path)定判，閉合 display-only 員工漏洞。
    // 🔴 Major(Codex m3-final)：「可解析」須 isStaffReference 能給定論。`#id` 解析不到 contained
    // ＝不可解析(isStaffReference 會誤回非員工)→ 應回退型別表,杜絕 staff 路徑 display 洩漏。
    // 🔴 Major(Codex m3-conf)：`#id` 的「可解析」只看 contained 是否「own-property 存在」，
    // **不信攻擊者聲稱的 type**(杜絕 `#missing`+type:Patient 讓 staff 路徑不回退型別表)。
    const refStr = typeof obj.reference === 'string' ? obj.reference : undefined;
    const refResolvable = refStr !== undefined
      ? (refStr.startsWith('#')
        ? this.cref(childContained, refStr.slice(1)) !== undefined // 未解析 contained → 不可解析→查表(忽略 type 聲稱)
        : true) // literal Type/id 或 urn(isStaffReference 有定論)
      : (obj.type === 'Patient' || obj.type === 'Practitioner' || obj.type === 'PractitionerRole'); // display-only 靠 type
    let refTargetsStaff: boolean;
    if (refResolvable) {
      refTargetsStaff = this.isStaffReference(obj, childContained); // 實際參照為準
    } else {
      const pathClass = this.refPathClass.get(`${curRoot}|${curPath}`);
      refTargetsStaff = pathClass === 'staff' ? true
        : pathClass === 'patient' ? false
          : this.isStaffReference(obj, childContained);
    }
    for (const [k, v] of Object.entries(obj)) {
      // HumanName (結構化身分)：name 的物件/陣列值 → 人員身分「亂碼」，其餘(病人等)「整棵保留」。
      if (k === 'name' && v !== null && typeof v === 'object') {
        if (isStaff) this.garbleStaffNames(obj);
        continue;
      }
      if (typeof v === 'string') {
        // 指向人員的 Reference.display → 員工姓名，一律英碼(名單外真名亦擋)。
        if (k === 'display' && refTargetsStaff) {
          obj[k] = v === '' ? v : this.pseudonym(v);
        } else if (k === 'name' || this.isFreeTextKey(k)) {
          // 只抹自由文字鍵；外加 name 若為「字串」(非 HumanName、疑似藏值) 也抹，杜絕繞過。
          // 結構/機器欄位 (reference/code/system/url/id/value…) 不在此列 → 保留 FHIR 關聯完整性。
          obj[k] = this.redact(v);
        }
      } else {
        this.walk(v, childContained, curRoot, `${curPath}.${k}`);
      }
    }
  }
}
