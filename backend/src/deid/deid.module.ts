import { Global, Module } from '@nestjs/common';
import { DeidentificationService } from './deidentification.service';
import { FieldCryptoService, loadFieldCryptoConfig } from './field-crypto.service';
import { EncryptTransformService } from './encrypt-transform.service';
import { PiiUnmaskService } from './pii-unmask.service';

/**
 * 全域去識別/加密模組。
 * - DeidentificationService：M3 ingestion 自由文字去識別（既有）。
 * - FieldCryptoService：CR-18 欄位級 AES-256-GCM 加密原語（dev 金鑰 config 來源、正式 KMS 留 seam）。
 * - EncryptTransformService：CR-18 PII 加密/解密/遮罩 transform（write-pipeline ingest 加密用）。
 * - PiiUnmaskService：CR-18 pii-unmask 解密授權模型（讀路徑解密閘用；接線由控制 session 於 fhir controller）。
 *
 * 🔴 fail-closed：FieldCryptoService 啟用（預設）但缺 LTCS_FIELD_KEK → 建構拋、拒啟動。
 *   測試環境由 backend/test/jest.setup.ts 注入測試 KEK。
 */
@Global()
@Module({
  providers: [
    DeidentificationService,
    {
      provide: FieldCryptoService,
      useFactory: () => new FieldCryptoService(loadFieldCryptoConfig()),
    },
    {
      provide: EncryptTransformService,
      useFactory: (crypto: FieldCryptoService) => new EncryptTransformService(crypto),
      inject: [FieldCryptoService],
    },
    // PiiUnmaskService 建構子帶 optional sink（介面，Nest 無法自動解析）→ 以 no-arg factory 提供（記憶體稽核 sink）。
    {
      provide: PiiUnmaskService,
      useFactory: () => new PiiUnmaskService(),
    },
  ],
  exports: [DeidentificationService, FieldCryptoService, EncryptTransformService, PiiUnmaskService],
})
export class DeidModule {}
