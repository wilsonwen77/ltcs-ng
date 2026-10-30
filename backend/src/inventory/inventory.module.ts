import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { InventoryController } from './inventory.controller';

@Module({
  imports: [FhirModule],
  controllers: [InventoryController],
})
export class InventoryModule {}
