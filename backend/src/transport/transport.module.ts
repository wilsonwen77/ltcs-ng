import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { TransportController } from './transport.controller';

@Module({
  imports: [FhirModule],
  controllers: [TransportController],
})
export class TransportModule {}
