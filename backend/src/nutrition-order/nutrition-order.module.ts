import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { NutritionOrderController } from './nutrition-order.controller';

@Module({
  imports: [FhirModule],
  controllers: [NutritionOrderController],
})
export class NutritionOrderModule {}
