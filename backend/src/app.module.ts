import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { TenantModule } from './tenant/tenant.module';
import { DeidModule } from './deid/deid.module';
import { FhirModule } from './fhir/fhir.module';
import { ClaimsModule } from './claims/claims.module';
import { FlagsModule } from './flags/flags.module';
import { IntakeModule } from './intake/intake.module';
import { CarePlanModule } from './careplan/careplan.module';
import { HealthController } from './health.controller';
import { MedicationModule } from './medication/medication.module';
import { MedicationStatementModule } from './medication-statement/medication-statement.module';
import { MedicationRequestModule } from './medication-request/medication-request.module';
import { PersonnelModule } from './personnel/personnel.module';
import { ServiceRecordModule } from './service-record/service-record.module';
import { MedicationAdministrationModule } from './medication-administration/medication-administration.module';
import { OrganizationModule } from './organization/organization.module';
import { PractitionerRoleModule } from './practitioner-role/practitioner-role.module';
import { VitalSignsModule } from './vital-signs/vital-signs.module';
import { HandoverModule } from './handover/handover.module';
import { HandoverTaskModule } from './handover-task/handover-task.module';
import { NutritionOrderModule } from './nutrition-order/nutrition-order.module';
import { AllergyModule } from './allergy/allergy.module';
import { ConditionModule } from './condition/condition.module';
import { ImmunizationModule } from './immunization/immunization.module';
import { WoundModule } from './wound/wound.module';
import { FallModule } from './fall/fall.module';
import { ChargeItemModule } from './charge-item/charge-item.module';
import { RestraintModule } from './restraint/restraint.module';
import { PainModule } from './pain/pain.module';
import { DeviceModule } from './device/device.module';
import { LocationModule } from './location/location.module';
import { RepositionModule } from './reposition/reposition.module';
import { EliminationModule } from './elimination/elimination.module';
import { FluidIntakeModule } from './fluid-intake/fluid-intake.module';
import { HygieneModule } from './hygiene/hygiene.module';
import { GlucoseModule } from './glucose/glucose.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { BedAssignmentModule } from './bed-assignment/bed-assignment.module';
import { InventoryModule } from './inventory/inventory.module';
import { MenuModule } from './menu/menu.module';
import { AppointmentModule } from './appointment/appointment.module';
import { AppointmentStatsModule } from './appointment-stats/appointment-stats.module';
import { TransportModule } from './transport/transport.module';
import { FallStatsModule } from './fall-stats/fall-stats';
import { WoundStatsModule } from './wound-stats/wound-stats';
import { ServiceStatsModule } from './service-stats/service-stats';
import { CaregiverSupportModule } from './caregiver-support/caregiver-support.module';
import { AssessmentSelfEvaluationModule } from './assessment-self-evaluation/assessment-self-evaluation.module';
import { AssistiveDeviceRegistrationModule } from './assistive-device-registration/assistive-device-registration.module';
import { PharmacistWorkbenchModule } from './pharmacist-workbench/pharmacist-workbench.module';
import { RespiteModule } from './respite/respite.module';
import { ChargeReferenceModule } from './charge-reference/charge-reference.module';
import { EstimateModule } from './estimate/estimate.module';
import { IncidentModule } from './incident/incident.module';
import { ActivityModule } from './activity/activity.module';
import { ComplaintModule } from './complaint/complaint.module';
import { ReportModule } from './report/report.module';
import { PhraseModule } from './phrase/phrase.module';
import { AnnouncementModule } from './announcement/announcement.module';
import { EStampModule } from './estamp/estamp.module';
import { ClassSpaceModule } from './classspace/classspace.module';

/**
 * LTCS-NG 業務 BFF 根模組。
 * AuthModule (SMART v2) + TenantModule (C-01 逐物件授權) + DeidModule (M3 去識別) 為全域，
 * FhirModule 示範代理。
 */
@Module({
  imports: [AuthModule, TenantModule, DeidModule, FhirModule, ClaimsModule, FlagsModule, IntakeModule, CarePlanModule, MedicationModule, MedicationStatementModule, MedicationRequestModule, PersonnelModule, ServiceRecordModule, MedicationAdministrationModule, OrganizationModule, PractitionerRoleModule, VitalSignsModule, HandoverModule, HandoverTaskModule, NutritionOrderModule, AllergyModule, ConditionModule, ImmunizationModule, WoundModule, FallModule, ChargeItemModule, RestraintModule, PainModule, DeviceModule, LocationModule, RepositionModule, EliminationModule, FluidIntakeModule, HygieneModule, GlucoseModule, DashboardModule, BedAssignmentModule, InventoryModule, MenuModule, AppointmentModule, AppointmentStatsModule, TransportModule, FallStatsModule, WoundStatsModule, ServiceStatsModule, CaregiverSupportModule, AssessmentSelfEvaluationModule, AssistiveDeviceRegistrationModule, PharmacistWorkbenchModule, RespiteModule, ChargeReferenceModule, EstimateModule, IncidentModule, ActivityModule, ComplaintModule, ReportModule, PhraseModule, AnnouncementModule, EStampModule, ClassSpaceModule],
  controllers: [HealthController],
})
export class AppModule {}
