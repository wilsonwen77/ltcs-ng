import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { bffProxy } from './vite.proxy';

// PoC 前端：預設本機 5173；/api 代理到 BFF(預設 3000)。
// 後端未起也能跑（API 層有 mock fallback），代理只在後端存在時生效。
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        ...bffProxy(),
      },
    },
  },
});
