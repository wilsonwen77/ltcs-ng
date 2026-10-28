import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { ServiceRecordController } from './service-record.controller';

@Module({
  imports: [FhirModule],
  controllers: [ServiceRecordController],
})
export class ServiceRecordModule {}
