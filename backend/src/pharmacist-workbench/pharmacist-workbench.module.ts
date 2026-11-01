import { Module } from '@nestjs/common';
import { PharmacistWorkbenchController } from './pharmacist-workbench.controller';

@Module({ controllers: [PharmacistWorkbenchController] })
export class PharmacistWorkbenchModule {}
