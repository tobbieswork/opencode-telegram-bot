---
name: security-secrets-config
description: Read-only scan of an arbitrary repo for committed credentials and dangerous security configuration (TLS verification off, plaintext HTTP in prod paths, debug/verbose modes, permissive permissions, open/reflected CORS, missing or weak security headers). Use when the user asks for a secrets scan, secrets audit, config audit, security-configuration review, or says /secrets. Emits file:line-backed findings with every secret value redacted.
license: MIT
compatibility: opencode
metadata:
  audience: security-team
  workflow: security-discipline
---

## Hard rules — the redaction contract (read first; outranks everything)

This skill handles live secrets. The moment you read one, your output is the thing that must not re-expose it.

- **NEVER print, quote, or echo a secret value anywhere** — not in findings, not in evidence, not in log output you paste, not in the final message, not "just to confirm". No full value, no long partial, no decoded form.
- The **only** permitted shapes of a value in any output:
  - `<first2>…[len=N]` — first 2 characters + length, e.g. `EXAMPLE_KEY=ab…[len=40]`.
  - A short hash prefix, e.g. `sha256:9f2a…` (first 4 hex chars of sha256 of the value).
  - Plus the variable/env name and `file:line`. Nothing else.
- **Every committed-secret finding must also state**: (a) whether the file is git-tracked (`git ls-files`), (b) if tracked, that it is **in git history** with the first-commit date, and (c) that **rotation is mandatory** — a code change cannot un-expose a value that is in history. Fixing the code is not the remediation; rotating is.
- **This rule outranks completeness.** If you cannot describe a finding without revealing a value, cut the detail, not the rule. A redacted finding is always acceptable; a leaked value never is.
- Spot-check discipline: when verifying `file:line` claims, extract through a pipeline that redacts in flight (print key name + first-2 + length only). Never print a secret-bearing line un-redacted, even to yourself.

## What I do

Read-only scan of an arbitrary repo for (a) **committed credentials** and (b) **dangerous security configuration**; emit findings with `file:line` evidence and confidence. I never edit source or config in the target repo and never run git-mutating commands. The only write permitted (when running under the bot) is the report file. No repo-specific assumptions — the playbook below is stack-agnostic and works on any repo.

## Detection playbook

### 1. Committed credentials

**Step 1 — enumerate candidate files (git-tracked set):**
```
git ls-files | grep -Ei '(^|/)\.env(\.|$)'                    # .env, .env.*, .env.example, .env.share, .env.local …
git ls-files | grep -Ei '(^|/)(application|config|settings|configuration)[^/]*\.(ya?ml|properties|ini|toml|json|xml)$'
git ls-files | grep -Ei '(^|/)[^/]*\.(example|sample|dist|template)$'   # "example" files routinely carry live values
```
The same key/value patterns (step 3) apply to all tracked source files, not just these.

**Step 2 — classify each env/config file:**
- `git ls-files -- <file>` empty → untracked: flag only if values look live (hygiene risk — a template for committing). Confidence: needs-review.
- Tracked → every live-looking value is a finding: it is **in git history; rotation mandatory**. Record first commit date (`git log --follow --format=%ad --date=short -- <file> | tail -1`) and commit count.
- Cross-check `.gitignore`: if it lists `.env` but the repo tracks `.env.local`, `.env.share`, `.env.production` etc., that gap is itself a finding (the ignore rule does not cover the tracked variants).
- Sensitive **non-secret** values in tracked/shared files — internal hostnames/URLs, employee emails, project IDs — are an information-disclosure finding (lower severity). Cite file:line + key name; do not reprint the full values either.

**Step 3 — key/value patterns** (locate with `grep -E`; **never print a matched line**):
- **Never run raw `grep -n` (or `rg -n`, `git grep -n`) on secret patterns, and never print a matched line.** Allowed forms: `grep -lE` (file names only), `grep -cE` (counts), or `grep -HnoE … | awk -f redact.awk`, where the redactor prints only `file:line: KEY=<first2>…[len=N]`. Redactor (save it under the scratch dir, not in the target repo):
  ```
  # redact.awk — input is `grep -HnoE` output: file:line:match
  { n=index($0,":"); f=substr($0,1,n-1); r=substr($0,n+1); n=index(r,":"); l=substr(r,1,n-1); m=substr(r,n+1)
    sub(/^[^A-Za-z0-9]/,"",m); k=m; sub(/[[:space:]]*[:=].*/,"",k)
    v=m; sub(/^[^:=]*[:=][[:space:]]*/,"",v); gsub(/^["']|["']$/,"",v)
    print f":"l": "k"="substr(v,1,2)"…[len="length(v)"]" }
  ```
  Usage: `git ls-files -z | xargs -0 grep -HnoEi "$PATTERN" | awk -f redact.awk` (`-H` is required so the file name is always present).
- Generic assignments (ERE; word boundary before the key, full key names, so `authorName = "…"` does not match): `(^|[^A-Za-z0-9])(password|passwd|pwd|secret|token|api_?key|apikey|access_?key|private_?key|auth_?(token|key|secret)|authorization|credential|signing_?key|salt)[A-Za-z0-9_]*[[:space:]]*[:=][[:space:]]*['"]?[A-Za-z0-9+/=_-]{8,}`
- Service-specific prefixes: `AKIA[0-9A-Z]{16}` (AWS), `eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.` (JWT), `gh[pousr]_[A-Za-z0-9]{20,}` (GitHub), `sk_live`/`rk_live` (Stripe), `xox[baprs]-` (Slack), long `sk-` keys (OpenAI-style).
- Connection strings with embedded credentials: `(postgres(ql)?|mysql|mongodb(\+srv)?|redis|amqps?|mssql|sqlserver)://[^[:space:]:'"]+:[^@[:space:]'"]+@` (locate with `grep -lE`/`-c`; the match itself contains the password)
- Private keys: `grep -cE -- '-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----'` (count or `-l` only; the key body follows)
- PII / topology literals (information-disclosure class, distinct from credentials): email addresses in tracked source or bundled data — `[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}` (through the redactor) outside docs/tests; a literal email list (array, JSON value inlined into a client bundle) is itself a finding — cite the container and redact each address (first 2 chars + length) like a secret; internal hostnames/URLs (`*.local`, RFC1918 ranges, internal domains) in tracked config/scripts/Dockerfiles are topology exposure — cite file:line + key name, redact the specific value the same way.
- Entropy fallback: a credential-looking name assigned `[A-Za-z0-9/+_]{32,}` when nothing above matched.

**Step 4 — placeholder vs live (per value):**
- Placeholder (safe to call out as a template marker): empty value; matches `changeme|change_me|placeholder|todo|your[_-][A-Za-z0-9_]+|x{2,}|<[^>]+>|\$\{[^}]+\}` or references an env lookup (`process.env.X`, `os.environ[...]`); length < 8; single repeated char; a lone punctuation char (e.g. `_`).
- Live-looking: length ≥ 16 (≥ 8 for a password in a production context); mixed case + digits; base64/base64url shape; a service prefix from step 3; a 32-char random token.
- **When unsure, treat as live.** A false positive costs one rotation call; a false negative is a missed compromise.

**Step 5 — secrets in logs** (CWE-532): `console.log`/`logger.*` in auth/session/credential modules printing (a) objects or fields named `session|token|credential|password|cookie` — especially whole session objects (they carry access + refresh tokens); (b) URLs — login/auth/redirect URLs routinely carry sensitive `state`, code, or tenant params; (c) stringified error objects (`JSON.stringify(error)`) — error payloads can carry token material. Cite the log call, not the logged values.

CWE mapping: hard-coded credential → CWE-798; password literal → CWE-259; secret stored in a tracked file → CWE-312.

### 2. Dangerous configuration

- **TLS verification off** (CWE-295 Improper Certificate Validation; WSTG-CRYP-01). Grep **all tracked files including every script surface** (root `package.json`/yarn scripts, AND monorepo workspace manifests — Nx `project.json`/`workspace.json`, turborepo `turbo.json` pipelines — not just source):
  - `NODE_TLS_REJECT_UNAUTHORIZED` (any 0/false — including `cross-env NODE_TLS_REJECT_UNAUTHORIZED=0` inside an npm script), `rejectUnauthorized: false`, `secure: false`, `insecure: true` in https/tls/request config.
  - Python: `verify=False`, `ssl._create_unverified_context`, `CERT_NONE`. Go: `InsecureSkipVerify: true`. Java: no-op `X509TrustManager` / trust-all / `setHostnameVerifier`. Shell: `curl -k`, `wget --no-check-certificate` in committed scripts.
- **Plaintext HTTP in prod paths** (CWE-319; WSTG-CRYP-03): `http://` URLs pointing at backend/auth/data endpoints (not `localhost`/`127.0.0.1`); base URLs in config with no scheme enforcement; redirects or service URLs defaulting to http.
- **Debug/verbose/exposed surface** (CWE-200): `DEBUG=*` or broad debug envs in committed config or Dockerfiles; `NODE_ENV=development` baked into prod images; `--inspect`/`--reload` on prod entrypoints; `DEBUG=True` (Django); verbose error pages; **feature exposure**: GraphQL introspection / admin playground / studio enabled outside local dev — check both the code default and the committed env values (e.g. introspection `true` + introspection-auth `false`); unauthenticated health/admin endpoints.
- **Permissive file permissions in scripts** (CWE-732 Incorrect Permission Assignment; WSTG-CONF-09): `chmod 777`/`chmod 666`/`os.chmod(path, 0o777)`; `umask 000`; secret/token files written without a `0600`-style mode; `set -x` around secret-handling code (the trace prints values).
- **Container image hygiene (CWE-250 / CWE-200)**: in every tracked `Dockerfile`/`Containerfile` (and compose files): no `USER` directive — or `USER root`/default root at runtime — so the image runs as root; `EXPOSE` on plain-HTTP or privileged ports with no TLS-terminating edge; proxy envs (`http_proxy`/`https_proxy`/`no_proxy`, incl. upper-case) leaking internal proxy endpoints or internal topology; secrets passed as `ARG` (build args persist in image history — flag credential-looking `ARG` names even when used only at build time); default entrypoint/CMD that writes secrets (pair with the CWE-732 check).

### 3. CORS

- Wildcard origin: `Access-Control-Allow-Origin: *`, `origin: '*'`, `allow_origins: ['*']`, `CORS_ALLOW_ALL_ORIGINS = True`, `allow_all_origins`.
- **Origin reflection with credentials** (the common real shape): `credentials: true` (or `Access-Control-Allow-Credentials: true`) combined with `origin: true` / `origin: (origin) => origin` / a match-all `allow_origin_regex` — reflecting any origin with credentials is functionally wildcard-with-credentials.
- Wildcard subdomain patterns: `https?://\*\.[A-Za-z0-9._-]+` in an origins list.
- Missing allowlist: CORS enabled in prod config with no origin restriction at all.
- Note credential-bearing custom headers in `allowedHeaders` (e.g. a header that carries cookie values) — they widen the surface.

Per-stack locations: Express `app.use(cors({...}))` / `res.setHeader('Access-Control-Allow-Origin', …)`; Nest/Fastify `app.enableCors({...})` / `fastify.register(cors, {...})`; Flask `flask-cors`/`app.config`; FastAPI `CORSMiddleware(allow_origins=…)`; Django `settings.py` `CORS_*`; Spring `@CrossOrigin`/`CorsConfiguration`/`WebMvcConfigurer`; Go manual header writes or `rs/cors`/`gin-contrib/cors`.

CWE mapping: wildcard/reflection with credentials → CWE-942. Test reference: WSTG-CLNT-07 (CORS), WSTG-CONF-08 (cross-domain policy files).

### 4. Security headers & cookie flags

Check each control for presence/absence and weakness, then locate where the framework sets it:

| Control | Look for | Missing/weak ⇒ |
|---|---|---|
| Clickjacking | `X-Frame-Options` DENY/SAMEORIGIN or CSP `frame-ancestors` | CWE-1021 · WSTG-CLNT-09 |
| MIME sniffing | `X-Content-Type-Options: nosniff` | spoofing/adjacent · WSTG-CONF-02 |
| HSTS | `Strict-Transport-Security` with sane `max-age` on the HTTPS service | CWE-319 first hop · WSTG-CONF-07 |
| CSP | `Content-Security-Policy`; weak if `script-src 'unsafe-inline'`/`unsafe-eval` | XSS mitigation gap · WSTG v4.2 has no dedicated CSP test (no CONF-12 in v4.2); cite WSTG-CONF-02 |
| Referrer / permissions | `Referrer-Policy`, `Permissions-Policy` | info leak (LOW) |
| Cookie flags | every `setCookie`/`set_cookie`/`Set-Cookie`/session-cookie config: `Secure`, `HttpOnly`, `SameSite` | CWE-614 per missing flag on a sensitive cookie (session/auth cookies first) · WSTG-SESS-02 |

Per-stack locations:
- **Express**: `helmet()` or a manual `res.setHeader` middleware.
- **Nest/Fastify**: `@fastify/helmet` or a `setHeaders` hook.
- **Flask**: `flask-talisman` or `@app.after_request`. **FastAPI**: manual middleware. **Django**: `SECURE_HSTS_SECONDS`, `SECURE_CONTENT_TYPE_NOSNIFF`, `SECURE_FRAME_DENY`, `SESSION_COOKIE_SECURE`/`_HTTPONLY`/`_SAMESITE`.
- **Spring Security**: `SecurityFilterChain.headers()` — `frameOptions()`, `contentTypeOptions()`, `httpStrictTransportSecurity()`; `CookieSerializer` for flags.
- **Go**: `gorilla/handlers` (CSP, Secure) or manual `w.Header().Set`.
- **Reverse proxy (nginx/Apache/ingress)**: `add_header`/`Header` directives in `nginx.conf`/vhosts/ingress annotations. The app layer and the serving edge are different layers — check both and say in the finding which layer the gap is on (an app with no headers behind a hardened nginx is fine; a hardened app behind a bare nginx is not).

Missing-header findings are usually LOW (MEDIUM on a public API/UI host). If another finding in the run creates the exploit (e.g. an XSS primitive), note the compounding in the Impact line.

## Finding output format

One block per finding, exactly this shape:

```
#### F-001 [<severity>] <title>
- **CWE:** CWE-### — <name> (conventions §2.1; any other CWE is allowed if it is the exact root cause)
- **Risk category:** A##:2021 (OWASP Top 10 2021, conventions §3)
- **Control gap:** v5.0.0-<ch>.<sec>.<req> (OWASP ASVS, conventions §4.3)
- **Test reference:** WSTG-<CAT>-<NN> (WSTG v4.2, conventions §5)
- **CVSS:** filled downstream by the scoring skill (T5); this skill gives a severity band only
- **Location:** `path/to/file:42` (git-tracked since YYYY-MM-DD, N commits)
- **Evidence (redacted):** `NAME=<first2>…[len=N]` or `sha256:9f2a…` — REDACTED form only, never the value
- **Impact:** <business risk, 1–3 sentences>
- **Remediation:** <concrete, prioritized>
- **Confidence:** confirmed | probable | needs-review
```

- Root-cause CWEs outside conventions §2.1 are allowed when exact: **CWE-295** (disabled TLS certificate verification) and **CWE-732** (overly permissive file modes).

- IDs `F-001…` in severity order (matches the report template).
- The `(git-tracked since …)` clause is **mandatory** on every committed-secret finding and carries the rotation implication: the value is in history, so remediation starts with **rotate**, then move to env/secret store, then close the gap (`.gitignore` coverage, pre-commit secret scan).
- For missing-control findings (headers, CORS absent), Evidence cites the `file:line` where the control belongs (bootstrap, `nginx.conf` server block, settings module) and what is present there.

## When to use me

When asked for a secrets scan, secrets audit, config audit, or security-configuration review of a repo — standalone, or as the secrets-config discipline of a full security run. I do not cover injection/XSS (that is SAST), dependencies (SCA), or authz logic (authn-authz); if those are requested, say so and route them to the right discipline.
