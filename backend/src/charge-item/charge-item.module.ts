import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { ChargeItemController } from './charge-item.controller';

@Module({
  imports: [FhirModule],
  controllers: [ChargeItemController],
})
export class ChargeItemModule {}
