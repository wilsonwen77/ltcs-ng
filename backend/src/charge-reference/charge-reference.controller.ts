import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import {
  CHARGE_CODE_PRICES,
  CHARGE_CODE_PRICES_PENDING_REVIEW,
  ChargeCodePrice,
} from '../charge-item/charge-codes-official';
import {
  ASSISTIVE_DEVICE_QUOTA,
  CMS_MONTHLY_QUOTA,
  COPAY_RATIO,
  FOREIGN_CAREGIVER_QUOTA_RATIO,
  OFFICIAL_RATES_EFFECTIVE_FROM,
  PENDING_OFFICIAL,
  RESPITE_ANNUAL_QUOTA,
} from '../charge-item/official-rates';

/**
 * 規範即時查詢 API（唯讀）。供機構端即時查官方費率/碼表參考值（北極星：好用便利）。
 *
 * 🔴🔴 純唯讀查詢/顯示：只回官方「參考值」＋來源註，
 *   不做任何金額計算、不扣額度、不申報、不接受寫入（無 POST/PUT/PATCH/DELETE 路由）。
 *   實際計價由 pricing-engine（注入）負責；逐格核對/L 級異質審＝控制中樞/Wilson。
 * 資料源＝控制中樞鍵入的 official-rates / charge-codes-official（本控制器只讀不改）。
 */
const CHARGE_CODES_SOURCE_NOTE =
  '官方參考值（源 L0070059 附表四 FileId=0000398331；未經 L 級異質審，待逐格視覺核對）';
const OFFICIAL_RATES_SOURCE_NOTE =
  '官方參考值（源 L0070059 附表二/附表五/第10條；未經 L 級異質審，待逐格視覺核對）';

@Controller()
@UseGuards(SmartAuthGuard)
export class ChargeReferenceController {
  /** 查給付碼單價（唯讀）。可選 ?code=BA01（精確、不分大小寫）或 ?prefix=GA（前綴、不分大小寫）過濾。 */
  @Get('charge-codes')
  listChargeCodes(
    @Req() req: Request,
    @Query('code') codeRaw: unknown,
    @Query('prefix') prefixRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): { source: string; effectiveFrom: string; total: number; pendingReview: string[]; entries: ChargeCodePrice[] } {
    const ctx = this.ctx(req);
    this.requireRead(ctx, 'ChargeItem');

    const code = typeof codeRaw === 'string' ? codeRaw.trim().toUpperCase() : '';
    const prefix = typeof prefixRaw === 'string' ? prefixRaw.trim().toUpperCase() : '';
    let entries: ChargeCodePrice[] = CHARGE_CODE_PRICES;
    if (code !== '') {
      entries = entries.filter((c) => c.code.toUpperCase() === code);
    } else if (prefix !== '') {
      entries = entries.filter((c) => c.code.toUpperCase().startsWith(prefix));
    }

    res.status(200);
    return {
      source: CHARGE_CODES_SOURCE_NOTE,
      effectiveFrom: OFFICIAL_RATES_EFFECTIVE_FROM,
      total: entries.length,
      pendingReview: CHARGE_CODE_PRICES_PENDING_REVIEW,
      entries,
    };
  }

  /** 查官方費率/額度表（唯讀）：CMS 月額／喘息年度／輔具額度／部分負擔比率／外籍 30%。 */
  @Get('official-rates')
  officialRates(@Req() req: Request, @Res({ passthrough: true }) res: Response): Record<string, unknown> {
    const ctx = this.ctx(req);
    this.requireRead(ctx, 'ChargeItem');

    res.status(200);
    return {
      source: OFFICIAL_RATES_SOURCE_NOTE,
      effectiveFrom: OFFICIAL_RATES_EFFECTIVE_FROM,
      cmsMonthlyQuota: CMS_MONTHLY_QUOTA,
      respiteAnnualQuota: RESPITE_ANNUAL_QUOTA,
      assistiveDeviceQuota: ASSISTIVE_DEVICE_QUOTA,
      foreignCaregiverQuotaRatio: FOREIGN_CAREGIVER_QUOTA_RATIO,
      copayRatio: COPAY_RATIO,
      pending: PENDING_OFFICIAL,
    };
  }

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private requireRead(ctx: SmartContext, resourceType: string): void {
    if (!scopesAllow(ctx.scopes, resourceType, 'r')) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${resourceType}.r`);
    }
  }
}
