/**
 * 🔵 DEMO-ONLY FHIR store：延用測試的 FakeFhirStore（記憶體、無需 HAPI），
 * 只覆寫「新資源 id 產生規則」。
 *
 * 為何需要：FakeFhirStore 新建 id 用 `new-N`，但前端 `isOpaquePatientId` 只接受
 * `pat-<英數>` / 純數字 / UUID（真 HAPI 發的是數字 id）。demo 走真後端寫入（開案等）後，
 * 前端會以回應 id 導頁，`new-N` 會被前端判為非法識別碼而擋下。
 * 這裡把新建 id 改為「純數字」（對齊真 HAPI 外形），讓開案→後續個案流程導頁成立。
 *
 * 其餘行為（search/租戶過濾/conditionalCreate/transaction 原子性/urn 參照解析）完全沿用父類。
 * 僅限 demo，不改 src、不改 test/fixtures。
 */
import { FakeFhirStore } from '../test/fixtures';
import type { FhirQuery, IFhirClient } from '../src/fhir/fhir-client.service';
import type { FhirResource } from '../src/tenant/tenant-authz.service';
import { FhirUnavailableException } from '../src/common/authz-error';

export class DemoFhirStore extends FakeFhirStore implements IFhirClient {
  private demoSeq = 50_000; // 起始夠大，避免與 seed 的字母 id 相撞。

  /** 純數字 id（通過前端 isOpaquePatientId 的 `\d{1,64}` 分支、與真 HAPI 外形一致）。 */
  private demoId(): string {
    return String(this.demoSeq++);
  }

  async create(partition: string, resourceType: string, resource: FhirResource): Promise<FhirResource> {
    const seed = (this as unknown as { seed: FhirResource[] }).seed;
    const stored = { ...resource, resourceType, id: resource.id ?? this.demoId() } as FhirResource;
    seed.push(stored);
    return stored;
  }

  /**
   * 覆寫 transaction：沿用父類的原子性/冪等語意，但新建 id 改純數字。
   * （父類方法把 id 硬編為 `new-N`，無法只換 id，故此處重作同語意版本。）
   */
  async transaction(_partition: string, bundle: FhirResource): Promise<FhirResource> {
    const self = this as unknown as {
      seed: FhirResource[];
      transactionResponseOverride?: FhirResource;
      failTransactionOnType?: string;
      transactionLocationOnly: boolean;
      findByIfNoneExist(resourceType: string, ifNoneExist: string): FhirResource | undefined;
      resolveUrnRefs(node: unknown, idMap: Map<string, string>): void;
    };
    if (self.transactionResponseOverride) return self.transactionResponseOverride;

    const entries = Array.isArray((bundle as any).entry) ? ((bundle as any).entry as any[]) : [];
    const idMap = new Map<string, string>();
    type Plan = { fullUrl?: string; resource: FhirResource; reuse?: FhirResource; dupOf?: Plan; id?: string };
    const plan: Plan[] = [];
    const plannedByKey = new Map<string, Plan>();

    // pass 1：全驗 + 冪等解析（任一失敗→整筆不套用）
    for (const e of entries) {
      const r = e?.resource as FhirResource | undefined;
      if (!r || !r.resourceType) {
        throw new FhirUnavailableException('transaction entry missing resource/resourceType');
      }
      if (self.failTransactionOnType && r.resourceType === self.failTransactionOnType) {
        throw new FhirUnavailableException(`simulated transaction failure on ${r.resourceType} (rolled back)`);
      }
      const ine: string | undefined = e?.request?.ifNoneExist;
      const reuse = ine ? self.findByIfNoneExist(r.resourceType, ine) : undefined;
      const p: Plan = { fullUrl: e.fullUrl, resource: r };
      if (reuse) {
        p.reuse = reuse;
      } else if (ine) {
        const key = `${r.resourceType}|${ine}`;
        const prior = plannedByKey.get(key);
        if (prior) p.dupOf = prior;
        else plannedByKey.set(key, p);
      }
      plan.push(p);
    }

    // pass 2：指派純數字 id + 建 urn:uuid→Type/id 映射
    for (const p of plan) {
      if (p.reuse) {
        if (p.fullUrl) idMap.set(p.fullUrl, `${p.reuse.resourceType}/${p.reuse.id}`);
      } else if (p.dupOf) {
        const tid = p.dupOf.id;
        if (p.fullUrl && tid) idMap.set(p.fullUrl, `${p.dupOf.resource.resourceType}/${tid}`);
      } else {
        p.id = this.demoId();
        if (p.fullUrl) idMap.set(p.fullUrl, `${p.resource.resourceType}/${p.id}`);
      }
    }

    // pass 3：解析內部參照 + 一次寫入
    const respEntries = plan.map((p) => {
      if (p.reuse) {
        const resp = { status: '200 OK', location: `${p.reuse.resourceType}/${p.reuse.id}` };
        return self.transactionLocationOnly ? { response: resp } : { response: resp, resource: p.reuse };
      }
      if (p.dupOf) {
        const resp = { status: '200 OK', location: `${p.dupOf.resource.resourceType}/${p.dupOf.id}` };
        return { response: resp };
      }
      const stored = JSON.parse(JSON.stringify(p.resource)) as FhirResource;
      (stored as any).id = p.id;
      self.resolveUrnRefs(stored, idMap);
      self.seed.push(stored);
      const resp = { status: '201 Created', location: `${stored.resourceType}/${p.id}` };
      return self.transactionLocationOnly ? { response: resp } : { response: resp, resource: stored };
    });
    return { resourceType: 'Bundle', type: 'transaction-response', entry: respEntries } as unknown as FhirResource;
  }

  /** conditionalCreate 沿用父類語意，但新建走本類 create（純數字 id）。 */
  async conditionalCreate(
    partition: string,
    resourceType: string,
    resource: FhirResource,
    ifNoneExist: string,
  ): Promise<{ resource: FhirResource; created: boolean }> {
    const self = this as unknown as {
      lastConditionalCreate?: { partition: string; resourceType: string; ifNoneExist: string };
      findByIfNoneExist(resourceType: string, ifNoneExist: string): FhirResource | undefined;
    };
    self.lastConditionalCreate = { partition, resourceType, ifNoneExist };
    const hit = self.findByIfNoneExist(resourceType, ifNoneExist);
    if (hit) return { resource: hit, created: false };
    const created = await this.create(partition, resourceType, resource);
    return { resource: created, created: true };
  }

  // read/search/searchAll/history/exportNdjson/update/delete 皆沿用父類（行為不變）。
}
