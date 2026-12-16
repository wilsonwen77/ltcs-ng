import { Navigate, Route, Routes } from 'react-router-dom';
import { useEffect } from 'react';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from './state/AppState';
import AppShell from './components/AppShell';
import DemoBanner from './components/DemoBanner';
import LoginPage from './pages/LoginPage';
import HomePage from './pages/HomePage';
import DashboardPage from './pages/DashboardPage';
import PatientListPage from './pages/PatientListPage';
import PatientDetailPage from './pages/PatientDetailPage';
import IntakePage from './pages/IntakePage';
import AssessmentPage from './pages/AssessmentPage';
import CarePlanPage from './pages/CarePlanPage';
import SchedulePage from './pages/SchedulePage';
import HealthReportPage from './pages/HealthReportPage';
import BodyHubPage from './pages/BodyHubPage';
import AssessmentResultsPage from './pages/AssessmentResultsPage';
import CarePlanViewPage from './pages/CarePlanViewPage';
import MedicationPage from './pages/MedicationPage';
import CaseMedicationPage from './pages/CaseMedicationPage';
import PersonnelPage from './pages/PersonnelPage';
import CaseServiceRecordPage from './pages/CaseServiceRecordPage';
import CaseMedicationAdminPage from './pages/CaseMedicationAdminPage';
import OrgRolePage from './pages/OrgRolePage';
import HandoverBoardPage from './pages/HandoverBoardPage';
import SafetyBoardPage from './pages/SafetyBoardPage';
import LocationBoardPage from './pages/LocationBoardPage';
import CaseVitalSignsPage from './pages/CaseVitalSignsPage';
import CaseHandoverPage from './pages/CaseHandoverPage';
import CaseNutritionPage from './pages/CaseNutritionPage';
import CaseAllergyPage from './pages/CaseAllergyPage';
import CaseConditionPage from './pages/CaseConditionPage';
import CaseImmunizationPage from './pages/CaseImmunizationPage';
import CaseWoundPage from './pages/CaseWoundPage';
import CaseFallPage from './pages/CaseFallPage';
import CaseRepositionPage from './pages/CaseRepositionPage';
import CaseEliminationPage from './pages/CaseEliminationPage';
import CaseFluidIntakePage from './pages/CaseFluidIntakePage';
import CaseHygienePage from './pages/CaseHygienePage';
import CaseGlucosePage from './pages/CaseGlucosePage';
import CaseBedAssignmentPage from './pages/CaseBedAssignmentPage';
import InventoryPage from './pages/InventoryPage';
import MenuPage from './pages/MenuPage';
import CaseChargeItemPage from './pages/CaseChargeItemPage';
import CaseRestraintPage from './pages/CaseRestraintPage';
import CasePainPage from './pages/CasePainPage';
import CaseDevicePage from './pages/CaseDevicePage';
import CaseCaregiverSupportPage from './pages/CaseCaregiverSupportPage';
import CaseAssistiveDeviceRegistrationPage from './pages/CaseAssistiveDeviceRegistrationPage';
import CaseAppointmentPage from './pages/CaseAppointmentPage';
import AppointmentBoardPage from './pages/AppointmentBoardPage';
import CaseTransportPage from './pages/CaseTransportPage';
import TransportBoardPage from './pages/TransportBoardPage';
import StatisticsPage from './pages/StatisticsPage';
import PharmacistWorkbenchPage from './pages/PharmacistWorkbenchPage';
import AssessmentSelfEvaluationPage from './pages/AssessmentSelfEvaluationPage';
import CaseRespitePage from './pages/CaseRespitePage';
import ChargeReferencePage from './pages/ChargeReferencePage';
import ChargeEstimatePage from './pages/ChargeEstimatePage';
import IncidentQuickReportPage from './pages/IncidentQuickReportPage';
import CaseIncidentPage from './pages/CaseIncidentPage';
import IncidentBoardPage from './pages/IncidentBoardPage';

function RequireAuth({ children }: { children: ReactElement }) {
  const { session, loading } = useApp();
  const { t } = useTranslation();
  // 復水未完成前不判斷，避免「已登入卻被閃退登入頁」或反向閃現。
  if (loading) return <p className="muted" style={{ padding: 24 }}>{t('common.loading')}</p>;
  // 到期防禦（Codex cookie R2 m2）：過期 session 視為未登入，不續放行受保護內容。
  const valid = !!session && session.expiresAt * 1000 > Date.now();
  if (!valid) return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  // Keep the browser tab title + <html lang> locale-aware (switch with the language
  // toggle), so both the demo (EN) and the real product (zh) are correct at runtime
  // regardless of the static index.html shell. Demo builds append a "(Demo)" marker.
  const { t, i18n } = useTranslation();
  useEffect(() => {
    const isDemo = import.meta.env.VITE_DEMO_BANNER === '1';
    document.title = t('app.docTitle') + (isDemo ? ' (Demo)' : '');
    document.documentElement.lang = i18n.language;
  }, [t, i18n.language]);
  return (
    <>
      <DemoBanner />
      <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/*"
        element={
          <RequireAuth>
            <AppShell>
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/intake" element={<IntakePage />} />
                <Route path="/cases" element={<PatientListPage />} />
                <Route path="/cases/:id" element={<PatientDetailPage />} />
                <Route path="/cases/:id/assess" element={<AssessmentPage />} />
                <Route path="/cases/:id/careplan" element={<CarePlanPage />} />
                <Route path="/cases/:id/schedule" element={<SchedulePage />} />
                <Route path="/cases/:id/health" element={<HealthReportPage />} />
                <Route path="/cases/:id/body-hub" element={<BodyHubPage />} />
                <Route path="/cases/:id/assessment-results" element={<AssessmentResultsPage />} />
                <Route path="/cases/:id/careplan-view" element={<CarePlanViewPage />} />
                <Route path="/cases/:id/medication" element={<CaseMedicationPage />} />
                <Route path="/cases/:id/service-records" element={<CaseServiceRecordPage />} />
                <Route path="/cases/:id/medication-administration" element={<CaseMedicationAdminPage />} />
                <Route path="/cases/:id/vital-signs" element={<CaseVitalSignsPage />} />
                <Route path="/cases/:id/handovers" element={<CaseHandoverPage />} />
                <Route path="/cases/:id/nutrition" element={<CaseNutritionPage />} />
                <Route path="/cases/:id/allergies" element={<CaseAllergyPage />} />
                <Route path="/cases/:id/conditions" element={<CaseConditionPage />} />
                <Route path="/cases/:id/immunizations" element={<CaseImmunizationPage />} />
                <Route path="/cases/:id/wounds" element={<CaseWoundPage />} />
                <Route path="/cases/:id/falls" element={<CaseFallPage />} />
                <Route path="/cases/:id/incidents" element={<CaseIncidentPage />} />
                <Route path="/cases/:id/repositions" element={<CaseRepositionPage />} />
                <Route path="/cases/:id/eliminations" element={<CaseEliminationPage />} />
                <Route path="/cases/:id/fluid-intakes" element={<CaseFluidIntakePage />} />
                <Route path="/cases/:id/glucoses" element={<CaseGlucosePage />} />
                <Route path="/cases/:id/bed-assignments" element={<CaseBedAssignmentPage />} />
                <Route path="/cases/:id/hygienes" element={<CaseHygienePage />} />
                <Route path="/cases/:id/charge-items" element={<CaseChargeItemPage />} />
                <Route path="/cases/:id/restraints" element={<CaseRestraintPage />} />
                <Route path="/cases/:id/pain" element={<CasePainPage />} />
                <Route path="/cases/:id/devices" element={<CaseDevicePage />} />
                <Route path="/cases/:id/caregiver-support" element={<CaseCaregiverSupportPage />} />
                <Route path="/cases/:id/respite" element={<CaseRespitePage />} />
                <Route path="/cases/:id/assistive-device-registration" element={<CaseAssistiveDeviceRegistrationPage />} />
                <Route path="/cases/:id/appointments" element={<CaseAppointmentPage />} />
                <Route path="/cases/:id/transport" element={<CaseTransportPage />} />
                <Route path="/medication" element={<MedicationPage />} />
                <Route path="/personnel" element={<PersonnelPage />} />
                <Route path="/inventory" element={<InventoryPage />} />
                <Route path="/menu" element={<MenuPage />} />
                <Route path="/org-roles" element={<OrgRolePage />} />
                <Route path="/handover-board" element={<HandoverBoardPage />} />
                <Route path="/safety-board" element={<SafetyBoardPage />} />
                <Route path="/incident-report" element={<IncidentQuickReportPage />} />
                <Route path="/incident-board" element={<IncidentBoardPage />} />
                <Route path="/location-board" element={<LocationBoardPage />} />
                <Route path="/appointment-board" element={<AppointmentBoardPage />} />
                <Route path="/transport-board" element={<TransportBoardPage />} />
                <Route path="/statistics" element={<StatisticsPage />} />
                <Route path="/assessment-self-evaluation" element={<AssessmentSelfEvaluationPage />} />
                <Route path="/pharmacy-workbench" element={<PharmacistWorkbenchPage />} />
                <Route path="/charge-reference" element={<ChargeReferencePage />} />
                <Route path="/charge-estimate" element={<ChargeEstimatePage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </AppShell>
          </RequireAuth>
        }
      />
      </Routes>
    </>
  );
}
