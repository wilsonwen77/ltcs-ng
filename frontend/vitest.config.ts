// Gate#11 前端 fail-closed / 姓名遮罩 端到端驗證用設定。
// 與 vite.config.ts 分離，避免污染正式 build；環境用 jsdom 以取得 window / storage。
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/__tests__/**/*.test.ts', 'src/__tests__/**/*.test.tsx'],
    // 全域初始化 i18n 單例，讓 render t() 元件的測試有來源語系可用。
    setupFiles: ['./src/test-setup.ts'],
    // 每個測試重置模組，讓 config.ts 以當輪 stub 的 import.meta.env 重新求值。
    restoreMocks: true,
    clearMocks: true,
  },
});
