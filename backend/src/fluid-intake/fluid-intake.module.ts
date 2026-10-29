import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { FluidIntakeController } from './fluid-intake.controller';

@Module({
  imports: [FhirModule],
  controllers: [FluidIntakeController],
})
export class FluidIntakeModule {}
