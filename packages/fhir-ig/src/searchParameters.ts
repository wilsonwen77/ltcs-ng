/**
 * SearchParameter plan for the LTCS-NG vendor IG (Codex P0 必補 #1).
 *
 * SCOPE (Wilson 2026-10-23 定案 = Basic+extension):
 *   - Terminology resources (CodeSystem/ValueSet/StructureDefinition) use R4
 *     BUILT-IN SearchParameters, so the IG defines NO new ones for them.
 *   - The 6 vendor entities get FINAL Basic-branch SearchParameters (base=Basic,
 *     entity-prefixed code, expression = Basic.where(meta.profile…).extension(…)),
 *     emitted to output/searchparameters/. output/searchparameter-plan.json is kept
 *     as the decision record (both candidate branches + collision analysis).
 *   - The real Basic profiles + per-field Extension definitions these reference are
 *     built in structuredefinitions/ (+ extensions/). Complete runtime resolution is
 *     confirmed by the official validator (needs java) — residual.
 *
 * Usage: tsx src/searchParameters.ts  (writes ONLY inside output/)
 */
import { writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { argv } from "node:process";
import { IG, igDate } from "./conformance";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "output");

type SpType = "token" | "reference" | "date" | "string" | "quantity";

interface PlannedParam {
  code: string;
  type: SpType;
  field: string; // element path on the entity
  targets?: string[]; // for reference
  /** For type=date params: the underlying Extension value type, so the cast matches (date vs dateTime). */
  valueType?: "date" | "dateTime";
  doc: string;
}

interface EntityPlan {
  entity: string;
  title: string;
  params: PlannedParam[];
}

// Tenant isolation param is cross-cutting (企業級多租戶).
const TENANT_PARAM: PlannedParam = { code: "tenant", type: "token", field: "tenant", doc: "租戶隔離鍵" };

const PLANS: EntityPlan[] = [
  {
    entity: "Incident",
    title: "意外事件",
    params: [
      TENANT_PARAM,
      { code: "subject", type: "reference", field: "subject", targets: ["Patient"], doc: "住民" },
      { code: "category", type: "token", field: "category", doc: "事件別" },
      { code: "status", type: "token", field: "status", doc: "open|reported|closed" },
      { code: "occurred-at", type: "date", field: "occurredAt", doc: "發生時間" },
    ],
  },
  {
    entity: "NotificationObligation",
    title: "通報義務",
    params: [
      TENANT_PARAM,
      { code: "incident", type: "reference", field: "incident", targets: ["Incident"], doc: "來源事件（自訂實體 Incident）" },
      { code: "obligation-type", type: "token", field: "obligationType", doc: "通報類別" },
      { code: "status", type: "token", field: "status", doc: "pending|submitted|accepted|supplement-required|closed" },
      { code: "deadline-at", type: "date", field: "deadlineAt", doc: "法定通報期限（告警驅動）" },
    ],
  },
  {
    entity: "StaffingRuleVersion",
    title: "人力比規則版本",
    params: [
      TENANT_PARAM,
      { code: "facility-type", type: "token", field: "facilityType", doc: "機構類型" },
      { code: "job-category", type: "token", field: "jobCategory", doc: "職類" },
      { code: "effective-from", type: "date", field: "effectiveFrom", valueType: "date", doc: "生效日" },
      { code: "effective-to", type: "date", field: "effectiveTo", valueType: "date", doc: "失效日" },
    ],
  },
  {
    entity: "BedAssignment",
    title: "床位指派",
    params: [
      TENANT_PARAM,
      { code: "patient", type: "reference", field: "patient", targets: ["Patient"], doc: "住民" },
      { code: "bed", type: "reference", field: "bed", targets: ["Location"], doc: "床位" },
      { code: "status", type: "token", field: "status", doc: "床位狀態" },
      { code: "start-at", type: "date", field: "startAt", doc: "起始" },
    ],
  },
  {
    entity: "PayrollRun",
    title: "薪資批次",
    params: [
      TENANT_PARAM,
      { code: "organization", type: "reference", field: "organization", targets: ["Organization"], doc: "機構" },
      { code: "period", type: "token", field: "period", doc: "薪資期間 YYYY-MM" },
      { code: "status", type: "token", field: "status", doc: "draft|calculated|approved|paid" },
    ],
  },
  {
    entity: "InventoryItem",
    title: "庫存品項",
    params: [
      TENANT_PARAM,
      { code: "sku", type: "token", field: "sku", doc: "品項編號" },
      { code: "category", type: "token", field: "category", doc: "分類" },
      { code: "location", type: "reference", field: "location", targets: ["Location"], doc: "存放位置" },
    ],
  },
];

function kebab(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

/** Our 6 vendor custom entity names — a reference to one of these resolves differently per branch. */
const CUSTOM_ENTITY_NAMES = new Set([
  "Incident", "NotificationObligation", "StaffingRuleVersion", "BedAssignment", "PayrollRun", "InventoryItem",
]);

/**
 * Dual-branch reference targets (Codex R2 Major fix):
 *  - target that is a custom entity → Basic branch points to "Basic", custom branch to the entity type.
 *  - target that is a standard R4 resource (Patient/Location/…) → same in both branches.
 */
function dualTargets(targets?: string[]): { basic: string[]; custom: string[] } | undefined {
  if (!targets || targets.length === 0) return undefined;
  return {
    basic: targets.map((t) => (CUSTOM_ENTITY_NAMES.has(t) ? "Basic" : t)),
    custom: targets.slice(),
  };
}

/**
 * Both candidate FHIRPath expressions for a param, keyed by representation branch.
 * Basic branch MUST discriminate by meta.profile, otherwise one Basic resource type
 * cannot tell the 6 logical entities apart (Codex finding: 同 base=Basic 需判別子).
 */
function dualExpression(entity: string, p: PlannedParam): { basic: string; custom: string } {
  const sdUrl = `${IG.canonicalBase}/StructureDefinition/${entity}`;
  // Field extension canonical — MUST match structureDefinitions.fieldExtensionUrl().
  const extUrl = `${IG.canonicalBase}/StructureDefinition/${entity}-${p.field}`;
  const valueAccessor =
    p.type === "reference"
      ? "value as Reference"
      : p.type === "date"
        ? `value as ${p.valueType ?? "dateTime"}` // must match the Extension's valueDate/valueDateTime
        : "value";
  return {
    // profile discriminator so this param only matches THIS entity's Basic instances.
    basic: `Basic.where(meta.profile contains '${sdUrl}').extension('${extUrl}').${valueAccessor}`,
    custom: `${entity}.${p.field}`,
  };
}

/** Basic-branch search params (prefixed codes), for the CapabilityStatement Basic resource entry. */
export function getBasicSearchParams(): { entity: string; code: string; type: SpType; documentation: string }[] {
  return PLANS.flatMap((ep) =>
    ep.params.map((p) => ({ entity: ep.entity, code: `${kebab(ep.entity)}-${p.code}`, type: p.type, documentation: `${ep.title}: ${p.doc}` })),
  );
}

/** The 6 vendor entity profile canonicals (supportedProfile on the Basic resource). */
export function getVendorEntityProfiles(): string[] {
  return PLANS.map((ep) => `${IG.canonicalBase}/StructureDefinition/${ep.entity}`);
}

/** PascalCase token usable as a FHIR resource `name` ([A-Z][A-Za-z0-9_]*). */
function pascal(s: string): string {
  return s.replace(/(^|[-_ ])([a-z0-9])/g, (_, __, c) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, "");
}

/**
 * Emit FINAL Basic-branch SearchParameter resources (Wilson 2026-10-23 定案 = Basic+extension).
 * These reference the per-entity Basic profile (meta.profile discriminator) and per-field Extension
 * canonical, both built in structuredefinitions/. status=draft; complete runtime resolution is
 * confirmed by the official validator (needs java) — residual, NOT by this smoke-test.
 */
function emitFinalBasicSearchParameters(spDir: string): { count: number; index: Record<string, unknown>[] } {
  const date = igDate();
  const index: Record<string, unknown>[] = [];
  let count = 0;
  for (const ep of PLANS) {
    for (const p of ep.params) {
      const code = `${kebab(ep.entity)}-${p.code}`;
      const id = `Basic-${code}`;
      const expr = dualExpression(ep.entity, p).basic;
      const tgt = dualTargets(p.targets)?.basic;
      const sp: Record<string, unknown> = {
        resourceType: "SearchParameter",
        id,
        url: `${IG.canonicalBase}/SearchParameter/${id}`,
        version: IG.version,
        name: `Basic${pascal(ep.entity)}${pascal(p.code)}`,
        status: "draft",
        experimental: true,
        date,
        publisher: IG.publisher,
        code,
        base: ["Basic"],
        type: p.type,
        expression: expr,
        description:
          `${p.doc}（${ep.title} / Basic+extension 定案）。對應 Basic profile ` +
          `${IG.canonicalBase}/StructureDefinition/${ep.entity}（已建）；完整 runtime 解析以官方 validator 驗證為準。`,
        ...(tgt ? { target: tgt } : {}),
      };
      writeFileSync(resolve(spDir, `SearchParameter-${id}.json`), JSON.stringify(sp, null, 2) + "\n", "utf8");
      index.push({ id, code, base: "Basic", entity: ep.entity, type: p.type, url: sp.url });
      count += 1;
    }
  }
  writeFileSync(
    resolve(spDir, "index.json"),
    JSON.stringify(
      {
        $comment: "FINAL Basic-branch SearchParameters (Wilson 2026-10-23 定案 Basic+extension). 對應 Basic profile+Extension 已建於 structuredefinitions/。",
        decision: "Basic+extension (Wilson 2026-10-23, via 控制中樞)",
        version: IG.version,
        count,
        basicProfilesStatus: "已建 (structuredefinitions/ 6 Basic profiles + extensions/ 53 Extension 定義)。",
        residual: "完整 profile 驗證待官方 validator (需 java)；runtime 解析以官方驗證為準。",
        searchParameters: index,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  return { count, index };
}

function main(): void {
  const plan = {
    $comment:
      "SearchParameter PLAN (決策紀錄). Wilson 2026-10-23 定案=Basic+extension；final Basic 資源已出於 " +
      "output/searchparameters/，對應真 Basic profile+Extension 已建於 structuredefinitions/。本檔保留雙分支設計與碰撞分析作決策證據。",
    version: IG.version,
    deferred: false,
    decision: "Basic+extension (Wilson 2026-10-23, via 控制中樞)",
    pendingDecisionOwner: "Wilson (red-line, QF-03) — DECIDED 2026-10-23",
    representationBranches: {
      basic: {
        base: "Basic",
        note: "所有實體共用 base=Basic → SearchParameter.code 必須全域唯一，故 Basic 分支 code 加實體前綴；" +
          "且 expression 須以 meta.profile 判別子鎖定單一實體，否則 6 個邏輯實體在同一 Basic 型別上無法區分。",
      },
      custom: {
        baseNote: "base = 各自 custom resourceType；原生欄位 FHIRPath；code 以各型別命名空間隔離，無跨實體碰撞。",
      },
    },
    // Codex finding(已採納)：若 Basic 分支用裸 code，跨實體會碰撞。此處量化碰撞集，作為 Basic-vs-custom 決策證據。
    basicBranchCodeCollision: (() => {
      const counts = new Map<string, string[]>();
      for (const ep of PLANS) for (const p of ep.params) {
        counts.set(p.code, [...(counts.get(p.code) ?? []), ep.entity]);
      }
      const collisions = [...counts.entries()].filter(([, es]) => es.length > 1);
      return {
        note: "若 Basic 分支不加前綴，這些 code 會在 base=Basic 上重複(違反 SearchParameter.code 於同 base 須唯一)。本 plan 已以實體前綴解消。",
        collidingCodes: Object.fromEntries(collisions.map(([c, es]) => [c, es])),
        collisionCount: collisions.length,
      };
    })(),
    entities: PLANS.map((ep) => ({
      entity: ep.entity,
      title: ep.title,
      base: { basic: "Basic", custom: ep.entity },
      profileDiscriminator: `${IG.canonicalBase}/StructureDefinition/${ep.entity}`,
      searchParameters: ep.params.map((p) => ({
        code: { basic: `${kebab(ep.entity)}-${p.code}`, custom: p.code },
        type: p.type,
        targets: dualTargets(p.targets),
        documentation: p.doc,
        canonicalUrlTemplate: {
          basic: `${IG.canonicalBase}/SearchParameter/Basic-${kebab(ep.entity)}-${p.code}`,
          custom: `${IG.canonicalBase}/SearchParameter/${ep.entity}-${p.code}`,
        },
        expression: dualExpression(ep.entity, p),
      })),
    })),
  };

  writeFileSync(resolve(outDir, "searchparameter-plan.json"), JSON.stringify(plan, null, 2) + "\n", "utf8");

  // FINAL Basic-branch SearchParameter resources (Wilson 定案).
  const spDir = resolve(outDir, "searchparameters");
  if (existsSync(spDir)) rmSync(spDir, { recursive: true, force: true });
  mkdirSync(spDir, { recursive: true });
  const { count } = emitFinalBasicSearchParameters(spDir);

  const total = PLANS.reduce((n, e) => n + e.params.length, 0);
  console.log(`[searchparam] searchparameter-plan.json: ${PLANS.length} entities, ${total} params (決策=Basic+extension, Wilson 2026-10-23)`);
  console.log(`[searchparam] FINAL Basic SearchParameters -> output/searchparameters/: ${count} resources (Basic profile 已建；完整驗證待官方 validator)`);
  console.log(`[searchparam] basic-branch code collisions resolved via entity prefix: ${plan.basicBranchCodeCollision.collisionCount} bare-code(s) would collide`);
  console.log(`[searchparam] terminology resources use R4 built-in search params (no custom SearchParameter needed)`);
}

// Run main() only when executed directly (not when imported by capabilityStatement.ts).
if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  main();
}
