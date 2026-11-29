---
name: security-sca
description: Read-only software composition analysis (SCA) / dependency audit of an arbitrary repo. Use when the user asks for a dependency audit, SCA, supply-chain review, or to check for vulnerable, deprecated, outdated, or abandoned packages. Package-manager aware (npm/yarn/pnpm, pip, go, maven, gradle). Read-only: no installs, no lockfile changes. Every finding carries package + installed version + advisory ID + dependency path.
license: MIT
compatibility: opencode
metadata:
  audience: developers
  workflow: security-sca
---

## What I do

Perform a **read-only software composition analysis (SCA)** of an arbitrary repo: enumerate the full dependency tree per package manager, resolve the **exact installed/resolved version** of every component (the lockfile is truth — a manifest range is not a version), classify each risk (vulnerable, deprecated/abandoned, supply-chain-weak, lockfile drift), and emit findings backed by evidence: **package + installed version + advisory ID + dependency path**. I never edit the repo — no dependency edits/installs, no lockfile regeneration, no git mutations. I also flag supply-chain hygiene: broad/`*`/`^0.x` ranges, deprecated + abandoned packages, declared-but-unused dependencies, and lockfile drift (lockfile out of sync with the manifest, or absent in a deployable service).

## Hard rules

- **Read-only.** NEVER run an install or lockfile-regenerating command in the target repo — no `npm install`/`npm i`/`yarn install`/`pnpm add`/`npm i --package-lock-only`, `pip install`/`pip-compile`/`poetry lock`, `go get`/`go mod tidy`, Maven dependency resolution, or `gradlew ... --write-locks`/`lockDependencies`. NEVER edit `package.json`, `pyproject.toml`, `go.mod`, `pom.xml`, `build.gradle(.kts)`, or any lockfile. NEVER `git commit/push/checkout/reset`. (Resolvers like `npm ls`, `pip freeze`, `go list -m all`, `mvn dependency:tree`, `gradlew dependencies` only read or populate a local cache — they do not modify the repo, so they are allowed.)
- **Lockfile is truth.** A manifest range (`^1.6.4`, `>=2.0`, `1.2.3`) is a constraint, not the installed version. Only report a version you confirmed from the lockfile / installed environment / resolved build list. If there is no lockfile, say so — and treat it as a supply-chain finding for a deployable service. **Staleness:** date the lockfile (`git log -1 --format=%cs <lockfile>` or file mtime) and record its age against the manifest's last change; a stale lockfile means a lock-based audit (e.g. `npm audit`) is reporting on a world that no longer exists — state the audit's coverage explicitly ("audits resolved lockfile versions only", not the installed tree).
- **Evidence or drop it.** Every finding needs: package + installed version + an advisory ID (or a deprecation/abandonment signal). A "vulnerable" finding with no advisory ID is `needs-review` at best.
- **No false "missing lockfile".** Verify presence before reporting one. A repo with a nested/workspace lockfile is not missing a lockfile.
- **Redact secrets.** SCA rarely touches secrets, but if a manifest/config/lockfile carries a token (a registry auth header, a `url` with embedded credentials, an internal registry token), redact it (`<first4>...<last4>`) and flag the location — never print the value (rule S4).

## Workflow

1. Read `AGENTS.md` (if any) and `docs/security/conventions.md` for the project's rules + the CVSS/CWE/OWASP/ASVS conventions every finding cites.
2. **Detect package manager(s)** from lockfile/manifest presence (a repo can have several — enumerate each):
   - npm/yarn/pnpm → `package.json` + `package-lock.json` / `yarn.lock` / `pnpm-lock.yaml`
   - Python → `requirements.txt` / `pyproject.toml` / `Pipfile` (+ `Pipfile.lock` / `poetry.lock` / `uv.lock` / `pip freeze`)
   - Go → `go.mod` / `go.sum`
   - Maven → `pom.xml`
   - Gradle → `build.gradle(.kts)` / `settings.gradle(.kts)` (+ `gradle/lockfile` / `libs.versions.toml`)
3. **Enumerate the tree + resolve exact versions** using the per-package-manager playbook below.
4. **Classify risk** for every component: vulnerable (known advisory), deprecated/abandoned, supply-chain-weak (broad/`*`/`^0.x` range), lockfile drift (in manifest not in lockfile, or vice versa), missing lockfile, yanked (Python), declared-but-unused.
5. **Pull severity + known-issue data:** npm → NCM over **every direct dependency** in the manifest (batched; no sampling — see below) + `npm audit --json` (which audits resolved lockfile versions only); other PMs → the native tool + advisory DB (PYSEC / GO / CVE / GHSA).
6. **Cross-check each finding:** package + installed version + advisory ID + dependency path (direct vs transitive, and the parent for transitives). No finding without all four.
7. **Redact** any token you met while reading (rule above).
8. **Emit** findings in the output format below; dedupe, order by severity then impact, and note what you could not verify (e.g. "bundle audit not run").

## Per-package-manager playbook

### npm / yarn / pnpm

**Exact installed/resolved version (lockfile is truth):**
- `package-lock.json` (lockfileVersion 2/3): resolved version = `packages["node_modules/<name>"].version`. A package can appear at **multiple depths** — a top-level `node_modules/<name>` at one version and a nested `node_modules/<parent>/node_modules/<name>` at a different, often older, one. Match by the **final `node_modules/<name>` path segment** to catch nested duplicates, and report the full path as the dependency path.
- `yarn.lock` (v1): entries are keyed by `<name>@<range>` and a name can have **several key-groups** resolving to different versions (e.g. `<name>@^1.6.4` → 1.7.2 and `<name>@^1.12.0` → 1.13.6). Resolve the **range the manifest actually declares** to pick the right group.
- `pnpm-lock.yaml`: the `snapshots:` / `packages:` map name → resolved version; read the `name@version:` entries.
- **No lockfile present:** the manifest ranges are not the installed version. For a deployable service this is a **missing-lockfile supply-chain finding** (non-reproducible install). Do not report a specific "installed version" you cannot confirm.
- **Multiple lockfiles coexist** (e.g. both `package-lock.json` and `yarn.lock`): determine which package manager is actually used (engines / `packageManager` field, CI config, last-updated date); treat that one as truth, and flag each other lockfile as a drift/divergence finding — compare its resolved versions against the manifest and against the authoritative lockfile.

**Scan:** `npm audit --json` is a **starting point only** — it requires a `package-lock.json` (on a yarn/pnpm-only repo it fails with `ENOLOCK`), uses its own severity, and can miss advisories. Always cross-check with NCM + advisory IDs. `npm ls --json` gives the resolved tree. On a yarn-v1 repo (`ENOLOCK`), transitive coverage must instead come from the lockfile's resolved-version map + batched NCM queries (or a node_modules resolution check); if you do neither, state **transitives unverified** explicitly in the report.

**Supply-chain checks:**
- **Broad ranges:** flag `*` and `latest` (unbounded), x-ranges (`^2.x`, `~1.x`), and union ranges (`^2.0.0 || ^3.x`) — these permit major-version drift. `^`/`~` are normal in JS, but flag `^0.x.y` / `~0.x.y` — for 0.x a minor bump is semver-breaking, so the caret silently permits breaking (and possibly newly-vulnerable) minors.
- **Deprecated / abandoned:** the npm registry `deprecated` field (`npm view <name> deprecated`) and install-time deprecation warnings; last-published age via `npm view <name> time.modified`; NCM quality scores also signal low maintenance / abandonment.
- **Declared but unused:** sweep **ALL** direct dependencies (no sampling) — grep the source for imports. Two signals: (a) 0 imports; (b) imported but never initialized (constructor called, no init/config call) — dead code. A vulnerable dep that is never imported is lower runtime severity (not shipped) but is still a supply-chain/audit red flag — flag it and note it is unused.
- **Lockfile drift:** diff the manifest deps (`dependencies` + `devDependencies` keys) against the lockfile root (`packages[""].dependencies`). List deps present in the manifest but absent from the lockfile root (and vice versa); any such delta means non-reproducible installs.
- **Monorepo / workspaces:** check each workspace manifest; the root lockfile covers the whole workspace — note packages missing from it. **Nested/multiple lockfiles** (a workspace lib carrying its own lockfile inside the workspace) are a consistency oddity — note them.
- **dev-only vs runtime:** a transitive dep that is dev-only (not in the runtime/browser bundle) is lower real risk — note whether it ships; leave bundle confirmation as a `needs-review` note if you did not run a bundle audit.

### Python (pip / pyproject / Poetry / uv)

**Exact installed/resolved version:** the manifest range in `requirements.txt` / `pyproject.toml` (`requests>=2.0`) is a constraint, not the installed version. Truth = the installed environment (`pip freeze` → `pkg==version`, or `pip list`) or a lockfile (`Pipfile.lock`, `poetry.lock`, `uv.lock`, or a `pip-compile`-generated freeze). Compare the declared range against the actually-installed version.

**Scan:** `pip-audit` where available (`pip-audit -r requirements.txt --format json`, or against the active venv) reports vulnerable versions + **PYSEC** advisory IDs.

**Yanked versions:** PyPI yanks a release; a yanked-but-installed version is a risk (cannot be cleanly re-resolved, often yanked for cause). Check dependency versions against the registry's yank state (pip-audit surfaces related issues).

**Supply-chain checks:**
- **Broad ranges:** flag open-ended `>=` with no upper bound, `*`, and completely unpinned deps → non-reproducible + exposure to future vulnerable releases. (A strict `==` pin is the opposite problem: reproducible but blocked from security patches — note it, low severity.)
- **Deprecated / abandoned:** PyPI has no npm-style `deprecated` flag; rely on `pip-audit` (vulnerable versions), the package's last-release age, and maintenance signals.
- **Lockfile drift / missing:** a `requirements.txt` of ranges with **no** lock (`Pipfile.lock` / `poetry.lock` / `uv.lock` / frozen requirements) in a deployable service = non-reproducible builds.

### Go

**Exact resolved version:** `go.mod` `require` entries are the declared versions; the **build list** (`go list -m all`) and `go.sum` (version + hash per module) are truth for what actually builds. `go list -m all` may populate the module cache but does not modify the repo.

**Scan:** `govulncheck ./...` — checks the **actual code** against the Go vulnerability database (**GO-YYYY-NNNN** IDs) and reports only the vulnerable module versions *reachable* from the code (stronger than a naive version match). `go list -m -u all` shows available upgrades.

**Supply-chain checks:**
- **`replace` directives** in `go.mod` — a module redirected to a fork/local path is a tampering vector; flag and inspect the target.
- **`exclude` directives** — can force a different (possibly vulnerable) version.
- **Missing `go.sum`** — non-reproducible / integrity risk (the build fetches + records hashes).
- **Abandoned modules** — no recent tags/releases; note last-release age.

### Maven

**Exact resolved version:** Maven has **no native lockfile**. Truth = the resolved graph: `mvn dependency:tree -Dverbose` (real versions + conflict omissions) and the effective POM (`mvn help:effective-pom`) for `dependencyManagement`-driven versions.

**Scan:** `mvn org.owasp:dependency-check-maven:check` (OWASP Dependency-Check) reports vulnerable versions + **CVE** (and GHSA where present).

**Supply-chain checks:**
- **`SNAPSHOT` dependencies** in a release build — mutable/non-reproducible; flag.
- **Unpinned / version-inherited deps** — a version inherited from a parent POM or BOM (not locally controlled) → the effective version can drift under the project.
- **Broad / `*` version ranges** in `dependencyManagement`.
- **Deprecated artifacts** — flag with the recommended replacement.
- **No lockfile** is normal for Maven; the supply-chain control is avoiding SNAPSHOTs and pinning the BOM/parent version.

### Gradle

**Exact resolved version:** `build.gradle(.kts)` `dependencies` are declarations; truth = the resolved tree `./gradlew dependencies --configuration runtimeClasspath` (or `compileClasspath`) — versions + conflict resolution. If **Gradle dependency locking** is on, `gradle/lockfile/*.lockfile` is truth.

**Scan:** no built-in vuln scan — use the OWASP Dependency-Check Gradle plugin (`com.github.owasp:dependency-check-gradle`) or a `dependency-analysis` report; advisory IDs are **CVE** / GHSA.

**Supply-chain checks:**
- **Version catalogs** (`libs.versions.toml`) centralize versions — check there for broad/unpinned versions and pinning discipline.
- **Dependency locking off** → non-reproducible builds; note it.
- **`SNAPSHOT` / `+` (latest) versions** → mutable resolution.
- **Deprecated artifacts** — flag with the recommended replacement.

## Severity / known-issue data

- **NCM is the npm data source.** For npm packages, query NCM by `package@version`:
  - `ncm.getPackageQuality({ packageName, version })` — one package → vulnerability severity, known issues, and quality/maintenance scores (the scores double as an abandonment signal).
  - `ncm.getPackageVersions({ ... })` — batch several npm packages in one call.
  Use NCM severity as the starting band; confirm the advisory ID and the fixed version.
  Query **every** direct dependency from the manifest (batched via `getPackageVersions`); a "suspicious packages" shortlist is not allowed — sampling misses real advisories.
- **NCM is npm-only.** For Python/Go/Maven/Gradle packages there is no NCM data — use the native tool + the advisory DB instead.
- **Advisory ID namespaces** (always record the ID in the evidence):
  - npm → **GHSA** (GitHub Security Advisory) + CVE
  - Python → **PYSEC** (PyPI Security) + CVE
  - Go → **GO-YYYY-NNNN** (Go vulnerability DB) + CVE
  - Maven / Gradle → **CVE** + GHSA (NVD)
- **No patched version exists:** if the latest available version still carries the advisory (a "latest-published" vulnerable package), do NOT invent an upgrade target — report it, `confidence: needs-review` unless you verified exploitability, and recommend pin + monitoring or a replacement.

## Finding output format

One block per finding. Pick **CWE-1395** (dependency with a known vulnerability/advisory) or **CWE-1104** (abandoned/deprecated dependency); use another CWE only if it is the accurate root cause. OWASP **A06:2021** for vulnerable/outdated components, **A08:2021** for build/supply-chain integrity (drift, broad ranges). **ASVS v5.0.0 Ch. 15** (dependency management, per `docs/security/conventions.md`). **WSTG: —** (none for SCA).

```
F-NNN [SEVERITY] <package> @ <installed-version> — <title>
  Severity: <None|Low|Medium|High|Critical> · CWE-1395|CWE-1104 · OWASP <A06:2021|A08:2021> · ASVS v5.0.0-15 · WSTG: —
  Location: <dependency path> — <direct | transitive via <parent>>
  Evidence: <package>@<installed-version> · <advisory-id(s)> · <package-manager>
  Impact: <business/technical risk>
  Remediation: <exact upgrade target version> — e.g. "upgrade to >= 1.20.0"; if no patch exists: "no patched version — assess exploitability, pin + monitor (or replace with <alt>)"
  Confidence: confirmed | probable | needs-review
```

- The `Severity` band comes from NCM/advisory data; the CVSS v4.0 score + vector are assigned by the scoring step — include the band here so it can be picked up.
- `Location` = the dependency path (the exact `node_modules/...` path, the lockfile key, or the manifest entry), plus direct vs transitive and the parent for transitives.
- `Remediation` must name the **exact target version** when one exists.
- **Version-verifiability check (mandatory before emitting):** every version cited in `Evidence` must be the lock-resolved version, verifiable in the lockfile (or installed environment). A manifest range or its floor is not a version — resolve it first, then cite it.

## When to use me

When asked for a dependency audit, SCA, or supply-chain review of a repo — on its own ("just SCA on X") or as the SCA discipline of a full security run. It is read-only and works on any stack (npm/yarn/pnpm, Python, Go, Maven, Gradle). If the user wants a focus ("only direct deps", "only the lockfile drift"), weight that, but still cover the rest briefly.
