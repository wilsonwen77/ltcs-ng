import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { PractitionerRoleController } from './practitioner-role.controller';

@Module({
  imports: [FhirModule],
  controllers: [PractitionerRoleController],
})
export class PractitionerRoleModule {}
