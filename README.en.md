# LTCS-NG — Next-Generation Long-Term Care System

> **Status: P0 Proof-of-Concept (Beta / test version).** This is an early technical
> validation build, not a production system. It runs on demo data only — no real
> resident records. Features marked _Planned_ are on the roadmap and not yet built.

**Designed primarily for Taiwan residents.** LTCS-NG is a management platform for
long-term care institutions (home care, day care, and residential care), built to
speak an international medical data standard — **HL7 FHIR** — so it can exchange data
with modern health systems and bring international care-management practices into
Taiwan's long-term care.

---

## 2-minute overview video

[▶ Watch the 2-minute English overview](docs/demo/LTCS-NG_EN_demo_web.mp4)

_English explainer (~2:49). Illustrative concept; demo data only._

---

## What it does today (demonstrated in the build)

- **Care overview dashboard** — live KPIs, task-completion gauge, service mix.
- **Resident records** — individual case view backed by a FHIR clinical summary
  structure (names are masked in the demo).
- **Personnel & care-worker management** — staff by long-term-care role
  (care service worker, nurse, therapist, supervisor, social worker) with licence
  tracking.
- **Accreditation self-review** — self-assessment across the four official
  accreditation domains, by service type.
- **Regulation lookup** — query long-term-care regulations in context.
- **Four-package payment estimate** — an estimate helper (demonstration only).
- **SMART on FHIR security** — role and multi-tenant scoping enforced in the backend.

## Roadmap (Planned — not yet built)

- Electronic prescription management
- Telemedicine integration
- Wider international / cross-border medical use

## Technology

| Layer | Technology |
|---|---|
| FHIR canonical store | HAPI FHIR JPA + PostgreSQL |
| Business BFF / authorization | NestJS (TypeScript) — SMART on FHIR v2, per-tenant per-object authorization |
| Reliability | durable scheduler + outbox + retry/DLQ (BullMQ + Redis) |
| Frontend | React + TypeScript + Vite |
| Infrastructure | Docker Compose (Postgres / HAPI / Redis) |

## Running locally

```bash
cd infra && docker compose up -d        # Postgres + HAPI + Redis
cd ../backend && npm i && npm run start:dev
cd ../frontend && npm i && npm run dev
```

See `SPEC-BASELINE.md` and `PROJECT-NORTHSTAR.md` for scope and design basis. A
Traditional Chinese README is in `README.md`.

---

<sub>LTCS-NG is a proof-of-concept under active development. Nothing here constitutes
a medical device or a certified clinical system. "FHIR" refers to the HL7® FHIR®
standard; HL7 and FHIR are trademarks of Health Level Seven International.</sub>
