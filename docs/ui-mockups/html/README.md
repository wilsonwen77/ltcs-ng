# UI 視覺稿（HTML 互動原型）

> 建立：2026-11-03 台北 ｜ 寫者：控制中樞 ｜ 類型：UI 設計視覺參考（Wilson 2026-11-03「這些視覺請紀錄」指示歸檔）
> 來源：本輪 UI 探索期間產出的獨立 HTML 原型（原在 session scratchpad，非正式產線程式）。
> 性質：**視覺方向參考，非實作程式**。正式前端在 `frontend/src/`；此處僅供設計對齊、不被 build 引用、不接任何後端或真資料。

## 本批四份

| 檔案 | 標題 | 內容 | 用途 |
|---|---|---|---|
| `care-dashboard.html` | Care Dashboard | 照護總覽 + Care Records 區塊的桌面版版型探索 | 總覽頁版型參考 |
| `resident-detail.html` | Resident Detail（Alex Morgan） | 住民詳情頁版型（個人資訊 + 照護紀錄區） | 個案詳情頁版型參考 |
| `pinkblue-dashboard-desktop.html` | Care Command Center | **粉藍主題**照護指揮中心儀表板（桌面版） | 主題色＋儀表板方向定稿候選 |
| `pinkblue-dashboard-mobile.html` | Care Dashboard — Mobile | **粉藍主題**儀表板（手機版 375px） | 行動優先版型＋主題色參考 |

## 設計方向註記

- **粉藍主題**（pink/blue）與 `docs/ui-mockups/figures/`（fig-3d-female-pink、fig-3d-male-blue）、`references/ref-bodyhub-system-panels.png` 同一套視覺語言：女性粉、男性藍、半透明人體。bodyHub 健康中樞頁（`frontend/src/pages/BodyHubPage.tsx`）即依此方向實作。
- 這批是**探索候選**，不等於最終拍板版型；是否全面套用至正式前端由 Wilson 決定。
- 皆為靜態 HTML，可直接以瀏覽器開啟檢視；內含的資料皆為示範假資料。

## 相關

- 正式前端殼與主題：`frontend/src/components/AppShell.tsx`、`frontend/src/styles.css`
- bodyHub 實作：`frontend/src/pages/BodyHubPage.tsx`
- 圖像素材：`docs/ui-mockups/figures/`、`docs/ui-mockups/references/`
