import { DrugConcept } from './etl/drug-master.types';

/** FHIR IG 是唯一的跨層命名空間來源；這不是網頁路由。 */
export const NHI_DRUG_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode';
export const FHIR_IG_VERSION = '0.1.0';

export interface MedicationCandidateDto {
  nhiCode: string;
  nameZh: string;
  nameEn: string;
  form: string;
  dose: string;
  doseUnit: string;
  manufacturer: string;
  atcCode: string;
  atcLabel: string;
  /** null = 尚無可信高警訊來源，不能誤寫成 false。 */
  highAlert: boolean | null;
  controlled: boolean;
}

export interface MedicationDetailDto extends MedicationCandidateDto {
  ingredient: string;
  licenseNo: string;
  indication: string;
  dosage: string;
  monographPdfUrl: string | null;
  cartonPdfUrl: string | null;
  appearanceImageUrl: string | null;
}

export function toMedicationCandidateDto(concept: DrugConcept): MedicationCandidateDto {
  return {
    nhiCode: concept.nhiCode,
    nameZh: concept.nameZh,
    nameEn: concept.nameEn,
    form: concept.doseForm,
    dose: concept.strengthValue,
    doseUnit: concept.strengthUnit,
    manufacturer: concept.manufacturer,
    atcCode: concept.atc,
    atcLabel: '',
    highAlert: null,
    controlled: /^第[一二三四]級管制藥品$/.test(concept.tfda?.controlLevel.trim() ?? ''),
  };
}

export function toMedicationDetailDto(concept: DrugConcept): MedicationDetailDto {
  return {
    ...toMedicationCandidateDto(concept),
    ingredient: concept.ingredient,
    licenseNo: concept.tfda?.license ?? '',
    indication: concept.tfda?.indication ?? '',
    dosage: concept.tfda?.dosage ?? '',
    monographPdfUrl: concept.tfda?.leafletPdfUrl || null,
    cartonPdfUrl: concept.tfda?.outerboxPdfUrl || null,
    appearanceImageUrl: concept.tfda?.appearanceImageUrl || null,
  };
}
