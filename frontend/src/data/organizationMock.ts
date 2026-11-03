// 機構服務類型軸 mock（FHIR Organization shape，含 facility-service-type extension）。
// backend facility-service-type 到位後由 api/organization.ts 換接真資料。
// 綜合式（comprehensive）由後端在兩種以上基礎類型時另加標記，此處直接鏡像其輸出。
const EXT = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-facility-service-type';

function org(id: string, name: string, types: string[]): Record<string, unknown> {
  return {
    resourceType: 'Organization',
    id,
    name,
    extension: types.map((valueCode) => ({ url: EXT, valueCode })),
  };
}

export const ORGANIZATION_MOCK: Record<string, unknown>[] = [
  org('org-demo-home', '示範居家長照機構', ['home']),
  org('org-demo-community', '示範社區日照中心', ['community']),
  org('org-demo-mixed', '示範綜合式長照機構', ['home', 'residential', 'comprehensive']),
];
