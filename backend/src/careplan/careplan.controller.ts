import { BadRequestException, Body, Controller, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { AuthzCode, AuthzForbiddenException, FhirUnavailableException } from '../common/authz-error';
import { scopesAllow, hasPatientScope } from '../auth/scope';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { assertOnlyNewPostEntries } from './careplan-bundle-shape';

/**
 * 照顧計畫聚合端點契約（worker-b；供 frontend 對齊）。皆部分資源(免帶 resourceType)。
 * 綁既有個案：caseId＝個案 Patient logical id(必填) → 各資源 subject/for=Patient/<caseId>。
 */
interface CarePlanCaseBody {
  caseId?: string; // 個案(既有 Patient)邏輯 id
  title?: string;
  goals?: Array<{ description?: string } | string>;
  tasks?: Array<{ text?: string; assigneeId?: string }>; // assigneeId → Practitioner/<id>
  teamIds?: string[]; // 照護團隊成員 Practitioner ids → CareTeam.participant
}

/**
 * 開放照顧計畫原子交易端點（鏡像 /intake/case，不擴張）。
 * 單一 POST /careplan/case → FHIR transaction Bundle(HAPI 原子、urn:uuid 內部參照)一次建立
 *   CarePlan + Goal[] + Task[] + CareTeam，CarePlan.goal/activity→Goal/Task、careTeam→CareTeam 以 urn 連結；
 *   全成功或整體回滾(杜絕部分失敗留孤兒＝臨床資料不一致)。
 * 安全(Stage 2＝改走成熟層)：
 *   - 交易前：沿用既有 WritePipeline(去識別人員英碼 + 蓋租戶 + patient-scope 綁 launch patient)；
 *     patient-scope token 的 launch 必＝caseId，否則整筆 CROSS_PATIENT 拒、零落地。
 *   - Bundle 形狀：assertOnlyNewPostEntries 強制「只新建」(純 POST、無 client id、無 conditional)，
 *     使 HAPI 必新建、回應 location 必為本次交易所建的新 id(結構性關 cp4 Major1)。
 *   - per-entry compartment/租戶/歸屬(provenance)的「落地前」enforce 交由 HAPI 層 B1 攔截器
 *     (TenantProvenanceGuard)負責(成熟層、pre-commit)；BFF 不再往上堆手刻事後逐筆讀回驗(打地鼠根因)。
 *   - 出口：對交易回應做「單次」租戶 + (patient-scope 時)病人授權複驗，作為輕量 defense-in-depth
 *     (擋 inline 回應裡的跨租戶/跨病人資源)；非逐筆讀回。
 *   原子性：transaction 全成功或整體回滾。不新鑄碼(FHIR 標準 active/plan/requested/order)。不做冪等(規格核心＝原子性)。
 */
@Controller('careplan')
@UseGuards(SmartAuthGuard)
export class CarePlanController {
  /** 本端點允許建立的型別白名單(形狀約束用)：杜絕巢狀 Bundle/非預期資源混入交易。 */
  private static readonly ALLOWED_TYPES: ReadonlySet<string> = new Set(['CarePlan', 'Goal', 'Task', 'CareTeam']);

  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private requireCreate(ctx: SmartContext, resourceType: string): void {
    if (!scopesAllow(ctx.scopes, resourceType, 'c')) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${resourceType}.c`);
    }
  }

  @Post('case')
  async createCarePlanCase(
    @Req() req: Request,
    @Body() body: CarePlanCaseBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);

    // 必填：caseId(個案)。無則無法綁 subject → fail-closed。
    const caseId = typeof body?.caseId === 'string' ? body.caseId.trim() : '';
    if (caseId === '') {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'careplan requires caseId');
    }

    // 建檔 scope 檢查。
    if (!scopesAllow(ctx.scopes, 'Patient', 'r')) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'need Patient.r');
    }
    this.requireCreate(ctx, 'CarePlan');
    this.requireCreate(ctx, 'Goal');
    if (Array.isArray(body?.tasks) && body!.tasks.length > 0) this.requireCreate(ctx, 'Task');
    if (Array.isArray(body?.teamIds) && body!.teamIds.length > 0) this.requireCreate(ctx, 'CareTeam');

    // caseId 必須是本租戶既有 Patient，避免建立沒有臨床主體的孤兒照護計畫。
    const patient = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Patient', caseId), ctx.tenant);
    if (patient.resourceType !== 'Patient' || patient.id !== caseId) {
      throw new BadRequestException({
        code: 'LTCS-CAREPLAN-400-PATIENT-NOT-FOUND',
        message: '找不到個案（Patient）',
      });
    }

    // subject＝既有個案 literal 參照(非 urn；Patient 已存在)。reference 白名單(prepare)會擋非法 caseId。
    // 建交易 Bundle entries(抽成 seam：供接線突變測試注入 malformed entry，驗 guard 確實在交易前把關)。
    const entries = this.buildTransactionEntries(ctx, caseId, body);

    // 🔴 Stage 2 Bundle 形狀約束(fail-closed，交易前)：type-level 純 POST、拒 client id/conditional/實例 url、
    //    型別白名單。確保 HAPI 必新建、回應 status 必 201、location 必為本次所建新 id(結構性關 cp4 Major1)。
    assertOnlyNewPostEntries(entries, CarePlanController.ALLOWED_TYPES);
    // 請求「逐位置型別」契約——用於核對交易回應(entry 與 request 同序、同數、同型別，FHIR R4)。
    const expectedTypes = entries.map((e) => String((e.resource as Record<string, unknown>).resourceType));

    const bundle: FhirResource = { resourceType: 'Bundle', type: 'transaction', entry: entries } as unknown as FhirResource;

    const patientScoped = hasPatientScope(ctx.scopes);
    // 交易執行 (HAPI 原子：全成功或整體回滾)。per-entry compartment/租戶/歸屬 pre-commit enforce 由
    // HAPI 層 B1 攔截器(TenantProvenanceGuard)負責；此處不再逐筆讀回手刻驗。
    const response = await this.fhir.transaction(ctx.tenant, bundle);
    // 出口「單次」複驗整份回應(輕量 defense-in-depth)：擋 inline 回應裡的跨租戶/跨病人資源。
    // location-only 回應無 inline 資源 → 為 no-op(此時 per-entry 保證全由 B1 提供)。
    this.tenantAuthz.enforce(response, ctx.tenant);
    if (patientScoped) this.tenantAuthz.enforcePatientScope(response, ctx.patient as string);

    // 回傳 id 由交易回應「逐位置契約」萃取(不讀 DB)：數量/順序/型別須與請求一致、每筆 status 嚴格 201、
    // location=型別一致的 Type/id、inline(若有)型別與 id 須與 location 一致。任一不符 → 503、零外送。
    // 信任 B1 的 per-entry 歸屬 pre-commit enforce；BFF 僅做「回應契約」驗證、不再 read-after-write。
    const { carePlanId, goalIds, taskIds, careTeamIds, resources } = this.collectCreated(response, expectedTypes);
    res.status(201);
    return {
      created: true,
      caseId,
      carePlanId,
      goalIds,
      taskIds,
      careTeamId: careTeamIds[0],
      resources, // 交易回應內的資源(inline 則帶回；location-only 則為 {resourceType,id} stub)
    };
  }

  /**
   * 建交易 Bundle entries(CarePlan+Goal[]+Task[]+CareTeam)，皆綁個案 subject、urn 內部連結於 prep 後附加。
   * 抽成 protected seam：測試可覆寫以注入 malformed entry，驗 assertOnlyNewPostEntries 確實在交易前把關
   * (移除 guard 呼叫即轉紅)——關閉 R2-F2「guard 接線假綠」。
   */
  protected buildTransactionEntries(ctx: SmartContext, caseId: string, body: CarePlanCaseBody | undefined): Array<Record<string, unknown>> {
    const subjectRef = { reference: `Patient/${caseId}` };
    // 🔴 Critical(Codex cp)：不用 ifNoneExist 冪等——單一 key 跨 caseId 重用可取他病人計畫、
    // 且多 Goal/Task 共鍵語意破裂。規格核心＝原子性(全成/全不成)，非冪等。
    const cpUrn = `urn:uuid:${randomUUID()}`;
    const entries: Array<Record<string, unknown>> = [];

    // Goal[]：lifecycleStatus=active、subject=個案、description.text。
    const goalUrns: string[] = [];
    for (const g of Array.isArray(body?.goals) ? body!.goals : []) {
      const description = typeof g === 'string' ? g : (typeof g?.description === 'string' ? g.description : undefined);
      const urn = `urn:uuid:${randomUUID()}`;
      goalUrns.push(urn);
      const goal: Record<string, unknown> = { lifecycleStatus: 'active', subject: subjectRef };
      if (description && description !== '') goal.description = { text: description };
      entries.push(this.entry(urn, this.prep(ctx, 'Goal', goal)));
    }

    // Task[]：status=requested、intent=order、for=個案、owner=Practitioner(若有)。
    // 🔴 basedOn=CarePlan(urn) 於 prep「之後」附加——交易內部 urn 為非病人結構參照、後端建，
    //    不應經 patient-scope 的「urn→不可解析哨兵」誤擋(該哨兵係擋客戶端 urn 夾帶他病人用)。
    const taskUrns: string[] = [];
    for (const t of Array.isArray(body?.tasks) ? body!.tasks : []) {
      const urn = `urn:uuid:${randomUUID()}`;
      taskUrns.push(urn);
      const task: Record<string, unknown> = { status: 'requested', intent: 'order', for: subjectRef };
      if (typeof t?.text === 'string' && t.text !== '') task.description = t.text;
      if (typeof t?.assigneeId === 'string' && t.assigneeId !== '') task.owner = { reference: `Practitioner/${t.assigneeId}` };
      const prepared = this.prep(ctx, 'Task', task); // patient-scope 驗 for=個案=launch
      (prepared as Record<string, unknown>).basedOn = [{ reference: cpUrn }]; // 內部連結後附
      entries.push(this.entry(urn, prepared));
    }

    // CareTeam：status=active、subject=個案、participant=團隊成員(Practitioner)。
    let careTeamUrn: string | undefined;
    const teamIds = Array.isArray(body?.teamIds) ? body!.teamIds.filter((x) => typeof x === 'string' && x !== '') : [];
    if (teamIds.length > 0) {
      careTeamUrn = `urn:uuid:${randomUUID()}`;
      const careTeam: Record<string, unknown> = {
        status: 'active', subject: subjectRef,
        participant: teamIds.map((id) => ({ member: { reference: `Practitioner/${id}` } })),
      };
      entries.push(this.entry(careTeamUrn, this.prep(ctx, 'CareTeam', careTeam)));
    }

    // CarePlan：status=active、intent=plan、subject=個案；goal/activity/careTeam 內部 urn 連結於 prep 後附加。
    const carePlanBase: Record<string, unknown> = { status: 'active', intent: 'plan', subject: subjectRef };
    if (typeof body?.title === 'string' && body.title !== '') carePlanBase.title = body.title;
    const cpPrepared = this.prep(ctx, 'CarePlan', carePlanBase) as Record<string, unknown>;
    if (goalUrns.length > 0) cpPrepared.goal = goalUrns.map((u) => ({ reference: u }));
    if (taskUrns.length > 0) cpPrepared.activity = taskUrns.map((u) => ({ reference: { reference: u } }));
    if (careTeamUrn) cpPrepared.careTeam = [{ reference: careTeamUrn }];
    entries.push(this.entry(cpUrn, cpPrepared as unknown as FhirResource));
    return entries;
  }

  /** 嚴格 3 位狀態碼('201 Created'→'201')；非字串或非「3 位數後接空白/結尾」→ ''。 */
  private statusCode(status: unknown): string {
    if (typeof status !== 'string') return ''; // numeric 201 等非字串 → 不認(回應須為標準 HTTP status 字串)
    const m = status.trim().match(/^(\d{3})(?:\s|$)/);
    return m ? m[1] : '';
  }

  /**
   * 由交易回應依「逐位置契約」萃取本次建立的各型別 id 與資源(不讀 DB)。fail-closed(違反 → 503)：
   *  - 回應 entry 數量須＝請求 expectedTypes 數量(順序對應，FHIR R4 transaction-response)。
   *  - 每筆 status 嚴格＝201(非 201，如 200+既有 → 拒，杜絕回舊 id)。
   *  - location 須為 `Type/id` 且 Type＝該位置 expectedTypes(型別不符 → 拒)。
   *  - inline resource(若有)其 resourceType 須＝expectedType、id(若有)須＝location id(inline/location 不符 → 拒)。
   * id 以 location 為權威、型別以 expectedTypes 為權威 → 杜絕「自稱型別/拼接他 location id/缺子資源靜默成功」。
   */
  private collectCreated(response: FhirResource, expectedTypes: string[]): {
    carePlanId?: string;
    goalIds: string[];
    taskIds: string[];
    careTeamIds: string[];
    resources: FhirResource[];
  } {
    // 頂層須為「物件」且為 transaction-response Bundle(非物件/ null/searchset 等皆 fail-closed → 503，不誤認成功)。
    if (!response || typeof response !== 'object' || Array.isArray(response)) {
      throw new FhirUnavailableException(`careplan 交易回應非物件(got ${typeof response})`);
    }
    const respObj = response as Record<string, unknown>;
    if (respObj.resourceType !== 'Bundle' || respObj.type !== 'transaction-response') {
      throw new FhirUnavailableException(
        `careplan 交易回應非 transaction-response Bundle(got ${String(respObj.resourceType)}/${String(respObj.type)})`,
      );
    }
    const respEntries = this.entriesOf(response);
    if (respEntries.length !== expectedTypes.length) {
      throw new FhirUnavailableException(
        `careplan 交易回應 entry 數不符(expected ${expectedTypes.length}, got ${respEntries.length})`,
      );
    }
    let carePlanId: string | undefined;
    const goalIds: string[] = [];
    const taskIds: string[] = [];
    const careTeamIds: string[] = [];
    const resources: FhirResource[] = [];
    for (let i = 0; i < respEntries.length; i++) {
      const e = respEntries[i];
      const expected = expectedTypes[i];
      if (this.statusCode(e?.response?.status) !== '201') {
        throw new FhirUnavailableException(
          `careplan 交易回應第 ${i} 筆 status 非 201(got ${String(e?.response?.status)})——非本次新建，拒`,
        );
      }
      // location 須為合法 FHIR `Type/id`(id 符 [A-Za-z0-9-.]{1,64})、Type＝該位置 expectedType。
      const loc = e?.response?.location;
      const m = typeof loc === 'string' ? loc.match(/^([A-Za-z]+)\/([A-Za-z0-9.-]{1,64})(?:\/_history\/[^/?#]+)?$/) : null;
      if (!m || m[1] !== expected) {
        throw new FhirUnavailableException(
          `careplan 交易回應第 ${i} 筆 location 型別/格式不符(expected ${expected}, got ${String(loc)})`,
        );
      }
      const id = m[2];
      // inline resource「只要存在」就強制驗：resourceType 必＝expectedType、id(若有)必＝location id。
      // (缺 resourceType 也拒——杜絕「無型別 inline 跳過一致性檢查」R2-B2 繞過。)
      const inline = e?.resource;
      if (inline !== undefined && inline !== null) {
        const inlineObj = inline as Record<string, unknown>;
        if (inlineObj.resourceType !== expected || (inlineObj.id !== undefined && inlineObj.id !== id)) {
          throw new FhirUnavailableException(
            `careplan 交易回應第 ${i} 筆 inline 與 location 不一致(inline ${String(inlineObj.resourceType)}/${String(inlineObj.id)} vs ${expected}/${id})`,
          );
        }
      }
      // 回傳資源：inline(已驗型別一致)則帶回並以 location id 為權威補齊；否則 {resourceType,id} stub。
      resources.push(
        inline && (inline as Record<string, unknown>).resourceType
          ? ({ ...(inline as Record<string, unknown>), id } as unknown as FhirResource)
          : ({ resourceType: expected, id } as FhirResource),
      );
      if (expected === 'CarePlan') { if (!carePlanId) carePlanId = id; }
      else if (expected === 'Goal') goalIds.push(id);
      else if (expected === 'Task') taskIds.push(id);
      else if (expected === 'CareTeam') careTeamIds.push(id);
    }
    if (!carePlanId) {
      // 請求必含 CarePlan；回應缺 → 契約破裂 → 不假綠。
      throw new FhirUnavailableException('careplan 交易回應缺 CarePlan 位置');
    }
    return { carePlanId, goalIds, taskIds, careTeamIds, resources };
  }

  /** 共用寫入管線：去識別(人員姓名英碼) + 蓋租戶(夾帶他租戶→403) + patient-scope/compartment。 */
  private prep(ctx: SmartContext, resourceType: string, input: Record<string, unknown>): FhirResource {
    const resource = { ...input, resourceType } as FhirResource;
    return this.writePipeline.prepare(ctx, resource);
  }

  private entry(fullUrl: string, resource: FhirResource): Record<string, unknown> {
    return {
      fullUrl,
      resource,
      request: { method: 'POST', url: (resource as Record<string, unknown>).resourceType },
    };
  }

  private entriesOf(bundle: FhirResource): Array<{ resource?: FhirResource; response?: { status?: string; location?: string } }> {
    return Array.isArray((bundle as Record<string, unknown>).entry)
      ? ((bundle as Record<string, unknown>).entry as Array<{ resource?: FhirResource; response?: { status?: string; location?: string } }>)
      : [];
  }
}
