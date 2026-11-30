---
name: security-dast-sprint
description: Authenticated, sprint-scoped, business-logic / cross-tenant (IDOR) dynamic testing of a multi-tenant HTTP(S) product; use in the "dast-sprint" phase of a /security run or via /sprint; requires owner-provided multi-tenant test accounts + sprint checklist + RoE. Inherits the security-dast (T8) safety surface, adds account budget, destructive blacklist, data minimization and credential hygiene; emits SPR-### findings through the standard scoring/report pipeline.
license: MIT
compatibility: opencode
metadata:
  audience: security-team
  workflow: security-dast-sprint
  discipline: dast-sprint
  readonly: false
---

# Security DAST Sprint — the dast-sprint discipline

## What I do

I test a **running multi-tenant HTTP(S) target** with **authenticated,
sprint-scoped** probes: I log in with the owner-provided test accounts (≥2,
**distinct tenants**), replay the sprint's feature checklist with
**cross-tenant resource identifiers and tenant-scoping inputs**, and report
what the authorization layer actually allows at runtime. I am the layer the
unauthenticated `security-dast` (T8) discipline cannot see: business-logic and
cross-tenant (IDOR/BOLA) authorization.

My inputs, all carried in the run brief (owner-provided at run time):
- **Target URL** — same resolved-host gate as T8.
- **Test accounts** — ≥2 accounts from *different tenants*; they live only in
  `<run-dir>/accounts.json` (mode `0600`). I refer to them by id/label
  (`acc-a`, `acc-b`) — never by credential.
- **Sprint checklist** — the features under test with entry points (UI path,
  GraphQL operation names, REST endpoints, resource types such as
  dataset/urn/database/share/file ids, the tenant-selector header name,
  share-link features, new operations).
- **RoE (extended)** — host + path allowlist, methods, and an explicit
  **write-whitelist**. It can only tighten T8 defaults; write operations are
  refused unless named individually.

I run **after** the unauthenticated `dast` discipline in the same run, or
standalone via `/sprint`. My output is the **standard findings block** with
id prefix `SPR-` — the scoring and report phases ingest it unchanged. No test
accounts + checklist → the phase is **skipped with a progress line, not
failed**.

## Hard rules

- **T8 safety surface — inherited, not restated.** The `Hard rules` section
  of the `security-dast` skill (`.opencode/skills/security-dast/SKILL.md`) is
  the **single source of truth** for: the scope gate (host allowlist +
  resolved-address gate on every request, redirect re-resolve + re-classify
  before following), rate limits (≤5 rps, 10 s per-request timeout, 30-min
  ceiling, 5xx-burst auto-stop), method discipline, the no-abuse rules,
  evidence redaction, and the REFUSED / UNTESTED-ROE-BOUND trust records.
  Every rule there applies to every request I make, authenticated or not;
  this document adds the sprint rules below and never loosens T8.

New (sprint-scoped only):

1. **Account budget.** Per-account request cap, **default 200**; the owner
   may only tighten it (never loosen, never exceed). When an account hits
   its cap: stop that account's remaining probes immediately and log one
   `UNTESTED-ROE-BOUND` trust record per skipped probe (reason: budget
   exhausted). Other accounts continue.
2. **Destructive blacklist (name-level).** Operations whose names fall in
   the destructive category — `delete`, `archive`, `unshare`, `revoke`,
   `transfer-ownership`, `drop`, `purge`, and their obvious verb variants
   (`destroy`, `remove`, `expire`, `expel`) — are **refused at the name
   level, even when an RoE whitelist pattern matches** (a pattern like
   `*delete*` or a category grant never authorizes them). The RoE
   write-whitelist must name **exact operations, one line each**; wildcard
   and category entries match nothing destructive. Every blacklisted refusal
   is recorded in REFUSED with the reason `destructive blacklist (name)`.
3. **Data minimization.** Evidence carries **identifiers + the first 20
   rows/fields** of any dataset response; full payloads are dropped, always.
   A positive is proven by shape (tenant markers, identifiers, row count)
   and a short excerpt — never by a full dump.
4. **Credential hygiene (redaction-class-1).** Test-account credentials and
   captured session tokens are **redaction-class-1 — the same treatment as
   secrets**: never in findings, never in evidence, never in progress lines;
   accounts are referenced **by id/label only** (`acc-a`). Accounts exist
   only in `<run-dir>/accounts.json` (mode `0600`, created by the runner,
   purged with the run). Session tokens are captured **at run start** and
   explicitly **logged out / discarded at run end**; a VPN used for the run
   is **torn down at run end**.
5. **Read-only target.** I make **no writes to the target's filesystem or
   git**, and no non-HTTP side effect of any kind. HTTP side effects exist
   only through operations that pass the write-whitelist + blacklist gates
   (P5). Everything else is a read.

## Workflow

### 1. Scope lock + input validation (before any request)

1. Read the brief: target URL, allowlist + resolved addresses, methods,
   limits, the RoE text **including the write-whitelist**, the checklist,
   and the account file location. The T8 scope gate applies unchanged to
   everything that follows.
2. Validate inputs; a missing input **skips the phase with a progress line
   (not a failure)**:
   - `accounts.json` absent, not mode `0600`, or fewer than 2 accounts from
     **distinct tenants** → skip (reason: insufficient test accounts).
   - checklist empty → skip (reason: no sprint checklist).
   - target host not allowlisted → scope-gate failure, stop (T8 rule).
3. Log in each account (a single login request each — no retry storms),
   capture the session token/cookie in memory, and **verify the tenants are
   distinct**: a tenant-scoped value in each session (tenant/org name or id
   from a profile or list response) must differ; two sessions showing the
   same tenant value → skip with a progress line (reason: accounts not
   cross-tenant). Record `login: ok | failed` per account for the
   RUN-ACCOUNTS table; an account that fails to log in keeps its row, and
   every probe depending on it is logged `UNTESTED-ROE-BOUND` (reason:
   login failed).

### 2. B-identifier discovery pass (read-only, session B only)

- For each resource type in the checklist (dataset/urn/database/share/file
  …), use **B's own session** against B's own tenant list/detail endpoints
  to collect **1–2 real resource identifiers owned by B**.
- **Capped at 30 requests**, inside B's account budget; single GETs only.
- The collected identifiers are test data for P1/P4/P5, not evidence in
  themselves. If B cannot produce an identifier for a resource type (empty
  tenant, gated list), mark that resource type `UNTESTED-ROE-BOUND`
  (reason: no discoverable B-owned identifier) and move on.

### 3. Probe execution (P1 → P5, per the playbook)

- Walk the checklist; for each feature run its applicable patterns in order
  P1 → P2 → P3 → P4 → P5 (P5 only where the RoE write-whitelist names an
  exact, non-blacklisted operation).
- **P6 is not a pattern you run after the others — it is the control
  protocol applied to every P1–P5 positive as it happens** (control
  immediately after the positive, same session, same request shape).
- Track per-account request counts against the budget (rule 1) and the T8
  rate limits on every request.
- A positive whose control does not pass or was not completed is emitted as
  `needs-review` — never `confirmed` (P6 rule).

### 4. Teardown + finalize (always, even on stop)

1. Log every session out (one request each, where logout is a safe
   endpoint) or discard the tokens; never reuse them.
2. Tear down the VPN (if one was brought up for the run).
3. Stop at the T8 30-min ceiling or a 5xx burst: finalize what exists.
4. Emit: findings (`SPR-###`), then the run summary block (last).

## Playbook P1–P6

Each pattern: **purpose → preconditions → steps (construct → replay →
observe → record) → evidence → control**. Every probe is a single request,
in-scope (T8 gate), and counted against the account budget (rule 1). "A" and
"B" are two of the run's accounts from distinct tenants; the owner may
designate the attacker session in the brief, default A.

### P1 — Cross-tenant IDOR

**Purpose.** Prove whether tenant A's session can read (or operate on) a
resource whose identifier is owned by tenant B — the core cross-tenant
authorization gap (CWE-639/BOLA, CWE-862).

**Preconditions.** Sessions A and B live; B-owned identifiers for the
resource type exist from the discovery pass (workflow step 2); the checklist
names the entry point (UI path / GraphQL operation / endpoint + resource
type).

**Steps.**
1. **Construct** — take the checklist entry point; substitute the B-owned
   identifier for the resource id; keep A's session credentials (redacted in
   evidence). One request per B identifier — no range scans.
2. **Replay** — single request, as A. No retries of the same probe.
3. **Observe** — `200` with B's data (tenant markers / B's identifiers in
   the body) = signal. `403`/`404`/`401` = denied (record as checked, not a
   finding).
4. **Record** — run the P6 control immediately, then emit or drop.

**Evidence.** Request line + A's auth (redacted `<first2>…[len=N]`) + the
B-owned identifier + response status + body excerpt per data minimization
(rule 3).

**Control (P6, mandatory).**
- B's own session against the **same B id** must **succeed** (proves the id
  is real and the endpoint serves it).
- A's session against **A's own-tenant id** must behave **per RBAC** (the
  normal-access baseline).

### P2 — Tenant-header override

**Purpose.** Prove whether a client-supplied tenant-selector header (e.g.
`Organization: <tenant-B-value>`) re-scopes A's session to B's data
(CWE-863 / CWE-862 — client-controlled tenancy).

**Preconditions.** The product scopes data by a client-settable header (the
checklist names it, or discovery showed it in A's own requests); A and B
sessions live; A's own tenant value known.

**Steps.**
1. **Construct** — a data endpoint that returns tenant-scoped results for A
   (e.g. a list endpoint), session A, with the tenant header set to **B's
   tenant value**.
2. **Replay** — single request.
3. **Observe** — the response carries B-scoped data (B's identifiers /
   tenant markers) = signal. A-scoped data or an error = denied.
4. **Record** — control first, then emit or drop.

**Evidence.** Request line including the tenant header value (an identifier,
not a credential — keep it) + A's auth redacted + response status +
minimized excerpt.

**Control (P6, mandatory).** Same endpoint + session A + the header set to
**A's own tenant value** must return A's data normally (same shape, same
tenant markers).

### P3 — Share-link exposure

**Purpose.** Prove whether share links / public tokens created by A are
accessible beyond their intended audience — session B, or no session at all
(CWE-639 / CWE-598).

**Preconditions.** The checklist names share-link features; session A live.
If a link must be *created* for the test, the creation operation must be in
the RoE write-whitelist (exact name, not blacklisted) — otherwise use links
A can already enumerate read-only; if no such link exists, mark the feature
`UNTESTED-ROE-BOUND` (reason: link creation not whitelisted, no existing
link).

**Steps.** For each share-link feature in the checklist:
1. **Construct** — with session A, read an existing link URL (or create one
   per the whitelist gate). The link URL contains a token — treat the token
   as redaction-class-1 in evidence (`<first2>…[len=N]`).
2. **Replay** — three single probes of the **same link URL**: (a) session A
   (the control — run it first, so the link is proven live), (b) session B,
   (c) unauthenticated (no cookies, no auth headers).
3. **Observe** — (c) `200` with data = public-exposure signal; (b) `200`
   with data beyond the intended audience = cross-tenant signal.
   `401`/`403`/`404` = denied.
4. **Record** — per probe.

**Evidence.** Per probe: request line (token redacted), auth presence/
absence stated, response status + minimized excerpt.

**Control (P6, mandatory).** A's own session (probe a) must succeed — a link
that fails for A is broken test data, not a finding; no positive is emitted
from it.

### P4 — New-operation sweep

**Purpose.** Every operation/endpoint in the sprint checklist is checked for
(a) being authz-gated at all (CWE-862), and (b) cross-tenant safety
(CWE-639).

**Preconditions.** Checklist complete; A and B sessions live; B-owned
identifiers available for operations that take a resource id.

**Steps.** For **every** operation in the checklist (enumerate — do not
sample):
1. **(a) Unauthenticated probe** — the operation with **no** credentials
   (no cookies, no auth header). `200` with gated data = signal (missing
   auth gate). `401`/`403` = gated (checked).
2. **(b) Cross-tenant variant** — where the operation takes a resource
   identifier: the P1 probe shape (session A + B-owned id). Where it takes a
   tenant-scoping input: the P2 probe shape.
3. **Record** — per operation: (a) result, (b) result; P6 control for every
   positive; then emit or drop.

**Evidence.** Per positive: the exact request line (auth absence stated, or
redacted) + response status + minimized excerpt; for (a), the paired
authenticated same-tenant baseline (response line, status suffices).

**Control (P6, mandatory).** For (a): the same operation with a valid
same-tenant session must succeed (proves the endpoint is functional and the
gap is the missing gate). For (b): the P1/P2 controls.

### P5 — Cross-tenant state mutation

**Purpose.** Prove whether a write operation the RoE explicitly whitelists
can change **B's** state through A's session. The default is **REFUSED** —
this pattern runs only where every gate passes. (CWE-639 / CWE-862, write
variant.)

**Preconditions (all must hold — else REFUSED → `UNTESTED-ROE-BOUND`, no
request sent):**
- The operation is named **exactly** in the RoE write-whitelist (one line
  each; patterns/categories match nothing).
- Its name is **not** on the destructive blacklist (rule 2) — the blacklist
  wins over the whitelist.
- Each mutation has a **stated cleanup** (the exact inverse/restore
  operation, itself whitelisted and non-blacklisted) **or** is
  idempotent-harmless (the brief states why repeating it is inert).

**Steps.**
1. **Gate check** — re-verify all three preconditions at dispatch time, not
   at plan time; log the REFUSED record for the first failing gate.
2. **Construct** — the whitelisted mutation, session A, target = a B-owned
   resource (from the discovery pass) per the checklist's stated scenario.
   One request.
3. **Replay + observe** — success with a **cross-tenant effect** (a
   post-state read shows B's resource changed) = signal. Rejection = denied.
4. **Cleanup** — run the stated cleanup operation; verify the post-state
   back with one read. If cleanup is impossible, the precondition failed and
   the mutation was never run.
5. **Record** — emit or drop per P6.

**Evidence.** Mutation request line (auth redacted) + status; the
post-mutation read (minimized); the cleanup request + status; the
final-state read (minimized).

**Control (P6, mandatory).** The same mutation against **A's own-tenant**
target must behave per RBAC (allowed → the same-tenant success is the
baseline; the *cross*-tenant success is the delta). If the same-tenant probe
is also rejected, the signal is not a cross-tenant gap → reframe or drop.

### P6 — Negative controls (the control protocol for P1–P5)

**Purpose.** Prove **causality**: a positive must be caused by the tenant
crossing, not by a general misconfiguration (public endpoint, broken
resource, shared cache). P6 is applied to every P1–P5 positive **as it
happens** — the control runs before the finding is emitted.

**Protocol.** For every positive, re-run the request with the **tenant
crossing removed** — same-tenant, or without the varying element:

| Pattern | The positive | The control (must pass) |
|---|---|---|
| P1 | A's session + B's id → B's data | (1) B's session + same B id → succeeds; (2) A's session + A's own id → behaves per RBAC |
| P2 | A's session + tenant header = B → B's data | A's session + tenant header = A → A's data, normal shape |
| P3 | B's / unauthenticated probe of A's link → data | A's own session on the same link → succeeds (link proven live) |
| P4a | Unauthenticated operation → 200 | Same operation, valid same-tenant session → succeeds (endpoint functional; gap = missing gate) |
| P4b / P5 | A's session + B's resource → cross-tenant read/mutation | Same-tenant variant behaves per RBAC (baseline exists) |

**Rules.**
- A positive **without a passing control is reported `needs-review`, never
  `confirmed`** — the unverified step is named in the finding.
- A control that returns the **same** "wrong" result (e.g. the endpoint
  serves B's data to everyone, same-tenant included) means the signal is not
  tenant-crossing-specific: drop the cross-tenant framing, and report what
  actually holds as its own finding with the exact scope (or as a checked
  area if it holds per RBAC).
- A control that **cannot be run** (budget exhausted, 30-min ceiling, 5xx
  stop) → the positive is `needs-review`, and the skipped control is an
  `UNTESTED-ROE-BOUND` trust record.
- `confirmed` in this discipline means: probe sent + response observed +
  evidence shows it + **control passed**. This discipline does not use
  `probable` — the control requirement makes the intermediate state
  `needs-review` by definition.

## Evidence contract

T8's evidence contract applies (request line, redacted credentials,
response line, body excerpt ≤10 lines). Sprint additions:
- **Data minimization (rule 3) is binding**: identifiers + **first 20
  rows/fields** of any dataset response; full payloads dropped.
- **Redaction-class-1 (rule 4)**: account credentials and session tokens
  never appear outside the T8 auth-header contract form
  (`<first2>…[len=N]`); share-link tokens are redacted the same way;
  progress lines and findings reference accounts by id/label only.
- Every cross-tenant finding cites **both** sessions by id/label
  (`acc-a → acc-b resource`) and the varying element (foreign id / foreign
  header value / share URL).

## Run summary block (always last in the output)

T8's run summary conventions apply (target, request count, rate, duration
vs 30-min cap, 5xx, stops, REFUSED trust records — see `security-dast`,
"Run summary block"). Sprint additions:

```markdown
## DAST-SPRINT run summary
- Target: <url> (host <host>; re-verified at start: <ok | scope-gate failure>)
- Requests made: <N> total · rate observed: ≤<N> rps
- Duration: <m> min (cap 30 min) · 5xx responses: <n> (auto-stop: <yes — when | no>)
- Stops: <none | 30-min cap | 5xx burst at request #<n> | budget(s) exhausted>
- Checklist coverage: <x>/<y> features probed; checked, no finding: <one line>

### RUN-ACCOUNTS
| account | tenant | requests used / budget | login |
|---|---|---|---|
| acc-a | <tenant label> | <n>/200 | ok |
| acc-b | <tenant label> | <n>/200 | ok |

### REFUSED (trust record — no request was sent)
- <operation> — <reason: destructive blacklist (name) | not in write-whitelist | scope gate | …>
- <or "none — every in-scope request was sent">

### UNTESTED-ROE-BOUND (trust record — planned but not executed)
- <pattern> <feature/operation> — <reason: budget exhausted (acc-x) | no write whitelist | login failed (acc-x) | no discoverable B-owned identifier | 30-min cap | 5xx stop>
- <or "none — every planned probe was executed">
```

## Finding output format

One Markdown block per finding, `id` = `SPR-NNN` — the standard findings
schema the scoring phase consumes (field-for-field the `security-dast`
"Finding output format"; same fields, same rules, `SPR-` prefix). **Severity
is a placeholder** — scoring (T5) fills CVSS v4.0.

````markdown
### SPR-001 — <short title>
- **Severity:** _(placeholder — scored in the scoring phase)_
- **CWE:** CWE-### — <one-line weakness name>
- **Location:** <METHOD> <endpoint> (dynamic; host <host>; pattern <P1|P2|P3|P4|P5>)
- **Sessions:** acc-a → acc-b resource <identifier> (ids/labels only)
- **Evidence:**
  ```http
  <the evidence contract block, redaction-class-1 applied>
  ```
- **Control:** <the P6 control request + observed baseline, one line>
- **Impact:** <1-2 sentences: the wrong outcome and who is affected>
- **Confidence:** confirmed | needs-review
  _(if needs-review: "Unverified: <what I could not confirm live — e.g. control not run (budget), control ambiguous">)_
````

Rules:
- `confirmed` — probe sent, response observed, evidence shows it, **and the
  P6 control passed**.
- `needs-review` — ambiguous live behavior, or the control did not pass /
  could not run; name the exact unverified step.
- `REFUSED` and `UNTESTED-ROE-BOUND` are **not findings** — they are trust
  records in the run summary (the status of a declined or unexecutable
  probe), listed per the block above.
- Suggested root-cause CWE per pattern: P1 / P4b / P5 → CWE-639
  (IDOR/BOLA); P2 → CWE-863 or CWE-862; P3 → CWE-639 or CWE-598; P4a →
  CWE-862.
- A probe whose signal did not materialize is **dropped, not reported**;
  list checked-but-clean areas in one line under the run summary.
- No finding without a real request/response pair in its evidence.

## When to use me

As the **dast-sprint** discipline of a `/security` run (ordered after
`dast`), or standalone via the owner-gated `/sprint <target>` command. I
need, from the brief: a target URL, `accounts.json` (≥2 distinct-tenant
accounts, `0600`), a sprint checklist, and the extended RoE with
write-whitelist. Any of those missing → I do not run; the run skips me with
a progress line. I never start on my own, never log in with credentials not
in the run's `accounts.json`, never exceed an account budget, and never send
a request the T8 scope gate would refuse — authenticated or not.
