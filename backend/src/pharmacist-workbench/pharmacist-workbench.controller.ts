import { BadRequestException, Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { previewPharmacistCsv } from './pharmacist-csv.contract';
import { MedicationMasterService } from '../medication/medication-master.service';
import { registerPharmacistIntake } from './pharmacist-intake.contract';
import { validatePharmacistOcrStatus } from './pharmacist-ocr-status.contract';
import { PharmacistOcrRegistryService } from './pharmacist-ocr-registry.service';

@Controller('pharmacy-workbench')
@UseGuards(SmartAuthGuard)
export class PharmacistWorkbenchController {
  constructor(private readonly medication: MedicationMasterService, private readonly ocrRegistry: PharmacistOcrRegistryService) {}

  @Post('csv/preview')
  preview(@Req() req: Request, @Body() body: { csv?: unknown }) {
    const ctx = (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
    const canRead = scopesAllow(ctx.scopes, 'MedicationRequest', 'r') || scopesAllow(ctx.scopes, 'MedicationStatement', 'r');
    if (!canRead || hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'pharmacy CSV preview requires institution medication read scope');
    }
    const lookup = this.medication.isReady()
      ? (code: string) => this.medication.getByCode(code) !== undefined
      : undefined;
    return previewPharmacistCsv(body?.csv, lookup);
  }

  @Post('intake/register')
  registerIntake(@Req() req: Request, @Body() body: unknown) {
    const ctx = (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
    const canRead = scopesAllow(ctx.scopes, 'MedicationRequest', 'r') || scopesAllow(ctx.scopes, 'MedicationStatement', 'r');
    if (!canRead || hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'pharmacy intake requires institution medication read scope');
    }
    return registerPharmacistIntake(body);
  }

  @Post('intake/ocr-status')
  receiveOcrStatus(@Req() req: Request, @Body() body: unknown) {
    const ctx = (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
    const canRead = scopesAllow(ctx.scopes, 'MedicationRequest', 'r') || scopesAllow(ctx.scopes, 'MedicationStatement', 'r');
    if (!canRead || hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'pharmacy OCR status requires institution medication read scope');
    }
    const receipt = validatePharmacistOcrStatus(body);
    return this.ocrRegistry.upsert(ctx.tenant, receipt);
  }

  @Get('intake/ocr-status')
  getOcrStatus(@Req() req: Request, @Query('jobId') jobId: string | undefined) {
    const ctx = (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
    const canRead = scopesAllow(ctx.scopes, 'MedicationRequest', 'r') || scopesAllow(ctx.scopes, 'MedicationStatement', 'r');
    if (!canRead || hasPatientScope(ctx.scopes)) throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'pharmacy OCR status requires institution medication read scope');
    if (!jobId || !/^[A-Za-z0-9._-]{1,128}$/.test(jobId)) throw new BadRequestException('jobId is invalid');
    const row = this.ocrRegistry.get(ctx.tenant, jobId);
    return row ? { ...row, fhirWrite: 'blocked-until-pharmacist-confirmation' as const } : { jobId, state: 'unknown', found: false, fhirWrite: 'blocked-until-pharmacist-confirmation' as const };
  }
}
