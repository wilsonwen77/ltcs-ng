import { Module } from '@nestjs/common';
import { PharmacistWorkbenchController } from './pharmacist-workbench.controller';
import { MedicationModule } from '../medication/medication.module';

@Module({ imports: [MedicationModule], controllers: [PharmacistWorkbenchController] })
export class PharmacistWorkbenchModule {}
