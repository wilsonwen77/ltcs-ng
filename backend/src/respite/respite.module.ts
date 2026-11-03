import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { RespiteController } from './respite.controller';

@Module({
  imports: [FhirModule],
  controllers: [RespiteController],
})
export class RespiteModule {}
