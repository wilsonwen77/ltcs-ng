import { BadRequestException, Body, Controller, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import {
  ChargeEstimate,
  ChargeEstimateInput,
  ESTIMATE_HOUSEHOLD_TYPES,
  EstimateHouseholdType,
  estimateCharge,
} from '../charge-item/charge-estimate';

/**
 * 月帳單唯讀試算端點（第1包 照顧及專業）。路由 /billing/estimate。
 *
 * 🔴🔴 僅試算顯示：不對外送件、不申報、不寫任何申報檔、不落地任何資料（純計算回傳）。
 *   回應明標「試算（官方值待終覆核）、非正式申報」。SMART 唯讀 scope（ChargeItem.r）。
 *   正式申報需官方支付審核 API＋供應者資格＝紅線，待 Wilson，本端點一律不做。
 */
@Controller('billing')
@UseGuards(SmartAuthGuard)
export class EstimateController {
  /** POST /billing/estimate（唯讀試算；用 POST 僅為承載服務清單 body，無任何寫入副作用）。 */
  @Post('estimate')
  estimate(@Req() req: Request, @Body() body: unknown, @Res({ passthrough: true }) res: Response): ChargeEstimate {
    const ctx = this.ctx(req);
    this.requireRead(ctx, 'ChargeItem');
    const input = this.validate(body);
    res.status(200);
    return estimateCharge(input);
  }

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private requireRead(ctx: SmartContext, resourceType: string): void {
    if (!scopesAllow(ctx.scopes, resourceType, 'r')) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${resourceType}.r`);
    }
  }

  /** 輸入硬擋（fail-closed）：CMS 2-8、戶別白名單、服務清單正整數次數。 */
  private validate(body: unknown): ChargeEstimateInput {
    const b = (body ?? {}) as Record<string, unknown>;
    const cmsLevel = b.cmsLevel;
    if (typeof cmsLevel !== 'number' || !Number.isInteger(cmsLevel) || cmsLevel < 2 || cmsLevel > 8) {
      throw new BadRequestException('invalid cmsLevel (需 2-8 整數；第1級未失能不給付)');
    }
    const householdType = b.householdType;
    if (typeof householdType !== 'string' || !(ESTIMATE_HOUSEHOLD_TYPES as readonly string[]).includes(householdType)) {
      throw new BadRequestException('invalid householdType (general|middle-low|low)');
    }
    if (b.foreignCaregiver !== undefined && typeof b.foreignCaregiver !== 'boolean') {
      throw new BadRequestException('invalid foreignCaregiver (需 boolean)');
    }
    if (b.remoteIsland !== undefined && typeof b.remoteIsland !== 'boolean') {
      throw new BadRequestException('invalid remoteIsland (需 boolean)');
    }
    if (!Array.isArray(b.items) || b.items.length === 0) {
      throw new BadRequestException('items must be a non-empty array');
    }
    const items = b.items.map((raw) => {
      const l = (raw ?? {}) as Record<string, unknown>;
      if (typeof l.code !== 'string' || !/^[A-Za-z0-9]{1,16}$/.test(l.code)) {
        throw new BadRequestException('invalid item code (英數 1-16)');
      }
      if (typeof l.quantity !== 'number' || !Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 9999) {
        throw new BadRequestException('invalid item quantity (正整數 1-9999)');
      }
      return { code: l.code, quantity: l.quantity };
    });
    return {
      cmsLevel,
      householdType: householdType as EstimateHouseholdType,
      foreignCaregiver: b.foreignCaregiver as boolean | undefined,
      remoteIsland: b.remoteIsland as boolean | undefined,
      items,
    };
  }
}
