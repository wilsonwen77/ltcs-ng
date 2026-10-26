import { INestApplication } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from './config/configuration';
import { buildCorsOptions } from './config/cors';

/**
 * 正式啟動與測試「共用」的『完整』全域裝配 (單一真相)。
 * main.ts、bootstrap 冒煙測試、CORS 接線測試都呼叫同一個 configureApp，
 * 因此測試驗到的行為 = 正式啟動行為；任何日後新增的全域設定(pipe/middleware)都必須放這裡，
 * 才不會發生「測試複刻 main 卻未涵蓋 main 實際設定」的接線假綠 (Codex 複審)。
 *
 * config 預設由 app 容器取 (= main.ts 行為)；測試可傳入覆寫值以驗不同設定(如 CORS 白名單)。
 */
export function configureApp(app: INestApplication, config?: AppConfig): void {
  const cfg = config ?? app.get<AppConfig>(APP_CONFIG);
  // 🔴 搭配 httpOnly cookie 憑證：白名單化、不反射任意來源 (CSRF/憑證洩漏防護)。
  app.enableCors(buildCorsOptions(cfg));
  // 註：本服務無 class-validator DTO，刻意不掛 global ValidationPipe
  // (未裝 class-validator 時該 pipe 建構即 process.exit 使啟動崩潰)。日後若需 DTO 驗證，
  // 於此處一併補 class-validator + class-transformer + ValidationPipe，冒煙測試即能涵蓋。
}
