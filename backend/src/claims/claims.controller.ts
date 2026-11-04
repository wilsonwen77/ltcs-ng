import { Body, Controller, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { scopesAllow, hasPatientScope } from '../auth/scope';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';

/** 申報冪等鍵所用的 FHIR business identifier system。 */
export const CLAIM_IDEMPOTENCY_SYSTEM = 'https://ltcs-ng.tw/fhir/claim-idempotency';

/**
 * 🔴 固定台帳 FHIR 型別 (Codex Major)：申報台帳一律投影為此型別，不由 caller 指定。
 * 杜絕：(a) resourceType 被拼進 URL 的路徑/查詢注入面；(b) 同鍵換 resourceType 落兩筆 (去重即 per-tenant+key)。
 */
export const LEDGER_RESOURCE_TYPE = 'Communication';

interface SubmitClaimBody {
  idempotencyKey?: string;
  /** 要投影成 FHIR 台帳的資源 (含 resourceType)；idempotencyKey 會被蓋為 business identifier。 */
  resource?: FhirResource;
}

/**
 * 申報台帳投影 + 下游 idempotencyKey 原子去重 (end-to-end exactly-once 最後一哩)。
 *
 * Lane-R 的 outbox 以 at-least-once 送達；本端點為「下游申報端點」，以 idempotencyKey 作 FHIR
 * business identifier，透過 FHIR 條件式建立 (If-None-Exist) 由 HAPI「原子」去重：
 * 同一 idempotencyKey 重放 → 只落地一筆台帳 (created:false)，達到 exactly-once 效果。
 * 去重以 tenant partition + identifier 為界 (各租戶獨立)。
 */
@Controller('claims')
@UseGuards(SmartAuthGuard)
export class ClaimsController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async submit(
    @Req() req: Request,
    @Body() body: SubmitClaimBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    const idempotencyKey = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
    if (idempotencyKey === '') {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'claim requires non-empty idempotencyKey');
    }
    // 🔴 安全：idempotencyKey 會進入 If-None-Exist 查詢字串；限定安全字元集，
    // 杜絕以 & / | 注入搜尋參數 (竄改 _security 等) 的風險。只允許 UUID/hash 類字元。
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(idempotencyKey)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'idempotencyKey has invalid characters');
    }
    const input = body?.resource;
    if (!input || typeof input !== 'object') {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'claim requires a FHIR resource body');
    }
    // 固定台帳型別 (覆寫 caller 任何 resourceType)：消 URL 注入與跨型別重複。
    const resource: FhirResource = { ...input, resourceType: LEDGER_RESOURCE_TYPE };
    // 申報屬寫入 → 需台帳型別的 create scope。
    if (!scopesAllow(ctx.scopes, LEDGER_RESOURCE_TYPE, 'c')) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${LEDGER_RESOURCE_TYPE}.c`);
    }

    // 以 idempotencyKey 蓋為 business identifier (移除同 system 既有，確保唯一去重鍵)。
    const existing = Array.isArray(resource.identifier)
      ? (resource.identifier as Array<{ system?: string }>).filter((i) => i?.system !== CLAIM_IDEMPOTENCY_SYSTEM)
      : [];
    (resource as { identifier?: unknown }).identifier = [
      ...existing,
      { system: CLAIM_IDEMPOTENCY_SYSTEM, value: idempotencyKey },
    ];

    // 共用寫入管線：去識別 + 蓋租戶 + patient-scope。
    const prepared = this.writePipeline.prepare(ctx, resource);

    // 原子去重建立：If-None-Exist 命中既有則不重複落地。
    // 🔴 併入租戶 _security 約束：去重必須 per-tenant——實測 HAPI 的 If-None-Exist 條件搜尋
    //    會「跨 partition 命中」(非依 partition 隔離)，若只用 identifier 會讓 B 命中 A 的台帳。
    //    加上本租戶 _security tag 後，比對僅限本租戶資源 (各租戶各自一筆)。
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    // 編碼 code 值：idempotencyKey 可含 ':' 等字元，在 If-None-Exist 原始查詢中須編碼，否則被 HAPI 當搜尋修飾子→400。
    const ifNoneExist = `identifier=${CLAIM_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      LEDGER_RESOURCE_TYPE,
      prepared,
      ifNoneExist,
    );

    // 統一出口授權 (比照 FhirController)：先租戶逐物件 (既有/新建皆須屬本租戶)，
    // 🔴 C-01 補洞：patient-scope token 再綁 launch patient。去重命中 (created:false) 時
    // 回傳的是「既有台帳」——該台帳可能綁同租戶『他病人』(由他人以同鍵先建)，若只查租戶，
    // patient-scope token 便可經同鍵重放取回他病人台帳 (跨病人 IDOR)。故出口須再 enforcePatientScope。
    this.tenantAuthz.enforce(landed, ctx.tenant);
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) {
        throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      }
      this.tenantAuthz.enforcePatientScope(landed, ctx.patient);
    }

    res.status(created ? 201 : 200); // 201 新建 / 200 去重命中既有
    return { idempotencyKey, created, resource: landed };
  }

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }
}
