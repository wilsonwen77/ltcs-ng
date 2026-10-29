import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { DeviceController } from './device.controller';

@Module({
  imports: [FhirModule],
  controllers: [DeviceController],
})
export class DeviceModule {}
