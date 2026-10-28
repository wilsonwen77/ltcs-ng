import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { PersonnelController } from './personnel.controller';

@Module({
  imports: [FhirModule],
  controllers: [PersonnelController],
})
export class PersonnelModule {}
