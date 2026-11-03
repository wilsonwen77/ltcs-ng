// 機構評鑑自評表 mock（FHIR QuestionnaireResponse shape）。backend 好了由 api/assessmentSelfEvaluation.ts 換接真資料。
// 🔴 僅示範「服務類型×四大項×題目×答案×狀態」結構骨架；不含官方配分數字（紅線待官方正本）。
const EXTENSION_SYSTEM = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltcs-assessment-self-evaluation';
const QUESTIONNAIRE = 'https://fhir.ltcs-ng.tw/Questionnaire/ltcs-facility-self-evaluation';

function qr(opts: {
  id: string; serviceType: string; section: string; code: string; text: string; answer: string; status: string;
}): Record<string, unknown> {
  return {
    resourceType: 'QuestionnaireResponse',
    id: opts.id,
    questionnaire: QUESTIONNAIRE,
    status: opts.status,
    item: [{ linkId: opts.code, text: opts.text, answer: [{ valueString: opts.answer }] }],
    extension: [{
      url: EXTENSION_SYSTEM,
      extension: [
        { url: 'serviceType', valueCode: opts.serviceType },
        { url: 'section', valueCode: opts.section },
      ],
    }],
  };
}

// 住宿式：四大項各一題示範；居家式：補兩題示範「服務類型分別計分」概念。
export const SELF_EVALUATION_MOCK: Record<string, unknown>[] = [
  qr({ id: 'se-res-mgmt', serviceType: 'residential', section: 'management', code: 'M-01', text: '是否訂有年度營運計畫並定期檢討？', answer: '已訂定並每季檢討', status: 'completed' }),
  qr({ id: 'se-res-care', serviceType: 'residential', section: 'professional-care', code: 'C-01', text: '是否依個案狀況擬定並更新照顧計畫？', answer: '全院個案皆有現行照顧計畫', status: 'completed' }),
  qr({ id: 'se-res-safe', serviceType: 'residential', section: 'safety-environment', code: 'S-01', text: '消防與無障礙設施是否符合規定並定期演練？', answer: '待補本年度消防演練紀錄', status: 'in-progress' }),
  qr({ id: 'se-res-rights', serviceType: 'residential', section: 'rights', code: 'R-01', text: '是否建立住民申訴管道並公告？', answer: '已設置申訴信箱並公告', status: 'completed' }),
  qr({ id: 'se-home-mgmt', serviceType: 'home', section: 'management', code: 'M-01', text: '是否訂有服務人員派遣與督導機制？', answer: '已建立派遣排班與督導表', status: 'in-progress' }),
  qr({ id: 'se-home-rights', serviceType: 'home', section: 'rights', code: 'R-01', text: '到宅服務是否取得個案同意並留存紀錄？', answer: '服務同意書皆留存', status: 'completed' }),
];
