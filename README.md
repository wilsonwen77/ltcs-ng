# LTCS-NG — 第二代長照平台（P0 PoC）
> English: [README.en.md](README.en.md)

長照三合一（居家/日照/住宿）次世代平台。**全面 FHIR-native、企業級、資安升級**。
本階段為 **P0 技術驗證(PoC)**（Codex 第二輪：可 PoC、未凍結規格）。依據見 `SPEC-BASELINE.md`、`PROJECT-NORTHSTAR.md`。

## 技術棧（企業級，本機可跑）
| 層 | 技術 |
|---|---|
| FHIR canonical store | **HAPI FHIR JPA + PostgreSQL**（docker） |
| 業務 BFF / 授權 | **NestJS (TypeScript)** — SMART on FHIR v2、租戶逐物件授權 |
| 可靠性 | durable scheduler + outbox + retry/DLQ（BullMQ + Redis） |
| 前端 | **React + TypeScript + Vite** |
| 基礎設施 | Docker Compose（Postgres/HAPI/Redis） |

## 目錄（單一寫入者分工，QF-05）
```
ltcs-ng/
├─ infra/            # docker-compose、HAPI 設定、IG 套件鎖定   (子代理1)
├─ backend/          # NestJS BFF：SMART 授權、租戶隔離、代理   (子代理2)
├─ frontend/         # React PoC：登入、個案清單縱向切片        (子代理3)
├─ reliability/      # scheduler/outbox/retry/DLQ + 到期掃描     (子代理4)
├─ packages/fhir-ig/ # 自家 IG：StructureDefinition/ValueSet     (子代理4)
├─ docs/             # ADR、CapabilityStatement、遷移契約
├─ SPEC-BASELINE.md  PROJECT-NORTHSTAR.md
```

## P0 PoC 驗收（Codex 三必補）
1. conformance 基線鎖版本/hash + CapabilityStatement。
2. **雙租戶越權攻防：任一跨租戶可見即 FAIL**（故意違規被擋實證）。
3. 可靠性骨幹：Subscription 漏訊補回、申報逾時重送、重複掃藥防重、到期掃描。

## 啟動（待各元件就緒）
```bash
cd infra && docker compose up -d        # Postgres + HAPI + Redis
cd ../backend && npm i && npm run start:dev
cd ../frontend && npm i && npm run dev
```
