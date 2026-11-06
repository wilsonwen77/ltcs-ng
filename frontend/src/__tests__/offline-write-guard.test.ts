// T1（SPEC §15 附錄 C-low）：離線寫入守衛 deny 測試。
// allow：GET、線上寫入照常送出；deny：離線寫入直接拒絕(OFFLINE_WRITE_DENIED)且不送出。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installOfflineWriteGuard, OFFLINE_WRITE_DENIED } from '../pwa/offlineWriteGuard';

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
}

afterEach(() => setOnline(true));

function makeTarget() {
  const spy = vi.fn(async () => new Response('{}', { status: 200 }));
  const target = { fetch: spy as unknown as typeof fetch };
  const uninstall = installOfflineWriteGuard(target);
  return { target, spy, uninstall };
}

describe('T1 離線寫入守衛（OFFLINE_WRITE_DENIED）', () => {
  it('離線寫入 /api（POST）→ 拒絕且不送出', async () => {
    setOnline(false);
    const { target, spy, uninstall } = makeTarget();
    await expect(target.fetch('/api/respite', { method: 'POST', body: '{}' })).rejects.toMatchObject({
      code: OFFLINE_WRITE_DENIED,
    });
    expect(spy).not.toHaveBeenCalled(); // 關鍵：真的沒送出
    uninstall();
  });

  it('離線 GET /api → 照常送出（讀取不擋）', async () => {
    setOnline(false);
    const { target, spy, uninstall } = makeTarget();
    await target.fetch('/api/cases');
    expect(spy).toHaveBeenCalledTimes(1);
    uninstall();
  });

  it('線上寫入 /api（POST）→ 照常送出', async () => {
    setOnline(true);
    const { target, spy, uninstall } = makeTarget();
    await target.fetch('/api/respite', { method: 'POST', body: '{}' });
    expect(spy).toHaveBeenCalledTimes(1);
    uninstall();
  });

  it('離線寫入非 API（外部 URL）→ 不擋（守衛僅限 API）', async () => {
    setOnline(false);
    const { target, spy, uninstall } = makeTarget();
    await target.fetch('https://example.com/x', { method: 'POST' });
    expect(spy).toHaveBeenCalledTimes(1);
    uninstall();
  });

  it('重複安裝為 no-op（不重包）', async () => {
    const spy = vi.fn(async () => new Response('{}'));
    const target = { fetch: spy as unknown as typeof fetch };
    const u1 = installOfflineWriteGuard(target);
    const first = target.fetch;
    const u2 = installOfflineWriteGuard(target);
    expect(target.fetch).toBe(first); // 第二次未再包
    u2();
    u1();
  });
});
