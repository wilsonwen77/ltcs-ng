import { IG, structureDefinitionUrl, valueSetUrl, igDate, VENDOR_CUSTOM_EXT } from "./conformance";

/**
 * Vendor StructureDefinitions for NON-CLINICAL / local entities with no natural
 * FHIR boundary (規範文件 §0, §1 營運層).
 *
 * PHYSICAL REPRESENTATION = Basic+extension (Wilson 2026-10-23 定案, portable):
 * Each entity is a real **Basic constraint profile** (kind=resource, type=Basic,
 * derivation=constraint): Basic.code is fixed to a per-entity discriminator and the
 * fields are carried as sliced extensions, each defined by its own Extension
 * StructureDefinition (type=Extension, context=Basic) in extensions/. Because these
 * build on standard R4 Basic they ARE portable to any R4 server.
 *
 * ⚠️ Business rules (payroll math, inventory accounting, staffing-ratio logic) are
 * NOT enforced by these definitions, and COMPLETE profile conformance is confirmed
 * by the official FHIR validator (needs java) — residual, not by this generator.
 * For external exchange a platform may still project to a more specific standard
 * resource (see `externalExchange` per entity). Every definition carries the
 * `vendor-custom-flag` extension = true.
 */

type ElementType =
  | "string"
  | "code"
  | "boolean"
  | "integer"
  | "decimal"
  | "date"
  | "dateTime"
  | "Money"
  | "Reference";

interface ElementDef {
  path: string; // relative, e.g. "tenant"
  type: ElementType;
  min: 0 | 1;
  max: string; // "1" | "*"
  short: string;
  /** ValueSet binding (required) for coded elements. */
  bindingValueSet?: string;
  /** Target resource(s) for Reference elements. */
  targets?: string[];
}

export interface StructureDefinitionResource {
  resourceType: "StructureDefinition";
  id: string;
  url: string;
  version: string;
  name: string;
  title: string;
  status: "draft";
  experimental: true;
  date: string;
  publisher: string;
  fhirVersion: "4.0.1";
  /** Basic profile => "resource"; field Extension => "complex-type". */
  kind: "resource" | "complex-type";
  abstract: false;
  type: string;
  baseDefinition: string;
  /** Real profiles/extensions are constraints on a base R4 type. */
  derivation: "constraint";
  extension: { url: string; valueBoolean: boolean }[];
  context?: { type: string; expression: string }[];
  description: string;
  purpose?: string;
  differential: { element: Record<string, unknown>[] };
}

interface EntitySpec {
  name: string;
  title: string;
  description: string;
  /** How it must be represented when exchanged externally (projection target or "none"). */
  externalExchange: string;
  elements: ElementDef[];
}

const FHIR_TYPE_SYSTEM = "http://hl7.org/fhir/StructureDefinition/";

/** Discriminator system fixed on Basic.code so each Basic instance declares its vendor entity type. */
export const BASIC_TYPE_SYSTEM = `${IG.canonicalBase}/CodeSystem/basic-resource-type`;

/** Canonical URL of the per-field Extension definition (must match SearchParameter expressions). */
export function fieldExtensionUrl(entity: string, field: string): string {
  return `${IG.canonicalBase}/StructureDefinition/${entity}-${field}`;
}

const VALUE_TYPE: Record<ElementType, string> = {
  string: "string", code: "code", boolean: "boolean", integer: "integer",
  decimal: "decimal", date: "date", dateTime: "dateTime", Money: "Money", Reference: "Reference",
};

function pascal(s: string): string {
  return s.replace(/(^|[-_ ])([a-z0-9])/g, (_, __, c) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, "");
}

/** True when a Reference target names one of our 6 vendor entities (so it resolves to that Basic profile). */
function isCustomEntity(name: string): boolean {
  return ENTITIES.some((e) => e.name === name);
}

/**
 * targetProfile for a Reference (GB3-2 finalize): custom entity → its Basic profile;
 * a resource we profile clinically → our Lts* profile; otherwise R4 base type.
 */
const CLINICAL_PROFILE_FOR: Record<string, string> = {
  Patient: "LtcsPatient",
  Location: "LtcsLocation",
  Organization: "LtcsOrganization",
  Practitioner: "LtcsPractitioner",
  PractitionerRole: "LtcsPractitionerRole",
};
function targetProfileFor(t: string): string {
  if (isCustomEntity(t)) return structureDefinitionUrl(t);
  if (CLINICAL_PROFILE_FOR[t]) return structureDefinitionUrl(CLINICAL_PROFILE_FOR[t]!);
  return `${FHIR_TYPE_SYSTEM}${t}`;
}

/** One Extension StructureDefinition per entity field (constraint on Extension, context=Basic). */
function buildFieldExtension(entity: string, e: ElementDef): StructureDefinitionResource {
  const url = fieldExtensionUrl(entity, e.path);
  const valueType = VALUE_TYPE[e.type];
  const valueEl: Record<string, unknown> = {
    id: "Extension.value[x]",
    path: "Extension.value[x]",
    min: 1,
    max: "1",
    type:
      e.type === "Reference"
        ? [{ code: "Reference", targetProfile: (e.targets ?? []).map(targetProfileFor) }]
        : [{ code: valueType }],
  };
  if (e.bindingValueSet) {
    valueEl.binding = { strength: "required", valueSet: e.bindingValueSet };
  } else if (e.type === "code") {
    // R4: every coded element needs a binding. No formal ValueSet yet → example strength + residual note.
    valueEl.binding = { strength: "example", description: `${e.short} — PoC 未綁定正式碼集（待出 ValueSet，殘留）。` };
  }
  return {
    resourceType: "StructureDefinition",
    id: `ltcs-${entity}-${e.path}`,
    url,
    version: IG.version,
    name: `${entity}${pascal(e.path)}`,
    title: `LTCS-NG ${entity}.${e.path} extension`,
    status: "draft",
    experimental: true,
    date: igDate(),
    publisher: IG.publisher,
    fhirVersion: "4.0.1",
    kind: "complex-type",
    abstract: false,
    type: "Extension",
    baseDefinition: `${FHIR_TYPE_SYSTEM}Extension`,
    derivation: "constraint",
    extension: [{ url: VENDOR_CUSTOM_EXT, valueBoolean: true }],
    context: [{ type: "element", expression: "Basic" }],
    description: `⚠️ VENDOR CUSTOM / 非標準。${e.short}（${entity}.${e.path}）。Basic+extension 承載欄位。`,
    differential: {
      element: [
        { id: "Extension", path: "Extension", short: e.short },
        { id: "Extension.extension", path: "Extension.extension", max: "0" },
        { id: "Extension.url", path: "Extension.url", fixedUri: url },
        valueEl,
      ],
    },
  };
}

/** Basic profile per entity (constraint on Basic; code fixed as discriminator; fields as extension slices). */
function buildBasicProfile(spec: EntitySpec): StructureDefinitionResource {
  const url = structureDefinitionUrl(spec.name);
  const elements: Record<string, unknown>[] = [
    { id: "Basic", path: "Basic", short: spec.title, definition: `${spec.description}（Basic+extension profile）` },
    {
      id: "Basic.code",
      path: "Basic.code",
      min: 1,
      max: "1",
      short: "資源型別判別 (vendor entity discriminator)",
      patternCodeableConcept: { coding: [{ system: BASIC_TYPE_SYSTEM, code: spec.name }] },
    },
    {
      id: "Basic.extension",
      path: "Basic.extension",
      slicing: { discriminator: [{ type: "value", path: "url" }], rules: "open" },
    },
  ];
  for (const e of spec.elements) {
    elements.push({
      id: `Basic.extension:${e.path}`,
      path: "Basic.extension",
      sliceName: e.path,
      short: e.short,
      min: e.min,
      max: e.max,
      type: [{ code: "Extension", profile: [fieldExtensionUrl(spec.name, e.path)] }],
    });
  }
  return {
    resourceType: "StructureDefinition",
    id: `ltcs-${spec.name}`,
    url,
    version: IG.version,
    name: spec.name,
    title: `LTCS-NG ${spec.title} (Basic profile)`,
    status: "draft",
    experimental: true,
    date: igDate(),
    publisher: IG.publisher,
    fhirVersion: "4.0.1",
    kind: "resource",
    abstract: false,
    type: "Basic",
    baseDefinition: `${FHIR_TYPE_SYSTEM}Basic`,
    derivation: "constraint",
    extension: [{ url: VENDOR_CUSTOM_EXT, valueBoolean: true }],
    description:
      `⚠️ VENDOR CUSTOM / 非標準但可攜 (Basic+extension, Wilson 2026-10-23 定案)。${spec.description} ` +
      `以 R4 Basic 承載：Basic.code 固定判別碼、欄位以 extension 承載。` +
      `商業規則（薪資/庫存/人力比計算）不由本定義驗證。對外交換：${spec.externalExchange}。`,
    purpose: `非臨床營運資料以可攜 Basic+extension 納入同一 FHIR store。External exchange: ${spec.externalExchange}`,
    differential: { element: elements },
  };
}

// Common tenant-isolation element (企業級多租戶強制隔離欄).
const TENANT: ElementDef = { path: "tenant", type: "string", min: 1, max: "1", short: "租戶隔離鍵 (tenant)" };

const ENTITIES: EntitySpec[] = [
  {
    name: "Incident",
    title: "意外事件",
    description: "長照意外/事故主檔（事件別→通報義務→送件→受理）。",
    externalExchange: "無直接標準對應；對外僅以去識別 Communication/AuditEvent 摘要，或不輸出。",
    elements: [
      TENANT,
      { path: "subject", type: "Reference", min: 1, max: "1", short: "住民", targets: ["Patient"] },
      { path: "category", type: "code", min: 1, max: "1", short: "事件別（老人保護/重大變故/個資事故…）" },
      { path: "occurredAt", type: "dateTime", min: 1, max: "1", short: "發生時間" },
      { path: "discoveredAt", type: "dateTime", min: 0, max: "1", short: "發現時間（期限起算）" },
      { path: "severity", type: "code", min: 0, max: "1", short: "嚴重度" },
      { path: "status", type: "code", min: 1, max: "1", short: "open | reported | closed" },
      { path: "description", type: "string", min: 0, max: "1", short: "事件描述" },
      { path: "obligation", type: "Reference", min: 0, max: "*", short: "衍生的通報義務", targets: ["NotificationObligation"] },
    ],
  },
  {
    name: "NotificationObligation",
    title: "通報義務",
    description: "依事件別產生的法定通報義務（法源/受理機關/期限起算/補件/結案）。",
    externalExchange: "對外以 Task/Communication 表達通報動作；期限與法源為內部治理欄位，不對外。",
    elements: [
      TENANT,
      { path: "incident", type: "Reference", min: 1, max: "1", short: "來源事件", targets: ["Incident"] },
      { path: "obligationType", type: "code", min: 1, max: "1", short: "通報類別" },
      { path: "legalBasis", type: "string", min: 0, max: "1", short: "法源/條文版本" },
      { path: "authority", type: "string", min: 0, max: "1", short: "受理機關" },
      { path: "deadlineStartAt", type: "dateTime", min: 1, max: "1", short: "期限起算" },
      { path: "deadlineAt", type: "dateTime", min: 1, max: "1", short: "法定通報期限" },
      { path: "status", type: "code", min: 1, max: "1", short: "pending | submitted | accepted | supplement-required | closed" },
      { path: "submittedAt", type: "dateTime", min: 0, max: "1", short: "實際通報時間" },
    ],
  },
  {
    name: "StaffingRuleVersion",
    title: "人力比規則版本",
    description: "版本化人力比規則（機構類型×住民分類×職類×時段×分母×進位×生效日×法源版本）。",
    externalExchange: "純內部法規治理資料，無對外交換需求；不輸出。",
    elements: [
      TENANT,
      { path: "facilityType", type: "code", min: 1, max: "1", short: "機構類型" },
      { path: "residentClass", type: "code", min: 1, max: "1", short: "住民分類（一般/管路臥床/呼吸器/失智…）" },
      { path: "jobCategory", type: "code", min: 1, max: "1", short: "職類", bindingValueSet: valueSetUrl("JobCategory") },
      { path: "shift", type: "code", min: 1, max: "1", short: "day | night" },
      { path: "denominator", type: "integer", min: 1, max: "1", short: "分母（如 1:20 的 20）" },
      { path: "roundingRule", type: "code", min: 1, max: "1", short: "進位規則" },
      { path: "effectiveFrom", type: "date", min: 1, max: "1", short: "生效日" },
      { path: "effectiveTo", type: "date", min: 0, max: "1", short: "失效日" },
      { path: "legalSourceVersion", type: "string", min: 1, max: "1", short: "法源版本" },
    ],
  },
  {
    name: "BedAssignment",
    title: "床位指派",
    description: "住民↔床位↔房間的指派關係與狀態。",
    externalExchange: "對外以 Encounter + Location 表達入住；床位狀態機為內部營運欄位。",
    elements: [
      TENANT,
      { path: "patient", type: "Reference", min: 1, max: "1", short: "住民", targets: ["Patient"] },
      { path: "bed", type: "Reference", min: 1, max: "1", short: "床位", targets: ["Location"] },
      { path: "room", type: "Reference", min: 0, max: "1", short: "房間", targets: ["Location"] },
      { path: "status", type: "code", min: 1, max: "1", short: "床位狀態", bindingValueSet: valueSetUrl("BedStatus") },
      { path: "startAt", type: "dateTime", min: 1, max: "1", short: "起始" },
      { path: "endAt", type: "dateTime", min: 0, max: "1", short: "結束" },
    ],
  },
  {
    name: "PayrollRun",
    title: "薪資批次",
    description: "一次薪資計算批次。⚠️ 薪資商業規則（計算邏輯）不由本定義驗證（Codex M-01）。",
    externalExchange: "不對外交換；若需會計介接，另以標準財務格式匯出，不以 FHIR 對外。",
    elements: [
      TENANT,
      { path: "organization", type: "Reference", min: 1, max: "1", short: "機構", targets: ["Organization"] },
      { path: "period", type: "string", min: 1, max: "1", short: "薪資期間（YYYY-MM）" },
      { path: "status", type: "code", min: 1, max: "1", short: "draft | calculated | approved | paid" },
      { path: "totalGross", type: "Money", min: 0, max: "1", short: "總毛額" },
      { path: "totalNet", type: "Money", min: 0, max: "1", short: "總淨額" },
      { path: "itemCount", type: "integer", min: 0, max: "1", short: "明細筆數" },
      { path: "generatedAt", type: "dateTime", min: 1, max: "1", short: "產生時間" },
      { path: "approvedBy", type: "Reference", min: 0, max: "1", short: "核准人", targets: ["Practitioner"] },
    ],
  },
  {
    name: "InventoryItem",
    title: "庫存品項",
    description: "庫存品項與庫存量。⚠️ 庫存會計/批號效期規則不由本定義驗證（Codex M-01）。",
    externalExchange: "對外若需藥品可考慮 Medication；一般耗材無標準對應，不對外。",
    elements: [
      TENANT,
      { path: "sku", type: "string", min: 1, max: "1", short: "品項編號" },
      { path: "name", type: "string", min: 1, max: "1", short: "品名" },
      { path: "category", type: "code", min: 0, max: "1", short: "分類" },
      { path: "unit", type: "string", min: 1, max: "1", short: "單位" },
      { path: "quantityOnHand", type: "decimal", min: 1, max: "1", short: "現有量" },
      { path: "reorderLevel", type: "decimal", min: 0, max: "1", short: "再訂購點" },
      { path: "location", type: "Reference", min: 0, max: "1", short: "存放位置", targets: ["Location"] },
      { path: "updatedAt", type: "dateTime", min: 1, max: "1", short: "更新時間" },
    ],
  },
];

/** The 6 Basic profiles (one per entity). */
export function buildAllStructureDefinitions(): StructureDefinitionResource[] {
  return ENTITIES.map(buildBasicProfile);
}

/** All per-field Extension definitions across the 6 entities. */
export function buildAllFieldExtensions(): StructureDefinitionResource[] {
  return ENTITIES.flatMap((spec) => spec.elements.map((e) => buildFieldExtension(spec.name, e)));
}

export const VENDOR_CUSTOM_ENTITIES = ENTITIES.map((e) => ({
  name: e.name,
  title: e.title,
  externalExchange: e.externalExchange,
}));
