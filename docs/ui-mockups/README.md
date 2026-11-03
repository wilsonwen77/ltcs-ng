# UI 視覺資產總索引（ltcs-ng）

> 建立：2026-11-03 台北 ｜ 寫者：控制中樞 ｜ 類型：UI 設計視覺參考總索引
> 緣起：Wilson 2026-11-03「這些視覺請紀錄」＋「之前有提供人體模型」——把本專案所有 UI 視覺資產收進單一索引，供其他 AI／接手者對齊設計方向。
> 性質：**全部為視覺方向參考，非實作程式**。正式前端在 `frontend/src/`；此處不被 build 引用、不接後端或真資料。

---

## 一、人體模型圖（`figures/`）— 粉藍視覺語言

bodyHub 健康中樞與住民性別標示的視覺來源：女性粉、男性藍。

| 檔案 | 內容 |
|---|---|
| `figures/fig-3d-female-pink.png` | 3D 擬真女性人體（粉） |
| `figures/fig-3d-male-blue.png` | 3D 擬真男性人體（藍） |
| `figures/fig-anatomical-female.png` | 解剖式女性人體（器官/系統標示用） |
| `figures/fig-anatomical-male.png` | 解剖式男性人體 |
| `figures/fig-flat-female-pink.png` | 扁平插畫女性（粉，輕量 UI 用） |
| `figures/fig-flat-male-blue.png` | 扁平插畫男性（藍） |

## 二、參考圖（`references/`）

| 檔案 | 內容 |
|---|---|
| `references/ref-bodyhub-system-panels.png` | bodyHub「半透明人體置中＋八系統面板環繞」版型參考；`frontend/src/pages/BodyHubPage.tsx` 依此實作 |

## 三、HTML 互動原型（`html/`）

| 檔案 | 標題 | 內容 |
|---|---|---|
| `html/care-dashboard.html` | Care Dashboard | 照護總覽桌面版版型探索 |
| `html/resident-detail.html` | Resident Detail | 住民詳情頁版型（個人資訊＋照護紀錄） |
| `html/pinkblue-dashboard-desktop.html` | Care Command Center | 粉藍主題照護指揮中心（桌面） |
| `html/pinkblue-dashboard-mobile.html` | Care Dashboard — Mobile | 粉藍主題儀表板（手機 375px） |

細節見 `html/README.md`。

---

## 設計方向註記

- **粉藍主題**是本專案 UI 主視覺語言：女性粉、男性藍、半透明人體。人體模型圖、八系統面板參考、粉藍儀表板原型與已實作的 bodyHub 健康中樞頁為同一套語言。
- 這些是**探索／定稿候選**，不等於最終全面拍板；是否全面套用正式前端由 Wilson 決定。
- 皆可直接以瀏覽器（HTML）或看圖程式（PNG）檢視；內含資料皆示範假資料。

## 相關正式程式

- 前端殼與主題：`frontend/src/components/AppShell.tsx`、`frontend/src/styles.css`
- bodyHub 實作：`frontend/src/pages/BodyHubPage.tsx`
