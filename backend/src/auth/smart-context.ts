import { ParsedScope } from './scope';

/** 從 token 解出、經過驗證的請求脈絡；掛到 request 供下游租戶授權使用。 */
export interface SmartContext {
  /** 租戶識別 (C-01 逐物件授權的比對基準)。 */
  tenant: string;
  clientId: string;
  /** patient context (patient/ scope 時必填)。 */
  patient?: string;
  /** fhirUser / sub (稽核用)。 */
  subject?: string;
  scopes: ParsedScope[];
  rawScopeString: string;
  issuer: string;
  /** token 到期 epoch 秒 (exp)；供 BFF session cookie 的 Max-Age 對齊 token 壽命。 */
  expiresAt: number;
}

export const SMART_CONTEXT_KEY = 'smartContext';
