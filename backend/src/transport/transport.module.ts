import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { TransportController } from './transport.controller';
import { VehicleController } from './vehicle.controller';

@Module({
  imports: [FhirModule],
  controllers: [TransportController, VehicleController],
})
export class TransportModule {}
