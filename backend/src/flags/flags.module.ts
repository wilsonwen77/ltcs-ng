import { Module } from '@nestjs/common';
import { FlagsController } from './flags.controller';
import { FhirModule } from '../fhir/fhir.module';

/** 持久 FlagSink 模組：FHIR Flag 投影 + reconcile 完整 per-tenant 快照。共用 FhirModule。 */
@Module({
  imports: [FhirModule],
  controllers: [FlagsController],
})
export class FlagsModule {}
