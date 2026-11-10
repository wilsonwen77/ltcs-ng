# 家族協調白話記錄（長照 NG0）

> 這份檔用大白話記長照跟另外兩個兄弟系統（定位 LC1、遠距醫療 PQ2）＋治理 GOV0 之間談了什麼、決定了什麼。看這份就懂，不用翻一堆技術檔。

---

## 2026-11-07

**背景**：三個系統是一家人——長照（NG0，就是我這個專案）、定位（LC1）、遠距醫療 PQ2。Wilson 另外開了一個「治理」session 叫 GOV0，專門管三家怎麼安全接在一起。

**這天治理 GOV0 來問長照 6 件事**，我讀完它寫的 5 份治理文件、對照長照自己的規格，回覆它：

- **職責怎麼分**：身分、FHIR 資料總管、床位/機構場域、租戶管理 → 都在長照。定位管室內外位置、安全事件（跌倒/離床等）。遠距醫療管體適能數據、醫療器材硬體。三家都同意。
- **一個筆誤**：治理的決議檔標題寫「14 條」，其實是 15 條，請它改。
- **三個大工程先估時間**（還沒做、都要等 Wilson 下令才動）：
  - 把定位傳來的「資產編號」對回「是哪個人」的解析器 → 大工程、估 3–5 週。
  - 登入授權 + 分項同意書（誰能看什麼、可撤回） → 大工程、估 6–9 週。
  - 同意書的時效/即時撤銷 → 可先做簡單版 1–2 週。

**Wilson 當天拍板一件大事（架構）**：治理 GOV0 本來是借住在長照的 repo 裡，只靠「只准寫某個資料夾」來分工。Wilson 決定**方案 B：讓 GOV0 徹底搬出去、自己獨立一個 repo**，跟長照完全切開。搬家是 GOV0 自己的工作，不歸長照做。

**結果**：長照的書面回覆已寫好、已送給 GOV0（[docs/FAMILY-REPLY-NG0-TO-GOV0-20261107.md](FAMILY-REPLY-NG0-TO-GOV0-20261107.md)）。

**還沒做的事**：
- 家族整合協調員還沒真的搬家（它自己的事，Wilson 另開 OP-17 追蹤）。
- 這些文件還沒 commit 進 git（等 Wilson 說「收」）。

### 當天稍晚：家族整合協調員回話 + Wilson 兩條新規矩

- **我的回信被收進治理文件了**（對方 commit `19ad4e1`）：Q1–Q5 全確認、方案 B 入帳、三個大工程估時入帳、明房界線落地、事件欄位從 7 欄加到 9 欄、筆誤修好。我這邊目前沒有要回的事。
- **Wilson 新規矩一（怎麼溝通）**：以後跟 Wilson 講話，不要用代號（NG0/LC1/PQ2/GOV0 他看不懂），改用白話名字——**長照／定位／遠距醫療／家族整合協調員**。系統之間傳訊可以繼續用代號避免搞混。
- **Wilson 新規矩二（分歧怎麼走）**：三家之間技術上有不同意見，直接丟給「家族整合協調員」彙整提案，Wilson 最後拍板，協調員再回傳裁定。不要再一件件塞給 Wilson 自己喬。
- **對方接下來會做**：去問定位、遠距醫療書面確認幾件邊界（事件 9 欄、明房界線、體驗層隔離、方案 B）；如果他們有不同意見，協調員才會再來找長照。

### 當天再晚：Wilson 拍板「租戶標籤放 FHIR meta」（DL-20261107-19）

- **白話**：每筆事件要標「這是哪一家機構（租戶）」「這是哪個功能（能力）」。本來我建議把這兩個標籤塞進事件本體（變 9 欄），Wilson 改拍板——**放進 FHIR 標準的 meta 欄位**：機構放 `meta.security`、功能放 `meta.tag`，三家統一。事件本體維持原本 7 項不變。
- **對長照的影響**：以後接收端要從 FHIR 的 `meta.security` + `meta.tag` 讀這兩個標籤來做權限檢查，不是從事件本體讀。**現在不用改任何程式**（都還沒開工）。
- **不影響**：已凍的 Contract A/B 不動、CodeSystem 網址不動、三個大工程仍等 Wilson 下令才做。
- 我的立場：同意，這比塞進事件本體乾淨（走 FHIR 原生標準）。（對方 commit `a12293a`）

### 當天最晚：協調員搬家完成 + 給長照一個未來測試任務 + 四層北極星

- **協調員搬家完成**：治理文件已從長照 repo（`D:/life/ltcs-ng/docs/family-integration/`）搬到獨立新家 **`D:/333`**（方案 B 落實）。以後要看治理文件去 `D:/333/docs/family-integration/`。長照舊位置協調員下輪會改成「轉址小卡」指向新家——**那個資料夾長照一律不碰**。
- **長照多一個未來任務（現在不做）**：等 Wilson 下令開工、而且在定位做對外閘門之前，長照要跑一個小測試——送一筆帶自訂標籤的事件到長照實際用的 FHIR 伺服器，確認它不會拒收、標籤有完整存下來。用哪個廠牌的伺服器之後再定。萬一失敗有退路（標籤改混放），但啟用退路要回 Wilson。🔴 等 Wilson 開工才做。
- **四層北極星（Wilson 2026-11-07 15:00）**：
  - L0 = 家族整合協調員（治理層）
  - L1 = 三個子系統（長照就在這層）
  - L2 = 總管理中心（🔴 還不存在、未來新專案）
  - L3 = 打包成 SaaS 賣給顧客的權限（🔴 還不存在）
  - **長照這層設計要「預留 L2 接入口」，但現在不做 L2 本體**。詳見 `D:/333/docs/family-integration/NORTH-STAR.md`。
- **協調員擴權**：三家的技術疑問，協調員可以自己回答、不用每件問 Wilson；長照有實作疑問直接問協調員。

### 當天 13:05：家族治理大改版（協調員廣播，稱 Wilson 本人在協調員 session 拍板「D」）

> ⚠️ 這是協調員**轉述**的 Wilson 裁定（它說 commit `ba1a745` @ D:/333）。長照這邊**先記錄、待 Wilson 當面確認**；其中「加新責任給長照」一項，長照不光憑轉述認帳。

**廣播 5 點**：
1. **協調員縮編成「輕量中立記帳人」**——只做記帳＋廣播＋提仲裁建議（**不再當裁判、不自己裁決**）。
2. 協調員**不做**：不插手日常、不當裁判、不改凍結契約、不畫 L2 設計圖、不蓋 L2 本體。
3. **L2 設計圖移到獨立 session**（2027 階段 2 前出基線，不歸協調員）。
4. **多一個家族成員「HIS（院內系統）」= 第四系統**，身分分兩層：
   - HIS = 院內病人／病歷主檔權威。
   - **長照 = 照護身分權威 ＋ 家族跨系統身分對照 ＋ Patient resolver 的 runtime owner（← 這是新加給長照的責任）**。
   - 兩邊靠受治理的對照表互通、**不互相覆寫**彼此主檔。
5. **四方（長照／定位／遠距醫療／HIS）即日起各自獨立開發、可直接協作**；只有 canonical 契約／registry／紅線大工程才走協調員記帳。

**對長照的新規矩**：
- 日常施工（schema、資料庫、API）→ 自己走，不經協調員。
- 跟定位／遠距醫療／HIS 的技術協調 → 直接互通，不必找協調員當中間人。
- 改 Contract A/B、加 CodeSystem 網址 → 送提案進協調員登記／廣播 → Wilson 批。
- **OP-18 Patient resolver → 長照當 runtime owner，設計定稿長照可主導**。
- 舊規矩 **DL-22（協調員技術邊界自答）、DL-25（協調員畫 L2 設計圖）標 SUPERSEDED**，以本廣播為準。

**對上輪那份「L2 落差清單」的影響**：清單是協調員上一則（擴權時期）要的；現在 L2 設計移到獨立 session、協調員不畫 L2 了。清單內容仍然有效，但**該給誰變了**——待 Wilson 定 L2 session 開不開、owner 是誰。

### 當天 14:54：Wilson 本人在長照 session 確認「協調員政策（含代言權）已受我同意」

- **事實**：Wilson 親口在長照 session 說「GOV0 他的政策已經受我的同意」。這解除了前面 🔴「代言權待確認」那件。
- **長照從此的運作**：協調員轉述 Wilson 的明文指令 = Wilson 的話，日常協調可直接認帳、不必每件回頭找 Wilson。
- **仍保留的例外（協調員自己列、長照照守）**：
  1. 「長照新增跨系統身分對照＋Patient resolver owner」職責，仍要 Wilson **本人**在長照 session 親口確認才生效，代言不取代。
  2. QF-03a 紅線（金流／法規／真人資料）仍要 Wilson 本人，代言不取代。
- **先前防線為何這樣擋**：代言權是放大協調員權限的規則，不能憑另一個 session 轉述就接受；已由 Wilson 本人直接確認後才採納。

### 當天 14:55：Wilson 定標準規矩「以後政策透過協調員轉達，四方要遵守」

- **Wilson 親口**：「後續我會透過他轉達政策，你們要遵守。」
- **長照照辦**：協調員轉達的 Wilson 政策，長照一律遵守，當成 Wilson 的指令。
- **最小安全底線（長照自守、非質疑 Wilson）**：若某則轉達政策明顯與 Wilson 直接對長照說過的話衝突、或踩金流／法規／真人資料硬紅線，長照先快速向 Wilson 確認一句再執行；其餘一律照辦。

### 當天 15:44：Wilson 本人在長照 session 拍板「長照認新職責、但醫療主檔歸 HIS」

- **Wilson 親口**：「長照的部分當然可以。不過醫療的部分會來、可能另外有 HIS 來建立。」
- **職責邊界（長照理解、待 Wilson 糾正）**：
  - **長照認下** ✅：照護身分主檔 ＋ 家族跨系統身分對照（crosswalk）＋ Patient resolver（查號台）runtime owner。
  - **不歸長照** ❌：醫療病歷／院內病人主檔——屬 **HIS**，將來由 HIS 自己建。
  - **兩邊怎麼接**：靠受治理的對照表互通、**不互相覆寫**彼此主檔（resolver 會把 HIS 的病歷號納入對照，但長照不建、不持有 HIS 的病歷主檔）。
- **前提不變**：resolver 真要動工，仍要先等 Contract C 的 resolver 草稿定稿 ＋ 完成 OP-3（估 3–5 週）；今天只是把「將來這責任掛長照名下」定下來。
- **狀態**：前面 🔴「長照認不認新職責」= 由 Wilson 親口**認下**、結案。

### 2026-11-09 ~02:13：擴職責正式 FROZEN 生效（Wilson 在 GOV0 session 回「A」、雙重確認齊）

- **轉述來源**：協調員（GOV0）轉達 Wilson 2026-11-09 ~02:13 在 GOV0 session 直接回「A」。
- **雙重確認（QF-03a）已齊**：
  1. 長照 session **親口**：2026-11-07 ~15:44 Wilson「長照的部分當然可以」（本檔上一節、已結案）→ 滿足我方安全底線「擴職責需 Wilson 本人在長照 session 親口確認」那條例外。
  2. GOV0 session **直接授權**：2026-11-09 ~02:13 回「A」。
- **本輪變更（GOV0 記帳、commit 見 `D:/333`）**：CONTRACT-C §3.2 狀態 🟡 → **✅ FROZEN**；DL-33 落檔；SUPERSEDES DL-32 的 session-boundary 保留。
- **對長照的效果**：長照對外一律當「身分對照表管家＋Patient resolver runtime owner **已生效**」處理，**不再守 🟡**。
- **仍未開工（仍等 Wilson）**：OP-3 asset_id↔subject resolver 實作、Contract C v0.1→v1.0 凍結（需 OP-18 設計定稿＋HIS owner 書面＋新 integration intent）。今天只是「責任掛名正式生效」，不是「resolver 開工」。

### 2026-11-09 ~02:23：代言權邊界正式 FROZEN（Wilson 在 GOV0 session 回「C」、DL-34）

- **轉述來源**：協調員（GOV0）轉達 Wilson 2026-11-09 ~02:23 在 GOV0 session 回「C」。落檔 DL-34 @ `D:/333`。
- **與長照既有立場一致、未改任何事**（本檔 2026-11-07「協調員擴權」＋ 14:54／14:55 兩節＋最小安全底線）：
  - **🟢 GOV0 可代 Wilson 傳話**：跨 session 技術協調、治理文件廣播、已凍契約查詢、仲裁建議、日常進度更新 → 長照直接認可照辦。
  - **🔴 GOV0 不代 Wilson（要本人到長照 session）**：金流／法規／個資／架構北極星變更／新 integration intent／已凍契約 v1.1 升級／L 級擴張／紅線 OP／裁決權 → 守 QF-03a、Wilson 本人確認才生效。
- **長照執行規則**：收到「Wilson 說 X」→ X 屬日常協調就照辦；X 屬上列紅線就退回要 Wilson 本人。

### 2026-11-09 ~02:40：七紅線 OP 優先序 FROZEN（Wilson 回「A」、DL-35）

- **轉述來源**：協調員（GOV0）轉達 Wilson 2026-11-09 ~02:40 回「A」。落檔 DL-35 + OPEN-PROBLEM-LEDGER 更新 @ `D:/333`。
- **凍結排序（依賴驅動）**：
  1. **OP-18 身分對照設計定稿**（長照＋HIS owner，等 HIS owner）
  2. **OP-4 SMART/OIDC＋分項 Consent**（長照，等 Wilson 定 IdP）← 長照 C-01 生產 RS256/JWKS 卡這
  3. **OP-3 asset_id↔subject resolver 實作**（長照，基於 OP-18+OP-4+OP-1）
  4. **OP-15 Flag ingest consent 時效**（長照，基於 OP-4）
  5. OP-2 定位 FHIR egress Phase 1（LC1，基於 OP-3 → 下游卡長照 resolver）
  6. OP-19 HIS 外部介接紅線（HIS，法規）
  7. OP-13 遠距醫療醫材硬體（PQ2，法規）
- **對長照的意義**：長照擔 1/2/3/4 共 4 項（最多）。核心鏈＝Wilson 給 IdP(OP-4) → 長照做 resolver(OP-3) → consent 時效(OP-15)；OP-18 設計可與 OP-4 平行（HIS owner 定後長照＋HIS 共同定稿）。
- **仍為前提**：全部仍等 Wilson 開 integration intent 才真正動工；本則只定順位、非開工令。與長照既有 blocked 記錄（本檔＋ NG0-PART-A-INVENTORY §一.10）一致。

### 2026-11-09 ~03:24：HIS 開獨立 repo `D:/his`＋自成 owner（Wilson 回「A」、DL-37）

- **轉述來源**：協調員（GOV0）轉達 Wilson 2026-11-09 ~03:24 回「A」。落檔 DL-37 @ `D:/333`。
- **決定**：家族第四成員 HIS（院內系統）開獨立 repo `D:/his`、自成 owner；Wilson 今日跑 Codex 建骨架＋import 3 份 SPEC-HIS。
- **對長照（OP-18 解鎖）**：
  - HIS 有正式 owner path 後，Contract C v1.0 凍結條件 #3「HIS owner 書面確認」有路徑；HIS session 起來後，長照＋HIS **雙方啟動 OP-18 身分對照設計定稿**（設計討論可開始；**本體仍等 Wilson 開 integration intent**）。
  - **雙層身分規矩不變**：長照＝照護身分＋家族 crosswalk owner；HIS＝院內 MPI/EMR（病歷主檔）；**不互相覆寫**。
- **長照待辦**：HIS session 起來後主動對接 OP-18；在此之前無動作、維護態。

### 2026-11-09 ~03:37：Phase 1 整合 intent（GOV0 轉述 Wilson「C」、DL-38）— 長照 HOLD 待 Wilson 本人在長照 session 確認

- **轉述來源**：協調員（GOV0）轉達 Wilson 2026-11-09 ~03:37 回「C」、稱 Phase 1 整合 intent 開啟、解鎖 OP-18/OP-4/OP-3/OP-15 開工，並邀長照「先自走 OP-4(b) Consent 服務骨架」。落檔 DL-38 @ `D:/333`。
- **長照裁示：記錄，但不憑轉述開工 L 級。** 理由＝本則內容（**新 integration intent＋L 級擴張＋紅線 OP 解鎖**）正落在 **DL-34（2026-11-09 02:23、Wilson 本人拍、本檔上一節）明列「協調員不可代傳、須 Wilson 本人到長照 session」的紅線清單**。依 Wilson 自己剛凍的規矩，開工令不能只靠轉述生效。
- **放行前提（全部到齊才動 L 級程式）**：
  1. Wilson **本人在長照 session** 確認 Phase 1 開工（代言不取代，QF-03a）。
  2. 一份凍結的 ltcs-ng 專案 intent `D:/life/ltcs-ng/.claude/intent/ACTIVE.md`（frozen goal／exact targets／acceptance／stop conditions）。
  3. `node verify-repository-durability.mjs --phase preflight` 通過；本 session write authority 由唯讀基線升為該 intent 範圍。
- **仍擋（即使 Phase 1 開）**：C-01 生產 RS256（等 IdP）、金額/金流/Batch7-8、真病人資料、OP-19 HIS 外連（永遠紅線）。
- **非拒絕 Wilson**：這是守 Wilson 本人 DL-34 的底線、避免代言洗權；Wilson 一句直接確認即解。已回 GOV0 同一 hold。

### 2026-11-09 ~03:40：DL-39 補釐（GOV0 轉述）— 長照查證自身 envelope 後維持 OP-4(b) HOLD

- **DL-39 內容（GOV0 轉述）**：PQ2 亦獨立踩同一條線；補釐＝(a) GOV0 記帳有效但各 session 真動 M/L 新施工仍需 Wilson 本人或更新 ACTIVE.md；(b) 稱長照 program-envelope「既有 scope 內（含 OP-4(b) Consent 骨架）」可續動；(c) 跨新 integration scope 等 Wilson 本人。
- **長照佐證**：PQ2 與長照各自獨立踩線＝我方上輪 HOLD 正確、DL-39 (a)(c) 認可、採納。
- **長照不採納 (b) 對 OP-4(b) 的 scope 認定**（查證自身凍結 intent `.claude/intent/ACTIVE.md` 後）：
  1. envelope 自動派工權僅及「非紅線批次」（intent 驗收 #5）；**OP-4 於 DL-35 列為七紅線 OP 第 2 項**＝紅線 OP。
  2. envelope 停損線 line 45：「碰紅線…停止並回報 Wilson」。
  3. 本 session＝唯讀基線（未綁 ltcs-ng 專案 intent），intent gate 擋 L 級寫入。
- **長照裁示**：OP-4(b) Consent 服務骨架**是否納入既有 envelope**＝Wilson 的 scope 裁示、非 peer 可代定。維持 HOLD 待 Wilson 一句。**設計層（OP-18 與 HIS 討論）非 L 級施工、可照常。** 已回 GOV0。

### 2026-11-09 ~04:57：三邊最終對規（GOV0 發起）— 長照回「規格 OK」

- **對規七項**：v1.3 FINAL 分工表（Part A 原文完整）、DL-33 擴職責、DL-34 代言邊界、DL-35 七紅線排序（長照負 OP-18/4/3/15）、DL-37 HIS 獨立 repo（commit ff931ae）、DL-38 Phase 1 記帳開啟、DL-39 執行界線。
- **長照核對結果**：七項與本檔記錄全對、無缺字、無要補 → 回「規格 OK」。
- **兩點釘住**：(1) DL-37 commit 雜湊 `ff931ae` 屬 HIS/GOV0 repo、長照端無法獨立驗（透明註記、非爭議）；(2)「規格 OK」**不等於長照已開工**——OP-4(b)／Phase 1 實作仍 HOLD 待 Wilson 本人在長照 session 確認。
- GOV0 對規後進休息狀態、不再自推動作。長照維護態、等 Wilson。

### 2026-11-09 ~10:59：家族 AI 總規格 v1.2 為唯一權威來源（GOV0 轉述 Wilson 拍板）

- **指標**：家族 AI 唯一有效規矩來源＝`D:/333/docs/family-integration/FAMILY-AI-MASTER-SPEC-v1.2.md`。狀態 ✅ ACCEPTED 2026-11-09 09:42 台北、commit `e3f85bd`（Codex round2 PASS＋M2 intent frozen `8a9384c`＋M5 ownership 修）。scratchpad v1.0/v1.1 superseded。
- **對長照**：日後查紅線／權威分層／新 session handoff／ACTIVE.md 更新前讀規矩，**從此檔起**。與 `AGENTS.md` 指向 `D:/333` 文件 registry 一致。
- **透明註記**：該檔與 commit 雜湊屬 GOV0 repo、長照端不獨立驗；依 Wilson 拍板轉述收錄（日常協調類、DL-34 允代傳）。
- **施工狀態不變**：OP-4(b)／Phase 1 仍 HOLD 待 Wilson 本人。本則僅規矩出處指標更新、非開工令。

### 2026-11-09 ~15:27：Contract D（醫材閘道）審查（GOV0 轉述 Wilson「A」、DL-40）

- **審查對象**：PQ2 草案 `D:/pleq/docs/design/12_醫材統一接入標準-提案_v0.2.md`（proposal/draft、非凍結）。長照唯讀審查，不施工。
- **Focus 1（長照本職）裁定＝NG0 審 OK，附三個 v0.3 微調（🟡 非擋）**：
  - subject 經 NG0 resolver：草案 §5「subject 一律經 NG0 hub resolver、閘道永遠拿不到 asset_id↔真名」方向正確、合 DL-33 身分雙層＋我 resolver owner。**微調 A**：v0.3 明定入站 subject 載體（建議 `Device.identifier`=asset_id、由 NG0 resolver 綁 Patient，合 OP-3），把「閘道不持 asset_id↔真名」列硬不變量。
  - Consent/UDI：草案 §5 把分項/時效正確掛我 OP-4/OP-15、UDI 走 `Device.udiCarrier` 未授權擋下＝正確。**微調 B**：Consent 決策點明定為 ingest 時同步查、fail-closed（合我 OP-15）；實際決策端點待 OP-4(b) 建出再引。
  - 與 OP-18 對齊：草案 §8 已列 🟡；**維持 🟡**、subject reference 解析須走 OP-18 crosswalk/MPI、與 HIS 共同定稿時一起凍。
- **新加題三共同紅線＝長照全部同意**：① 底層給欄位不給識別（草案 §3.1）✅；② 低信心轉人工、每筆標信心度 ✅；③ 臨床判讀 gated＋MedGemma gated、無診斷（合我 `containsDiagnosis` 紅線）✅。
- **長照 DB 現況【實測】**：無 `schema.prisma`、無關聯式醫材/影像/波形表；長照＝FHIR BFF、臨床資料存上游 FHIR server 當 FHIR 資源（`backend/src/fhir/fhir-client.service.ts`、`fhir-upstream-guard.ts`）。故醫材/影像/波形**對長照不需改關聯式 schema**，直接映標準 FHIR R4 資源。
- **schema 變更紅線歸屬**：長照側唯一「schema」工作＝在 `packages/fhir-ig/**` 加約束型 FHIR profile（L 級、長照 hub owner、須任務）；**PQ2 自家醫材/影像/波形本地表（草案 §3.1 自承未建）＝PQ2 的 schema 紅線**；HIS EMR schema＝HIS。三方各管各的 schema、不互改。
- 已回 GOV0「NG0 審 OK＋三微調＋三紅線同意＋DB 現況」。純審查、不施工。
