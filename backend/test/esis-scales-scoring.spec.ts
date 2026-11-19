import {
  answersFromQuestionnaireResponse,
  BSRS5_SUICIDE_FLAG_MIN,
  scoreAd8,
  scoreBsrs5,
  scoreSpmsq,
} from '../src/assessment/assessment-scoring';
import {
  AD8_LINK_IDS,
  BSRS5_CORE_LINK_IDS,
  BSRS5_SUICIDE_LINK_ID,
  SPMSQ_LINK_IDS,
} from '../src/assessment/assessment-scales';

/**
 * CR-09 Lane-G esis 標準臨床量表「逐題計分」純函式驗收（G1–G4）。
 * 臨床敏感測試＝臨床安全護欄：BSRS-5 正確分級/邊界/★旗標/DENY；SPMSQ/AD8 值域 allow/deny/邊界
 * ＋「分級待補」顯式護欄（證明系統對這兩表不輸出任何臨床分級判讀）。
 */

/** 以核心 5 題值陣列建 BSRS-5 作答表（可選附加★題）。 */
const bsrs5Answers = (core: number[], suicide?: number): Record<string, unknown> => {
  const a: Record<string, unknown> = {};
  BSRS5_CORE_LINK_IDS.forEach((id, i) => { a[id] = core[i]; });
  if (suicide !== undefined) a[BSRS5_SUICIDE_LINK_ID] = suicide;
  return a;
};
const spmsqAnswers = (errs: number[]): Record<string, unknown> => {
  const a: Record<string, unknown> = {};
  SPMSQ_LINK_IDS.forEach((id, i) => { a[id] = errs[i]; });
  return a;
};
const ad8Answers = (vals: number[]): Record<string, unknown> => {
  const a: Record<string, unknown> = {};
  AD8_LINK_IDS.forEach((id, i) => { a[id] = vals[i]; });
  return a;
};

describe('CR-09 G1/G2 BSRS-5 完整計分（分級帶＋★自殺旗標）', () => {
  it('G1 逐題保留＋核心總分＋分級（純函式可測）', () => {
    const r = scoreBsrs5(bsrs5Answers([1, 0, 2, 1, 0])); // 總分 4
    expect(r.scale).toBe('bsrs5');
    expect(r.items.map((i) => i.linkId)).toEqual([...BSRS5_CORE_LINK_IDS]); // 逐題
    expect(r.items.map((i) => i.score)).toEqual([1, 0, 2, 1, 0]);
    expect(r.total).toBe(4);
    expect(r.band).toBe('good');
    expect(r.bandLabel).toContain('良好');
  });

  it('G2 官方分級帶對照：0→良好 / 8→輕度 / 12→中度 / 18→重度', () => {
    expect(scoreBsrs5(bsrs5Answers([0, 0, 0, 0, 0])).band).toBe('good');     // 0
    expect(scoreBsrs5(bsrs5Answers([2, 2, 2, 1, 1])).band).toBe('mild');     // 8
    expect(scoreBsrs5(bsrs5Answers([3, 3, 2, 2, 2])).band).toBe('moderate'); // 12
    expect(scoreBsrs5(bsrs5Answers([4, 4, 4, 3, 3])).band).toBe('severe');   // 18
  });

  it('G2 邊界值 5↔6：5=良好、6=輕度', () => {
    expect(scoreBsrs5(bsrs5Answers([1, 1, 1, 1, 1])).band).toBe('good'); // 5
    expect(scoreBsrs5(bsrs5Answers([2, 1, 1, 1, 1])).band).toBe('mild'); // 6
  });
  it('G2 邊界值 9↔10：9=輕度、10=中度', () => {
    expect(scoreBsrs5(bsrs5Answers([3, 2, 2, 1, 1])).band).toBe('mild');     // 9
    expect(scoreBsrs5(bsrs5Answers([2, 2, 2, 2, 2])).band).toBe('moderate'); // 10
  });
  it('G2 邊界值 14↔15：14=中度、15=重度', () => {
    expect(scoreBsrs5(bsrs5Answers([4, 4, 2, 2, 2])).band).toBe('moderate'); // 14
    expect(scoreBsrs5(bsrs5Answers([4, 4, 4, 2, 1])).band).toBe('severe');   // 15
  });

  it('G2 ★自殺旗標邊界：附加題 1→不觸發、2→觸發（官方門檻≥2）', () => {
    expect(BSRS5_SUICIDE_FLAG_MIN).toBe(2);
    const noFlag = scoreBsrs5(bsrs5Answers([0, 0, 0, 0, 0], 1));
    expect(noFlag.suicideItemScore).toBe(1);
    expect(noFlag.suicideFlag).toBe(false);
    const flagged = scoreBsrs5(bsrs5Answers([0, 0, 0, 0, 0], 2));
    expect(flagged.suicideItemScore).toBe(2);
    expect(flagged.suicideFlag).toBe(true);
  });
  it('G2 ★附加題未作答：旗標 false、分數 null（可選題，不影響核心總分）', () => {
    const r = scoreBsrs5(bsrs5Answers([4, 4, 4, 4, 4])); // 核心 20、無附加
    expect(r.total).toBe(20);
    expect(r.suicideItemScore).toBeNull();
    expect(r.suicideFlag).toBe(false);
  });

  it('G2 DENY 越界：核心題=5(>4) → 擲 400', () => {
    expect(() => scoreBsrs5(bsrs5Answers([5, 0, 0, 0, 0]))).toThrow(/越界/);
  });
  it('G2 DENY 非整數：核心題=2.5 / 字串 → 擲 400', () => {
    expect(() => scoreBsrs5(bsrs5Answers([2.5, 0, 0, 0, 0]))).toThrow(/非整數/);
    const strAns = bsrs5Answers([0, 0, 0, 0, 0]); strAns['bsrs5-1'] = '3';
    expect(() => scoreBsrs5(strAns)).toThrow(/非整數/);
  });
  it('G2 DENY 缺題：缺 bsrs5-3 → 擲 400', () => {
    const a = bsrs5Answers([1, 1, 1, 1, 1]); delete a['bsrs5-3'];
    expect(() => scoreBsrs5(a)).toThrow(/缺題/);
  });
  it('G2 DENY 附加★題越界(5) → 擲 400（附加題亦驗值域）', () => {
    expect(() => scoreBsrs5(bsrs5Answers([0, 0, 0, 0, 0], 5))).toThrow(/越界/);
  });

  it('G1 QuestionnaireResponse 承載→擷取→計分一致（沿用既有 QR CRUD）', () => {
    const qr = {
      resourceType: 'QuestionnaireResponse', status: 'completed',
      item: [
        { linkId: 'bsrs5-1', answer: [{ valueInteger: 3 }] },
        { linkId: 'bsrs5-2', answer: [{ valueInteger: 3 }] },
        { linkId: 'bsrs5-3', answer: [{ valueInteger: 3 }] },
        { linkId: 'bsrs5-4', answer: [{ valueInteger: 3 }] },
        { linkId: 'bsrs5-5', answer: [{ valueInteger: 3 }] },
        { linkId: BSRS5_SUICIDE_LINK_ID, answer: [{ valueInteger: 4 }] },
      ],
    };
    const r = scoreBsrs5(answersFromQuestionnaireResponse(qr));
    expect(r.total).toBe(15);
    expect(r.band).toBe('severe');
    expect(r.suicideFlag).toBe(true);
  });
});

describe('CR-09 G3/G4 SPMSQ 逐題總分（分級待補）', () => {
  it('G3 逐題錯誤旗標＋錯題總分（0–10）', () => {
    const r = scoreSpmsq(spmsqAnswers([1, 0, 1, 0, 1, 0, 0, 0, 0, 0])); // 3 錯
    expect(r.scale).toBe('spmsq');
    expect(r.items.map((i) => i.linkId)).toEqual([...SPMSQ_LINK_IDS]);
    expect(r.errorTotal).toBe(3);
  });
  it('G3 邊界 0/10：全對=0、全錯=10', () => {
    expect(scoreSpmsq(spmsqAnswers(Array(10).fill(0))).errorTotal).toBe(0);
    expect(scoreSpmsq(spmsqAnswers(Array(10).fill(1))).errorTotal).toBe(10);
  });
  it('G3 教育程度另存、不影響錯題總分', () => {
    const r = scoreSpmsq(spmsqAnswers(Array(10).fill(0)), '國小以下');
    expect(r.education).toBe('國小以下');
    expect(r.errorTotal).toBe(0); // 教育程度不改變錯題總分
    expect(scoreSpmsq(spmsqAnswers(Array(10).fill(0))).education).toBeNull(); // 未提供＝null
  });
  it('G3 DENY 越界(2)/非整數/缺題 → 擲 400', () => {
    expect(() => scoreSpmsq(spmsqAnswers([2, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toThrow(/越界/);
    const nf = spmsqAnswers(Array(10).fill(0)); nf['spmsq-1'] = 0.5;
    expect(() => scoreSpmsq(nf)).toThrow(/非整數/);
    const miss = spmsqAnswers(Array(10).fill(0)); delete miss['spmsq-7'];
    expect(() => scoreSpmsq(miss)).toThrow(/缺題/);
  });
  it('🔴 G4 分級待補護欄：SPMSQ 不輸出任何臨床分級（status=pending、無 band/severity/level、無分級帶詞）', () => {
    const r = scoreSpmsq(spmsqAnswers([1, 1, 1, 1, 1, 1, 1, 1, 0, 0])); // 8 錯（臨床上屬重度，但系統不得判級）
    expect(r.grading.status).toBe('pending');
    expect(r).not.toHaveProperty('band');
    expect(r).not.toHaveProperty('severity');
    expect(r).not.toHaveProperty('level');
    expect(r).not.toHaveProperty('interpretation');
    // 序列化後不得出現任何臨床分級判讀詞（證明不亂判級）
    expect(JSON.stringify(r)).not.toMatch(/良好|輕度|中度|重度|正常|異常|失智/);
  });
});

describe('CR-09 G3/G4 AD8 逐題總分（分級待補）', () => {
  it('G3 逐題＋總分（0–8）', () => {
    const r = scoreAd8(ad8Answers([1, 1, 0, 0, 1, 0, 0, 0])); // 3
    expect(r.scale).toBe('ad8');
    expect(r.items.map((i) => i.linkId)).toEqual([...AD8_LINK_IDS]);
    expect(r.total).toBe(3);
  });
  it('G3 邊界 0/8：全 0=0、全 1=8', () => {
    expect(scoreAd8(ad8Answers(Array(8).fill(0))).total).toBe(0);
    expect(scoreAd8(ad8Answers(Array(8).fill(1))).total).toBe(8);
  });
  it('G3 DENY 越界(2)/非整數/缺題 → 擲 400', () => {
    expect(() => scoreAd8(ad8Answers([2, 0, 0, 0, 0, 0, 0, 0]))).toThrow(/越界/);
    const nf = ad8Answers(Array(8).fill(0)); nf['ad8-1'] = 1.5;
    expect(() => scoreAd8(nf)).toThrow(/非整數/);
    const miss = ad8Answers(Array(8).fill(0)); delete miss['ad8-4'];
    expect(() => scoreAd8(miss)).toThrow(/缺題/);
  });
  it('🔴 G4 分級待補護欄：AD8 不輸出任何臨床分級（status=pending、無 band/severity/level、無分級帶詞）', () => {
    const r = scoreAd8(ad8Answers([1, 1, 1, 1, 1, 1, 1, 1])); // 滿分 8（臨床上屬陽性，但系統不得判級）
    expect(r.grading.status).toBe('pending');
    expect(r).not.toHaveProperty('band');
    expect(r).not.toHaveProperty('severity');
    expect(r).not.toHaveProperty('level');
    expect(r).not.toHaveProperty('interpretation');
    expect(JSON.stringify(r)).not.toMatch(/良好|輕度|中度|重度|正常|異常|失智/);
  });
});
