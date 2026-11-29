# Spec: Security Team agent — multi-agent security testing with a standards-based report

- **Status:** Draft, awaiting review (no code written)
- **Date:** 2026-11-28
- **Scope:** `opencode-telegram-bot` (integrated capability; the *target* is any repo/service)
- **Format:** requirements (EARS) → design → tasks, human checkpoint after each task
- **Builds on:** `src/orchestrator.ts` (workers), `src/worktree.ts` (isolation per worker), `docs/sdd/spec-tasks.md` (spec→worker flow), `.opencode/skills/` (skill model), NCM MCP (SCA data), `browser`/`chrome-devtools` MCP (DAST), `shell` (scanners)

## 1. Problem

Today a security review of a repo is done ad hoc: a worker is given a free-form
brief, runs a few greps and an `npm audit`, and returns an unstructured findings
list. The output is not comparable across repos, not scored to any standard, and
not in a format a security team, an auditor, or a client would accept.

Two calibration runs (bff-gateway, cadshouse-fe) proved the *methodology* works
and found real criticals — but the deliverable was a one-off Markdown list, not a
repeatable, standards-compliant report. What is missing is a **dedicated agent**
that runs a phased security-testing workflow the way a security team does and
emits a **convention-compliant report** every time, for any repo.

## 2. Goals and non-goals

**Goals**
- A repeatable, phased security-testing workflow (recon → analyze → score → report → retest).
- **Stack-agnostic**: works on any backend repo (Node/TS, Python, Java, Go, …), not just the two calibration repos.
- **Multi-agent**: the manager dispatches one worker per discipline (parallel where independent); the *dynamic* (DAST) worker runs in isolation.
- A **world-convention report**: PTES structure, CVSS v4.0 scoring, CWE + OWASP Top 10 + ASVS 5.0 + WSTG mapping, evidence per finding, retest-able.
- **DAST as a first-class discipline**, gated behind an explicit target + signed rules-of-engagement.
- Integrated into `opencode-telegram-bot` (skills + workflow + a `/security` command), not a separate bot.

**Non-goals (v1)**
- Auto-spinning up target containers/environments (DAST requires a provided, isolated target URL).
- Live exploitation of **production** (DAST targets are dev/staging or an explicitly-approved isolated instance; RoE is signed per run).
- Continuous/CI integration (on-demand runs only).
- A standalone packaged "security bot" (integration now; extraction later is unblocked because the skills/workflow/template are portable).
- Infrastructure/cloud/Kubernetes/Keycloak/Vault assessment (application + repo scope).

## 3. World conventions (the standards the report is built on)

The report and scoring cite these standards; Task 1 verifies each version against its official source and records it. A reference doc is a
build artifact (Task 1) holding the full tables; the spec names their role here.

| Standard | Role | Notes |
|---|---|---|
| **CVSS v4.0** | Severity scoring | base score 0.0–10.0 + vector string; bands: None 0.0, Low 0.1–3.9, Medium 4.0–6.9, High 7.0–8.9, Critical 9.0–10.0. Supersedes v3.1. |
| **CWE (Top 25)** | Weakness class per finding | e.g. CWE-79 XSS, CWE-89 SQLi, CWE-862 missing authz, CWE-74 injection, CWE-798 hardcoded credentials, CWE-611 XXE, CWE-918 SSRF, CWE-639 IDOR. |
| **OWASP Top 10 (2021)** | Risk category | A01 Access Control … A10 SSRF. Edition pinned to 2021 for v1; Task 1 records the edition and revisits it if OWASP publishes a newer one. |
| **OWASP ASVS 5.0** (verify the current stable version in Task 1) | The control the app *should* have met | 17 requirement categories, L1/L2/L3. Frames "what's missing." |
| **OWASP WSTG** | Test-case taxonomy | Each finding cites the test that found it (e.g. `WSTG-ATHZ-01`). |
| **PTES** | Engagement phases + report layout | pre-engagement → intel → threat model → vuln analysis → exploitation → post-exploitation → reporting. |

## 4. Requirements (EARS)

### T0 Scope & rules of engagement
- T0.1 When a security run is requested for a repo, the system shall record in scope (repo path, optional live target URL), out of scope, environment, constraints (read-only vs dynamic), and the owner allowlist.
- T0.2 If a DAST target URL is provided, the system shall require a **rules-of-engagement** (RoE: allowed endpoints/methods, read-only payloads, rate limit, no destructive writes) before any dynamic probing. "Signed" means the owner confirms the RoE text through the existing 2-step confirmation flow; the confirmed RoE, owner ID and timestamp are stored in the report.
- T0.4 The system shall refuse a DAST target whose host is not on an owner-configured allowlist (`OPENCODE_TG_DAST_HOSTS`), and shall refuse hosts that resolve to production domains listed in `OPENCODE_TG_DAST_DENY`. The allowlist check runs on the resolved address as well as the name, and again on every redirect.
- T0.3 If no target URL is provided, the system shall run the static disciplines only and note DAST as "not run (no target)."

### T1 Recon & threat model (stack-agnostic)
- T1.1 The system shall auto-detect the stack: language(s), framework(s), entry points, database(s), package manager(s), and dependency tree — from the repo itself, with no repo-specific assumptions.
- T1.2 The system shall map the attack surface: entry points (routes/GraphQL/endpoints), trust boundaries, key data flows, and crown-jewel assets.
- T1.3 The system shall produce a threat model (assets, threats, existing controls, gaps) as a report section.

### T2 Vulnerability analysis (disciplines)
Each discipline is a loadable skill; the manager runs them as workers, in parallel where independent.
- T2.1 **SAST** — language-aware source analysis: injection, XSS, unsafe deserialization, path traversal, SSRF, command injection, XXE, authz gaps.
- T2.2 **SCA** — package-manager-aware dependency audit (npm/pip/go/maven/gradle) + supply-chain (broad ranges, deprecated, lockfile drift), using NCM data for severity/known issues.
- T2.3 **Secrets & config** — committed credentials (values never printed; shown as `<first2>…[len=N]` or a hash prefix), dangerous config, TLS, CORS, security headers.
- T2.4 **AuthN/AuthZ** — session/token handling, RBAC enforcement (is it actually wired?), IDOR, privilege escalation, login CSRF, logout/session teardown.
- T2.5 **DAST** (only if T0.2 is satisfied) — auto endpoint discovery (crawl, Swagger/OpenAPI, GraphQL introspection), then read-only active probing (injection, XSS reflection, no-token/low-priv/tampered-token, IDOR, config/headers) at the rate limit in the RoE; no destructive writes.

### T3 Triage & scoring
- T3.1 The system shall assign each finding: a CVSS v4.0 base score + vector string, a severity band, a CWE, an OWASP Top 10 category, the relevant ASVS 5.0 requirement, and the WSTG test that found it.
- T3.2 The system shall deduplicate overlapping findings and rank them by severity then impact.

### T4 Reporting
- T4.1 The system shall assemble a single Markdown report using the PTES-structured template (section 6), with a severity histogram in the executive summary and the worst finding named in its first sentences.
- T4.2 Every finding shall carry evidence: file:line (static), a reproducible request/response (dynamic), or for SCA the package, installed version, advisory ID and dependency path. No finding is emitted without evidence. Positive findings (T4.3) cite the file:line or request that shows the control working.
- T4.3 The report shall include positive findings (controls that work) and a prioritized remediation roadmap.
- T4.4 The report shall be delivered as a file, and sent only to the owner (private chat), never to a group or forum topic. Reports are stored under `data/security-reports/` (gitignored, mode 0600) and kept 30 days unless the owner keeps them.
- T4.5 Each finding shall carry a confidence (confirmed / probable / needs-review). Findings the owner marks false-positive are recorded with a reason and suppressed on later runs of the same repo.

### T5 Retest
- T5.1 After remediation, the system shall re-run only the discipline that produced each selected finding, against the same file/endpoint, and record proof of remediation (or that it persists) in the report. Retest of a DAST finding needs a fresh RoE confirmation.

### Orchestration (multi-agent)
- O1 The system shall expose a `/security <repo> [target-url]` command that starts a run.
- O2 The system shall orchestrate as a team: a recon worker first, then the independent static disciplines in parallel, the DAST worker in isolation (only with a target), then scoring, then report assembly.
- O3 The manager (or the `/security` flow) shall be able to run disciplines individually on demand (e.g. "just SCA on X").

### Safety
- S1 `/security` shall be gated to the owner allowlist.
- S2 Static runs shall be read-only against the target repo (no source/config/lockfile/node_modules edits, no git mutations) except writing the report file.
- S3 DAST shall run only against the explicitly-provided isolated target that passes T0.4, under a confirmed RoE, in an isolated working dir, with rate limiting and read-only payloads. Default limits: 5 requests/second, 10 s per request, 30 min per run, hard stop on a 5xx burst (10 in 10 s). The RoE can lower these limits, not raise them.
- S5 A security run shall count against the bot's dispatch budget (12 per message) and busy-worker cap (default 5). Static disciplines that exceed the free worker slots queue and run as slots free up; the run reports queue time. Per-run budget: 60 min wall clock, set in config.
- S4 All secret values in any output shall be redacted.

## 5. Design

### Architecture
Integrated capability in `opencode-telegram-bot`, no new platform:
- **Skills** (`.opencode/skills/security-*/SKILL.md`) — one per discipline + recon + scoring + report. These are the agent's reusable knowledge.
- **Workflow** — the `security-team` orchestration: manager dispatches discipline workers (each loads its skill), merges findings, scores, assembles the report. Runs on the existing worker/worktree machinery.
- **Report template** (`docs/security/report-template.md`) — the PTES-structured skeleton (section 6).
- **Conventions reference** (`docs/security/conventions.md`) — CVSS v4.0 bands + vector guide, CWE Top 25, OWASP Top 10, ASVS 5.0 req IDs, WSTG test IDs.
- **Command** (`/security`) — entry point (O1).

### Team / worker map
| Worker | Loads skill | Parallel? | Notes |
|---|---|---|---|
| recon | `security-recon` | first (serial) | produces stack profile + attack surface for the others |
| sast | `security-sast` | with sca/secrets/authn | language-aware |
| sca | `security-sca` | with sast/secrets/authn | package-manager-aware |
| secrets-config | `security-secrets-config` | with above | redacts values |
| authn-authz | `security-authn-authz` | with above | |
| dast | `security-dast` | isolated, needs target+RoE | active probing |
| scoring | `security-scoring` | after all T2 | CVSS/CWE/OWASP/ASVS/WSTG |
| report | `security-report` | last | assembles the PTES report |

### DAST design
- Input: target URL (must pass the host allowlist) + confirmed RoE (allowed scope, read-only payloads, rate limit). Confirmed via 2-step flow (T0.2, T0.4, S3).
- Discovery: crawl + Swagger/OpenAPI + GraphQL introspection (auto, no hardcoded routes).
- Probes: injection, XSS reflection, authn/authz (no-token/low-priv/tampered-token), IDOR, config/headers.
- Guardrails: rate-limited, read-only payloads, no destructive writes, isolated working dir, all egress logged.

### Safety model
Owner-gated command · static runs read-only · DAST isolated + RoE-confirmed · secrets redacted in all output. Reuses the bot's existing 2-step confirmation and allowlist patterns.

## 6. Report format (the deliverable)

```
# Security Assessment Report — <target> — <date>
Doc control: version · author · classification · scope

1  Executive Summary          — for leadership: what was tested, the worst finding
                               named in the first sentences, business impact,
                               what to do next, severity histogram
2  Scope & Rules of Engagement— in/out of scope, environment, constraints, target
3  Methodology                — standards (CVSS v4.0, CWE, OWASP, ASVS 5.0, WSTG,
                               PTES), tools, phases, limitations
4  Threat Model / Attack Surface
5  Findings Summary            — table: ID | title | severity | CVSS | CWE | OWASP Top-10
6  Detailed Findings           — per finding:
   F-001 [CRITICAL] <title>
     Severity: CVSS v4.0 <score> (<vector>) · CWE-<n> · OWASP <A#> · ASVS <req> · WSTG <test>
     Location: file:line (static) / endpoint + repro (dynamic)
     Impact:  business risk
     Evidence: code excerpt / request-response / repro steps
     Remediation: concrete, prioritized
     References
7  Positive Findings           — controls that DO work
8  Remediation Roadmap         — quick wins → structural
9  Appendices                  — full dependency audit, test coverage, glossary
```

## 7. Tasks (build plan)

1. [x] (f439032) **T1 Conventions reference.** `docs/security/conventions.md`: CVSS v4.0 bands + vector guide, CWE Top 25, OWASP Top 10 (2021), ASVS 5.0 requirement IDs, WSTG test IDs. *Acceptance: tables complete + each maps to a finding field.*
2. [ ] **T2 Report template.** `docs/security/report-template.md` (section 6) + a filled example from one calibration run. *Acceptance: renders the 9 sections; example maps findings to all scoring fields.*
3. [ ] **T3 `security-recon` skill.** stack-agnostic recon + threat model. *Acceptance: on a repo it emits stack profile (lang/framework/entry points/db/pm) + attack surface, no repo-specific assumptions.*
4. [ ] **T4 Static discipline skills.** `security-sast`, `security-sca`, `security-secrets-config`, `security-authn-authz`. *Acceptance: each reproduces (at least) the findings the two calibration runs found, language/package-manager-aware, secrets redacted.*
5. [ ] **T5 `security-scoring` skill.** assign CVSS v4.0 + CWE + OWASP + ASVS + WSTG per finding, dedupe + rank. *Acceptance: every calibration finding gets all five fields, correctly banded.*
6. [ ] **T6 `security-report` skill.** assemble the PTES report from scored findings. *Acceptance: output matches the section 6 template, worst finding in exec summary first, all findings evidence-backed.*
7. [ ] **T7 Orchestration + `/security` command.** the multi-agent team (recon → parallel static → scoring → report), owner-gated, individual-discipline on demand. *Acceptance: `/security <repo>` runs end-to-end and produces the report; a single discipline can be run on demand.*
8. [ ] **T8 `security-dast` skill + DAST orchestration.** discovery + read-only probing, target + RoE gate, isolation, rate limit. *Acceptance: with a target+RoE it probes within scope and emits dynamic findings with request/response evidence; without a target it is cleanly skipped.*
9. [ ] **T9 Calibration + validation.** run the full agent on bff-gateway (static + DAST if a target exists) and cadshouse-fe; validate the report against the two manual findings sets. *Acceptance: report reproduces the known criticals/highs and is in the standard format.*

## 8. Calibration (first targets)

- **bff-gateway** — NestJS BFF; static findings known (4 criticals). DAST target = a dev/staging URL (to be provided) — highest DAST value (runtime auth).
- **cadshouse-fe** — Nx monorepo frontend; static findings known (1 high). DAST low-value (FE security depends on BFF) — static-focused.

Both are the first runs, not the design constraint — the agent must generalize to any backend repo.

## 9. Open items (owner)
- Link the two calibration findings sets (4 criticals on bff-gateway, 1 high on cadshouse-fe) in Section 8 so the T4/T5/T9 acceptance bars can be checked against them.
- Set `OPENCODE_TG_DAST_HOSTS` / `OPENCODE_TG_DAST_DENY` values (new config; add to README per the doc-sync test when built).
- Run a mini calibration after T4 (one repo, static only) before T5-T9, so skills are validated early.
- DAST target(s): a dev/staging URL per repo, provided at run time. (Not a build blocker — DAST is per-run gated.)
- Confirm the report is Markdown (v1) vs also emitting a client-facing format later.
