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

I run FIRST and serially in a security run; my output feeds every other discipline. I never modify the target repo — no source, config, lockfile, or `node_modules` edits, no git mutations, no network calls beyond reading files in the repo (no package-registry lookups — that is the SCA discipline's job).

## Hard rules

- **Read-only against the target repo** (spec S2): never edit any file, never run `git commit/push/checkout/reset/merge`, never run the app, never install dependencies. Git *read* commands (`git log`, `git status`, `git show`) are allowed as evidence.
- **Never print secret values** (spec S4/T2.3). If you see a secret (env value, cookie/session signing key, API key, connection string with credentials), flag the `file:line` and show at most `<first2>…[len=N]` or a hash prefix. This includes secrets found in committed `.env*` files — note their existence, redact their values.
- **No assumptions — evidence only**: every claim in the output cites a path (and file:line where practical) found in the repo. A detection you cannot evidence is either absent or marked `UNCONFIRMED` with the reason. Never guess the stack from repo names or directory names.
- **Mark ambiguity explicitly**: if two stacks/frameworks could explain the evidence, list both with their evidence and mark the choice `UNCONFIRMED`.
- Distinguish **declared but not wired**: a dependency, env var, decorator, or config that is *declared* but has no code path consuming it is a gap to record (suspicions only — the authn-authz/SAST disciplines confirm).

## Detection playbook

Stack-agnostic. Work top to bottom; every step ends with evidence cited or `UNCONFIRMED`.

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
| Go | Gin | `github.com/gin-gonic/gin` | `gin.New/r.GET/r.POST` |
| Go | Echo | `github.com/labstack/echo` | `echo.New`, `e.GET` |

**Verify the HTTP adapter, do not assume it**: e.g. NestJS runs on Express *or* Fastify — check for `@nestjs/platform-express` vs `@nestjs/platform-fastify` in deps and the adapter passed at bootstrap (`FastifyAdapter`/`ExpressAdapter`). Different adapters mean different middleware ecosystems (check the adapter's plugin names, not `express-`/`koa-` guesses).

Also note API styles beyond REST: GraphQL (schema files, resolvers — see Step 3), gRPC, tRPC, WebSocket.

### Step 3 — Entry points

Find every way external input enters the process:

1. **Server bootstrap** — the file the manifest starts (manifest `main`/`bin`/`scripts.start`), or the framework bootstrap call (`NestFactory.create`, `app.run()`, `http.ListenAndServe`, `uvicorn/gunicorn` target). Cite the listen host/port if hardcoded (binding `0.0.0.0` matters for the trust-boundary table).
2. **REST routes** — route-registration files/patterns per Step 2 table (`@Controller`, `@RestController`+mappings, `@app.route`, `r.GET`, `urls.py`).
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
4. **Declared-but-not-wired check**: an env var like `*_URL` with **no matching driver in dependencies and no consumer in code** means this app does not talk to that database directly — mark the data store `UNCONFIRMED (declared, not wired)` and say the data likely lives in a downstream service. Check git history for removed drivers (`git log --diff-filter=D --name-only -- '*.prisma'` or the driver path) to explain stale env vars.
5. **Redis/session stores, object stores, caches** — same evidence rules (driver in deps, env names, client files). Also note committed runtime artifacts: a `.env`/`.env.local` in the repo, a `dump.rdb`, a data file — flag existence with values redacted (these are recon findings for the secrets discipline).

### Step 5 — Package manager + dependency tree

| Lockfile present | Package manager |
|---|---|
| `package-lock.json` | npm |
| `yarn.lock` | yarn |
| `pnpm-lock.yaml` | pnpm |
| `uv.lock` / `poetry.lock` / `Pipfile.lock` | uv / poetry / pipenv |
| `go.sum` | Go modules |
| `gradle.lockfile` / `maven` (no lockfile by default) | gradle / maven |

- Record **lockfile status explicitly** (present / absent / which) — its absence is an SCA supply-chain input (unfrozen versions).
- **Multiple lockfiles coexisting** (e.g. `package-lock.json` + `yarn.lock`): flag as drift risk. Compare the lockfile's root dependency list against the manifest — entries in the lock but not the manifest (or vice versa) are drift to hand to SCA.
- **Direct dependency enumeration**: the manifest's dependency section (node: `dependencies`+`devDependencies`; python: `[project] dependencies`/`[tool.poetry] dependencies`; go: `go.mod require`; java: `pom.xml <dependencies>`). Full tree + installed versions are the SCA discipline's job, not mine — I only establish the manager, the lock state, and direct deps.

### Step 6 — Auth surface

1. **Global auth wiring** — where auth is enforced for the whole app: NestJS `APP_GUARD`/`APP_INTERCEPTOR` providers; Spring `SecurityFilterChain`/`@Order` filters; Flask `before_request`/FastAPI global `Depends`; Go `router.Use(...)`. Cite file:line.
2. **Public bypass** — decorators/annotations that skip auth (`@Public`, `@Anonymous`, `@PermitAll`, allow-listed paths hardcoded inside a guard). List every path/endpoint that bypasses auth — this is the public boundary.
3. **Session/token config** — session middleware and cookie flags (httpOnly/secure/sameSite) in bootstrap, token libs (jsonwebtoken, authjwt, jjwt, golang-jwt), **where tokens/sessions are stored** (Redis key patterns, DB tables, in-memory — paths and key prefixes only, never values), token refresh flow. Note signing keys: if a cookie/session **signing secret is hardcoded in source**, flag the file:line redacted (`<first2>…[len=N]`) — a prime secrets-discipline target.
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
| Aspect | Detected | Evidence |
|---|---|---|
| Language(s) | … | `path` |
| Framework(s) | … | `path` (file:line) |
| HTTP adapter / server | … | `path` (file:line) |
| API styles | REST / GraphQL / gRPC / … | `paths` |
| Entry points | see 4.2 | … |
| Databases / state stores | … (mark UNCONFIRMED where declared-not-wired) | `paths` |
| Package manager | … · lockfile: present/absent (which) | `paths` |
| Queue / scheduled work | … | `paths` |

### 4.2 Attack Surface
| # | Entry point | Transport | Trust boundary | Auth wiring | Evidence |
|---|---|---|---|---|---|
| 1 | … | REST / GraphQL / queue / cron / CLI | public / authenticated / internal | … (guard: path, bypass: …) | `path` (file:line) |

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

## Worked example — ILLUSTRATIVE (format reference only, not a real report)

A condensed, generic-shaped profile of a Node/NestJS GraphQL+REST BFF. Values are condensed from a dry run; names are anonymized; any secret is redacted per S4.

```markdown
## 4. Threat Model / Attack Surface

### 4.1 Stack Profile
| Aspect | Detected | Evidence |
|---|---|---|
| Language(s) | TypeScript (Node) | `package.json`, `tsconfig.json` |
| Framework(s) | NestJS 10 (Fastify adapter), Apollo GraphQL (code-first) | `package.json` (@nestjs/platform-fastify, @nestjs/apollo); `src/main.ts` (FastifyAdapter) |
| HTTP adapter / server | Fastify, listens 0.0.0.0:3000 | `src/main.ts` (bootstrap) |
| API styles | REST controllers + GraphQL resolvers + BullMQ queue + cron | `src/controllers/`, `src/modules/graphql.module.ts`, `upload.processor`, `@Cron` |
| Entry points | see 4.2 | … |
| Databases / state stores | Redis (sessions, cache) — wired; PostgreSQL — UNCONFIRMED (declared, not wired: `*_URL` env key exists but no DB driver in deps and no consumer in code; ORM removed in git history) | `constants/database.constant.ts`, `.env.template` (key names only), git log |
| Package manager | npm + yarn — **two lockfiles coexist**; lockfile lists a dependency the manifest no longer declares (drift) | `package-lock.json`, `yarn.lock`, `package.json` |
| Queue / scheduled work | BullMQ `@Processor('upload')`; daily `@Cron` vacuum job | `upload.processor`, `auto-vacuum.service` |

### 4.2 Attack Surface
| # | Entry point | Transport | Trust boundary | Auth wiring | Evidence |
|---|---|---|---|---|---|
| 1 | Auth endpoints (login/callback/logout/orgs, per-tenant variants) | REST | public | hardcoded path allow-list in guard | `guards/auth.guard.ts` |
| 2 | REST API controllers (~9) | REST | authenticated | global `APP_GUARD` AuthGuard | `modules/app.module.ts` (APP_GUARD), `controllers/**/*.controller.ts` |
| 3 | GraphQL API (~30 resolvers) | GraphQL | authenticated | same guard, GraphQL session path; introspection gated by header secret | `modules/graphql.module.ts`, `plugins/apollo/` |
| 4 | Upload worker | queue (BullMQ) | internal | none (trusted Redis) | `upload.processor` |
| 5 | Daily vacuum job | cron | internal | none | `auto-vacuum.service` |

### 4.3 Data Flows
- OIDC access/refresh tokens: IdP → stored in Redis (`session:*` keys) → refreshed in guard → forwarded to downstream services via injected headers — `guards/auth.guard.ts` (file:line)
- User identity + tenant context: guard → request/GQL context + AsyncLocalStorage store → every repository call — `middlewares/axios.middleware.ts`
- Uploaded files: client → object store (S3-compatible), credentials via env (names only) — `files.service.ts`

### 4.4 Crown Jewels
| Asset | Why it matters | Where it lives | Evidence |
|---|---|---|---|
| Session/token store | owns authentication for all tenants | Redis `session:*`/`group:*` keys | `guards/auth.guard.ts` |
| IdP + service API keys | cross-service trust | env config (redacted) | `.env.template` key names |
| Tenant/user/permission admin API | privilege control | settings + user resolvers | `controllers/settings/`, `user.resolver.ts` |
| Pipeline/fulfillment logic | business-critical writes | pipeline + ticket resolvers | `controllers/` |

### 4.5 Threats (STRIDE)
| # | Threat | STRIDE | Target asset | Entry point |
|---|---|---|---|---|
| 1 | Unauthenticated session forgery (cookie/session secret compromise) | Spoofing | Session/token store | 1–3 |
| 2 | Tenant bypass: user acts in another tenant's context | Elevation of privilege | Tenant/user/permission admin API | 2–3 |
| 3 | Downstream service impersonation via forwarded credentials | Spoofing | IdP + service API keys | 2–3 |
| 4 | Mass enumeration / rate abuse on authenticated API | Denial of service / Info disclosure | Pipeline/fulfillment logic | 2–3 |

### 4.6 Existing Controls
| Control | Where | Evidence it is wired |
|---|---|---|
| Global auth guard (REST + GraphQL session paths) | `modules/app.module.ts` | `APP_GUARD` provider, guard checks session + token expiry |
| Token refresh + expiry check in guard | `guards/auth.guard.ts` | refresh flow on expiry, 401 otherwise |
| GraphQL introspection auth (header + secret) | `plugins/apollo/` | plugin enabled via env (names only) |
| Rate limiting | `modules/app.module.ts` | ThrottlerModule + throttler guard |

### 4.7 Gaps (suspicions — to be confirmed by the responsible discipline)
| Gap | Suspicion | Route to discipline | Evidence |
|---|---|---|---|
| RBAC decorators without consumer | `@ServicePerms`/`@BypassPerms` applied on resolvers, but no guard/interceptor reads that metadata — enforcement unverified | authn-authz | `decorators/perms.decorator.ts` vs `guards/` (only one guard exists) |
| Hardcoded session/cookie signing secret in bootstrap | secret in source; rotation/revocation impossible | secrets-config | `src/main.ts` (value redacted: `<first2>…[len=56]`) |
| CORS `credentials: true, origin: true` | any origin may call credentialed API | authn-authz / dast | `src/main.ts` |
| Committed runtime artifacts | `.env`/`.env.local` and a Redis dump file in the repo (values redacted) | secrets-config | repo root listing |
| Lockfile drift | dual lockfiles; lockfile lists a removed dependency | sca | `package-lock.json` vs `package.json` |
| PostgreSQL declared, not wired | `*_URL` env key, no driver, no consumer — direct DB access unconfirmed | sast | `.env.template`, `package.json` |
```

## When to use me

First worker of any `/security` run, or on demand ("recon repo X", "map the attack surface of X", "build a threat model for X"). If the target is ambiguous (which path, which repo), ask before starting. If the repo is empty or has no recognizable backend manifest, say so and stop — do not invent a stack.
