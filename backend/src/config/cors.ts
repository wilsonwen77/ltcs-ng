import { AppConfig } from './configuration';

export interface CorsOptions {
  origin: string[];
  credentials: boolean;
  methods: string[];
}

/**
 * 由設定組出 CORS 選項 (抽成純函式以便測試；main.ts 的 bootstrap() 有副作用不可於測試 import)。
 * 搭配 httpOnly cookie 憑證：只允許白名單來源、不反射任意 Origin (避免 CSRF/憑證洩漏)。
 */
export function buildCorsOptions(config: AppConfig): CorsOptions {
  return {
    origin: config.cors.allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  };
}
