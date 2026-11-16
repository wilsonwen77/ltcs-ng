import { contentFingerprint } from '../src/common/idempotency-fingerprint';

/**
 * M1 安全退修對抗測試：內容指紋無歧義編碼，不得被分隔符/sentinel 注入構造出碰撞。
 * 舊編碼（`${k}=${v}` join('\u0001')、null→'\u0000'）下，含分隔字元的欄位值可構造不同內容得相同 canonical。
 */
describe('contentFingerprint 無歧義編碼（M1 碰撞退修）', () => {
  it('null 與字面 \\u0000 不得碰撞（舊 sentinel 編碼會碰撞）', () => {
    // 舊編碼 null→'\u0000'，與值為字面 "\u0000" 的欄位得相同 canonical＝可繞過 409。
    expect(contentFingerprint({ extra: null, note: 'x' }))
      .not.toBe(contentFingerprint({ extra: '\u0000', note: 'x' }));
    expect(contentFingerprint({ a: null, b: 'c' }))
      .not.toBe(contentFingerprint({ a: '\u0000', b: 'c' }));
  });

  it('分隔符 \\u0001 在值內不得移動欄位邊界造成碰撞', () => {
    expect(contentFingerprint({ a: 'x', b: 'y' }))
      .not.toBe(contentFingerprint({ a: 'x\u0001b=y', b: '' }));
    expect(contentFingerprint({ dose: '1', route: '2' }))
      .not.toBe(contentFingerprint({ dose: '1\u0001route=2', route: null }));
  });

  it('null 與空字串可區分', () => {
    expect(contentFingerprint({ a: null })).not.toBe(contentFingerprint({ a: '' }));
  });

  it('相同內容得相同指紋、與 key 順序無關（真冪等基礎）', () => {
    expect(contentFingerprint({ a: '1', b: '2' })).toBe(contentFingerprint({ b: '2', a: '1' }));
  });
});
