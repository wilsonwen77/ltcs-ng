import {
  ALL_SCALE_DEFS,
  buildQuestionnaire,
  CMS_ASSESSMENT_SCALE,
  ESIS_CLINICAL_SCALES,
} from '../src/assessment/assessment-scales';
import * as scoring from '../src/assessment/assessment-scoring';

/**
 * CR-09 G5：官方 CMS A–K 與 esis 量表＝兩族獨立 Questionnaire（研究 §3.3，不可混表）；
 * CMS 只建結構骨架、**不判級**（判級＝綁長照需要等級與給付額度＝金流紅線＝residual）。
 */
describe('CR-09 G5 兩族獨立 Questionnaire＋CMS 不判級', () => {
  it('族別正確：esis 三支＝esis-clinical-scale；CMS＝official-cms-assessment', () => {
    expect(ESIS_CLINICAL_SCALES.map((s) => s.code)).toEqual(['bsrs5', 'spmsq', 'ad8']);
    ESIS_CLINICAL_SCALES.forEach((s) => expect(s.family).toBe('esis-clinical-scale'));
    expect(CMS_ASSESSMENT_SCALE.family).toBe('official-cms-assessment');
  });

  it('兩族為不同資源：canonical url 互斥、linkId 完全不重疊（不混表）', () => {
    const esisUrls = new Set(ESIS_CLINICAL_SCALES.map((s) => s.url));
    expect(esisUrls.has(CMS_ASSESSMENT_SCALE.url)).toBe(false); // url 互斥
    const esisLinkIds = new Set(ESIS_CLINICAL_SCALES.flatMap((s) => s.items.map((i) => i.linkId)));
    const cmsLinkIds = CMS_ASSESSMENT_SCALE.items.map((i) => i.linkId);
    for (const id of cmsLinkIds) expect(esisLinkIds.has(id)).toBe(false); // linkId 無重疊
    // 全域 linkId 唯一（跨兩族無碰撞）
    const all = ALL_SCALE_DEFS.flatMap((s) => s.items.map((i) => i.linkId));
    expect(new Set(all).size).toBe(all.length);
  });

  it('CMS 只建 A–K 結構骨架：全為 group 題型、無選項分數值域、每題標不判級', () => {
    const q = buildQuestionnaire(CMS_ASSESSMENT_SCALE);
    const items = (q.item as Array<Record<string, unknown>>);
    expect(items.length).toBeGreaterThanOrEqual(11); // A–K（含 D 待補）大題
    // 骨架定義：全 group、無 valueRange（無逐題選項分數）
    CMS_ASSESSMENT_SCALE.items.forEach((it) => {
      expect(it.type).toBe('group');
      expect(it.valueRange).toBeUndefined();
      expect(it.text).toContain('不判級');
    });
    // 涵蓋 A–K 大題代碼
    const ids = CMS_ASSESSMENT_SCALE.items.map((i) => i.linkId);
    ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'].forEach((s) =>
      expect(ids).toContain(`cms-${s}`),
    );
  });

  it('🔴 CMS 無判級碼：計分模組不含任何 CMS 判級/分級函式（只為 esis 三支提供 scorer）', () => {
    const exported = Object.keys(scoring);
    // 計分模組只暴露三支 esis scorer（＋純值域/擷取工具）；不得有任何 cms 判級導出
    expect(exported).toEqual(expect.arrayContaining(['scoreBsrs5', 'scoreSpmsq', 'scoreAd8']));
    expect(exported.some((k) => /cms/i.test(k))).toBe(false);
    expect(exported.some((k) => /grade|grading|level|classif/i.test(k))).toBe(false);
  });

  it('🔴 CMS 骨架序列化不含任何等級/給付判讀（不綁給付額度紅線）', () => {
    const json = JSON.stringify(buildQuestionnaire(CMS_ASSESSMENT_SCALE));
    expect(json).not.toMatch(/第[1-8]級|CMSLevel|給付額度|判級結果/);
  });
});
