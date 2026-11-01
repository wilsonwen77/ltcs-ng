import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { previewPharmacistCsv } from './pharmacist-csv.contract';

@Controller('pharmacy-workbench')
@UseGuards(SmartAuthGuard)
export class PharmacistWorkbenchController {
  @Post('csv/preview')
  preview(@Req() req: Request, @Body() body: { csv?: unknown }) {
    const ctx = (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
    const canRead = scopesAllow(ctx.scopes, 'MedicationRequest', 'r') || scopesAllow(ctx.scopes, 'MedicationStatement', 'r');
    if (!canRead || hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'pharmacy CSV preview requires institution medication read scope');
    }
    return previewPharmacistCsv(body?.csv);
  }
}
