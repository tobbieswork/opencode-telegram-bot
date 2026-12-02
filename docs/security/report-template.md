# Security Assessment Report — <target> — <date>

Doc control: version <vX.Y> · author <author / agent> · classification <CONFIDENTIAL | INTERNAL | PUBLIC> · scope <repo-path> [target <target-url>]

<!-- ===================== FILLER'S GUIDE — delete from the generated report =====================
How to use this template (read first, then remove this comment block from the output):
- Replace every <placeholder> / F-### / <…> token with run-specific values.
- The nine numbered sections below are the report body, in PTES order (spec §6).
- Every finding in §5 must have a matching block in §6. Every finding carries ALL
  scoring fields (CWE + OWASP + ASVS + WSTG), a confidence (spec T4.5) and evidence
  (spec T4.2). No finding is emitted without evidence.
- Citation formats are pinned in docs/security/conventions.md — see the "Finding fields"
  reference below. Do not invent formats or bump standard editions.
- SECRETS (spec S4 / T2.3): never print a secret value. Show redacted forms only,
  as `<first2>…[len=N]` (spec T2.3), e.g. `sk…[len=43]`, or a hash prefix
  `hash:9f2a...`. Never show more than the first two characters. If the source quotes
  even a partial secret, replace it.
- DELIVERY (spec T4.4): the report goes only to the owner's private chat, as a file;
  it is stored under `data/security-reports/` (gitignored, mode 0600) and kept 30 days.
- After filling, delete this guide block and any HTML comments.
-->

> **Finding fields → conventions.md (filler's reference).** Each finding's fields are
> filled from `docs/security/conventions.md`; author-supplied fields are marked.
>
> | Finding field | Format | Filled by | conventions.md |
> |---|---|---|---|
> | `id` | `F-###` (unique, zero-padded) | author | "Finding fields supported" |
> | `severity` + `vector` | CVSS v4.0 base score + `CVSS:4.0/…` | scoring | §1 |
> | `weakness class` | `CWE-###` (Top 25, 2025) | scoring | §2 |
> | `risk category` | `A##:2021` (Top 10, 2021) | scoring | §3 |
> | `control gap` | `v5.0.0-<ch>.<sec>.<req>` | scoring | §4 |
> | `test reference` | `WSTG-<CAT>-<NN>` (empty for SCA) | scoring | §5 |
> | `location` | `file:line` (static) / endpoint + method (dynamic) | author | — |
> | `confidence` | `confirmed` / `probable` / `needs-review` | author | — |
> | `evidence` | excerpt / request-response / package + advisory + path | author | — |
> | `remediation` | concrete, prioritized | author | — |
> | `references` | links / advisory IDs | author | — |
>
> A finding cites at least one value from each of §1–§5 that applies; `weakness class`,
> `risk category` and `severity + vector` are always present.

---

## 1. Executive Summary

*What goes here: one paragraph a non-technical leader can act on. Name the worst finding
in the first two sentences, state the business impact, what to do next, and the
severity histogram (spec T4.1).*

- **Target:** <repo-path> (stack: <lang/framework>) — <static | static+dynamic> assessment on <date>.
- **Worst finding (first):** <F-### — the single worst finding in one line, e.g. "F-001: unauthenticated session forgery via a hardcoded, git-committed signing secret">.
- **Business impact:** <1–2 sentences on the real-world risk>.
- **Do next:** <top 1–3 actions>.
- **Severity histogram:**

| Severity | Count |
|---|---|
| CRITICAL | <n> |
| HIGH | <n> |
| MEDIUM | <n> |
| LOW | <n> |
| NONE | <n> |

## 2. Scope & Rules of Engagement

*What goes here: exactly what was and was not tested, the environment, and the agreed
constraints (spec T0). For DAST, include the confirmed RoE, owner ID and timestamp
(spec T0.2); if no target, say "DAST not run — no target URL provided" (T0.3).*

- **In scope:** <repo path>, <files/endpoints>, <target-url if DAST>
- **Out of scope:** <explicit exclusions>
- **Environment:** <static repo / dev / staging>, <commit SHA>, <~N source files>
- **Constraints:** <read-only vs dynamic; no exploitation; rate limits>
- **DAST RoE (if run):** owner <owner-id> confirmed on <timestamp> — allowed <endpoints/methods>, read-only payloads, <rate limit>, no destructive writes.

## 3. Methodology

*What goes here: the standards (at the versions pinned in conventions.md — do not
re-verify), the tools, the PTES phases, and the run's limitations.*

**Standards (versions as pinned in `docs/security/conventions.md`):**

| Standard | Version | Role |
|---|---|---|
| CVSS | v4.0 | severity scoring + vector |
| CWE | Top 25 (2025) | weakness class |
| OWASP Top 10 | 2021 | risk category |
| OWASP ASVS | 5.0.0 | control gap |
| OWASP WSTG | v4.2 | test reference |
| PTES | — | engagement phases + report layout |

**Tools:** <e.g. ripgrep, npm audit, NCM MCP, browser / chrome-devtools (DAST)>
**Phases (PTES):** pre-engagement → intel/recon → threat model → vulnerability analysis (SAST / SCA / secrets-config / authn-authz [+ DAST]) → scoring → reporting.
**Limitations:** <e.g. static-only, no live target, gray-box, dependency versions from lockfile>

## 4. Threat Model / Attack Surface

*What goes here: the stack profile and attack surface from recon (spec T1) — entry
points, trust boundaries, key data flows, crown-jewel assets, and the resulting
threats / controls / gaps.*

- **Stack:** <languages>, <frameworks>, <entry points/routes>, <databases>, <package manager(s)>
- **Trust boundaries:** <list>
- **Key data flows:** <list>
- **Crown-jewel assets:** <list>
- **Threats → controls → gaps:**

| Asset | Threat | Existing control | Gap |
|---|---|---|---|
| <asset> | <threat> | <control, or "none"> | <gap → finding ID> |

## 5. Findings Summary

*What goes here: one row per finding, sorted by severity then impact, deduplicated
(spec T3.2). The CVSS column is the base score; the full vector lives in the §6 block.*

| ID | Title | Severity | CVSS | CWE | OWASP Top-10 |
|---|---|---|---|---|---|
| F-001 | <title> | <CRITICAL \| HIGH \| MEDIUM \| LOW \| NONE> | <score> | CWE-<n> | <A##:2021> |
| F-002 | <title> | … | … | … | … |
| F-003 | <title> | … | … | … | … |

## 6. Detailed Findings

*What goes here: one block per finding, in the exact field order below, with a
`confidence` on every finding (spec T4.5) and evidence on every finding (spec T4.2).
No finding without evidence. Secrets redacted (S4). Every finding carries acceptance criteria — a finding without a re-test path cannot be verified closed.*

> **CVSS v4.0 vector template** — all 11 base metrics are mandatory (conventions §1.2):
> `CVSS:4.0/AV:<N|A|L|P>/AC:<L|H>/AT:<N|P>/PR:<N|L|H>/UI:<N|P|A>/VC:<H|L|N>/VI:<H|L|N>/VA:<H|L|N>/SC:<H|L|N>/SI:<H|L|N>/SA:<H|L|N>`
>
> **The score must be the official computation of the stated vector** (FIRST `cvss`
> library, e.g. `CVSS4(vector).scores()`), never an estimate — a wrong number next to a
> valid vector is worse than no number. For aggregate findings (e.g. an SCA cluster), the
> vector represents the worst constituent and the score must match it.

### F-### [<CRITICAL|HIGH|MEDIUM|LOW|NONE>] <title>
- **Severity:** CVSS v4.0 <score> (<band>) (<`CVSS:4.0/…` full vector>) · CWE-<n> · OWASP <A##:2021> · ASVS <v5.0.0-<ch>.<sec>.<req>> · WSTG <WSTG-<CAT>-<NN>> _(empty for SCA)_
- **Location:** <`file:line`> (static) / <`endpoint + method`> (dynamic)
- **Impact:** <business risk, 1–3 sentences>
- **Confidence:** <confirmed | probable | needs-review>
- **Evidence:**
  ```<lang>
  <code excerpt (static) / request-response (dynamic) / package + installed version + advisory ID + dependency path (SCA)>
  ```
- **Remediation:**
  1. <concrete, prioritized step>
  2. <next step>
- **Acceptance criteria:** _(how QA verifies the fix is closed — 2–4 testable re-test steps, each tied to the WSTG test code(s) in the header; must be runnable without production data)_
  1. <re-test step> → <expected result>
  2. <re-test step> → <expected result>
- **References:** <advisory IDs / links>

<!-- Repeat the F-### block for every finding in §5, highest severity first. -->

## 7. Positive Findings

*What goes here: controls that DO work, each with the evidence (file:line or request)
that shows the control in place (spec T4.3). Balances the report and confirms what to
keep.*

| Control | Evidence | Notes |
|---|---|---|
| <control, e.g. "GraphQL routes gate on @Public() metadata, not URL matching"> | `<file:line>` or request | <why it is effective> |

## 8. Remediation Roadmap

*What goes here: prioritized remediation — quick wins first, then structural changes.
Map each item to the finding(s) it closes (spec T4.3).*

**Quick wins (high impact / low effort):**
1. <action> — closes <F-###>
2. <action> — closes <F-###>

**Structural:**
- <change> — closes <F-###, F-###>

## 9. Appendices

*What goes here: supporting detail — full dependency audit, test coverage, glossary.
Keep the body (1–8) self-contained; put the bulk here.*

### A. Full dependency audit
<`npm audit --json` / NCM snapshot, or a table of vulnerable packages + fixed versions>

### B. Test coverage
<coverage of the assessed surface / retest results>

### C. Glossary
<acronyms: CVSS, CWE, OWASP, ASVS, WSTG, PTES, SAST, SCA, DAST, IDOR, RoE, …>

---

# Appendix A — Filled Example (from a real run, details condensed)

> **This is a worked example for the template, not part of a generated report.** It is a
> condensed version of a real calibration run (a NestJS BFF, static/gray-box). The §5
> table is filled and three complete §6 blocks are shown. **All secret values are
> redacted** (`<first2>…[len=N]`) per spec S4/T2.3. Severity/scores are assigned per the
> conventions; the three blocks collectively cover every finding field, including the
> SCA case where `WSTG` is empty.

## A.1 Findings Summary (§5, filled)

| ID | Title | Severity | CVSS | CWE | OWASP Top-10 |
|---|---|---|---|---|---|
| F-001 | Hardcoded cookie/session signing secret enables session forgery | CRITICAL | 9.9 | CWE-798 | A07:2021 |
| F-002 | REST auth guard bypassed via URL substring match | CRITICAL | 9.3 | CWE-862 | A01:2021 |
| F-003 | Declared authorization layer never enforced | CRITICAL | 9.0 | CWE-862 | A01:2021 |
| F-004 | Vulnerable dependencies: 8 critical / 49 high advisories (SCA) | CRITICAL | 9.3 | CWE-1395 | A06:2021 |
| F-005 | Path traversal / arbitrary file write in chunk upload | HIGH | 7.2 | CWE-22 | A01:2021 |

> Full §6 blocks below for **F-001**, **F-002** (static CRITICALs) and **F-004** (the SCA
> empty-WSTG case). **F-003** and **F-005** follow the same structure and are condensed
> here.

## A.2 Detailed Findings (§6, filled)

### F-001 [CRITICAL] Hardcoded cookie/session signing secret enables session forgery
- **Severity:** CVSS v4.0 9.9 (Critical) (`CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:N/SC:H/SI:N/SA:N`) · CWE-798 · OWASP A07:2021 · ASVS v5.0.0-13.3.1 · WSTG WSTG-SESS-01
- **Location:** `src/main.ts:55` (cookie secret), `src/main.ts:65` (session secret); consumed by `src/guards/auth.guard.ts:86,215`
- **Impact:** Anyone who can read the repo (or its git history) can sign a valid `httpOnly` `authSessionID` cookie pointing at any victim's active Redis session → full account takeover without credentials.
- **Confidence:** confirmed
- **Evidence:**
  ```ts
  // src/main.ts:55,65 — the signing secret is a hardcoded literal (value redacted as `k9…[len=43]`, committed to git)
  await app.register(cookie,  { secret: 'k9…[len=43]', parseOptions: { httpOnly: true, secure: true, sameSite: 'lax' } });
  await app.register(session, { secret: 'k9…[len=43]', /* same value */ saveUninitialized: false });
  // identity is the client cookie only:
  //   sessionId = cookies['authSessionID'];  redisService.getSession('session:' + sessionId)
  ```
- **Remediation:**
  1. Move the secret to an environment variable; **rotate it immediately** (invalidates all sessions).
  2. Never commit it; add a pre-commit secret scan (gitleaks / detect-secrets).
  3. Prefer a server-issued session ID bound to the browser (issue the cookie only in the OAuth callback request).
- **Acceptance criteria:**
  1. Forge an `authSessionID` cookie signed with the OLD secret → request rejected (401); signed with the rotated secret → accepted. (WSTG-SESS-01)
  2. Legitimate login still issues a working cookie; refresh flow survives a rotation wave (re-login).
  3. `git log -p -- src/main.ts` post-fix: no secret literal; a pre-commit scan (gitleaks) blocks a re-commit.
- **References:** CWE-798; OWASP A07:2021; OWASP ASVS v5.0.0-13.3.1; OWASP WSTG WSTG-SESS-01.

### F-002 [CRITICAL] REST auth guard bypassed via URL substring match
- **Severity:** CVSS v4.0 9.3 (Critical) (`CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:L/SC:N/SI:N/SA:N`) · CWE-862 · OWASP A01:2021 · ASVS v5.0.0-8.2.1 · WSTG WSTG-ATHZ-02
- **Location:** `src/guards/auth.guard.ts:200-213`
- **Impact:** Unauthenticated access to effectively every REST route: any request whose URL contains `auth/login` as a substring (including the query string) skips the session check.
- **Confidence:** confirmed
- **Evidence:**
  ```ts
  // src/guards/auth.guard.ts:200-213
  if (
    req.originalUrl === '/' ||
    req.originalUrl.includes('auth/login') ||   // originalUrl includes the QUERY STRING
    req.originalUrl.includes('auth/callback') ||
    ...
  ) { return true; }                            // guard skips the session check
  // e.g. GET /files/123/status?x=auth/login  →  includes('auth/login') === true  →  allowed
  ```
- **Remediation:**
  1. Match on `req.path` (path only, no query) with exact or anchored-prefix rules, or a route allow-list.
  2. Never substring-match `originalUrl`.
- **Acceptance criteria:**
  1. Unauthenticated `GET /files/123/status?x=auth/login` → 401 (was 200 before the fix). (WSTG-ATHZ-02)
  2. Authenticated request to the same endpoint → 200 (no regression).
  3. All public endpoints (login, callback, health) still reachable unauthenticated.
- **References:** CWE-862; OWASP A01:2021; OWASP ASVS v5.0.0-8.2.1; OWASP WSTG WSTG-ATHZ-02.

### F-004 [CRITICAL] Vulnerable dependencies: 8 critical / 49 high advisories (SCA)
- **Severity:** CVSS v4.0 9.3 (Critical) (`CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:N/SC:N/SI:N/SA:N`) · CWE-1395 · OWASP A06:2021 · ASVS v5.0.0-15.1.1 · WSTG _— (SCA: no WSTG equivalent)_
- **Location:** `package.json` / `package-lock.json`
- **Impact:** Reachable RCE primitives and middleware/auth bypasses in dependencies used on the request path (e.g. a prototype-pollution gadget, a child-scope middleware auth bypass, an HTTP-client SSRF/credential-leak cluster).
- **Confidence:** confirmed
- **Evidence:**
  ```
  # SCA evidence: package@installed version (lockfile) → advisory ID — dependency path
  piscina@4.6.1          → CRITICAL  GHSA-67c8-pqhq-4rmx (prototype-pollution → RCE; fixed >=4.9.4)
                           path: app > @app/workers > piscina@4.6.1
  @fastify/middie@8.3.1  → CRITICAL  GHSA-72c6-fx6q-fr5w (middleware auth bypass in child scopes; fixed >=9.3.2)
                           path: app > @nestjs/platform-fastify > @fastify/middie@8.3.1
  axios@1.7.2            → HIGH      GHSA-8hc4-vh64-cxmj (SSRF; <=1.7.3) + proxy-auth leak cluster
                           path: app > @nestjs/axios > axios@1.7.2
  ```
- **Remediation:**
  1. Upgrade: `piscina >=4.9.4`, `@fastify/middie >=9.3.2` (via `@nestjs/platform-fastify`), `axios >=1.20`.
  2. Add a CI `npm audit --audit-level=high` gate; regenerate a complete lockfile.
- **Acceptance criteria:**
  1. `npm audit --audit-level=high` on the committed lockfile → 0 critical/high for the listed GHSA IDs. (WSTG-CONF-03)
  2. The lockfile used by the Docker build is the committed one (single source of truth; no lockfile drift).
  3. App boots and the smoke suite passes on the upgraded versions.
- **References:** GHSA IDs above; OWASP A06:2021; OWASP ASVS v5.0.0-15.1.1.

---

*End of filled example.*
