import { Controller, Get } from '@nestjs/common';

/** 健康檢查 (無需授權)。 */
@Controller('health')
export class HealthController {
  @Get()
  health() {
    return { status: 'ok', service: 'ltcs-ng-backend-bff', ts: new Date().toISOString() };
  }
}
