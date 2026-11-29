---
name: security-scoring
description: Triage + scoring phase of a security run. Takes the raw finding blocks emitted by security-sast / security-sca / security-secrets-config / security-authn-authz (and security-dast when run) and produces scored, deduplicated, ranked findings for the report skill. Use when the user asks for scoring, triage, CVSS v4.0 scores, dedup or ranking of findings, or the "scoring" phase of a security run (after the disciplines, before the report).
license: MIT
compatibility: opencode
metadata:
  audience: security
  workflow: security-run
  discipline: scoring
  readonly: true
---

## What I do

Turn the raw finding blocks emitted by the discipline skills
(`security-sast`, `security-sca`, `security-secrets-config`,
`security-authn-authz`; plus `security-dast` when it ran) into
**scored, deduplicated, ranked findings** that the `security-report`
skill consumes verbatim.

Each discipline emits: `id`, `title`, a severity label (hint only),
`location` (file:line), `evidence`, `CWE` and `confidence`. I
add the **five mandatory scoring fields** to every finding that
survives:

1. **CVSS v4.0 vector + computed base score + severity band** — the
   score is always computed, never estimated (Hard rule 1).
2. **CWE** — primary weakness class (secondary optional, from
   conventions §2 / §2.1).
3. **OWASP Top 10 (2021)** category — `A##:2021`.
4. **ASVS 5.0.0** requirement id(s) — the control that was missing.
5. **WSTG v4.2** test id — the test that would have caught it.
   **Exception:** SCA findings have no WSTG equivalent (conventions
   §5.2) → leave the field `—` and cite **ASVS V15 + OWASP
   A06:2021** instead.

Bands are the CVSS v4.0 bands from conventions §1.1 (None 0.0 · Low
0.1–3.9 · Medium 4.0–6.9 · High 7.0–8.9 · Critical 9.0–10.0). The
discipline's own severity label is a **hint, never the score**.

## Hard rules

1. **COMPUTE, DON'T ESTIMATE.** The score is always the
   official-library computation of the vector — never an estimate,
   never a copy of the discipline's label. Use a conformant CVSS v4.0
   implementation: the official `RedHatProductSecurity/cvss` Python
   package (`from cvss import CVSS4; CVSS4(vector).scores()`). If no
   conformant library can be made available (pip install, or git clone
   the package into a temp dir and run from there), the finding ships
   with `score: UNCOMPUTED` and its vector — never a guessed number.
2. **All five fields, or the finding does not ship.** A finding missing
   any mandatory field is completed first, not emitted incomplete.
3. **The band comes from the computed score** (conventions §1.1). If it
   differs from the discipline's label, keep the computed band and note
   the divergence in the impact/dedup line.
4. **No secret values anywhere.** Evidence excerpts stay redacted
   (`<first2>…[len=N]`); I never re-print a value a discipline
   redacted.
5. **Cite, do not re-derive.** Bands, CWE, OWASP, ASVS and WSTG values
   come from the conventions reference (`docs/security/conventions.md`,
   pinned editions). Never invent an ASVS requirement number or a WSTG
   test number you cannot stand behind — cite the chapter (ASVS) or the
   category (WSTG) instead.
6. **No repo-specific assumptions.** Vectors are built from the
   evidence plus the environment defaults below; they must generalize
   to any backend BFF + web client.
7. **Drops get a reason.** A finding is suppressed only with a one-line
   reason (Confidence & false-positive suppression).

## Workflow

1. **Ingest.** Collect every finding block from every discipline that
   ran. Index by root cause (mechanic + asset), not by location.
2. **Score each finding** (Vector construction): pick the class row,
   fill `PR`/`UI`/impact from the evidence, assemble the full vector,
   **compute** the score with the conformant library, take the band
   from the score.
3. **Assign the remaining four fields** from conventions: CWE §2/§2.1,
   OWASP §3, ASVS §4, WSTG §5 (SCA exception per What I do).
4. **Deduplicate** (Deduplication) — merge locations and pick the
   owning discipline; re-score to the worst constituent if the merge
   changed the finding.
5. **Confidence.** Carry through `confirmed` / `probable` /
   `needs-review` (normalize synonyms: *likely* → probable,
   *possible* → needs-review). A `needs-review` finding is ranked
   **last within its band** and flagged with the exact unverified step.
6. **Suppress false positives** — drop, with a one-line reason, any
   finding whose evidence contradicts the claim.
7. **Rank and emit.** Band → computed score → confidence → impact.
   Assign final ids `F-001…F-NNN` in rank order; emit the output
   blocks plus the ranked summary table.

## Vector construction

**Environment defaults** (the runs these skills see: backend BFF + web
client, both network-reachable):

- `AV:N` — network-reachable, unless the finding is only reachable on
  a local/dev surface (then `AV:L`, and say so in the impact line).
- `AC:L` — unless the attack needs a special pre-existing state
  (drift gap, race, poisoned cache) → `AC:H`.
- `AT:N` — in v4, prerequisites belong in `PR`, not here.
- `PR` — `N` unauthenticated · `L` any authenticated user · `H`
  admin/privileged role. Take the **attacker's** privileges, not the
  victim's.
- `UI` — per the class table below.
- Impact — the effect the evidence actually supports, on the
  **vulnerable system** (`VC/VI/VA`); put effects on other systems
  (victim's browser, downstream services reached through the finding)
  in `SC/SI/SA`.

**Worst-constituent rule:** a finding spanning multiple
locations/components (multi-site, dependency cluster, cross-repo
chain) is scored with the vector of its **worst constituent** — the
single location or component whose compromise is most severe. Name the
constituent in the impact line.

Per-class quick table (defaults; the evidence overrides):

| Class | PR | UI | VS impact (VC/VI/VA) | SS (SC/SI/SA) | Note |
|---|---|---|---|---|---|
| injection (SQL/NoSQL/cmd/template) | N if unauth-reachable, else L | N | up to H/H/L on the data the sink reaches | N; L/N/N if attacker data flows onward | score the worst sink actually reached |
| xss (stored/reflected) | N | P (A if the victim must click) | N/N/N (server unaffected) | L/L/N — **SC:H** when client-side creds are readable (token in `localStorage`) | the victim's browser is the subsequent system |
| path traversal | L | N | read: VC:H · write: VI:H + VA:L | N | |
| ssrf | N or L | N | VC:L | L/L/N (internal network) | |
| creds (hardcoded/committed secret) | N | N | H/H/N for broad-reach creds (session forgery / service takeover) | N | rate per the credential's actual reach |
| config (CORS/headers/TLS/cookie flags) | N | N; P if the victim's browser is the vector | L/N/N; CORS-with-credentials + origin reflection: VC:H/VI:L | N | |
| deps (SCA) | N | N | the worst constituent advisory's stated impact (up to H/H/H for RCE-class) | N | no WSTG — cite ASVS V15 + A06:2021 |

**Band honesty:** CVSS v4 systematically scores victim-action findings
(`UI:P`/`UI:A` — XSS, CSRF, open redirect) lower than their intuitive
severity, and pure-DoS findings cap at `VA:L`. Report the computed
band; never tune metrics to hit an expected band, and note large
divergences from the discipline's label in the output.

## Deduplication

- **Same root cause, many locations** → one finding, all locations
  listed; score = worst constituent.
- **Same underlying issue, two disciplines** → one finding, owned by
  the discipline with the **deeper evidence** — the one that proves the
  mechanism (consumer absence, key derivation, data-flow trace), not
  the one that merely sees the same line.
- **Different impact, similar mechanics** → keep separate, and state
  why (different blast radius / remediation owner).
- **Cross-repo chain** (e.g. the web client seeds a client-controlled
  value and the BFF trusts it) → one finding listing every location on
  both sides.

## Confidence & false-positive suppression

- Carry through `confirmed` / `probable` / `needs-review`; normalize
  discipline synonyms (*likely* → probable, *possible* →
  needs-review).
- `needs-review`: rank last within its band; flag
  `Verify: <exact unverified step>`.
- **Suppression:** drop a finding (one-line reason in the dropped list,
  never in the ranked output) when the evidence contradicts the claim
  — e.g. a cited package version that does not exist in the resolved
  tree, or a "sink" with no reachable source.

## Output format

One block per surviving finding — the report skill consumes this
**verbatim**:

```markdown
### F-001 — <short title>
- **Score:** <BAND> — <score>/10 (CVSS v4.0) · `CVSS:4.0/<full vector>`
- **CWE:** CWE-### — <weakness name> _(secondary: CWE-###)_
- **OWASP Top 10:** A##:2021 — <category name>
- **ASVS:** v5.0.0-<ch>.<sec>.<req> — <one-line missing control>
- **WSTG:** WSTG-<CAT>-<NN> _(SCA: `—` — no WSTG equivalent; see ASVS V15 / A06:2021)_
- **Location:** `file:line` _(more locations if merged)_
- **Confidence:** confirmed | probable | needs-review _(needs-review: Verify: …)_
- **Impact:** <one line; names the worst constituent for merged findings>
- **Dedup:** merged from <orig ids> — owner <discipline> (<one-line why>) _(only if merged)_
```

Followed by the ranked summary:

```markdown
## Ranked findings
| Rank | ID | Title | Band | Score | Confidence |
|---|---|---|---|---|---|
| 1 | F-001 | … | Critical | 9.3 | confirmed |

Dropped: <orig id> — <one-line reason>   _(one line each)_
```

Field rules: `Score` is `UNCOMPUTED` (with the vector) when no
conformant library was available. `ASVS` carries the requirement
number only when supported, else the chapter/section. `WSTG` carries
the test number only when supported, else the category. No mandatory
field ships empty.

## When to use me

- **After** all static disciplines (and DAST, if run) have emitted
  findings, **before** `security-report` assembles the report.
- Re-run on the full set whenever new findings are added (e.g. a DAST
  pass lands after static scoring) — re-rank everything.
- Do **not** use me to find vulnerabilities (that is the disciplines),
  to render the report (`security-report`), or to verify fixes
  (retest re-runs the producing discipline).
