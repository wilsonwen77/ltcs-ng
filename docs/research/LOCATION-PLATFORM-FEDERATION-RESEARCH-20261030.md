# 定位平台 × ltcs-ng 鬆耦合聯盟：長照端反向研究（v0.1）

> 類型：🔍 **純研究**（不改程式/schema/授權）｜產出：2026-10-30 台北｜專案：ltcs-ng（控制中樞 [0971d7]）
> 觸發：Wilson 指示探詢「E5 定位平台（多樓層室內定位：人員/住民位置、電子圍籬、停留時長、移動距離/運動量）」是否可與長照連動。
> 狀態：長照端 + 領域標準研究完成；**定位平台端能力待其回覆補入**（已發訊 [f8de01]）。go/no-go 待 Wilson。
> 研究標記：【實測】＝本研究實查來源；【推論】＝尚待對方資料或法律專業證實。

---

## 1. 關鍵發現：HL7 已有官方標準，不必自創【實測】
- **HL7 Real Time Location Services (RTLS) Implementation Guide** 正是此用途：定義「RTLS 伺服器 → 訂閱系統(EHR)」的事件驅動定位傳遞模型。
  - `RTLSDevice`：標籤/配戴裝置的 Device profile；參照 `RTLS Location` 表示所在位置。
  - 模型：RTLS 推最新位置事件 → EHR 記為對象「最近位置」。
  - 🟡 成熟度：**1.0.0-ballot2，尚未正式發布**（subscriptions 於最新版被 descope）。→ 可對齊但須標「草案、可能變動」，不綁死。
- 移動事件該用 Location 還是 Observation：FHIR 社群**無定論**；Location 適合「所在」，Observation（需 valueReference/valueLocation 擴充）適合「移動量」。
- `Flag` 資源＝警示通知（RIM＝Observation classCode ISSUE）；社群無明文但**語意上適合遊走/越界告警**；**ltcs-ng 已有 FlagsModule**可承接。

## 2. 長照端可連動點（對應既有能力）【推論，待對方資料確認】
| 定位平台能力 | 長照承載 | 長照既有基礎 | 價值/爭議 |
|---|---|---|---|
| 住民即時位置/樓層/區域 | FHIR Location（對齊 RTLS IG）＋Patient 最近位置 | FHIR R4 原生代理 | 中；需住民/家屬同意 |
| **電子圍籬越界**（失智遊走/離院） | **Flag**（警示）＋通知 | ✅ FlagsModule 已建 | **高、低爭議**——最強連動點 |
| 久臥/久坐未移動（dwell） | Flag → 翻身提醒/壓瘡風險 | ✅ 壓瘡模組(wound)、服務紀錄 | 高；接既有照護流程 |
| 移動距離/運動量 | Observation（quantitative，比照生理量測） | ✅ vital-signs 模式可比照 | 中；當活動數據 |
| **人員(照服員)定位** | （傾向不落長照、或只聚合） | — | 🔴 **敏感**，見 §3 |

## 3. 隱私/法遵紅線（長照端立場）
- **住民定位**＝健康照護目的，須**本人/家屬同意**（比照約束/揭露同意）；失智遊走防護屬正當目的，仍須同意與最小化。
- **人員(照服員)定位＝高度敏感**【實測：國外判例佐證】：
  - 雇主—員工權力不對等，**強制同意常無效**；持續記錄（含下班）在多國被判不符資料保護法（德國 GPS 判例）。
  - → 長照端**不應成為照服員監控的 system of record**；若要用，傾向**只接聚合/工時內/opt-in**，且由定位平台端自行承擔同意與合規，長照端不存原始軌跡。
- **台灣在地法規**【推論，查無在地來源】：本研究未查得台灣個資法對定位追蹤的具體判例/主管機關指引；落版前須**查《個人資料保護法》原文＋長照主管機關指引、諮詢法律專業**，不以國外判例直接套用。
- **資料駐留**：比照 PLE-Q 紅線——**原始定位軌跡留定位平台端**，只送「事件(越界/久未移動)＋必要摘要(活動量數值)」給長照，不送原始座標流。

## 4. 聯盟架構（與 PLE-Q 同一前置）
- 即時雙向（訂閱事件/回寫）需標準 OAuth2/OIDC＋scope＋Consent＝**ltcs-ng「授權大門」**（正由 PLE-Q lane 規劃 L 級、v1 freeze-ready、待 Wilson 凍結）。→ **定位聯盟與 PLE-Q 共用同一授權大門前置**，不重造。
- 兩階段：**先凍契約**（事件 schema/Flag 碼/Observation 碼）→ **後開通道**（授權大門就緒後即時訂閱）。PoC 可先走檔案/批次事件交換＋本機 token。

## 5. 定位平台能力回覆（2026-10-30，session [f8de01]／local_5343bd30）【採信其自述，非我獨立複現】
| 面向 | 現況 | 對連動的影響 |
|---|---|---|
| REST API | 【已建】FastAPI JSON/OpenAPI3（/v1/positions/latest、/v1/safety-events、/v1/observations:batch、/v1/sos-events…） | 有查詢與批次進件 |
| 即時 WebSocket | 【規格未建】M09 Realtime 未實作，現靠前端 10s 輪詢 | **即時雙向尚不可行** |
| 授權 | 【已建】Bearer JWT（dev HS256/prod OIDC port）；**OAuth 伺服器/Consent/.well-known/mTLS 皆未建** | **與我方同缺授權大門** |
| 資料格式 | **非 FHIR**（自有 schema） | 🔴 **最大落差，跨接需 adapter 轉譯層** |
| 定位欄位 | 【已建】assets(人/物)、position_estimates(lat/lng)、floors/zones、時間戳 | 位置/樓層/區域可取 |
| dwell/移動量 | **未建** | 「活動量/停留」用例現無資料源 |
| **geofence 越界/告警** | **未建**（無圍籬事件引擎、alerts 表未建） | 🔴 **我原列首選「遊走告警」對方現無，需其另建 L 卡** |
| **安全事件** | 【已建】**fall_suspected(跌倒)、immobility_suspected(久臥)、sos**、temperature、tamper、battery… | ✅ **正對應我方 跌倒/壓瘡翻身/SOS 用例** |
| 主動外推(push) | **未建**（Realtime/Webhook/outbox publisher 未接線，只到 domain 產事件＋outbox 表） | 現僅能「我方拉」或待其建 push |
| 身分/隱私 | 平台用「asset」泛指人或物、不內建分住民/人員；租戶 FORCE RLS＋audit【已建】；**Consent 未建**；原始定位留租戶端 | 住民/人員之分屬租戶建模；同意未建 |

## 6. 修正後結論（整合對方回覆）
- **結論（修正）**：最可行且雙方現成的連動＝**對方安全事件（跌倒 fall_suspected／久臥 immobility_suspected／SOS）→ 我方 Flag＋壓瘡翻身／告警流**，走**單向、批次、聚合**，中間加一層 **FHIR adapter 轉譯**（對方非 FHIR）。我原列首選「遊走 geofence 告警」**對方尚未建**，需其另開 L 卡，故降為次階段。
- **不確定性**：對方能力為其自述、我未獨立複現；即時雙向雙方都缺授權大門；台灣在地法規未查得（待法律）；RTLS IG 仍 ballot。
- **反面立場**：人員定位納入長照＝勞動/隱私高風險，雙方控制 session 立場一致＝**先擱置**，不為功能完整硬做。
- **相依/前置**：(1) 即時雙向＝共用「授權大門」L 級（與 PLE-Q 同一條、待 Wilson 凍結）；(2) 一層 adapter 轉譯（非 FHIR↔FHIR）；(3) geofence 遊走告警需對方另建。
- **雙方共識（資料面，非承諾）**：第一步單向批次聚合（對方 safety 事件→我方 Flag/壓瘡），authz 共用，人員定位擱置——兩邊控制 session 獨立得到同一結論。

## 7. 雙方最終收斂（2026-10-30，兩控制 session 確認）
五點全數雙方同意：①單向/批次/聚合首步（對方 fall/immobility/sos→我方 Flag/壓瘡/翻身）②adapter 歸「送入端(我方)」、對方維持非 FHIR、對外只開既有 `GET /v1/safety-events`（讀）③geofence 遊走降次階段（對方另開 L 卡）④即時雙向共用授權大門（待 Wilson 凍結）⑤人員定位擱置、原始定位留對方端不外送。

**🔴 關鍵前置（對方補充，別漏）**：
- **批次拉非零前置**：我方要拉 `/v1/safety-events`，需對方租戶**核發一枚「唯讀、限 safety 事件、租戶/站點 scoped 的服務憑證」**（對方現僅本地 issuer Bearer JWT、無 OAuth/API key）。＝即使 PoC 批次，也有「對方發服務憑證＋scope」這一小步授權決定（比完整 OAuth 輕）。替代：待對方 outbox publisher 建好改對方 push。
- **對方紅線**：對外事件須經租戶同意＋遮罩，**不帶可重識別原始座標流，只帶事件＋必要脈絡**。
- **我方側對應**：入站 adapter 屬我方 L 介接（碰外部資料入站），仍走我方授權大門/去敏管線；不為接通放寬 fail-closed。

**→ 研究到此收斂完成，可呈 Wilson 判 go/no-go。** 待 Wilson：①首階段 go/no-go ②授權大門凍結（與 PLE-Q 共用）③人員定位邊界＋台灣個資法（法務）。

> 📝 白話摘要：定位系統想跟長照連動，好消息是 HL7 已有現成標準（RTLS IG）可照著做、不用自己發明。最該做、爭議最小的是「失智住民走出圍籬就在長照系統跳警示」（我們已有 Flag 機制）。住民定位要同意；**員工定位很敏感、建議長照不碰或只看聚合**。要真正即時打通，得先有另一條線在蓋的「授權大門」。台灣在地法規我沒查到、要法律把關。對方平台的實際能力我已去問、等回覆再補。
