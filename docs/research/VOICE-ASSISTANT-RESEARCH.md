# 語音／對話型助理「賈維斯」機制研究（ltcs-ng）

> 📌 **類型**：研究（🔍，read-only，**非施工、不觸發任何開發**）。產出日期：2026-11-14 台北。
> 🎯 **研究題目**：照服員能否「用語音打開任何功能、語音輸入、系統自動回話」——像賈維斯。**Wilson 明示：研究階段，不是立刻做。**
> 🧪 **方法**：語音市調分身 8 次獨立網路搜尋，全附出處。**誠實前提**：多數廠商不公開其 ASR／LLM 細節，架構細節多來自行銷/經銷資料；模型數字多為廠商自報、未經本專案獨立驗證，採用前須以自家長照音檔重新實測。
> 🔗 主規格對應：`SPEC-LTCS-MASTER-v3-20261114.md` §4。

---

## 1. 三種模式（最重要的分清：這是三種不同產品）

| 模式 | 做什麼 | 難度/風險 | 對 ltcs-ng |
|---|---|---|---|
| **A 環境抄寫**（Ambient scribe） | 被動聽多方對話→自動草擬病歷，人覆核簽署（Nuance DAX／Microsoft Dragon Copilot、Epic AI Charting、Suki/Abridge/Nabla/DeepScribe） | 最難、最高風險（多人分離、噪音、幻覺、隱私） | **先別做**（Phase 3 研究追蹤） |
| **B 指令導航＋記錄** | 喚醒詞→下指令操作畫面/填資料（Epic「Hey Epic」自 2018） | 中（指令文法脆弱、噪音易誤觸） | **主力、最務實起點**（符合你的需求） |
| **C 對話問答/住民端** | 一般語音助理問答、提醒、連繫人員（Amazon Alexa Smart Properties for Senior Living，2021起） | 唯讀問答最安全；住民端裝置另一回事 | 唯讀查詢可採；住民端裝置為未來 |

**產業現實查核**：業界多次指出「EHR 語音助理大規模落地還要好幾年」（指令文法脆、環境吵、誤觸就被棄用）。**跌倒語音通報沒有現成產品**，都是整合/夥伴工程（第三方安全硬體、研究試點）。

**設計結論**：你要的「開功能＋語音輸入＋系統回話」＝**主要是 Mode B**，日後再議 Mode A。**絕不從 Mode A（環境抄寫）起手。**

---

## 2. Web 應用參考架構（串接式／cascade，可稽核可換模組）

```
瀏覽器（照服員裝置）
  麥克風收音（getUserMedia；需 HTTPS，dev 可 localhost）→ WebSocket 串流
   → STT 語音轉文字（繁中文字，有逐字 partial + final）
   → NLU 意圖 = LLM function-calling（工具＝ltcs-ng「現有 API 端點」的 JSON schema）
        例：openScreen("vital_signs", residentId) / createRecord("adl_note",{...}) / queryRecord(...)
   → 政策/確認層（任何寫入前「唸回確認」——見 §4）
   → 執行（呼叫既有 BFF 端點 → FHIR 資源）
   → 回覆：TTS 語音 + 畫面同步（導航/填表）
```

**關鍵省力點**：意圖「隱含在 LLM 的工具選擇裡」，**通常不需另做一個古典意圖分類模型**；function-calling 直接把自由語音對映到你已註冊的函式＝**最小編碼最多事**，且每一層都產出可檢視文字＝可稽核、可做寫入前確認、可做 FHIR 驗證。

### 技術選項（具體）
- **收音/傳輸**：`navigator.mediaDevices.getUserMedia` + Web Audio API + WebSocket；需 HTTPS。
- **STT**：
  - Web Speech API（瀏覽器內建）：零建置、免費，但把音訊送瀏覽器廠商雲（Chrome→Google）＝**含個資 PHI 不可用**，只能做丟棄式 demo。
  - **Deepgram Nova-3**：串流延遲低（<~300ms）、可關鍵詞加權、可簽 BAA；繁中品質須自驗。
  - **Azure Speech**：繁中成熟、可簽 BAA、與 Azure TTS 生態整合佳。
  - **Whisper（雲 API）**：**不支援串流**＝不適合即時指令；自架 faster-whisper 可串流且可在地化（去除傳輸風險）。
- **LLM function-calling 層**：任何支援 tool-calling 的模型（GPT 系/Claude/可自架開源模型供在地 PHI）；每個 ltcs-ng 動作註冊為一個工具。
- **TTS**：Azure Neural TTS 台灣國語（`zh-TW`：HsiaoChen/YunJhe/HsiaoYu…）、Google Cloud TTS（`cmn-TW-*`）、ElevenLabs（台灣口音約 12 voice，須試聽）。
- **架構抉擇：串接 vs 語音對語音（S2S）**：S2S（OpenAI Realtime、Gemini Live）延遲低、保留語氣，**但約 10× 成本、高度鎖定單一廠商、文字層可稽核性弱、且沒有乾淨的文字檢查點做唸回確認與 FHIR 驗證**。**臨床系統要正確抓實體、可稽核、可換模組 → 串接式是正確預設。** S2S 留給未來住民端對話層。

---

## 3. 繁中／台語可行性

- **台灣國語（國語）——今天可行，但要選對引擎**：
  - 通用 Whisper-large-v3 在台灣國語表現較差、常吐簡體字。台灣專用模型可修正：**TEA-ASR-1.1**（2B 開源，原生繁體；開發者自報 CommonVoice-19 zh-TW 錯誤率 ~3.64 優於 Breeze-ASR-25 ~8.03、Whisper-large-v3 ~10.17）、**聯發科 Breeze-ASR-25**（Whisper 微調，宣稱準度 +~10%、code-switching +56%）。數字皆自報、須自驗。
  - 商用 **Azure／Google** 皆有扎實 `zh-TW` STT＋TTS，是 BAA 託管最快路徑。
- **台語（台語/Taigi）——弱且不成熟，列長期目標**：辨識準度遠低、各研究基準不可直接比較（MOE ~30.7%、Yating ~32.1%、Gemini3 Flash ~32.5% 錯誤率；Breeze Taigi 發音準度 ~59%）；**台語 TTS 幾乎無主流廠商**（僅賽微 Cyberon、Bronci 等在地與研究系統）。字形慣例（漢字 vs 台語本字）也是真問題。
- **建議**：先做台灣國語並以自家音檔實測；把「國台語夾雜（code-switching）」當真實輸入明確測試（連好模型都在此退化）；**早期不承諾台語原生輸入。**

---

## 4. 臨床語音安全紅線（設計硬約束，非功能）

1. **不做 AI 診斷/臨床建議**：只轉寫、導航、草擬；不推斷病名/治療/以權威回答醫療問題。每個臨床判斷與簽署由有照人類負責。
2. **寫入前唸回確認（核心安全閘）**：任何有副作用的動作（建/改 FHIR、送表、開醫囑）須**自然語言唸回並明確確認**才執行；唯讀查詢與導航免。這是最重要的控制，也是串接架構天然的檢查點。
3. **幻覺是頭號風險、字錯率會掩蓋它**：幻覺＝虛構音訊中沒有的整句；低 WER 仍可能出危險紀錄。覆核優先盯**藥物、過敏、診斷、否定句（「無胸痛」）、數量/劑量、說話者歸屬**。
4. **隱私/PHI/去識別**：Web Speech 與消費級雲 STT 不可用於 PHI；用可簽 BAA 廠商或自架；禁止廠商以你的資料訓練（寫進合約）。台灣屬 **PDPA 個資法**＋長照同意範疇，住民錄音視為敏感個資。
5. **同意**：擷取住民/病患語音前須明示且留存同意、可逐機構設定、麥克風開啟要有明顯指示。
6. **稽核軌跡**：每個語音動作記錄逐字稿、工具呼叫＋參數、確認事件、登入者、時間戳、產生的 FHIR 版本；稽核分析標記可疑樣式。
7. **低信心優雅退場**：STT/LLM 信心低或實體無法對映已知住民/欄位→請重說/給選項/轉人工，**絕不默默猜測後寫入（fail closed）**。
8. **預設人在迴路**：人覆核並簽署；AI 絕不自動簽署/自動送出臨床紀錄。

---

## 5. 可行分期（研究建議，待 Wilson 拍板）

| 階段 | 範圍 | 風險 | 結論 |
|---|---|---|---|
| **Phase 1 唯讀語音查詢＋導航** | 「打開 3 床生理測量」「今天 ADL 有誰」「陳先生最近血壓」——無寫入 | 低（錯了只是開錯畫面、重問） | **先做原型**，驗證辨識率/延遲/喚醒詞/函式註冊設計 |
| **Phase 2 語音輔助記錄（確認後寫）** | 語音填結構化資料（生理、ADL、意外快報），每筆唸回確認才寫 | 中（每個錯會污染紀錄） | **真正的產品**；限結構化表單、非自由敘事 |
| **Phase 3 環境抄寫** | 被動聽照服員-住民互動→自動草擬 | 最高（分離、噪音、幻覺、隱私） | **研究追蹤**，Phase 1-2 真場域驗證前不承諾 |

---

## 6. 風險與準度警語

醫療/長照術語（藥名、劑量、住民姓名、在地用語）→ 關鍵詞加權＋領域詞庫、用自家詞彙實測；吵雜環境（電視/多住民/走廊/重疊語音）＝指令 UI 被棄用主因，早期就地實測、考慮近講麥克風；口音/長者語音/言語障礙準度下降（長照族群正是難例）；國台語夾雜退化；串流 partial 比 batch 多 ~3–5% WER；幻覺≠WER（測安全欄位語義正確）；廠商不透明＋S2S 鎖定（串接可換設計保護你）；無現成跌倒/住民端語音產品。

---

## 7. 總結建議

ltcs-ng 近期可達目標＝**Mode B（指令導航＋確認後寫入記錄）**，走**串接式 STT→LLM function-calling→TTS**，**台灣國語優先**，以**唸回確認閘**為核心安全控制＋完整稽核；**Phase 1（唯讀）先做原型**（真正低風險），Phase 2 是真產品，Phase 3（環境抄寫）維持研究。**台語輸入與住民端對話/跌倒語音非早期承諾。** 每個模型數字採用前都要用自家長照音檔重新實測。

## 8. 殘留（誠實）
- 🔴 本報告為研究產出，未寫任何程式；台灣 PDPA／長照法規逐條合規、各廠商 BAA/資料落地條款需另做法規查證（本報告只點方向）。
- 🟠 所有模型準度數字為廠商/開發者自報，採用前須自家音檔實測。

## 9. 來源（市調分身實查 2026-11-14，節選）
Nuance DAX Copilot for Epic data sheet；Epic native AI charting（HLTH 2026-02）；「Hey Epic」（epic.com）；TechTarget「Broad use of EHR voice assistants still years away」；Amazon Alexa Smart Properties for Senior Living（BusinessWire 2021）；TEA-ASR-1.1 / taiwan-breeze-asr model cards（HuggingFace）；LangChain/AssemblyAI voice-agent architecture；Deepgram S2S vs cascade；Foley「HIPAA compliance risks with AI scribes」；arXiv「reliability of speech-to-text clinical documentation」。完整連結見市調分身原始回傳。
