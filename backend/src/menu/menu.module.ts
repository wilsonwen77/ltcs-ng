import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { MenuController } from './menu.controller';

@Module({
  imports: [FhirModule],
  controllers: [MenuController],
})
export class MenuModule {}
