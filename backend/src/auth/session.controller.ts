import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { SmartTokenService } from './smart-token.service';
import { SmartContext } from './smart-context';
import { isOriginAllowed } from './csrf';
import { readSessionCookie } from './cookie';

/**
 * BFF session 端點 (httpOnly cookie 模式)。
 *
 * 目的：登入後的 SMART token 改由 backend 以 httpOnly+Secure+SameSite cookie 下發，
 * 前端 JS 不再持有/讀取 token → 消除「token 放 sessionStorage、XSS 可竊」的風險
 * (對應 Lane-F Gate11 殘留)。
 *
 * 流程：前端把 IdP 核發的 SMART token POST 到這裡一次 → BFF 驗證 → 設 httpOnly cookie →
 *       前端丟棄 token；之後所有請求靠瀏覽器自動帶的 cookie (guard 讀 cookie)。
 *
 * 本端點「不」掛 SmartAuthGuard：它是建立 session 的入口，自行驗證帶入的 token。
 * 回應「不含」token (只回最小脈絡)，避免 token 再次落到前端可讀之處。
 */
@Controller('auth')
export class SessionController {
  constructor(
    private readonly tokens: SmartTokenService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * 復水 session：reload 後前端讀不到 httpOnly cookie，靠此端點查登入態與脈絡。
   * 有效 cookie/Bearer → 200 {authenticated:true, tenant, patient, scope, expiresAt, displayRole}；
   * 無/失效 → 401 {authenticated:false}。回應「不含」token。
   * displayRole 僅供 UI 顯示用、由 scope level 粗推導，後端授權「永不」採信它 (role=UI-only)。
   * GET 非狀態變更 → 不套 CSRF 閘門。
   */
  @Get('session')
  @Header('Cache-Control', 'no-store') // 個資脈絡不得快取 (Codex Minor)
  getSession(@Req() req: Request) {
    const raw =
      readSessionCookie(req.header('cookie'), this.config.session.cookieName) ??
      this.extractBearer(req.header('authorization'));
    let ctx: SmartContext;
    try {
      ctx = this.tokens.verify(raw);
    } catch {
      // 任何驗證失敗(含缺 token) → 未登入，回 401(非 403)讓前端區分「未登入」vs「被拒」。
      throw new UnauthorizedException({ authenticated: false });
    }
    return {
      authenticated: true,
      tenant: ctx.tenant,
      patient: ctx.patient,
      scope: ctx.rawScopeString,
      expiresAt: ctx.expiresAt,
      displayRole: this.deriveDisplayRole(ctx), // UI-only
    };
  }

  /** 建立 session：驗證 token → 設 httpOnly cookie；回傳最小脈絡 (無 token)。 */
  @Post('session')
  createSession(
    @Req() req: Request,
    @Body() body: { token?: string } | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    // 🔴 M1(Codex 複審)：建立 session 須同源，否則跨站表單可做「登入 CSRF／覆寫 session」。
    this.assertSameOrigin(req);
    // token 來源：Authorization: Bearer 或 body.token (前端只在此一次性遞交)。
    // body.token 僅接受字串 (Minor-1：非字串不得流入 verify)。
    const bodyToken = typeof body?.token === 'string' ? body.token : undefined;
    const raw = this.extractBearer(req.header('authorization')) ?? bodyToken;
    const ctx = this.tokens.verify(raw); // 失敗 → 403，且不會設 cookie

    const maxAgeMs = Math.max(0, ctx.expiresAt - Math.floor(Date.now() / 1000)) * 1000;
    res.cookie(this.config.session.cookieName, raw as string, {
      httpOnly: true, // JS 讀不到 → XSS 無法竊取
      secure: this.config.session.secure, // 限 HTTPS (測試可關)
      sameSite: this.config.session.sameSite, // strict → CSRF 主防線
      path: '/',
      maxAge: maxAgeMs, // 對齊 token 壽命
    });

    // 回最小脈絡，絕不回 token。
    return {
      authenticated: true,
      tenant: ctx.tenant,
      patient: ctx.patient,
      scope: ctx.rawScopeString,
      expiresAt: ctx.expiresAt,
    };
  }

  /** 登出：清除 session cookie (屬性需與設定時一致才清得掉)。 */
  @Post('logout')
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.assertSameOrigin(req); // M1：logout 也需同源，防登出 CSRF
    res.clearCookie(this.config.session.cookieName, {
      httpOnly: true,
      secure: this.config.session.secure,
      sameSite: this.config.session.sameSite,
      path: '/',
    });
    return { authenticated: false };
  }

  private extractBearer(header?: string): string | undefined {
    if (!header) return undefined;
    const [scheme, value] = header.split(/\s+/, 2);
    if (!scheme || scheme.toLowerCase() !== 'bearer') return undefined;
    return value;
  }

  /**
   * 由 scope level 粗推導 UI 顯示角色 (非授權！後端判權只認 scope/tenant/patient)。
   * patient-level → 'patient'；system → 'system'；其餘有資源 scope → 'staff'；皆無 → 'unknown'。
   */
  private deriveDisplayRole(ctx: SmartContext): string {
    if (ctx.scopes.some((s) => s.level === 'patient')) return 'patient';
    if (ctx.scopes.some((s) => s.level === 'system')) return 'system';
    if (ctx.scopes.length > 0) return 'staff';
    return 'unknown';
  }

  /** session 端點同源閘門：Origin/Referer 須在 CORS 白名單，否則 403 CSRF。 */
  private assertSameOrigin(req: Request): void {
    if (!isOriginAllowed(req.header('origin'), req.header('referer'), this.config.cors.allowedOrigins)) {
      throw new AuthzForbiddenException(
        AuthzCode.CSRF_ORIGIN_REJECTED,
        `session endpoint requires allowed Origin; got ${req.header('origin') ?? req.header('referer') ?? 'none'}`,
      );
    }
  }
}
