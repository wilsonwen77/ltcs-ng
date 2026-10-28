import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { OrganizationController } from './organization.controller';

@Module({
  imports: [FhirModule],
  controllers: [OrganizationController],
})
export class OrganizationModule {}
