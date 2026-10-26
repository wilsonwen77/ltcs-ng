import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Request } from 'express';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { SmartTokenService } from './smart-token.service';
import { SMART_CONTEXT_KEY } from './smart-context';
import { readSessionCookie } from './cookie';
import { isOriginAllowed } from './csrf';

/** 會改變狀態的 HTTP 方法 (需 CSRF 防護)。 */
const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * SMART 授權守門 (server 端、fail-closed)。
 * 1. 取 token：優先 BFF httpOnly session cookie，退回 Authorization: Bearer <jwt>
 *    (cookie = 瀏覽器前端，前端不碰 token；Bearer = 機器/服務客戶端與既有 API 相容)。
 * 2. cookie 認證 + 寫入方法 → Origin/Referer 閘門 (CSRF 伺服器端防線，瀏覽器自動帶 Origin，
 *    不需前端配合)。Bearer(服務客戶端) 無瀏覽器環境、無 ambient cookie → 不受 CSRF 威脅，略過。
 * 3. SmartTokenService.verify() 驗章 + claims；SmartContext 掛到 request。
 * 驗證失敗一律 403；本 guard 不吞例外。
 */
@Injectable()
export class SmartAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: SmartTokenService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const fromCookie = readSessionCookie(req.header('cookie'), this.config.session.cookieName);
    const raw = fromCookie ?? this.extractBearer(req.header('authorization'));

    // CSRF 閘門：僅對「cookie 認證 + 寫入方法」強制 (ambient credential 才有 CSRF 風險)。
    if (fromCookie && STATE_CHANGING.has(req.method.toUpperCase())) {
      this.assertSameOrigin(req);
    }

    const ctx = this.tokens.verify(raw); // 失敗 → AuthzForbiddenException (403)
    (req as unknown as Record<string, unknown>)[SMART_CONTEXT_KEY] = ctx;
    return true;
  }

  /** 要求 Origin(或退回 Referer) 的來源在 CORS 白名單內；否則判為 CSRF、fail-closed 403。 */
  private assertSameOrigin(req: Request): void {
    if (!isOriginAllowed(req.header('origin'), req.header('referer'), this.config.cors.allowedOrigins)) {
      throw new AuthzForbiddenException(
        AuthzCode.CSRF_ORIGIN_REJECTED,
        `cookie-auth write requires allowed Origin; got ${req.header('origin') ?? req.header('referer') ?? 'none'}`,
      );
    }
  }

  private extractBearer(header?: string): string | undefined {
    if (!header) return undefined;
    const [scheme, value] = header.split(/\s+/, 2);
    if (!scheme || scheme.toLowerCase() !== 'bearer') return undefined;
    return value;
  }
}
