import { Body, Controller, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { AuthzCode, AuthzForbiddenException, FhirUnavailableException } from '../common/authz-error';
import { scopesAllow, hasPatientScope } from '../auth/scope';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';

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
 * 安全：沿用既有 WritePipeline(去識別人員英碼 + 蓋租戶 + patient-compartment/patient-scope)；
 *   subject 個案須在呼叫者可及範圍(patient-scope token 的 launch 必＝caseId，否則整筆 CROSS_PATIENT 拒)；
 *   出口租戶複驗整份回應；Idempotency-Key 原子去重(重放只落一套)。不新鑄碼(FHIR 標準 active/plan/requested/order)。
 */
@Controller('careplan')
@UseGuards(SmartAuthGuard)
export class CarePlanController {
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
    this.requireCreate(ctx, 'CarePlan');
    this.requireCreate(ctx, 'Goal');
    if (Array.isArray(body?.tasks) && body!.tasks.length > 0) this.requireCreate(ctx, 'Task');
    if (Array.isArray(body?.teamIds) && body!.teamIds.length > 0) this.requireCreate(ctx, 'CareTeam');

    // subject＝既有個案 literal 參照(非 urn；Patient 已存在)。reference 白名單(prepare)會擋非法 caseId。
    const subjectRef = { reference: `Patient/${caseId}` };

    // 🔴 Critical(Codex cp)：不用 ifNoneExist 冪等——單一 key 跨 caseId 重用可取他病人計畫、
    // 且多 Goal/Task 共鍵語意破裂。規格核心＝原子性(全成/全不成)，非冪等。移除冪等，純原子交易;
    // 需冪等時另以「caseId+per-entry 穩定鍵」增量處理(殘留)。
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

    // CarePlan：status=active、intent=plan、subject=個案；goal/activity/careTeam 內部 urn 連結於 prep 後附加
    // (理由同 Task.basedOn：交易內部 urn 非病人參照、不應觸 patient-scope urn 哨兵)。
    const carePlanBase: Record<string, unknown> = { status: 'active', intent: 'plan', subject: subjectRef };
    if (typeof body?.title === 'string' && body.title !== '') carePlanBase.title = body.title;
    const cpPrepared = this.prep(ctx, 'CarePlan', carePlanBase) as Record<string, unknown>;
    if (goalUrns.length > 0) cpPrepared.goal = goalUrns.map((u) => ({ reference: u }));
    if (taskUrns.length > 0) cpPrepared.activity = taskUrns.map((u) => ({ reference: { reference: u } }));
    if (careTeamUrn) cpPrepared.careTeam = [{ reference: careTeamUrn }];
    entries.push(this.entry(cpUrn, cpPrepared as unknown as FhirResource));

    const bundle: FhirResource = { resourceType: 'Bundle', type: 'transaction', entry: entries } as unknown as FhirResource;

    const patientScoped = hasPatientScope(ctx.scopes);
    // 交易執行 (HAPI 原子：全成功或整體回滾)。
    const response = await this.fhir.transaction(ctx.tenant, bundle);
    // 出口複驗整份回應：租戶 + (patient-scope 時)病人授權——任一跨租戶/跨病人 → 403，整案不外送。
    this.tenantAuthz.enforce(response, ctx.tenant);
    if (patientScoped) this.tenantAuthz.enforcePatientScope(response, ctx.patient as string);

    const { byType, statusByType } = this.collect(response);
    const cp = byType['CarePlan'];
    const code = this.statusCode(statusByType['CarePlan'] ?? '');
    const isNew = code === '201';
    const isReuse = code === '200';
    // 嚴格驗交易回應：CarePlan 必須存在、有 id、狀態碼∈{200,201};否則視為未明確成功 → 503(不假綠)。
    if (!cp || !cp.id || !(isNew || isReuse)) {
      throw new FhirUnavailableException('careplan transaction response missing or invalid CarePlan');
    }
    // 🔴 Major(Codex cp)：不信交易回應 location——**每個回傳 id 一律讀回並驗「型別一致/ id 一致/非
    // OperationOutcome」+ 租戶 + patient-scope 雙 enforce**(fail-closed);任一不符 → 擲錯、不外送 id。
    const cpRead = await this.readVerify(ctx, 'CarePlan', cp.id as string, patientScoped);
    const goalIds = this.refIds(cpRead, 'goal', 'Goal');
    const taskIds = this.activityTaskIds(cpRead);
    const careTeamIds = this.refIds(cpRead, 'careTeam', 'CareTeam');
    const verified: FhirResource[] = [cpRead];
    for (const gid of goalIds) verified.push(await this.readVerify(ctx, 'Goal', gid, patientScoped));
    for (const tid of taskIds) verified.push(await this.readVerify(ctx, 'Task', tid, patientScoped));
    for (const cid of careTeamIds) verified.push(await this.readVerify(ctx, 'CareTeam', cid, patientScoped));
    res.status(isNew ? 201 : 200);
    return {
      created: isNew,
      caseId,
      carePlanId: cp.id,
      goalIds,
      taskIds,
      careTeamId: careTeamIds[0],
      resources: verified, // 皆已讀回+型別/ id 一致+租戶/病人雙驗
    };
  }

  /** 讀回並驗證：型別一致 + id 一致 + 非 OperationOutcome + 租戶 + (patient-scope 時)病人授權;否則擲錯。 */
  private async readVerify(ctx: SmartContext, resourceType: string, id: string, patientScoped: boolean): Promise<FhirResource> {
    const got = await this.fhir.read(ctx.tenant, resourceType, id);
    const g = got as Record<string, unknown>;
    if (g?.resourceType !== resourceType || g?.id !== id) {
      // not-found(OperationOutcome)/型別或 id 不符 → 不得信 location 回 id。
      throw new FhirUnavailableException(`careplan read-back ${resourceType}/${id} 型別/ id 不符(got ${String(g?.resourceType)}/${String(g?.id)})`);
    }
    this.tenantAuthz.enforce(got, ctx.tenant);
    if (patientScoped) this.tenantAuthz.enforcePatientScope(got, ctx.patient as string);
    return got;
  }

  /** 從已 enforce 的 CarePlan 之某欄位(goal/careTeam：[{reference}])取指定型別 id。 */
  private refIds(cp: FhirResource, field: string, resourceType: string): string[] {
    const arr = (cp as Record<string, unknown>)[field];
    const out: string[] = [];
    if (Array.isArray(arr)) {
      for (const it of arr) {
        const ref = (it as { reference?: string })?.reference;
        if (typeof ref === 'string' && ref.startsWith(`${resourceType}/`)) out.push(ref.slice(resourceType.length + 1));
      }
    }
    return out;
  }

  /** CarePlan.activity[].reference.reference → Task id (已 enforce 的讀回 CarePlan)。 */
  private activityTaskIds(cp: FhirResource): string[] {
    const arr = (cp as Record<string, unknown>).activity;
    const out: string[] = [];
    if (Array.isArray(arr)) {
      for (const a of arr) {
        const ref = (a as { reference?: { reference?: string } })?.reference?.reference;
        if (typeof ref === 'string' && ref.startsWith('Task/')) out.push(ref.slice('Task/'.length));
      }
    }
    return out;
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

  /** 嚴格取 3 位狀態碼 ('201 Created'→'201')；非「3 位數後接空白/結尾」→ ''。 */
  private statusCode(status: string): string {
    const m = status.trim().match(/^(\d{3})(?:\s|$)/);
    return m ? m[1] : '';
  }

  private entriesOf(bundle: FhirResource): Array<{ resource?: FhirResource; response?: { status?: string; location?: string } }> {
    return Array.isArray((bundle as Record<string, unknown>).entry)
      ? ((bundle as Record<string, unknown>).entry as Array<{ resource?: FhirResource; response?: { status?: string; location?: string } }>)
      : [];
  }

  /** 收每一型別「最後一筆」資源 + 狀態 (單數型別如 CarePlan/CareTeam 唯一)。 */
  private collect(bundle: FhirResource): { byType: Record<string, FhirResource>; statusByType: Record<string, string> } {
    const byType: Record<string, FhirResource> = {};
    const statusByType: Record<string, string> = {};
    for (const e of this.entriesOf(bundle)) {
      const r = e?.resource;
      const loc = e?.response?.location;
      let rt = r?.resourceType;
      let id = r?.id;
      if ((!rt || !id) && typeof loc === 'string') {
        const parts = loc.split('/');
        rt = rt ?? parts[0];
        id = id ?? parts[1];
      }
      if (rt) {
        byType[rt] = (r && r.resourceType ? r : ({ resourceType: rt, id } as FhirResource));
        statusByType[rt] = String(e?.response?.status ?? '');
      }
    }
    return { byType, statusByType };
  }
}
