# ltcs-ng — Codex project adapter

Canonical policy: `C:/Users/Administrator/.claude/HIGHEST-CONSTITUTION.md`
Project root: `D:/life/ltcs-ng`
Project ID: `ltcs-ng`
Active authority: `D:/life/ltcs-ng/.claude/intent/ACTIVE.md`

## Unified project workflow

- Document registry and change notices: `D:/life/ltcs-ng/docs/DOC-REGISTRY.md`.
- Project workflow overlay: `D:/life/ltcs-ng/docs/WORKFLOW-11.md`; it adds this project's north-star/spec/module anchors to the global cadence in `C:/Users/Administrator/.claude/skills/qf-development-standard/references/standard.md` section 0.
- At task intake or a safe handoff, read the registry plus workflow before dependent work. Existing Sessions do not hot-reload; active commands continue, then adopt the recorded version.
- Ordinary implementation stays in the self-test/fix loop. Non-author review is batched at module acceptance and integration/delivery; high-risk boundaries get one concentrated pre-crossing review. Do not restore a generic per-edit reviewer loop.

## Program-envelope operation

- When the active intent has `intentMode: program-envelope`, the root controller may issue direct child packets inside its Exact targets without asking Wilson to rewrite the intent for each batch.
- Validate every packet with `node C:/Users/Administrator/.claude/scripts/validate-cross-session-packet.mjs --packet <packet> --phase dispatch --project-id ltcs-ng --project-root D:/life/ltcs-ng --task-id <child-task-id> --verify-paths` before work starts.
- Before launching two or more children, create `qf-cross-session-batch.v1` with their packet paths and run the same validator with `--packet <batch> --phase batch --project-id ltcs-ng --project-root D:/life/ltcs-ng --verify-paths`; any overlap or excess concurrency blocks the whole batch.
- Concurrent child tasks must have disjoint writer targets. Shared schema, contracts, lockfiles and integration files stay with one named writer or run serially.
- Child packets can narrow authority only. Production, external publication, credentials, destructive database work, real-person data, money, legal/privacy decisions and architecture north-star changes still require Wilson.

## Delivery

- Preserve existing files and other writers' changes. Do not reset, checkout or stash their work.
- M/L work adds a task-linked test and returns a result receipt. The controller independently reruns material checks and resolves Critical/Major findings before acceptance.
- Follow the global communication protocol and close with verified work, residuals and next action.
