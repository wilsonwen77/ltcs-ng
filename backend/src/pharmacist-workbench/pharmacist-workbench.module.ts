import { Module } from '@nestjs/common';
import { PharmacistWorkbenchController } from './pharmacist-workbench.controller';
import { MedicationModule } from '../medication/medication.module';
import { PharmacistOcrRegistryService } from './pharmacist-ocr-registry.service';

@Module({ imports: [MedicationModule], controllers: [PharmacistWorkbenchController], providers: [PharmacistOcrRegistryService], exports: [PharmacistOcrRegistryService] })
export class PharmacistWorkbenchModule {}
