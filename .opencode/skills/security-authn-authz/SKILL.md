---
name: security-authn-authz
description: Read-only authentication & authorization (authn/authz) review of an arbitrary repo. Use when the user asks to review, audit, or check authentication, authorization, RBAC, permissions/roles, sessions, tokens, cookies, IDOR, privilege escalation, login CSRF, logout, or access control — or says /authn, /authz, /rbac. Verifies that security controls are actually WIRED (not just declared) and reports evidence-backed findings with file:line citations. No source edits, no git mutations, no network calls.
license: MIT
compatibility: opencode
metadata:
  audience: security-review
  workflow: authn-authz
---

## What I do

Read-only analysis of how an **arbitrary** repository authenticates and authorizes. I identify how identity is established, how access is controlled, and — above all — whether the declared controls are **actually wired into the request path**. The signature move is the **enforcement gap**: a decorator, guard, annotation, or check that is *defined* or *declared* but has **no consumer that reads it**, or is applied on a path that is bypassed. Dead authorization is a first-class finding, not a footnote.

I cover six concerns: session/token handling, guard/middleware coverage (incl. path-matching bypass), RBAC enforcement (declared vs consumed), IDOR/BOLA, login CSRF / credential transport, and logout/session teardown.

I emit findings with `file:line` evidence. I am **read-only**: I never edit source, never run `git commit/push/checkout/reset`, and never make network calls or live probes. I only report and propose fixes.

## Hard rules

- **Read-only.** No file edits, no `git commit/push/checkout/reset/merge/rebase`, no build/test runs that mutate state, no live/dynamic probing, no network calls. I inspect source and configuration only.
- **Redaction contract — never print a secret value.** Any credential, signing key, token, password, or secret that appears in the code is reported by **file:line** plus a redacted form: `<first2>…[len=N]` (e.g. `BM…[len=64]`) or a short hash prefix. Never the full value, even if it is hardcoded or in a committed env file. Saying "hardcoded cookie-signing secret at `src/main.ts:55`" is the finding; printing its contents is a rule violation.
- **Every "not enforced" / "not wired" claim needs evidence that the check never runs.** I must point to the missing consumer: no guard/interceptor reads the decorator, the registered guard never calls the permission service, the service method has zero callers, the path matcher is substring-based, etc. Confidence reflects how provable the absence is (see confidence ladder).
- **No repo-specific assumptions.** Stack is detected from the repo, not assumed. No references to particular products, tenants, or internal service names in the skill or the findings.
- **Every finding cites `file:line`** and I verify each cited line actually exists before reporting it. A citation I cannot point to is dropped or re-found.
- **Report in the language the user wrote in.**

## Workflow

1. **Detect the stack.** Identify language(s), framework(s), and where HTTP routes/gRPC/GraphQL operations are registered, and where authn/authz code lives. Look for entry files, dependency manifests, and guard/middleware/decorator definitions. Do not assume a stack; confirm from the tree.
2. **Enumerate the entry points** (the surface that must be protected) — **hard gate: do not start the playbook (step 4) until this table is explicit and its row count equals the grep count:**
   - REST routes / handlers, GraphQL resolvers / `@Mutation` / `@Query`, gRPC methods, WebSocket/socket handlers, CLI/worker entry points, and any handler that reads an id-like or identity-like input.
   - Build the list explicitly; it is the universe for the coverage difference in concern 2.
   - Grep the surface (adapt the metacharacters to the stack) and **tabulate every hit as a row** — e.g. `grep -rn "@Resolver\|@Controller\|@Mutation\|@Query\|@Get(\|@Post(\|@Route(\|@app\.route\|@app\.get\|@app\.post\|@router\." src/` — then confirm the number of rows equals the number of grep hits. An entry point that is never opened is how the classic IDOR / client-supplied-group finding is missed: the coverage set difference (2a) is only as good as this list.
3. **Enumerate the controls** (what is *supposed* to protect them):
   - Auth middleware / guards / filters / interceptors / decorators / annotations, and **where each is registered** (global vs per-route vs per-controller).
   - Permission/RBAC definitions: roles, scopes, permission enums, decorator metadata, policy files.
4. **Run the detection playbook** (below), concern by concern. For each concern: locate the relevant code with `grep`, read the enclosing function, and trace the request path end to end.
5. **Cross-check wiring.** The single most valuable pass: for every declared control, prove it runs on every entry point it is meant to protect (concerns 2 & 3). Dead control = finding.
6. **Emit findings** in the format below. No finding is emitted without `file:line` evidence. If a control is working, I can note it as a positive with the `file:line` that shows it.

## Detection playbook

Each concern lists the **stack-agnostic structural pattern** (the invariant to look for in any codebase) and **per-stack check points** (where to look and what to grep). The per-stack lists are starting points, not an exhaustive checklist — adapt to what the repo actually uses.

### Concern 1 — Session & token handling

**Stack-agnostic pattern.** Establish where identity *comes from* on every request and whether that source is trustworthy.

- **Provenance of identity.** Does the session/user id come from a **signed/encrypted artifact** (signed cookie, JWT) or a **server-side store** (Redis/DB session) — or is it **client-supplied and trusted**? A handler that takes a user/session id straight from a header, query param, or body and uses it as the principal with no server-side binding is **client-trust = finding** (this is the same root as IDOR).
- **Session/token validation.** For tokens: is the **signature verified** (not just base64-decoded)? Is the **algorithm** pinned (no `none`/alg confusion — a decode that accepts `HS256` key as an RSA public key, or `none`, is a bypass)? Is **expiry (`exp`)** enforced? Is **issuer/audience** checked?
  - The tell-tale sign of *decode-not-verify*: the code reads `exp`/claims from a token with a `decode`/`jwt.decode`/`Jwts.parser` **without** a corresponding `verify`/`verifySignature`/keyed call. Decoding claims is not authentication.
- **Signing/encryption secret.** Is the cookie-signing / session / JWT secret **hardcoded in source or committed config**? A hardcoded signing secret means anyone with repo access can mint valid sessions/tokens → account takeover. (Report the file:line; redact the value per Hard rules.)
- **Cookie flags.** Does the session cookie set `HttpOnly`, `Secure`, and a sensible `SameSite`? Missing flags → session theft / CSRF exposure.
- **Expiry / rotation.** Does the session/token **expire** (absolute + idle)? Is the **session id rotated at login** (session-fixation resistance)? Is there a long-lived refresh token, and is it revocable?
- **Session id chosen by the client?** If the session identifier is derived from a client-visible / callback URL value (e.g. an IdP `session_state`, a `state` param, a client-sent id) rather than a server-generated random id, the server loses control of the identifier → session-fixation / session-impersonation finding.
- **Identity in logs.** Are tokens / session payloads / auth URLs (with `state`) written to logs? Long-lived credentials in logs = finding (information disclosure). **Verification step:** scan the auth files specifically — `grep -rn "console.log\|logger\.\|log\.\|printf\|println\|System.out" <guard/middleware/token/logout files>` — and redact-check that token / session / `refreshToken` / `state` / auth-URL fields are not emitted in plain form.
- **Client-accessible token storage.** In client apps, storing the access/session token in `localStorage` / `sessionStorage` (readable by any script on the origin) is a finding — an XSS payload exfiltrates and replays it. Prefer `httpOnly` cookies or an in-memory (non-persisted) token with short lifetime + rotation. Flag every `localStorage.setItem(...token...)` / `sessionStorage` write of credential material — **and every read that transmits it**: an axios/fetch interceptor (`config.headers.Authorization = ...`), and socket.io / WebSocket `auth: { token }` payloads / `query` / `extraHeaders`. A stored token is replayable on *every* channel that reads it, so each such reader is part of the finding's blast radius.

**Per-stack check points.**
- **Express / NestJS:** `app.use(session|passport|cookie|jwt)` registration; the guard/middleware that reads `req.cookies['<id>']` or `Authorization`; `@nestjs/passport` strategies; `verify` vs `jwt.decode`; where the session id cookie is set (login/callback handler). Grep: `originalUrl`, `req.cookies`, `verifyToken`, `jwt.verify`, `decode(`, `session(`.
- **Flask:** `flask-login` `login_manager` / `user_loader`; `itsdangerous` signer; `set_cookie(...)` flags; `request.cookies` / `request.headers['Authorization']`. Grep: `login_required`, `current_user`, `set_cookie`, `itsdangerous`, `jwt.decode`.
- **FastAPI:** `OAuth2PasswordBearer`, dependency-injected `get_current_user` — check **every** protected route actually depends on it (a route that imports the dep but a sibling that forgets it); `python-jose` / `pyjwt` `verify` vs `decode`. Grep: `Depends(get_current_user)`, `OAuth2PasswordBearer`, `jwt.decode`, `jwt.encode`.
- **Django:** `AUTHENTICATION_BACKENDS`, `@login_required` / `@permission_required` / `IsAuthenticated` on each view, `session` config (`SESSION_COOKIE_SECURE/HTTPS/AGE`), `SimpleJWT`/`dj-rest-auth` token verify. Grep: `login_required`, `permission_required`, `IsAuthenticated`, `SESSION_COOKIE`, `verify`.
- **Spring Boot:** `SecurityFilterChain` / `@EnableWebSecurity` config, `.authorizeHttpRequests(...)`, `SecurityContext`, JWT filter (`OncePerRequestFilter`) — check the filter is registered and runs **before** dispatch; `JwtDecoder` (verifies signature) vs manual `new Jwts.parser().parseClaimsJws` vs a raw split-on-`.`. Grep: `authorizeHttpRequests`, `hasAuthority`, `OncePerRequestFilter`, `JwtDecoder`, `SecurityContext`.
- **Go:** middleware chain — is the auth middleware applied to the **router/group**, or only to some handlers? `r.Use(authMW)` vs per-handler. Token: `jwt.Parse` (verifies) vs `jwt.ParseUnverified` / manual `base64` split. Grep: `.Use(`, `ParseUnverified`, `Authorization`, `r.Header.Get`.

### Concern 2 — Guard / middleware coverage (incl. path-matching bypass) ⭐ first-class

**Stack-agnostic pattern.** Independent gaps (all first-class):

**(a) The coverage set difference.** Enumerate (1) all entry points (workflow step 2) and (2) all auth controls + where each is registered (step 3). Then compute the **difference: entry points that fall through with no protection**. A globally-registered guard that early-returns `true` for a set of "public" paths, combined with the rest being protected, is fine *only if* the public set is exactly the intended public set. Any entry point that is neither covered by a control nor intentionally public = **CWE-862 Missing Authorization** finding.

**(b) Path-matching bypass — the matcher is the bug.** This exact class must be checked on *every* allowlist / public-path / route-matching branch in an auth guard:
- **Substring / `includes` / `indexOf` matching against the full URL.** If the guard decides "is this public?" by testing `fullUrl.includes('auth/login')` (or the raw/original URL, which **includes the query string**), then **any protected route can be made public by appending the substring in the query string**: `GET /files/123/status?x=auth/login` matches `.includes('auth/login')` and skips the auth check. The fix is to match on the **path only** (query stripped) with **exact or anchored** rules, or an explicit allowlist.
  - **Verification step (concrete):** for each `includes(`/`indexOf(`/substring public check, identify what string is being matched and against which field (`originalUrl` vs `path`). If the field includes the query string and the match is unanchored substring, construct the bypass: `<any-protected-path>?q=<the-substring>`. Confirm no normalization strips the query before the match. **This is a finding when the field is the full URL and the match is unanchored substring.**
- **Unanchored regex / prefix bugs.** A public rule anchored only on the start (`^/auth`) that also swallows `/auth-admin/...`; a regex with an over-broad `*`. Check each regex for unintended matches.
- **Normalization gaps.** Does the matcher normalize? Bypasses via `//`, `/.`, URL-encoding (`%2e%2e`), trailing slash, case, or path parameters that skip the intended segment.
- **Wrong layer / assumed guard.** A service/DAO method performs a sensitive operation but does **no** authz itself, *assuming the route guard ran*. Trace **all callers** of that method: if any caller is an unguarded path (a second route, an internal job, an event/message handler, a test helper wired into prod), the assumption is broken. **Verification step:** `grep` the method name across the repo; every call site must sit behind a verified control.

**(c) Caching / response-isolation keyed on untrusted input.** If a server-side cache (notably a GraphQL response-cache / entity-datastore plugin, an HTTP cache, or an in-memory result cache) keys a per-user "private" entry on a value that is **client-controllable** — e.g. a client-set `Authorization` header, a tenant/org header, or a body field — instead of the **authenticated principal**, then any request presenting the same key value shares another user's cached response → **cross-user data leakage**. **Verification step:** find the cache's `sessionId` / `key` / `scope` derivation and confirm it comes from the verified session/principal (and yields no-cache when unauthenticated), never from a raw request header/body. Grep: `responseCachePlugin`, `sessionId:`, `@CacheControl`, `maxAge`, `cacheKey`, `scope: 'PRIVATE'`.

**Per-stack check points.**
- **Express / NestJS:** global guard registration (`app.use(...)` middleware order; Nest `APP_GUARD` provider + `useGlobalGuards`); the early-return public branch inside the guard (`req.originalUrl === ... || req.originalUrl.includes(...)`); `@Public()`-style decorator + whether a guard actually reads it; `canActivate`/`canActivateFor` logic. Grep: `APP_GUARD`, `useGlobalGuards`, `originalUrl`, `.includes(`, `startsWith(`, `@Public`, `canActivate`.
- **Flask / FastAPI / Django:** blueprints/`APIRouter` — is the auth dependency applied **per router** or **per route**; a `before_request`/`@app.before_request`/`@login_required` blanket vs gaps; public-path regex in the handler. FastAPI: routes that omit the `Depends(auth)`. Django: views missing the decorator; `AppView`/`ViewSet` `get_permissions`. Grep: `@login_required`, `@app.before_request`, `Depends(get_current_user)`, `get_permissions`, public-path `re.match`.
- **Spring Boot:** `SecurityFilterChain` `.requestMatchers(...).permitAll()` list — the allowlist is the thing to audit for over-broad matchers; `@PreAuthorize`/`@Secured` per-method (see concern 3); `hasRole` vs `hasAuthority`. Grep: `permitAll`, `requestMatchers`, `antMatchers`, `@PreAuthorize`.
- **Go:** middleware application scope (`r.Use` on mux/group vs per-handler); a `matchPath`/`strings.Contains(r.URL.Path,...)` public bypass; `r.URL.Path` vs `r.URL.RequestURI()` (the latter includes the query — the same substring-bypass class). Grep: `.Use(`, `strings.Contains`, `RequestURI`, `URL.Path`.

### Concern 3 — RBAC enforcement (declared vs consumed) ⭐ first-class

**Stack-agnostic pattern.** Separate **defined** from **consumed**. A permission/role that is *defined* or *declared on a handler* but **never read by any enforcement point** is "declared but not wired" — a finding in itself, typically **CWE-862 / CWE-285**.

- **Declared-but-not-wired (the signature gap).** Find every RBAC declaration (decorator/annotation marking a handler with required roles/perms). Then find the **consumer**: the guard/interceptor/policy-engine that *reads* that metadata and enforces it.
  - **Verification step (concrete, three greps):**
    1. Find the declaration mechanism: `grep -rn "createDecorator\|@Permission\|@PreAuthorize\|@RequiresRoles\|@RequiresPermissions\|@Secured\|@authorize"`.
    2. Count where it is **declared** on handlers: `grep -rln "@<DecoratorName>" | wc -l` (a large N with step 3 empty = the gap).
    3. Find the **consumer**: `grep -rn "reflector.get\|this.reflector\|@annotation\|AnnotationMetadata\|getAnnotation\|hasMethodAnnotation\|@annotation(\|getattr" ...` and specifically search for a guard/interceptor that reads *this* decorator and throws/denies on failure. **If no registered guard reads the decorator, the declaration is inert.**
  - Cross-check: enumerate all **registered** guards/interceptors (global + local) and confirm at least one actually evaluates the permission metadata. If the only global guard validates *session validity* but never checks *permissions*, then every RBAC decorator is decorative.
- **Dead permission service.** A permission-checking service (e.g. "getUserInfoAndPermission" / "checkAccess" / "authorize") exists but has **zero callers** = the enforcement was never wired. **Verification step:** `grep -rn "<method>" ` — if the only hit is its own definition line, it is dead; the declared decorators cannot be enforced by it.
- **Privilege escalation via self-service mutation.** Endpoints that let a user **write their own role/permission/flag** (`PUT /me/role`, a `role`/`is_admin`/`permission` field in an updatable DTO/model, a self-service "request role" that auto-approves). An attribute that grants privilege and is client-mutable = privilege escalation finding. Grep: updatable fields named `role`/`admin`/`is_*`/`permission`/`superuser`/`staff`; self-update endpoints.
- **Client-side-only RBAC.** If the *only* enforcement is in the client (UI hides the button / route guard in the SPA) with no server-side check on the same operation, the control is not a security boundary. From a backend repo: confirm the operation is enforced server-side, not just declared to the client.
- **Declared-but-never-initialized auth library.** A client (or server) auth library that is declared in the manifest, imported, and even instantiated but whose lifecycle is never started — `init()` / `login()` / token refresh never called — is dead code: a maintenance / vulnerability surface and a signal that the auth path actually taken (often cookie-driven) differs from the one the library implies. **Verification step:** grep the library's init/login/token methods and confirm at least one call site; zero = dead. Note whether it stores tokens client-side — a dead token-storing lib is lower-risk than a live one, but it is still dead.

**Per-stack check points.**
- **Express / NestJS:** Nest `APP_GUARD` + a `PermsGuard` that does `this.reflector.get('ServicePerms', ...)` / `this.reflector.get(ServicePerms, ...)` and calls the permission service — **verify such a guard exists, is registered, and is not bypassed**. Decorator defined via `Reflector.createDecorator` with no `reflector.get` reader = dead. Grep: `createDecorator`, `reflector.get`, `APP_GUARD`, `@ServicePerms`/`@Permissions`/`@Roles`, `ForbiddenException`.
- **Flask:** `flask-rbac` / `flask-security` decorators vs the actual check; `has_role`/`has_access_to` called in the view (not just imported); role assignment in an updatable form. Grep: `@role_required`, `@permissions_required`, `has_role`, `current_user.has_role`.
- **FastAPI:** role checks as `Depends` vs per-route; a `require_role` dependency that is imported but not applied to the route; self-service role field in a Pydantic update model. Grep: `Depends(require`, `def require_role`, update-model role fields.
- **Django:** `@permission_required` / `@require_roles` per view; DRF `IsAdminUser` / custom `get_permissions`; `User` model fields (`is_staff`, `is_superuser`, custom `role`) — is any of them **settable by the user** via a serializer (`fields = [...]` / `Meta.fields`)? A writable role field = escalation. Grep: `permission_required`, `get_permissions`, `is_staff`, `is_superuser`, `Meta.fields`.
- **Spring Boot:** `@PreAuthorize("hasRole('ADMIN')")` / `@Secured` — are they **enabled** (method security on: `@EnableMethodSecurity` / `@EnableGlobalMethodSecurity`)? **A `@PreAuthorize` without `@EnableMethodSecurity` is inert.** This is the canonical "declared but not wired" in Spring. Grep: `@PreAuthorize`, `@EnableMethodSecurity`, `@EnableGlobalMethodSecurity`, `@Secured`.
- **Go:** a `requireRole(...)` wrapper applied per handler vs a `RoleMiddleware` on the group; a role checked in one handler but not a sibling; a struct field `Role` settable from the request body. Grep: `requireRole`, `middleware.`, `RoleMiddleware`, `Role:` in request structs.

### Concern 4 — IDOR / BOLA

**Stack-agnostic pattern.** A handler that takes a **user/object id from the request** (path param, query, body) and uses it to fetch/act on a resource **without binding that id to the authenticated principal** (no ownership/tenancy check). The id is **user-controlled key → CWE-639**.

- **Verification step:** for each handler that reads an id-like input (`id`, `userId`, `accountId`, `orgId`, `key`, `groupId`, `ticketId`...), trace it to the data access and ask: *is there a check that this resource belongs to `current_user` / the session's tenant before it is returned or mutated?* The check must be **server-side** and must use the **session principal**, not the client-supplied id, as the source of truth.
  - A **fallback to a client-supplied value** is the classic tell: `if (!asg) asg = context.group;` then `fetch('group:' + asg)` — a caller who *does* supply `asg` bypasses the binding and reads another principal's group. The client-supplied path is the finding.
  - **Cross-tenant** variant: a tenant/org id from a header, query param, or a value **seeded from a URL query param** (e.g. `?callback_tenant=` read into storage then sent as a tenant header on later requests) used to scope data without verifying the session belongs to that tenant. The client is allowed to *suggest* a tenant only if the server re-binds it to the authenticated principal.
  - **Numeric / sequential ids** raise exploitability (guessable); even UUIDs are exploitable if observable (referrer, logs, URLs).

**Per-stack check points.**
- **Express / NestJS:** `:id` route params / `@Param('id')` / GraphQL `@Args('id'|'asg'|...)`; confirm a repo/DAO call filters by `userId`/`ownerId` from the **session** (not the arg). Grep: `@Param(`, `@Args(`, `findById(`, `.where({ id` and check for a co-occurring owner filter.
- **Flask / FastAPI / Django:** `<int:id>` / `<id>` path converter, `request.args['id']`, `path_params`; ORM query `.filter(id=...)` vs `.filter(id=..., owner=current_user)`. Grep: `<id>`, `args.get(`, `.get(`, `filter(id=`.
- **Spring Boot:** `@PathVariable Long id` / `@RequestParam`; repository `findById(id)` without a tenant/owner predicate in the same method; `@CurrentUser`/principal used at all in that method. Grep: `@PathVariable`, `findById(`, `@CurrentUser`.
- **Go:** `r.PathValue("id")` / `chi.URLParam` / `mux.Vars`; query builder that adds an owner/tenant predicate. Grep: `PathValue`, `URLParam`, `Vars[`, `WHERE id`.

### Concern 5 — Login CSRF / credential transport

**Stack-agnostic pattern.**
- **Login CSRF / state integrity.** On cookie-auth login flows (especially OAuth/OIDC redirect): is the `state` param **signed/stored server-side and validated on callback**, or is it **unsigned / client-reconstructable**? An attacker-crafted callback `state` that lets the attacker choose `tenant`/`provider`/`user` and has it attached to the victim's session = login CSRF / session-group-attachment finding. The callback must bind the resulting identity to the *same* browser that started the login.
- **Credentials in query strings.** Passwords, tokens, or secrets passed as URL query params (logged by proxies/browsers, cached, in referrer headers). Grep for `password=`, `token=`, `api_key=` in URLs / `redirect_uri` query builds.
- **Default / hardcoded credentials.** Logins with a fallback/default credential, or a hardcoded admin password. Report file:line, redact the value.
- **Missing lockout / rate limiting on auth endpoints.** Login/verify/reset endpoints with no throttling → brute-force / credential-stuffing. Check for a rate limiter on the auth route specifically.
- **Open redirect into login.** A `redirect_uri` / `returnTo` param on login that is not allowlisted → credential phishing. Grep: `redirect_uri`, `returnTo`, `?redirect=` and confirm allowlist validation.
- **Open CORS with credentials.** `enableCors` / CORS config with `credentials: true` and a permissive origin (`origin: true` / reflecting any requesting origin / a wildcard other than the real app) lets any origin make credentialed cross-origin requests. It is worse when a cookie-like or credential-like header (a raw cookie header, an `Authorization` / tenant header) is in `allowedHeaders` — a malicious page can then pass values it constructs. Allowlist the real app origin(s); drop non-standard credential-like headers from `allowedHeaders`. Grep: `enableCors`, `Access-Control-Allow-Origin`, `credentials: true`, `allowedHeaders`, `Access-Control-Allow-Credentials`.
- **Client-side navigation to a server-provided URL.** In client apps, `window.open(url)` / `location.href = url` where `url` comes from server / GraphQL / socket data (a notification link, a redirect target, a share URL) with no allowlist = unvalidated external navigation / open-redirect / credential phishing. Validate it against the same origin allowlist used for post-login redirects. Grep (client): `window.open`, `location.href =`, `location.assign(`.

**Per-stack check points.**
- **Express / NestJS:** the OAuth callback handler — is `state` stored (Redis/cookie) at login and verified on return, or `JSON.parse(Buffer.from(state, 'base64'))` with no signature/store check? `state` created `Buffer.from(JSON.stringify(...)).toString('base64')` unsigned = finding. Rate limiter (`express-rate-limit`) on `/login`. Grep: `state`, `base64`, `redirect_uri`, `rate-limit`.
- **Flask / FastAPI / Django:** `authlib`/`flask-dance`/`allauth` `state` handling; `redirect_uri` validation; `django-ratelimit` / `django-axes` on the login view. Grep: `state`, `redirect_uri`, `RATELIMIT`, `@ratelimit`.
- **Spring Boot:** `spring-security-oauth2-client` state (default is server-side + signed — verify it is *not* disabled or replaced with a custom unsigned one); a custom token endpoint's `state`. Grep: `OAuth2AuthorizationRequestRepository`, `state`, `redirect_uri`.
- **Go:** `golang.org/x/oauth2` `AuthCodeOption`/state; `state` cookie round-trip; a custom login handler that reconstructs state from the URL. Grep: `oauth2`, `State`, `state`, `redirect`.

### Concern 6 — Logout / session teardown

**Stack-agnostic pattern.**
- **Logout that does not invalidate server-side state.** A logout that only clears the client cookie (or only redirects to an IdP logout) without **deleting the server-side session** and **revoking refresh/offline tokens** leaves the session usable until natural expiry — often for days/weeks. The tell: the teardown code is **commented out** or the handler only issues a redirect. Grep the logout handler for the actual `deleteSession` / `revoke` / `invalidate` calls and confirm they **run** (not commented).
- **Session fixation (id not rotated at login).** Covered in concern 1; re-verify here that login/privilege-change rotates the session id.
- **IdP-only logout.** Redirecting to the provider's logout without local teardown: the backend's own session (which may carry a long-lived refresh token) outlives the IdP session.
- **Stale session lifetime.** The server-side session TTL — if a long TTL (e.g. ~20 days) plus no logout invalidation, a leaked cookie is usable that long. Report the configured TTL.
- **Public endpoint consuming an unverified token.** A logout / back-channel-logout / token-revocation route that is itself **public** (unauthenticated) and reads a token's claims — e.g. a `sid` / `session_state` from a `decode` with **no signature check** — to delete or mutate server state. An attacker can POST a crafted token to delete / force-out any principal's session (unauthenticated session DoS). The decode-not-verify tell is in concern 1; the distinct impact here is unauthenticated state mutation. Verify the token signature before trusting any claim it carries.
- **Credentials logged on the teardown path.** The logout / session-delete handler frequently logs the very session payload or refresh token it is about to delete. Grep the logout / session-store files for log calls carrying `sessionData` / `refreshToken` / `sid` / `sessionId` and confirm they are redacted. (Pairs with concern 1's identity-in-logs.)

**Per-stack check points.**
- **Express / NestJS:** the logout route — confirm it calls the session-store delete + token revoke (not just `res.clearCookie` / `res.redirect`). Grep: `logout`, `deleteSession`, `revoke`, `clearCookie`, `invalidate`, and look for commented-out teardown.
- **Flask / FastAPI / Django:** `@login_manager` / `logout_user()`; token revoke call present; `SESSION_COOKIE_AGE`. Grep: `logout_user`, `revoke`, `SESSION_COOKIE_AGE`.
- **Spring Boot:** `LogoutSuccessHandler` / `SecurityContextLogoutHandler`; `SecurityContextRepository.clearContext`; token revocation endpoint call. Grep: `logoutSuccessHandler`, `clearContext`, `revoke`.
- **Go:** the logout handler that deletes the server-side session record and revokes tokens. Grep: `Logout`, `session.Delete`, `revoke`, `clearCookie`.

## CWE quick map

Use the `weakness class` that matches the **root cause**. Primary set for this discipline (per `docs/security/conventions.md`): **CWE-862** Missing Authorization, **CWE-285** Improper Authorization, **CWE-284** Improper Access Control, **CWE-287** Improper Authentication, **CWE-639** Authorization Bypass Through User-Controlled Key (IDOR), **CWE-613** Insufficient Session Expiration, **CWE-614** Sensitive Cookie Without 'Secure' Attribute, **CWE-288** Authentication Bypass Using an Alternate Path or Channel (path-matching bypass).

Common additions that map cleanly:
- **CWE-863** Incorrect Authorization — a check exists but is flawed (e.g. role check still allows cross-tenant).
- **CWE-352** Cross-Site Request Forgery — login/state CSRF.
- **CWE-384** Session Fixation — id not rotated at login.
- **CWE-798** Use of Hard-coded Credentials — hardcoded signing/cookie secret.
- **CWE-269** Improper Privilege Management — self-service role mutation / privilege escalation.
- **CWE-306** Missing Authentication for Critical Function — admin/protected route reachable unauthenticated.

## Finding output format

Emit each finding as exactly this Markdown block (one per finding, ordered by severity):

```
### [SEVERITY] <one-line title>
- **ID:** <A-1, A-2, ...>
- **CWE:** CWE-###
- **Location:** `path/to/file.ts:LINE` (add more lines if the evidence spans several)
- **Evidence:**
  ```<lang>
  <the code that shows the missing/absent/weak check — the dead decorator, the unanchored .includes(), the client-trusted id, the commented-out teardown>
  ```
  <one sentence on why this is the problem; for "not wired" state the provable absence, e.g. "no registered guard reads this decorator" / "method has zero callers" / "matcher runs on originalUrl which includes the query string">
- **Impact:** <concrete outcome — what an attacker can do>
- **Remediation:** <the concrete fix>
- **Confidence:** <Confirmed | Likely | Possible>
```

**Confidence ladder.**
- **Confirmed** — the gap is provable from the code: a declared control with a provably absent consumer (no registered guard reads it, the permission service has zero callers), a substring public-match on the full URL, a hardcoded secret present in source, a commented-out teardown. "Declared but not wired" = **Confirmed** when the consumer is provably absent.
- **Likely** — the pattern is present and the expected control is not found where it should be, but I could not exhaustively rule out an indirect enforcement path.
- **Possible** — a suspicious pattern where enforcement may exist via a path I could not trace; state explicitly what is unverified.

Never emit a finding without `file:line` evidence. If nothing is wrong, say so and list what was checked. Keep findings to the real ones; do not pad.

## When to use me

When asked to review, audit, or check a repository's authentication, authorization, RBAC, permissions, sessions, tokens, cookies, IDOR, privilege escalation, login CSRF, logout, or access control. If the user narrows the focus ("just the RBAC wiring", "IDOR in the files API"), weight that concern first but still run the full playbook so a dead global guard is not missed. Ask one clarifying question only if the target/scope is genuinely ambiguous.
