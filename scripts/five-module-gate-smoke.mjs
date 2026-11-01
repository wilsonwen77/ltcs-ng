import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  'frontend/src/pages/PharmacistWorkbenchPage.tsx',
  'frontend/src/pages/MenuPage.tsx',
  'frontend/src/pages/InventoryPage.tsx',
  'frontend/src/pages/CaseCaregiverSupportPage.tsx',
  'frontend/src/pages/CaseAssistiveDeviceRegistrationPage.tsx',
  'backend/test/pharmacist-workbench.spec.ts',
  'backend/test/menu.spec.ts',
  'backend/test/inventory.spec.ts',
  'backend/test/caregiver-support.spec.ts',
  'backend/test/assistive-device-registration.spec.ts',
  'infra/ocr-worker/src/local-intake.ts',
  'docs/evidence/five-module-batch-acceptance-20261102.md',
];
const missing = required.filter((path) => !existsSync(join(root, path)));
if (missing.length) {
  console.error(JSON.stringify({ ok: false, missing }));
  process.exit(1);
}

const intake = readFileSync(join(root, 'frontend/src/pages/PharmacistWorkbenchPage.tsx'), 'utf8');
const worker = readFileSync(join(root, 'infra/ocr-worker/src/index.ts'), 'utf8');
const compose = readFileSync(join(root, 'infra/docker-compose.yml'), 'utf8');
const forbidden = [
  ['browser-upload-must-not-claim-local-handle', !intake.includes('registerPharmacistIntake')],
  ['worker-status-must-use-bff-url', worker.includes('PHARMACIST_STATUS_URL')],
  ['compose-must-bind-status-url', compose.includes('PHARMACIST_STATUS_URL: http://ltcsng-bff:3001')],
];
const failed = forbidden.filter(([, ok]) => !ok).map(([name]) => name);
if (failed.length) {
  console.error(JSON.stringify({ ok: false, failed }));
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, modules: 5, checks: required.length + forbidden.length }));
