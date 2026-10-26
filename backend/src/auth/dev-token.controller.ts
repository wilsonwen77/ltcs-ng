import { Body, Controller, ForbiddenException, Inject, NotFoundException, Post, Req } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { APP_CONFIG, AppConfig } from '../config/configuration';

/**
 * 🔴 M-3 (Codex S4 r2)：以「連線來源 IP 是否 loopback」判定真本機，而非可偽造的 Host header。
 * 遠端可送 `Host: localhost` 偽造 hostname，但無法偽造 TCP 對端為 loopback。
 * 接受 127.0.0.0/8、::1、::ffff:127.x。
 */
export function isLoopbackAddr(ip: string | undefined): boolean {
  if (!ip) return false;
  const a = ip.trim().toLowerCase();
  if (a === '::1') return true;
  const v4 = a.startsWith('::ffff:') ? a.slice(7) : a; // IPv4-mapped IPv6
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v4);
}

/**
 * 🔴 DEV-ONLY：PoC 無真 IdP，提供 dev 鑄造 SMART token 給前端走 POST /auth/session。
 *
 * 嚴格 dev-gated：NODE_ENV==='production' 時一律 404 (視同不存在)，正式環境「絕不」發 token。
 * 本端點等同 IdP 簽發、僅供本機/測試；正式環境由真 SMART/OIDC 核發 token。
 */
interface DevTokenReq {
  tenant?: string;
  scope?: string;
  patient?: string;
  role?: string;
  expiresInSec?: number;
}

@Controller('auth')
export class DevTokenController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Post('dev-token')
  mint(
    @Body() body: DevTokenReq | undefined,
    @Req() req: { ip?: string; socket?: { remoteAddress?: string } },
  ) {
    const env = process.env.NODE_ENV;
    // 🔴 production「硬否決」：即使誤設 DEV_TOKEN_ENABLED=true 也一律 404，flag 不可覆蓋 (Codex Major)。
    if (env === 'production') {
      throw new NotFoundException();
    }
    // fail-closed：非 prod 也預設關閉，只有明確 development/test 或顯式 DEV_TOKEN_ENABLED=true 才開。
    // 正式環境即使「忘了設 NODE_ENV」(unset) 也落在此處 → 404，杜絕 fail-open 鑄造任意身分。
    const enabled = env === 'development' || env === 'test' || process.env.DEV_TOKEN_ENABLED === 'true';
    if (!enabled) {
      throw new NotFoundException();
    }
    // 🔴 M-3：僅限「真本機」可達——以連線來源 IP 為 loopback 判定(不可偽造)，而非 Host header。
    // 遠端(staging/preview/任意)連線其來源 IP 非 loopback → 視同不存在(404)。
    const remoteIp = req?.ip ?? req?.socket?.remoteAddress;
    if (!isLoopbackAddr(remoteIp)) {
      throw new NotFoundException();
    }
    const tenant = typeof body?.tenant === 'string' && body.tenant.trim() !== '' ? body.tenant : 'tenant-A';
    const scope = typeof body?.scope === 'string' && body.scope.trim() !== '' ? body.scope : 'user/*.rs';
    // 🔴 M-3 (Lane-p0 複審)：dev-token「永不」鑄 system/* (跨租戶主金鑰)；即使本機 dev 也拒。
    // system-level 繞過租戶/病人授權，只應由維運以受控流程取得，絕不經 dev 鑄造端點。
    if (/(^|\s)system\//.test(scope)) {
      throw new ForbiddenException('dev-token 不得鑄 system/* scope (跨租戶主金鑰風險)');
    }
    const patient = typeof body?.patient === 'string' ? body.patient : undefined;
    const role = typeof body?.role === 'string' ? body.role : 'dev';
    const now = Math.floor(Date.now() / 1000);

    const payload: Record<string, unknown> = {
      iss: this.config.smart.issuer,
      aud: this.config.smart.audience,
      iat: now,
      exp: now + (typeof body?.expiresInSec === 'number' ? body.expiresInSec : 3600),
      client_id: `dev-${role}`,
      sub: `${role}@${tenant}`,
      fhirUser: `Practitioner/${role}-${tenant}`,
      tenant,
      scope,
      ...(patient ? { patient } : {}),
    };
    const token = jwt.sign(payload, this.config.smart.secret, {
      algorithm: this.config.smart.alg as jwt.Algorithm,
    });
    // 回 token 供前端一次性 POST /auth/session 換 httpOnly cookie；dev 用途、非 prod。
    return { token, tenant, scope, patient, note: 'DEV ONLY — not available in production' };
  }
}
