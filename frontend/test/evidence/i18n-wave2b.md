# i18n Wave 2 — Batch 2-B evidence (Lane-F)

> taskId: ltcs-ng-program-continuous-20261023 / projectId: ltcs-ng / lane: Lane-F frontend
> batch: 2-B（個案入案 IntakePage 遷移，鐵規 A）

## 判定行（供控制中樞複核）
```
BATCH=2-B STATUS=非作者複審通過(待整合終驗) BUILD=pass TEST=192pass MUT=killed(fallbackLng→en 洩raw key; value=t() 被distinct-en契約測擊殺) WIRE=unchanged DESENS=NO-break LAYOUT=gender顯示順序微調(版型結構未改) CODEX=R1退修→R2通過(0C/0M/1m)→MINOR已順修 bv29m1kth
```

## Codex 輪次
- R1(bddqkkp01)：退修 0C/1M/2m — enum 契約測不承重（CMS zh label==wire，value=t() 變異存活）；leak 測漏屬性/common.；型別漂移單向+gender 手列。
- R2 作者處置（已修、送 bv29m1kth）：
  - 新增 distinct-en 測試語系(label≠wire)，7 組 enum 斷言 value===wire & label≠wire；+distinct-en 下頁面送出 body wire 測(CMS-4/獨居/中低收入戶/女兒)。
  - leak 測改驗 innerHTML(含屬性)+直接斷言 4 placeholder/form aria/note <strong>。
  - 新增 enum locale key↔wire 陣列雙向一致測；gender 改 GENDERS.map。
  - 變異實證：IntakePage cmsOpts value 綁 t() → distinct-en 兩測轉紅；還原 34 綠。

## 範圍（實際 targets，皆 Lane-F writer scope）
- src/pages/IntakePage.tsx — 標題/intro/表單 aria/分區×5/欄位 label×15/placeholder×4/note(含 <strong>)/驗證提示/送出+建立中+取消 → t()；enum options 改顯示層映射（gender/subsystem/cms/disability/living/welfare/relation：value=wire 不動、label=t()）
- src/components/intake/Fields.tsx — SelectField 預設 placeholder → t('common.selectPlaceholder')
- src/components/intake/FieldSection.tsx — 未改（中文僅註解）
- src/i18n/locales/zh-Hant.ts — +intake.* / +enums.*（key=中文 wire 值、value=顯示文案）/ +common.selectPlaceholder
- src/__tests__/intake.test.tsx — +2 任務綁定測試

## 鐵規 A（契約/驗證不動）
- 🔴 enum wire 值未被 i18n 改動：useIntakeForm 的 CMS_LEVELS/DISABILITY_DEGREES/LIVING_STATUS/WELFARE_TYPES/CONTACT_RELATIONS 原值未動；IntakePage options 的 value 仍是 wire，只有 label 經 t()。
- 任務綁定測試實證：切 en 後 CMS <option> value 仍為中文 wire（含第4級、不含 CMS-4）、gender value=['',female,male,unknown]；既有 F3 契約測（第4級→CMS-4、serviceType、welfareStatus、relationship）全未動仍過。

## 去敏
- NO 破壞：姓名/聯絡人 placeholder 僅顯示文案；aria-label 仍欄位名不帶值；姓名/自由文字仍不落 draft；opaque patientId 導頁 + 真名不進 URL 守衛不動（既有去敏測全過）。
- enums/intake 資源未納入任何個案/人員敏感值。

## 行為/版型
- 無業務流程改動；note 的 <strong> 版型保留（拆 noteBefore/noteStrong/noteAfter 三段 key）；中文顯示逐字等價。

## 證據（fresh）
- `npm run build`：通過（tsc 乾淨；enum 模板 key t(`enums.cms.${v}`) 經 ParseKeys 型別驗證，locale enum key 與 wire 陣列 drift 會編譯錯＝額外保險）。
- `npm run test`：190 passed（intake 30→32）。
- 任務綁定變異擊殺：index.ts `fallbackLng: zh-Hant → 'en'` → intake 2-B leak 測轉紅（畫面洩漏 raw `intake.title`/`intake.sections.*` 等 key）；還原後 190 綠。

## 殘留
- 🟡 作者自測≠非作者終驗：Codex Batch 2-B submitted(bddqkkp01)、待回。
- 🟠 2-C~2-E 未遷移；2-F（驗證錯誤訊息 error-key 重構）隔離最後單審（鐵規 A）。
- 🔴 Gate#11 活體整合 on-hold 等 backend/bff 窗口（照令不動）。
