import {
  FHIR_IG_VERSION,
  NHI_DRUG_CODE_SYSTEM,
  toMedicationCandidateDto,
} from '../src/medication/medication.contract';
import { DrugConcept } from '../src/medication/etl/drug-master.types';
import { buildTerminologyVersion, fhirDisplay, hashCodeSystemArtifact } from '../src/medication/etl/dataset-version';

const concept: DrugConcept = {
  nhiCode: 'AC12345678',
  nameZh: '測試藥品',
  nameEn: 'Test medicine',
  ingredient: 'ingredient',
  strengthValue: '5',
  strengthUnit: 'mg',
  compound: '單方',
  nhiPrice: '1.00',
  validFrom: '1150101',
  validTo: '9991231',
  vendor: 'vendor',
  manufacturer: 'manufacturer',
  doseForm: '錠劑',
  drugClass: '',
  classGroup: '',
  atc: 'A01AA01',
  payRuleChapter: '',
  payRulePdfUrl: '',
  fdaLink: '',
  fdaLicId: '',
  priceHistoryRows: 1,
};

describe('medication cross-layer contract', () => {
  it('uses the frozen FHIR IG canonical and version', () => {
    expect(NHI_DRUG_CODE_SYSTEM).toBe('https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode');
    expect(FHIR_IG_VERSION).toBe('0.1.0');
  });

  it('projects only the public candidate DTO allowlist', () => {
    expect(toMedicationCandidateDto(concept)).toEqual({
      nhiCode: 'AC12345678',
      nameZh: '測試藥品',
      nameEn: 'Test medicine',
      form: '錠劑',
      dose: '5',
      doseUnit: 'mg',
      manufacturer: 'manufacturer',
      atcCode: 'A01AA01',
      atcLabel: '',
      highAlert: null,
      controlled: false,
    });
  });

  it('does not represent missing high-alert evidence as a negative finding', () => {
    expect(toMedicationCandidateDto(concept).highAlert).toBeNull();
  });

  it('gives identical terminology content a stable version and changes it when content changes', () => {
    const first = buildTerminologyVersion([concept], FHIR_IG_VERSION);
    expect(buildTerminologyVersion([{ ...concept }], FHIR_IG_VERSION)).toEqual(first);
    expect(buildTerminologyVersion([{ ...concept, nameZh: '內容已變更' }], FHIR_IG_VERSION)).not.toEqual(first);
    expect(first.version).toMatch(/^0\.1\.0\+nhi\.[a-f0-9]{12}$/);
    expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('binds the exact serialized CodeSystem artifact to a SHA-256 receipt', () => {
    const original = '{"resourceType":"CodeSystem","concept":[{"code":"A"}]}\n';
    expect(hashCodeSystemArtifact(original)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashCodeSystemArtifact(original)).not.toBe(hashCodeSystemArtifact(original.replace('"A"', '"B"')));
  });

  it('omits an empty FHIR display primitive instead of serializing an empty string', () => {
    expect(fhirDisplay('')).toEqual({});
    expect(fhirDisplay('  ')).toEqual({});
    expect(fhirDisplay(' 測試藥品 ')).toEqual({ display: '測試藥品' });
  });

  it('does not mislabel the TFDA cancellation note as a controlled drug', () => {
    const tfda = {
      license: '', joinBasis: '', indication: '', dosage: '', barcode: '', revokeStatus: '',
      leafletPdfUrl: '', outerboxPdfUrl: '', appearanceImageUrl: '', appearanceColor: '',
      appearanceShape: '', appearanceScoring: '',
    };
    expect(toMedicationCandidateDto({ ...concept, tfda: { ...tfda, controlLevel: '取消管制藥品註記' } }).controlled).toBe(false);
    expect(toMedicationCandidateDto({ ...concept, tfda: { ...tfda, controlLevel: '第四級管制藥品' } }).controlled).toBe(true);
  });
});
