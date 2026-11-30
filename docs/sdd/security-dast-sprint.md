# Security Team agent — sprint-scoped DAST (business-logic, cross-tenant)

Status: DRAFT — awaiting owner go-ahead on build tasks
Date: 2026-11-30
Companion to: `security-team-agent.md` (core pipeline T1–T8), `security-dast` skill (unauthenticated DAST, T8)

## Why

The core pipeline's DAST phase tests the **unauthenticated surface only** (GET/HEAD, no sessions).
The highest-value business-logic risk of a multi-tenant product — **cross-tenant
authorization (IDOR)** — is invisible without logged-in accounts from different
tenants. Industry practice (FTEL-CSOC per-release pentests) covers exactly this layer:
a test-account matrix (≥2 tenants) + a per-sprint feature checklist + request replay
with cross-tenant resource identifiers. This spec adds that layer to the pipeline as an
optional run phase.

## What it is

A new optional run phase **`dast-sprint`** + new skill **`security-dast-sprint`** +
owner-gated command **`/sprint <target>`**. It:

1. logs in with N owner-provided test accounts (distinct tenants), captures sessions
2. executes six test patterns (P1–P6 below) against the sprint's feature checklist
3. emits findings blocks in the **existing** findings format (ids `SPR-###`) — scoring
   and report phases are unchanged and ingest them as-is
4. honours the full T8 safety surface plus four new rules (account budget,
   destructive blacklist, data minimization, credential hygiene)

It runs **after** the unauthenticated DAST phase in the same run, or standalone via
`/sprint`. No test accounts + checklist → the phase is skipped, not failed.

## Inputs (owner provides at run time)

| Input | Form | Notes |
|---|---|---|
| Target URL | `https://…` | same resolved-host gate as T8 |
| Test accounts | ≥2 accounts from **different tenants** (user/pass pairs) | stored in the run dir as `accounts.json` `0600`; never copied into findings/evidence |
| Sprint checklist | list of features with entry points (UI path, GraphQL operation names, resource types) | may be pulled from Confluence/JIRA via MCP when the owner supplies the page/issue ids |
| RoE (extended) | host + path allowlist, methods, **write-whitelist** | can only tighten T8 defaults; write ops refused unless named individually |

## Test patterns

| # | Pattern | Method |
|---|---|---|
| P1 | Cross-tenant IDOR | session of tenant A + request referencing a resource identifier owned by tenant B (dataset/urn/database/share/file ids) → record what is returned; always paired with the same-tenant negative control |
| P2 | Tenant-header override | session A + `Organization: <tenant B>` (or the product's tenant selector header) → does data from B come back? |
| P3 | Share-link exposure | share links / public tokens created by A → probe with session B and unauthenticated (feature-driven: e.g. v5.6.0 Share Link) |
| P4 | New-operation sweep | every GraphQL operation / endpoint listed in the sprint checklist → authz probe + cross-tenant variant |
| P5 | Cross-tenant state mutation | **only** operations explicitly whitelisted in the RoE; default REFUSED → `UNTESTED-ROE-BOUND`. Destructive ops (delete/archive/unshare/…) are refused even when whitelisted by category — a name-level whitelist is required |
| P6 | Negative controls | mandatory for every P1–P5 positive: the same request against same-tenant resources (or without the tenant header) proving the delta is caused by the tenant crossing, not a general misconfiguration |

Every positive finding carries request/response evidence with secrets, credentials and
tenant data **redacted/truncated** (identifiers + first N rows only).

## Safety surface

Inherited unchanged from the `security-dast` skill (T8): RoE can only tighten
(rps ≤ 5, write methods refused by default), resolved-address gate with hard-deny
ranges, redirect re-resolve + re-classify, 5xx-burst auto-stop, REFUSED trust record,
`UNTESTED-ROE-BOUND` logging, two-step owner confirmation, evidence staging, 30-min
ceiling.

New (sprint-scoped only):
1. **Account budget** — per-account request cap (default 200; owner may tighten) to avoid rate-limit/lockout flags.
2. **Destructive blacklist** — a category list (delete, archive, unshare, revoke, transfer-ownership, …) is refused at name level even when an RoE whitelist matches a broader pattern; the whitelist must name exact operations.
3. **Data minimization** — evidence stores identifiers + first 20 rows/fields of any dataset response; full payloads are dropped.
4. **Credential hygiene** — accounts live only in `<run-dir>/accounts.json` (`0600`, created by the runner, purged with the run); session tokens captured at run start and explicitly logged-out/discarded at end; both are redaction-class-1 (same treatment as secrets).

## Integration

- **Skill**: `.opencode/skills/security-dast-sprint/SKILL.md` — playbook P1–P6, hard rules
  (references the T8 safety-primitives section of `security-dast` by name, does not copy it),
  output format = the standard findings block with id prefix `SPR-`.
- **State machine** (`src/security/run.ts`): `dast-sprint` added to `Discipline`, run order
  after `dast`, optional — skipped with a progress line when the run config lacks
  accounts+checklist. Same per-run chain, same failure isolation, same budget rules.
- **Command**: `/sprint <target>` — owner-gated, two-step confirm listing accounts (ids only),
  checklist summary and the RoE (incl. write-whitelist) before start. Also selectable as an
  extra phase when starting a full `/security` run (config flag `sprint: {accounts, checklist, ...}`).
- **Scoring / report**: no changes — `SPR-###` findings flow through the existing pipeline.
  The report's DAST section gains a subsection label "authenticated sprint scope" when present.

## Calibration

First live run: target the release environment the owner designates (staging once stable,
else QA), with the owner's test accounts and the current sprint's feature checklist
(v5.6.0: Share Link, Cold Pool partition copy/display, Metadata tags & groups,
project switching, Ticket changes). Acceptance: each pattern executed or explicitly
`UNTESTED-ROE-BOUND`/REFUSED with a trust record; all positives redaction-verified;
findings join a normal report.

## Constraints / dependencies

- Requires owner-provided test accounts in **distinct tenants** — nothing the code can self-provision.
- CADS-internal targets need the VPN up for the run duration (`vpn-run`), torn down at the end.
- The Confluence test-data page for the STAG env (shared metadata) is the source for the
  calibration accounts — fetch when the owner's VPN is available.

## Tasks

1. **T1 — spec** (this file): finalise wording, review gate. → done (this document).
2. **T2 — skill `security-dast-sprint`**: write `.opencode/skills/security-dast-sprint/SKILL.md` from this spec: P1–P6 playbook with concrete per-step instructions (request construction, replay, control, evidence capture), the four new hard rules, `SPR-###` output block format, abort/refusal logging. Acceptance: a worker reading only the skill can execute a sprint run against any multi-tenant HTTP(S) product without asking the manager for method.
3. **T3 — run integration**: `dast-sprint` discipline in `src/security/run.ts` (order after `dast`, skip-with-progress-line when inputs absent, accounts.json `0600` lifecycle, per-account budget counter in the run state), `/sprint <target>` command with two-step confirm (accounts shown as ids only), run-config plumbing. Unit tests: skip path, budget exhaustion, destructive-blacklist refusal at dispatch, confirm gate. Acceptance: typecheck + full unit suite green; a stubbed-spawn run with fake accounts transitions through `dast-sprint` and delivers.
4. **T4 — calibration run**: live run on the owner-designated environment with real accounts + the current sprint checklist. Acceptance per the Calibration section above. Blocked on: owner's test accounts, VPN window, stable target.
