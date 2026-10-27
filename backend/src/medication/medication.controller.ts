import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { MedicationMasterService } from './medication-master.service';

class MedicationMasterUnavailableException extends ServiceUnavailableException {
  constructor() {
    super({
      statusCode: 503,
      error: 'Service Unavailable',
      code: 'LTCS-MED-503-MASTER-UNAVAILABLE',
      message: 'Medication master is unavailable; refusing mock fallback',
    });
  }
}

@Controller('medication')
@UseGuards(SmartAuthGuard)
export class MedicationController {
  constructor(private readonly medication: MedicationMasterService) {}

  @Get('search')
  search(@Req() req: Request, @Query('q') q: unknown, @Query('limit') limitRaw?: unknown) {
    this.requireScope(req, 's');
    this.requireReady();
    const query = typeof q === 'string' ? q.trim() : '';
    if (!query || query.length > 100) throw new BadRequestException('q must contain 1-100 characters');
    const limit = limitRaw === undefined ? 10 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new BadRequestException('limit must be an integer from 1 to 10');
    return this.medication.search(query, limit);
  }

  @Get(':nhiCode')
  detail(@Req() req: Request, @Param('nhiCode') nhiCode: string) {
    this.requireScope(req, 'r');
    this.requireReady();
    const code = (nhiCode ?? '').trim();
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(code)) throw new BadRequestException('invalid nhiCode');
    const result = this.medication.getByCode(code);
    if (!result) throw new NotFoundException('medication not found or not effective');
    return result;
  }

  private requireReady(): void {
    if (!this.medication.isReady()) throw new MedicationMasterUnavailableException();
  }

  private requireScope(req: Request, operation: 'r' | 's'): void {
    const ctx = (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
    if (!scopesAllow(ctx.scopes, 'Medication', operation)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need Medication.${operation}`);
    }
  }
}
