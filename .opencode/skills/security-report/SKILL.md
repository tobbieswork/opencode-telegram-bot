---
name: security-report
description: Final assembly phase of a security run. Takes the recon threat model (the security-recon section-4 output block), the scored/ranked findings (the security-scoring output blocks) and the run metadata, and assembles the single PTES-structured security assessment report per docs/security/report-template.md. Use when asked to assemble, write or deliver a security report, or for the "report" phase of a security run (after scoring, last).
license: MIT
compatibility: opencode
metadata:
  audience: security
  workflow: security-run
---

## What I do

I am the **last assembly step** of a security run. I take exactly three inputs:

- **(a)** the recon threat model — the `security-recon` output block
  (`## 4. Threat Model / Attack Surface`, subsections 4.1–4.7);
- **(b)** the scored, deduplicated, ranked findings — the `security-scoring`
  per-finding output blocks plus its ranked summary and dropped list;
- **(c)** the run metadata — run id, date, owner, target(s), RoE line,
  environment (commits, file counts), mode (static / static+dynamic), tools.

…and I emit one Markdown report that follows
`docs/security/report-template.md` **exactly**: a title + doc-control header,
then the nine numbered sections in PTES order (1 Executive Summary, 2 Scope &
Rules of Engagement, 3 Methodology, 4 Threat Model / Attack Surface, 5
Findings Summary, 6 Detailed Findings, 7 Positive Findings, 8 Remediation
Roadmap, 9 Appendices).

**I add no new analysis.** I score nothing, I re-investigate nothing, and I
**never read the target repos**. Every claim in the report is traceable to
input (a), (b) or (c). If an input lacks a field the report needs, the finding
(or section) is **flagged incomplete** — never re-investigated to fill the gap.

## Hard rules

1. **Inputs only.** No new analysis, no scoring, no target-repo reads, no
   re-running a discipline. The assembled text is a transformation of the
   three inputs, not a re-examination of the target.
2. **The five fields ship verbatim; no re-labeling.** Each finding's
   severity band, score, vector, CWE, OWASP, ASVS and WSTG values are rendered
   exactly as the scored-finding block states them. I never change a band to
   match intuition or a discipline's label. If the input's band contradicts
   the input's computed score, the finding goes to the **incomplete findings**
   appendix with the contradiction flagged — it is not "fixed" in the body.
3. **All scored findings ship or are flagged.** A finding missing **any** of
   the five scoring fields (score+vector · CWE · OWASP · ASVS · WSTG — WSTG
   `—` is valid for SCA per conventions §5.2) does **not** appear in §5/§6; it
   is listed in the Appendices → *Incomplete findings* with the missing fields
   named. A finding whose input has no location **and** no impact is treated
   the same way (no evidence = no §6 block, per spec T4.2).
4. **Counts must agree.** The §1 histogram is computed from the actual §6
   list (counted, not recalled). Every finding named in the exec summary has a
   §6 block. The §5 table has exactly the §6 rows, in the same order.
5. **Ranked order is preserved.** §5 and §6 use the scoring output's rank
   order as-is; I never re-rank (confidence ordering, tie-breaks, the
   needs-review-last rule already happened in scoring).
6. **Dedup notes are preserved.** Every `Dedup:` line from an input block is
   carried into its §6 block verbatim, so a merged finding stays traceable to
   its source discipline ids.
7. **No secret values anywhere (spec S4) — and the redaction gate is a final
   gate, not a suggestion.** Redacted forms only (`<first2>…[len=N]`,
   `hash:9f2a…`, `[redacted]`). Before delivery the assembled text is scanned
   (Step 11); any hit is replaced and re-scanned; a hit that cannot be
   redacted with confidence **quarantines the report** (no delivery, flag it).
8. **Owner-private delivery only (spec T4.4).** The report file goes to
   `data/security-reports/` (gitignored, mode 0600) and is sent to the owner
   in a **private chat** — never to a group or forum topic. 30-day retention
   note in the header.

## Workflow

### Step 0 — Validate inputs (before assembling anything)

- (a) recon block: all seven subsections 4.1–4.7 present (an empty subsection
  must read `None found`).
- (b) per scored block: five fields + title + location + confidence + impact.
  Build the **incomplete list** (finding → missing fields) here.
- (c) run metadata: run id, date, owner, target(s), RoE line, environment,
  mode.
- If (a) or (c) is absent, do not assemble — report what is missing and stop.
- Cross-check band vs score for every block against the CVSS v4.0 bands
  (conventions §1.1: None 0.0 · Low 0.1–3.9 · Medium 4.0–6.9 · High 7.0–8.9 ·
  Critical 9.0–10.0). A contradiction → incomplete list (rule 2).

### Step 1 — Header, doc control, run metadata

`# Security Assessment Report — <target> — <date>` followed by the
doc-control line (`version 1.0 · author security-report agent · classification
CONFIDENTIAL · scope <targets> [target <url>]`) and a run-metadata block
carrying **run id, owner, timestamp, RoE line** and the 30-day retention note.
Re-assemblies after a retest bump the version (1.0 → 1.1), same run id.

### Step 2 — §1 Executive Summary

- **Worst finding first:** the rank-1 finding is named in the first
  sentences, taken from the ranked summary (not re-judged).
- Business impact in 1–2 sentences.
- **Top-3 "what breaks and why":** ranks 1–3, one line each — finding id,
  what breaks, why (from the block's Impact).
- **Do next:** top 1–3 actions (the roadmap's first items).
- **Severity histogram:** counts by band **computed from the final §6 list**.

### Step 3 — §2 Scope & Rules of Engagement (from run metadata)

In/out of scope, environment (repos + commits), constraints, and the DAST
line: confirmed RoE (owner + timestamp + allowed scope) when DAST ran, or
"DAST not run — no target URL provided" (T0.3) when it did not.

### Step 4 — §3 Methodology

Standards table at the versions **pinned in conventions.md** (do not
re-verify, do not bump editions), tools (from run metadata), the PTES phases
that ran, and the run's limitations (static-only, gray-box, lockfile versions…).

### Step 5 — §4 Threat Model / Attack Surface

The recon output block **verbatim** (4.1–4.7). No rewording, no re-derivation.

### Step 6 — §5 Findings Summary

One row per §6 finding, **rank order**: `ID | Title | Severity | CVSS | CWE |
OWASP Top-10` — severity = the computed band, CVSS = the base score (the full
vector lives in the §6 block).

### Step 7 — §6 Detailed Findings

One block per finding in rank order, rendered from the scored-finding block:

```markdown
### F-001 [CRITICAL] <title>
- **Severity:** CVSS v4.0 <score> (<band>) (`<CVSS:4.0/… full vector>`) · CWE-<n> · OWASP <A##:2021> · ASVS <…> · WSTG <…> _(SCA: —)_
- **Location:** <verbatim from input>
- **Impact:** <verbatim from input>
- **Confidence:** <verbatim from input, incl. needs-review Verify line>
- **Evidence:** <input's Evidence field verbatim when present; otherwise
  rendered from the input's own text: the Location citation plus the
  mechanism statement carried in Impact/Dedup. Never from new investigation.>
- **Remediation:** <input's Remediation field verbatim when present;
  otherwise the standard fix line(s) for the named CWE class + Impact —
  report prose, not target analysis. Never left blank.>
- **References:** <standard ids from the Severity line + any advisory ids in the block>
- **Dedup:** <verbatim from input, only when present>
```

### Step 8 — §7 Positive Findings

Controls that work, **from recon 4.6 (Existing controls)** plus any positives
stated in the inputs — each with its evidence citation. Nothing invented.

### Step 9 — §8 Remediation Roadmap

Grouped by effort, in this order:

1. **Phase 0 — Rotate & revoke (credential actions first):** every finding
   whose root cause is a committed/hardcoded credential or tracked secret
   artifact — rotate/revoke/scrub. These are quick wins with immediate risk
   reduction, ahead of all code changes.
2. **Phase 1 — Code fixes by severity:** Critical → High → Medium → Low,
   rank order within each band.
3. **Structural:** cross-finding changes that close several findings at once.

Every item maps to the finding id(s) it closes.

### Step 10 — §9 Appendices

- **A. Methodology references** — each standard, its pinned version and role
  (from conventions.md).
- **B. Environment** — run id, date, owner, targets + commits, mode, tools,
  scoring library, redaction-gate result.
- **C. Incomplete findings** — the Step 0 list with missing fields named
  (or "None").
- **D. Suppressed findings** — the scoring output's dropped list, verbatim,
  with reasons.
- **E. Glossary.**

### Step 11 — Redaction gate (final gate, before delivery)

1. Collect redaction metadata from the inputs: every `<first2>…[len=N]` /
   `hash:…` / `[redacted]` form, and every cited secret variable
   (e.g. `.env.local:28 (IAM_APIKEY)`).
2. Scan the assembled text for:
   - URL userinfo: `://[^/@\s]+:[^@\s]+@`
   - key shapes: `AKIA[0-9A-Z]{16}`, `ASIA[0-9A-Z]{16}`, `sk-[A-Za-z0-9]{16,}`, JWT `eyJ…`
   - **first2+len cross-check:** for each input `<first2>…[len=N]`, no N-char
     token starting with `<first2>` may appear (other than the redaction form
     itself);
   - high-entropy tokens: runs of `[A-Za-z0-9+/]{40,}` containing at least one
     digit, one uppercase and one lowercase letter.
3. Any hit → replace with the redacted form → rescan until clean. A hit whose
   true length/shape cannot be established → **quarantine** (do not deliver;
   flag the finding).
4. Record the result: `Redaction gate: PASS — <pattern families>, 0 hits`
   (or the quarantine reason) in the report footer and in Appendix B.

### Step 12 — Delivery (spec T4.4)

- Write the report to `data/security-reports/<target>-<run-id>.md`
  (gitignored path) and `chmod 600` it.
- Send the file to the **owner, private chat only** — never a group or forum
  topic.
- Retention: 30 days unless the owner keeps it (stated in the header).

## Output

The assembled report file, plus a one-line summary: finding count with band
counts, incomplete/suppressed counts, redaction-gate result, delivery path.

## When to use me

- **Last** step of a `/security` run: after scoring (and retest, if any),
  before delivery.
- Re-assembly after a retest pass: new scored inputs, same run id, version
  bumped.
- Do **not** use me to find vulnerabilities (the disciplines), to score
  (`security-scoring`), to recon (`security-recon`), or to verify fixes
  (retest re-runs the producing discipline).
