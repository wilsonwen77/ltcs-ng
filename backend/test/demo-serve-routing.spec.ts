// task-linked：DEMO serve 模式 SPA fallback 路由判斷（PUBLIC-DEMO-DEPLOY ②）。
// 保障同源部署時「/api 永遠交給 Nest、不被 SPA fallback 吞掉」，前端路由才回 index.html。
import { isSpaFallbackPath, NON_API_PATH } from '../demo/serve-routing';

describe('demo serve-routing: SPA fallback 判斷', () => {
  // allow：前端路由 → 回 index.html
  it.each(['/', '/cases', '/charge-estimate', '/login', '/cases/123/careplan', '/apixyz'])(
    'allow（前端路由）%s → SPA fallback',
    (p) => {
      expect(isSpaFallbackPath(p)).toBe(true);
    },
  );

  // deny：API 路徑 → 不可被 fallback 吞，交給 Nest（/api 前綴）
  it.each(['/api', '/api/health', '/api/auth/session', '/api/charge-codes', '/api/schedule'])(
    'deny（API 路徑）%s → 不走 SPA fallback',
    (p) => {
      expect(isSpaFallbackPath(p)).toBe(false);
    },
  );

  // dependency：regex 與輔助函式一致（同一來源，避免二處漂移）
  it('dependency：NON_API_PATH 與 isSpaFallbackPath 行為一致', () => {
    for (const p of ['/', '/api', '/api/health', '/cases', '/apixyz']) {
      expect(NON_API_PATH.test(p)).toBe(isSpaFallbackPath(p));
    }
  });
});
