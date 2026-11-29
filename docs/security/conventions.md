# Security Conventions Reference (T1)

Canonical conventions reference for the **security-team-agent** feature. The
**scoring** skill cites the CVSS / CWE / ASVS / WSTG tables below to assign a
severity + vector, a weakness class, and a control gap to every finding. The
**reporting** skill cites all five to render a finding's fields. Where a value is
used but not derivable from a table (evidence, remediation), the finding author
supplies it.

## Purpose

This file is the single source of truth for how findings are classified, scored,
and referenced. It is **pinned** to specific standard editions so reports remain
reproducible; do not silently bump an edition here.

## Finding fields supported

A finding carries these fields. This reference fills every one except
`id`, `location`, `confidence`, `evidence` and `remediation`, which are author-supplied.

| Finding field | Filled by | Section |
|---|---|---|
| `id` | Finding author / tool (unique, `F-001` format, matches the report template) | — |
| `severity` + `vector` | CVSS v4.0 score + vector string | §1 |
| `weakness class` | CWE Top 25 (2025) — `CWE-###` | §2 |
| `risk category` | OWASP Top 10 (2021) — `A##:2021` | §3 |
| `control gap` | OWASP ASVS 5.0.0 — `v5.0.0-<ch>.<sec>.<req>` | §4 |
| `test reference` | OWASP WSTG v4.2 — `WSTG-<CAT>-<NN>` (empty for SCA) | §5 |
| `location` | Finding author: `file:line` (static) or endpoint + method (dynamic) | — |
| `confidence` | Finding author: `confirmed` / `probable` / `needs-review` | — |
| `evidence` | Finding author: `file:line` excerpt (static); request/response (dynamic); package, installed version, advisory ID and dependency path (SCA); or the code/request showing a control works (positive finding) | — |
| `remediation` | Finding author (free text) | — |

A finding should cite **at least** one value from each of §1–§5 that applies;
`weakness class`, `risk category`, and `severity+vector` are always present.

---

## 1. CVSS v4.0 — severity & vector

Fills finding field: **`severity` + `vector`**.

**Version:** CVSS v4.0 (FIRST, published 2023-11-01) — current stable.
**Source:** https://www.first.org/cvss/v4.0
**Accessed:** 2026-11-29. (Cross-checked against the NVD CVSS v4.0 calculator,
https://nvd.nist.gov/vuln-metrics/cvss/v4-calculator.)

### 1.1 Severity bands

| Band | Score range |
|---|---|
| None | 0.0 |
| Low | 0.1 – 3.9 |
| Medium | 4.0 – 6.9 |
| High | 7.0 – 8.9 |
| Critical | 9.0 – 10.0 |

Score labels (what a quoted score includes): `B` = Base, `BT` = Base+Threat,
`BE` = Base+Environmental, `BTE` = all three. State the label when quoting a
score, or the base alone.

### 1.2 Base metrics (all mandatory in a vector)

| Code | Metric | Allowed values | Meaning |
|---|---|---|---|
| `AV` | Attack Vector | `N` Network, `A` Adjacent, `L` Local, `P` Physical | How remote the attacker can be. More remote = higher. |
| `AC` | Attack Complexity | `L` Low, `H` High | Skill / repeatability required. Low = reliable, no special conditions. |
| `AT` | Attack Requirements | `N` None, `P` Present | Prerequisites the attacker must satisfy (e.g. valid account, trusted input). `N` = none. |
| `PR` | Privileges Required | `N` None, `L` Low, `H` High | Privileges the attacker needs on the target. `N` = unauthenticated. |
| `UI` | User Interaction | `N` None, `P` Passive, `A` Active | Victim action required to complete the attack. |
| `VC` | Vulnerable-System Confidentiality | `H` High, `L` Low, `N` None | Loss of confidentiality on the initially vulnerable system. |
| `VI` | Vulnerable-System Integrity | `H`, `L`, `N` | Loss of integrity on the initially vulnerable system. |
| `VA` | Vulnerable-System Availability | `H`, `L`, `N` | Loss of availability on the initially vulnerable system. |
| `SC` | Subsequent-System Confidentiality | `H`, `L`, `N` | Confidentiality impact on systems reached after the initial compromise. |
| `SI` | Subsequent-System Integrity | `H`, `L`, `N` | Integrity impact on subsequent systems. |
| `SA` | Subsequent-System Availability | `H`, `L`, `N` | Availability impact on subsequent systems. |

> v4.0 retired the v3.1 **Scope** metric and split impact into two systems: the
> **Vulnerable System** (`VC/VI/VA`) and the **Subsequent System**
> (`SC/SI/SA`), which models cascading / supply-chain impact beyond the first
> compromised component.

### 1.3 Optional metric groups

| Code | Group | Values / notes |
|---|---|---|
| `E` | Threat: Exploit Maturity | `X` Not Defined, `A` Attacked, `P` Proof-of-Concept, `U` Unreported. Left at `X` scores as `A` (worst case). |
| `CR` `IR` `AR` | Environmental: security requirements | Confidentiality / Integrity / Availability requirement: `X`, `H`, `M`, `L`. |
| `MAV` `MAC` `MAT` `MPR` `MUI` `MVC` `MVI` `MVA` `MSC` `MSI` `MSA` | Environmental: modified base metrics | Same values as the matching base metric, plus `X` (use base value); `MSI` and `MSA` also allow `S` (Safety). |
| `S` | Supplemental: Safety | `X`, `N` Negligible, `P` Present |
| `AU` | Supplemental: Automatable | `X`, `N`, `Y` |
| `R` | Supplemental: Recovery | `X`, `A` Automatic, `U` User, `I` Irrecoverable |
| `V` | Supplemental: Value Density | `X`, `D` Diffuse, `C` Concentrated |
| `RE` | Supplemental: Vulnerability Response Effort | `X`, `L`, `M`, `H` |
| `U` | Supplemental: Provider Urgency | `X`, `Clear`, `Green`, `Amber`, `Red` |

Supplemental metrics do not change the numeric score. Scores and example vectors
were computed with the `cvss` Python library (CVSS v4.0) and match the FIRST
specification's severity table.

### 1.4 Example vectors (plain-language reading)

1. `CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N` — **Critical (9.3)**.
   Unauthenticated, network-reachable, low complexity, no prerequisites, no user
   action; full C/I/A impact on the vulnerable system, no confirmed downstream.
   Reads as: *unauthenticated remote code execution / full takeover.*

2. `CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N` — **Medium (5.3)**.
   Low-privilege (authenticated) attacker over the network, low complexity, only
   a confidentiality leak on the vulnerable system, no integrity/availability and
   no downstream impact. Reads as: *authenticated IDOR / data read.*

3. `CVSS:4.0/AV:N/AC:L/AT:N/PR:H/UI:N/VC:L/VI:L/VA:N/SC:N/SI:N/SA:N` — **Medium (5.1)**.
   High-privilege attacker, network-reachable, low complexity, low C/I impact only
   on the vulnerable system. Reads as: *privilege-escalation with limited damage.*

---

## 2. CWE Top 25 — weakness class

Fills finding field: **`weakness class`** (the `CWE-###` id).

**Version:** 2025 edition — current. Built from 39,080 CVE records
(2024-06-01 → 2025-06-01); published 2025-12-11, page updated 2025-12-15.
**Source:** https://cwe.mitre.org/top25/ (list: https://cwe.mitre.org/top25/archive/2025/2025_cwe_top25.html)
**Accessed:** 2026-11-29.

| Rank | CWE | Name | One-line description | Typical web-app example |
|---|---|---|---|---|
| 1 | CWE-79 | Improper Neutralization of Input During Web Page Generation ('Cross-site Scripting') | Unsanitized input rendered by the browser as HTML/JS. | Reflected/stored XSS in a search or profile field. |
| 2 | CWE-89 | Improper Neutralization of Special Elements used in an SQL Command ('SQL Injection') | Attacker-controlled input reaches a SQL query. | `/products?id=1 OR 1=1` in a list endpoint. |
| 3 | CWE-352 | Cross-Site Request Forgery (CSRF) | Victim's authenticated session issues attacker-crafted requests. | Unprotected balance-transfer / settings form. |
| 4 | CWE-862 | Missing Authorization | No access check on a function/resource. | Endpoint callable without any permission check. |
| 5 | CWE-787 | Out-of-bounds Write | Write past an allocated buffer boundary. | C/native dependency corrupting memory (RCE). |
| 6 | CWE-22 | Improper Limitation of a Pathname to a Restricted Directory ('Path Traversal') | User-controlled path escapes a base directory. | `/files?path=../../etc/passwd`. |
| 7 | CWE-416 | Use After Free | Dereference of freed memory. | Native/FFI component freed-then-used. |
| 8 | CWE-125 | Out-of-bounds Read | Read past an allocated buffer boundary. | Info disclosure / crash in a native lib. |
| 9 | CWE-78 | Improper Neutralization of Special Elements used in an OS Command ('OS Command Injection') | Attacker input reaches a shell command. | `?host=$(id)` passed to `ping`/exec. |
| 10 | CWE-94 | Improper Control of Generation of Code ('Code Injection') | Attacker controls code that is executed. | `eval`/dynamic import of user input; template injection. |
| 11 | CWE-120 | Buffer Copy without Checking Size of Input ('Classic Buffer Overflow') | Fixed-size copy without length check. | C string copy overflow (web-facing parser). |
| 12 | CWE-434 | Unrestricted Upload of File with Dangerous Type | Dangerous file type accepted/uploaded. | Upload a `.php`/image-that-executes to web root. |
| 13 | CWE-476 | NULL Pointer Dereference | Dereference of a null pointer. | Crash / DoS in a native dependency. |
| 14 | CWE-121 | Stack-based Buffer Overflow | Overflow of a stack buffer. | Native stack smash (RCE). |
| 15 | CWE-502 | Deserialization of Untrusted Data | Deserialize attacker-controlled data without validation. | Gadget-chain RCE via untrusted object deserialization. |
| 16 | CWE-122 | Heap-based Buffer Overflow | Overflow of a heap buffer. | Heap corruption in a native lib. |
| 17 | CWE-863 | Incorrect Authorization | Access check present but flawed. | Role check that still allows cross-tenant access. |
| 18 | CWE-20 | Improper Input Validation | Input not validated / constrained. | Overly permissive / missing input checks. |
| 19 | CWE-284 | Improper Access Control | Broad, incorrect access-control design. | Broken boundary between users / roles. |
| 20 | CWE-200 | Exposure of Sensitive Information to an Unauthorized Actor | Sensitive data exposed to the wrong actor. | Debug/verbose output leaking PII or keys. |
| 21 | CWE-306 | Missing Authentication for Critical Function | Critical function reachable unauthenticated. | Admin API route without auth. |
| 22 | CWE-918 | Server-Side Request Forgery (SSRF) | Server fetches attacker-controlled URL. | `?url=` hitting internal/cloud metadata. |
| 23 | CWE-77 | Improper Neutralization of Special Elements used in a Command ('Command Injection') | Attacker input alters a command. | Shell metacharacter injection. |
| 24 | CWE-639 | Authorization Bypass Through User-Controlled Key | Attacker supplies another user's key/id to bypass authz. | IDOR: swap the user id in the request. |
| 25 | CWE-770 | Allocation of Resources Without Limits or Throttling | Unbounded resource use. | No rate limit → DoS via request/resource exhaustion. |

### 2.1 Supplementary CWEs (outside the Top 25)

The Top 25 does not cover several classes the five disciplines report. Use these
when the root cause matches; any other CWE is allowed if it is the accurate root cause.

| CWE | Name | Typical finding | Discipline |
|---|---|---|---|
| CWE-798 | Use of Hard-coded Credentials | Committed password, API key or token | secrets-config |
| CWE-259 | Use of Hard-coded Password | Password literal in source or config | secrets-config |
| CWE-312 | Cleartext Storage of Sensitive Information | Secret or PII stored unencrypted | secrets-config |
| CWE-319 | Cleartext Transmission of Sensitive Information | HTTP / unencrypted channel | secrets-config |
| CWE-327 | Use of a Broken or Risky Cryptographic Algorithm | MD5/SHA-1 for passwords, weak TLS | sast, secrets-config |
| CWE-287 | Improper Authentication | Auth bypass, weak token validation | authn-authz |
| CWE-613 | Insufficient Session Expiration | Token or session never expires, logout does not invalidate | authn-authz |
| CWE-614 | Sensitive Cookie Without 'Secure' Attribute | Missing Secure / HttpOnly / SameSite flags | secrets-config |
| CWE-942 | Permissive Cross-domain Policy with Untrusted Domains | `Access-Control-Allow-Origin: *` with credentials | secrets-config |
| CWE-1021 | Improper Restriction of Rendered UI Layers or Frames | Clickjacking: missing `X-Frame-Options` / CSP `frame-ancestors` | secrets-config |
| CWE-601 | URL Redirection to Untrusted Site ('Open Redirect') | Unvalidated redirect parameter | sast |
| CWE-1104 | Use of Unmaintained Third Party Components | Abandoned or deprecated dependency | sca |
| CWE-1395 | Dependency on Vulnerable Third-Party Component | Dependency with a known CVE | sca |

> Not every CWE in the Top 25 list is a *web-app* weakness (CWE-787/416/125/476/121/122
> are memory-safety, typically in native dependencies reached from the web app).
> For a pure web finding, pick the CWE that matches the actual root cause, not
> the nearest-sounding one.

---

## 3. OWASP Top 10 (2021) — risk category

Fills finding field: **`risk category`** (`A##:2021`). **Pinned to the 2021 edition.**

**Version:** 2021 edition (pinned). **Source:** https://owasp.org/Top10/
**Accessed:** 2026-11-29. A newer edition may exist; the pin is a deliberate choice for report
reproducibility. Check https://owasp.org/Top10/ and bump only through a spec change.

| ID | Name | One-line description |
|---|---|---|
| A01:2021 | Broken Access Control | Users act outside their intended permissions. |
| A02:2021 | Cryptographic Failures | Failure to protect sensitive data (at rest / in transit). |
| A03:2021 | Injection | Untrusted data sent to an interpreter as code (SQL, OS, NoSQL, template). |
| A04:2021 | Insecure Design | Missing or flawed high-level security design / threat modeling. |
| A05:2021 | Security Misconfiguration | Incorrect/default/incomplete platform or app configuration. |
| A06:2021 | Vulnerable and Outdated Components | Use of components with known exploitable vulnerabilities. |
| A07:2021 | Identification and Authentication Failures | Weaknesses in identity & authentication mechanisms. |
| A08:2021 | Software and Data Integrity Failures | Unsafe deserialization, unverified CI/CD, tampered data. |
| A09:2021 | Security Logging and Monitoring Failures | Insufficient logging/monitoring to detect or attribute incidents. |
| A10:2021 | Server-Side Request Forgery (SSRF) | Unvalidated server-side requests to other systems. |

---

## 4. OWASP ASVS 5.0.0 — control gap

Fills finding field: **`control gap`** — the requirement the app failed to meet.

**Version:** ASVS 5.0.0 (published 2025-05-30) — current stable.
**Source:** https://asvs.owasp.org/
**Accessed:** 2026-11-29.

### 4.1 Top-level requirement categories

ASVS 5.0.0 organizes ~350 requirements into 17 chapters. Cite the failing chapter
(+ section/requirement) in `control gap`.

| # | Chapter | # | Chapter |
|---|---|---|---|
| V1 | Encoding and Sanitization | V10 | OAuth and OIDC |
| V2 | Validation and Business Logic | V11 | Cryptography |
| V3 | Web Frontend Security | V12 | Secure Communication |
| V4 | API and Web Service | V13 | Configuration |
| V5 | File Handling | V14 | Data Protection |
| V6 | Authentication | V15 | Secure Coding and Architecture |
| V7 | Session Management | V16 | Security Logging and Error Handling |
| V8 | Authorization | V17 | WebRTC |
| V9 | Self-contained Tokens | | |

### 4.2 Verification levels

Levels are **cumulative** (L2 ⊇ L1, L3 ⊇ L2).

| Level | Share of requirements | Intent |
|---|---|---|
| **L1 — Basic** | ~20% | Critical first-layer defences vs the most common exploits; minimum baseline for any web app. |
| **L2 — Standard** | ~50% | Protections vs less common / more complex attacks; recommended for most business apps handling sensitive data. |
| **L3 — Advanced** | ~30% | Defense-in-depth for the highest-assurance contexts (financial, healthcare, critical infrastructure). |

### 4.3 Citation format

Format: `v<version>-<chapter>.<section>.<requirement>` — the `v` is
**lowercase**, and the version element should always be included (identifiers
shift between versions). Example:

- `v5.0.0-1.2.5` → 5th requirement in the "Injection Prevention" section of the
  "Encoding and Sanitization" (Ch. 1) chapter of v5.0.0:
  *"Verify that the application protects against OS command injection and that
  operating system calls use parameterized OS queries or use contextual command
  line output encoding."*
- `v5.0.0-6.2.1` → 1st requirement in section 2 of the "Authentication" (Ch. 6) chapter.

Use the plain `<chapter>.<section>.<requirement>` form only when the version is
already pinned elsewhere in the report.

---

## 5. OWASP WSTG v4.2 — test reference

Fills finding field: **`test reference`** — the test(s) that would have caught
the finding.

**Version:** WSTG v4.2 — current stable. **Source:** https://wstg.owasp.org/v4.2/
**Accessed:** 2026-11-29.

Test-reference format: `WSTG-<CAT>-<NN>`, where `<CAT>` is the 4-letter
category code and `<NN>` is the test number. Category codes were checked against
the official v4.2 sources (`INFO CONF IDNT ATHN ATHZ SESS INPV ERRH CRYP BUSL CLNT APIT`).
Confirm a specific test number at https://wstg.owasp.org/v4.2/ before citing.

### 5.1 The 12 test-case categories (Chapter 4)

| # | Category (WSTG-<CAT>) | One-line description |
|---|---|---|
| 4.1 | Information Gathering (INFO) | Recon: fingerprint server/app/framework, enumerate entry points & architecture. |
| 4.2 | Configuration and Deployment Management (CONF) | Verify secure production config (headers, methods, HTTP methods, subdomain takeover, cloud storage). |
| 4.3 | Identity Management (IDNT) | Test role definitions, registration, provisioning, account enumeration. |
| 4.4 | Authentication (ATHN) | Test authn: credential transport, default creds, lockout, bypass, password policy. |
| 4.5 | Authorization (ATHZ) | Test authz: bypass, privilege escalation, IDOR/BOLA, directory traversal. |
| 4.6 | Session Management (SESS) | Test sessions: schema, cookie flags, fixation, hijacking, logout, CSRF. |
| 4.7 | Input Validation (INPV) | Test injection & input handling: XSS, SQLi, command/template injection, SSRF. |
| 4.8 | Error Handling (ERRH) | Test for improper error handling and stack-trace leakage. |
| 4.9 | Weak Cryptography (CRYP) | Test for weak/legacy crypto, weak TLS ciphers, unencrypted sensitive data. |
| 4.10 | Business Logic (BUSL) | Test for business-logic flaws: forged requests, workflow circumvention, upload abuse. |
| 4.11 | Client-side (CLNT) | Test client-side: DOM XSS, HTML injection, redirects, CORS, clickjacking, websockets. |
| 4.12 | API (APIT) | Test API-specific surfaces (e.g. GraphQL). |

### 5.2 Discipline → WSTG category mapping

Maps the five security disciplines to their primary WSTG category groups. A
finding cites the specific test id(s) from these groups.

| Discipline | Primary WSTG category groups | Notes |
|---|---|---|
| **sast** | 4.7 Input Validation (INPV), 4.8 Error Handling (ERRH), 4.9 Weak Cryptography (CRYP) | Static analysis maps to weakness classes rather than runtime tests; these are the categories its detections correspond to. |
| **sca** | none (no WSTG equivalent) | WSTG tests running behaviour, not dependency risk. Cite ASVS V15 (dependencies) and OWASP A06 instead; leave `test reference` empty. |
| **secrets-config** | 4.2 Configuration and Deployment Management (CONF), 4.9 Weak Cryptography (CRYP) | Misconfiguration, leaked secrets, weak/insecure transport. |
| **authn-authz** | 4.3 Identity Management (IDNT), 4.4 Authentication (ATHN), 4.5 Authorization (ATHZ), 4.6 Session Management (SESS) | The core identity & access-control test groups. |
| **dast** | All of 4.1–4.12 | Dynamic testing exercises the running app across every category; 4.7 (INPV) is the primary injection group. |

> Cross-cutting: a single finding may cite test references from more than one
> discipline (e.g. an IDOR is an **authn-authz** `WSTG-ATHZ-04` finding, also
> reachable by **dast**).
