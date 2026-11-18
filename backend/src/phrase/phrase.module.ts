import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { PhraseController } from './phrase.controller';

/**
 * 片語庫模組（Basic/LtcsPhrase）。import FhirModule 取 FHIR_CLIENT／WritePipeline／TenantAuthz；
 * 租戶／授權／設定由全域模組提供（AppModule 最後統一接線 /phrases 入口）。
 */
@Module({
  imports: [FhirModule],
  controllers: [PhraseController],
})
export class PhraseModule {}
