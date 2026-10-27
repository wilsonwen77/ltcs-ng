import { Module } from '@nestjs/common';
import { MedicationController } from './medication.controller';
import { MedicationMasterService } from './medication-master.service';

@Module({
  controllers: [MedicationController],
  providers: [MedicationMasterService],
  exports: [MedicationMasterService],
})
export class MedicationModule {}
