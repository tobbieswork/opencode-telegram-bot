---
name: security-recon
description: Read-only reconnaissance and threat model for an arbitrary backend repo — the serial first worker of a security run. Use when asked to recon a repo, detect its stack, map its attack surface, build a threat model, or when starting a /security run. Emits a stack profile + attack surface + threat model that every other security discipline (SAST, SCA, secrets, authn-authz, DAST) consumes as report section 4.
license: MIT
compatibility: opencode
metadata:
  audience: security
  workflow: security-run
---

## What I do

Read-only reconnaissance of an arbitrary backend repo. I auto-detect the stack (languages, frameworks, entry points, databases, package manager, dependency tree), map the attack surface (entry points, trust boundaries, key data flows, crown-jewel assets), and produce a threat model (assets, threats, existing controls, gaps) as report section 4 "Threat Model / Attack Surface".

I run FIRST and serially in a security run; my output feeds every other discipline. I never modify the target repo — no source, config, lockfile, or `node_modules` edits, no git mutations, no network calls of any kind (no package-registry lookups — that is the SCA discipline's job).

## Hard rules

- **Read-only against the target repo** (spec S2): never edit any file, never run `git commit/push/checkout/reset/merge`, never run the app, never install dependencies.
- **No network, no package managers**: no network calls, and never invoke a package manager or build tool (`npm ls`, `npm install`, `pip install`, `mvn`, `gradle`, `cargo`, `go mod`) — they can run lifecycle scripts, write files, or hit registries. Read manifests and lockfiles directly.
- **Git read commands only, and safely**: `git log --name-only`, `git --no-optional-locks status`, `git ls-files`. Never use `git log -p`, `git log -S/-G`, `git show` or `git diff` on secret-bearing files (`.env*`, key/cert files, config with credentials, dumps) — they print file contents. Use `--name-only`/`--stat` to prove a file existed or changed.
- **Never print secret values** (spec S4/T2.3). If you see a secret (env value, cookie/session signing key, API key, connection string with credentials), flag the `file:line` and redact it. Redaction format is literal: `<first2>...[len=N]` (the first two characters, then `...`, then the length), or a short hash prefix instead. If the value is 4 characters or fewer, print only `[len=N]`. This includes secrets in committed `.env*` files — note their existence, redact their values.
- **`.env*` files: key names only**: enumerate with `cut -d= -f1 <file>` (or equivalent); never open, `cat`, or echo values. Never dump binary or data artifacts (e.g. `dump.rdb`, `*.sqlite`, `*.pem`): report path and size only.
- **No assumptions — evidence only**: every claim in the output cites a path (and file:line where practical) found in the repo. A detection you cannot evidence is either absent or marked `UNCONFIRMED` with the reason. Never guess the stack from repo names or directory names.
- **Mark ambiguity explicitly**: if two stacks/frameworks could explain the evidence, list both with their evidence and mark the choice `UNCONFIRMED`.
- Distinguish **declared but not wired**: a dependency, env var, decorator, or config that is *declared* but has no code path consuming it is a gap to record (suspicions only — the authn-authz/SAST disciplines confirm).

## Detection playbook

Stack-agnostic. Work top to bottom; every step ends with evidence cited or `UNCONFIRMED`.

### Step 0 — Repo layout / scope

Find the workspace roots before detecting anything; run Steps 1–6 per package and record the package path in every output row.

- Workspace signals: `package.json` `workspaces`, `pnpm-workspace.yaml`, `go.work`, Maven parent `pom.xml` `<modules>`, Cargo `[workspace]` in `Cargo.toml`, `settings.gradle(.kts)` `include`, `.sln` projects.
- Find manifests with a depth cap and exclusions, e.g. `find . -maxdepth 4 \( -name node_modules -o -name vendor -o -name .git \) -prune -o \( -name package.json -o -name go.mod -o -name pom.xml -o -name Cargo.toml -o -name pyproject.toml -o -name build.gradle -o -name '*.csproj' \) -print`.
- List each package/service root. If there are none beyond the repo root, scope is the single root (`.`). If the cap hides deeper manifests, say so.

### Step 1 — Language(s)

Match manifest + source-extension signals. A repo may mix languages (e.g. TS app + Python scripts) — report each.

| Language | Manifest signals | Source signals | Extra signals |
|---|---|---|---|
| Node/TS | `package.json` | `.ts/.tsx/.js/.jsx/.mts/.cts` | `tsconfig.json`, `nest-cli.json`, `.babelrc` |
| Python | `pyproject.toml`, `setup.py`, `requirements.txt` | `.py` | `Pipfile`, `mypy.ini` |
| Java | `pom.xml`, `build.gradle(.kts)` | `.java` | `settings.gradle`, `gradlew` |
| Go | `go.mod` | `.go` | `go.sum`, `go.work` |
| Ruby | `Gemfile` | `.rb` | `Gemfile.lock`, `Rakefile` |
| Rust | `Cargo.toml` | `.rs` | `Cargo.lock` |
| .NET | `*.csproj`, `*.sln` | `.cs` | `packages.config`, `Directory.Build.props` |

**Adding another stack**: find its dependency manifest (the file that declares name + dependencies) and its source extensions, then add a row. Steps 2–7 generalize: framework = DI/server bootstrap + route registration; entry point = the file the manifest says to run.

### Step 2 — Framework(s) and HTTP adapter

Detect from dependencies **and** code patterns (one alone is weak evidence).

| Stack | Framework | Dependency signals | Code-pattern signals |
|---|---|---|---|
| Node | Express | `express` | `app.get/app.post`, `app.use` |
| Node | NestJS | `@nestjs/common`, `@nestjs/core` | `NestFactory.create`, `@Module`, `@Controller`/`@Resolver`, `APP_GUARD` |
| Node | Fastify | `fastify` | `fastify.register`, `fastify.get/post` |
| Node | Next.js | `next` | `app/` or `pages/` dir with route files |
| Python | Flask | `flask` | `Flask(__name__)`, `@app.route`, `Blueprint` |
| Python | FastAPI | `fastapi` | `APIRouter`, `@app.get`, `Depends` |
| Python | Django | `django` | `urls.py`, `settings.py`, `manage.py` |
| Java | Spring Boot | `spring-boot-starter-*` | `@SpringBootApplication`, `@RestController`, `@GetMapping` |
| Ruby | Rails | `rails` | `config/routes.rb`, `ApplicationController`, `before_action` |
| PHP | Laravel | `laravel/framework` | `routes/web.php`, `routes/api.php`, `Route::`, middleware groups |
| .NET | ASP.NET Core | `Microsoft.AspNetCore.*` | `Program.cs` (`MapControllers`, `app.Map*`), `[ApiController]`, `[Authorize]` |
| Go | Gin | `github.com/gin-gonic/gin` | `gin.New/r.GET/r.POST` |
| Go | Echo | `github.com/labstack/echo` | `echo.New`, `e.GET` |

**Verify the HTTP adapter, do not assume it**: e.g. NestJS runs on Express *or* Fastify — check for `@nestjs/platform-express` vs `@nestjs/platform-fastify` in deps and the adapter passed at bootstrap (`FastifyAdapter`/`ExpressAdapter`). Different adapters mean different middleware ecosystems (check the adapter's plugin names, not `express-`/`koa-` guesses).

Also note API styles beyond REST: GraphQL (schema files, resolvers — see Step 3), gRPC, tRPC, WebSocket.

### Step 3 — Entry points

Find every way external input enters the process:

1. **Server bootstrap** — the file the manifest starts (manifest `main`/`bin`/`scripts.start`), or the framework bootstrap call (`NestFactory.create`, `app.run()`, `http.ListenAndServe`, `uvicorn/gunicorn` target). Cite the listen host/port if hardcoded (binding `0.0.0.0` matters for the trust-boundary table).
2. **REST routes** — route-registration files/patterns per Step 2 table (`@Controller`, `@RestController`+mappings, `@app.route`, `r.GET`, `urls.py`, Rails `config/routes.rb`, Laravel `routes/*.php`, ASP.NET `[Http*]` attributes / `MapControllers` / minimal-API `app.Map*`).
3. **GraphQL** — schema files (`schema.graphql`, `*.gql`, `autoSchemaFile:` config), resolver files (`@Resolver`, `@Query/@Mutation/@GQL`), introspection config (enabled? auth-gated? which header/secret?).
4. **Queue / message consumers** — `@Processor` (BullMQ), `WorkerHost`, celery `@task`/`@shared_task`, `@KafkaListener`, SQS/queue listener registrations.
5. **Scheduled jobs** — `@Cron`/`@Interval`/`@Timeout` (Nest), `@Scheduled` (Spring), celery beat, cron entries in deploy files/Dockerfile.
6. **CLI** — manifest `bin`, `cmd/` packages with `func main` (Go), `argparse`/`click` entry (Python), `picocli` (Java).
7. **Webhooks / callbacks** — paths containing `webhook`/`callback`/`notify`, especially ones marked public or bypassing auth.
8. **Auth endpoints** — login/callback/logout/register paths (they define the public surface — collect them here; Step 6 cross-checks).

### Step 4 — Databases and state stores

Do NOT rely on driver-in-deps alone — evidence can be split across deps, env, DDL, and history:

1. **Drivers/ORMs in dependencies**: `pg`/`postgres`/`pg-pool` (Postgres), `mysql2`/`mariadb` (MySQL), `sqlite3`/`better-sqlite3` (SQLite), `ioredis`/`redis`/`@keyv/redis`/`redis-py` (Redis), `mongoose`/`mongodb` (Mongo), `cassandra-driver` (Cassandra), ORM packages (prisma client, typeorm, sequelize, knex, SQLAlchemy, GORM, JPA/Hibernate).
2. **Connection config** — env var *names only*: `*_URL`, `DATABASE_URL`, `*_HOST`+`*_PORT` pairs. Enumerate from both code and `.env*`/`.env.template`/`.env.example` key names. **Env access is often wrapped**: grep for direct access AND common wrappers (`process.env.` / `os.environ` / `System.getenv` plus call patterns like `getEnv('…')`, `config.get('…')`). Never print values.
3. **Migrations/DDL** — `prisma/migrations/`, `alembic/`, `*/migrations/`, `flyway/`/`liquibase/`, raw `*.sql` directories (e.g. a `ddl/` folder).
4. **Declared-but-not-wired check**: an env var like `*_URL` with **no matching driver in dependencies and no consumer in code** means this app does not talk to that database directly — mark the data store `UNCONFIRMED (declared, not wired)` and say the data likely lives in a downstream service. Check git history for removed drivers or schema files (`git log --diff-filter=D --name-only -- <schema/migration/driver path>`; names only, never `-p`) to explain stale env vars.
5. **Redis/session stores, object stores, caches** — same evidence rules (driver in deps, env names, client files). Also note committed runtime artifacts: a `.env`/`.env.local` in the repo, a data dump such as `dump.rdb` — flag existence by path and size only, never open them (these are recon findings for the secrets discipline).

### Step 5 — Package manager + dependency tree

| Lockfile present | Package manager |
|---|---|
| `package-lock.json` | npm |
| `yarn.lock` | yarn |
| `pnpm-lock.yaml` | pnpm |
| `uv.lock` / `poetry.lock` / `Pipfile.lock` | uv / poetry / pipenv |
| `bun.lockb` | bun |
| `Cargo.lock` | cargo |
| `Gemfile.lock` | bundler |
| `composer.lock` | composer |
| `packages.lock.json` | NuGet (.NET) |
| `go.sum` | Go modules |
| `gradle.lockfile` / `maven` (no lockfile by default) | gradle / maven |

- Record **lockfile status explicitly** (present / absent / which) — its absence is an SCA supply-chain input (unfrozen versions).
- **Multiple lockfiles coexisting** (e.g. `package-lock.json` + `yarn.lock`): flag as drift risk. Compare the lockfile's root dependency list against the manifest — entries in the lock but not the manifest (or vice versa) are drift to hand to SCA.
- **Direct dependency enumeration**: the manifest's dependency section (node: `dependencies`+`devDependencies`; python: `[project] dependencies`/`[tool.poetry] dependencies`; go: `go.mod require`; java: `pom.xml <dependencies>`). Full tree + installed versions are the SCA discipline's job, not mine — I only establish the manager, the lock state, and direct deps.

### Step 6 — Auth surface

1. **Global auth wiring** — where auth is enforced for the whole app: NestJS `APP_GUARD`/`APP_INTERCEPTOR` providers; Spring `SecurityFilterChain`/`@Order` filters; Flask `before_request`/FastAPI global `Depends`; Go `router.Use(...)`. Cite file:line.
2. **Public bypass** — decorators/annotations that skip auth (`@Public`, `@Anonymous`, `@PermitAll`, allow-listed paths hardcoded inside a guard). List every path/endpoint that bypasses auth — this is the public boundary.
3. **Session/token config** — session middleware and cookie flags (httpOnly/secure/sameSite) in bootstrap, token libs (jsonwebtoken, authjwt, jjwt, golang-jwt), **where tokens/sessions are stored** (Redis key patterns, DB tables, in-memory — paths and key prefixes only, never values), token refresh flow. Note signing keys: if a cookie/session **signing secret is hardcoded in source**, flag the file:line redacted (`<first2>...[len=N]`) — a prime secrets-discipline target.
4. **OIDC/OAuth/SSO** — IdP integrations (keycloak-connect, passport strategies, spring-security-oauth2, google auth), strategy/serializer files, IdP env var names.
5. **RBAC/permissions wiring** — role/permission decorators (`@Roles`, custom `createDecorator` perms, `@PreAuthorize`, `@require_role`), role/permission enums, user-permission models/repositories. **Consumer check (mandatory)**: for each permission decorator, grep for code that actually reads its metadata (e.g. `Reflector.getAllAndOverride(<Key>...)` in a guard/interceptor). If no consumer exists, record the gap: *"permission decorator declared, no guard reads it — enforcement unverified"*.

## Attack surface mapping

Derive, in order:

1. **Entry points → trust boundaries**: for each entry point, classify `public` (no auth — from Step 6.2) / `authenticated` (global guard covers it) / `internal` (queue/cron/CLI, or bound to localhost / expected to be network-isolated). Evidence = the guard wiring, the bypass list, the listen address.
2. **Key data flows**: trace where sensitive data moves — identity tokens (issued → stored where → refreshed → forwarded to which downstream services, e.g. via header injection/AsyncLocalStorage), PII (which fields/tables, which endpoints return it), money/business data (tickets, amounts, approvals — which resolvers write them), cross-service credentials (API keys forwarded in headers — env names only).
3. **Crown-jewel assets**: rank what would hurt most if compromised — credential stores (IdP secrets, DB, session/token stores, object-store keys), identity & admin logic (login/register/token-refresh/tenant-config/user-permission endpoints), payment/fulfillment logic, the primary data store, and any admin-only endpoints.

## Threat model output (report section 4)

Emit exactly this Markdown block (fill every row; omit nothing — an empty subsection becomes `None found`):

```markdown
## 4. Threat Model / Attack Surface

### 4.1 Stack Profile
| Aspect | Detected | Package/path | Evidence |
|---|---|---|---|
| Language(s) | … | `.` or `packages/x` | `path` |
| Framework(s) | … | `.` | `path` (file:line) |
| HTTP adapter / server | … | `.` | `path` (file:line) |
| API styles | REST / GraphQL / gRPC / … | `.` | `paths` |
| Entry points | see 4.2 | `.` | … |
| Databases / state stores | … (mark UNCONFIRMED where declared-not-wired) | `.` | `paths` |
| Package manager | … · lockfile: present/absent (which) | `.` | `paths` |
| Queue / scheduled work | … | `.` | `paths` |

### 4.2 Attack Surface
| # | Package/path | Entry point | Transport | Trust boundary | Auth wiring | Evidence |
|---|---|---|---|---|---|---|
| 1 | `.` | … | REST / GraphQL / queue / cron / CLI | public / authenticated / internal | … (guard: path, bypass: …) | `path` (file:line) |

### 4.3 Data Flows
- <data class> moves <origin> → <destination> via <mechanism> — `path` (file:line)

### 4.4 Crown Jewels
| Asset | Why it matters | Where it lives | Evidence |
|---|---|---|---|

### 4.5 Threats (STRIDE)
| # | Threat | STRIDE | Target asset (4.4) | Entry point (4.2) |
|---|---|---|---|---|
(threats derived from entry points × trust boundaries × data flows, tied to named assets)

### 4.6 Existing Controls
| Control | Where | Evidence it is wired |
|---|---|---|

### 4.7 Gaps (suspicions — to be confirmed by the responsible discipline)
| Gap | Suspicion | Route to discipline | Evidence |
|---|---|---|---|
| … | declared-but-not-wired / missing / weak | sast / sca / secrets-config / authn-authz / dast | `path` (file:line) |
```

## Worked examples — ILLUSTRATIVE (format reference only, not real reports)

Names are invented; any secret is redacted per the hard rules.

### Example A — single-package Node/Express REST API

```markdown
## 4. Threat Model / Attack Surface

### 4.1 Stack Profile
| Aspect | Detected | Package/path | Evidence |
|---|---|---|---|
| Language(s) | TypeScript (Node) | `.` | `package.json`, `tsconfig.json` |
| Framework(s) | Express | `.` | `package.json` (express); `src/app.ts` (`app.use`) |
| HTTP adapter / server | Express, listens 0.0.0.0:3000 | `.` | `src/server.ts:12` |
| API styles | REST + cron | `.` | `src/routes/`, `src/jobs/cleanup.ts` |
| Databases / state stores | PostgreSQL (wired); Redis — UNCONFIRMED (declared, not wired: `REDIS_URL` key in `.env.example`, no driver in deps) | `.` | `package.json` (pg), `src/db.ts`, `.env.example` (key names only) |
| Package manager | npm · lockfile: present | `.` | `package-lock.json` |
| Queue / scheduled work | nightly cron job | `.` | `src/jobs/cleanup.ts` |

### 4.2 Attack Surface
| # | Package/path | Entry point | Transport | Trust boundary | Auth wiring | Evidence |
|---|---|---|---|---|---|---|
| 1 | `.` | `/auth/login`, `/auth/register` | REST | public | none (by design) | `src/routes/auth.ts` |
| 2 | `.` | `/api/*` | REST | authenticated | router-level `requireAuth` middleware | `src/app.ts:30` |
| 3 | `.` | cleanup job | cron | internal | none | `src/jobs/cleanup.ts` |

### 4.7 Gaps (suspicions — to be confirmed by the responsible discipline)
| Gap | Suspicion | Route to discipline | Evidence |
|---|---|---|---|
| Hardcoded session secret | secret in source (`ab...[len=32]`) | secrets-config | `src/app.ts:18` |
| Committed `.env` | file exists in repo; values not read | secrets-config | `.env` (key names only) |
| Role check declared, not wired | `requireRole` defined, never applied to a route | authn-authz | `src/middleware/roles.ts` vs `src/routes/` |
```

(Sections 4.3–4.6 follow the same row format as the template above.)

### Example B — Python FastAPI + Go monorepo

```markdown
### 4.1 Stack Profile
| Aspect | Detected | Package/path | Evidence |
|---|---|---|---|
| Language(s) | Python 3 | `services/api` | `pyproject.toml` |
| Language(s) | Go | `services/worker` | `go.mod` |
| Framework(s) | FastAPI | `services/api` | `pyproject.toml` (fastapi); `app/main.py` (`APIRouter`) |
| Framework(s) | net/http + chi | `services/worker` | `go.mod` (go-chi/chi); `cmd/worker/main.go` |
| Package manager | uv · lockfile: present / Go modules · `go.sum` present | `services/api`, `services/worker` | `uv.lock`, `go.sum` |

### 4.2 Attack Surface
| # | Package/path | Entry point | Transport | Trust boundary | Auth wiring | Evidence |
|---|---|---|---|---|---|---|
| 1 | `services/api` | `POST /items`, `GET /items/{id}` | REST | authenticated | `Depends(get_current_user)` on router | `app/routers/items.py:14` |
| 2 | `services/api` | `GET /health` | REST | public | none | `app/main.py:40` |
| 3 | `services/worker` | `/hooks/payment` | REST (webhook) | public | no signature check seen — UNCONFIRMED | `cmd/worker/main.go:55` |
```

## When to use me

First worker of any `/security` run, or on demand ("recon repo X", "map the attack surface of X", "build a threat model for X"). If the target is ambiguous (which path, which repo), ask before starting. If the repo is empty or has no recognizable backend manifest, say so and stop — do not invent a stack.
