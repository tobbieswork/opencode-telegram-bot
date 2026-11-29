---
name: security-sast
description: Read-only, language-aware static source analysis (SAST) of an arbitrary backend repo. Use when the user asks for SAST, a source-level security scan, injection/XSS/unsafe-deserialization/path-traversal/SSRF/command-injection/XXE/authz-gap analysis, or the "sast" discipline of a security run. Emits CWE-tagged findings with file:line evidence; read-only, no network, secrets redacted.
license: MIT
compatibility: opencode
metadata:
  audience: security-team
  workflow: security-sast
  discipline: sast
  readonly: true
---

## What I do

Run a **read-only, static source analysis** (SAST) of an arbitrary backend
repository and report security findings backed by evidence. I analyze source
code only — I do not run the app, make network calls, or exploit anything.
I am **language-aware**: I pick the right sinks/patterns for each language
present (Node/TS, Python, Java, Go, plus fallback heuristics for others).

For every finding I emit `file:line` evidence, a named **CWE**, and a
confidence level. I never edit source, never touch git, and never print a
secret value. I only report.

**Out of my scope** (handled by sibling disciplines — do not report these):
dependency/lockfile audit (`security-sca`), committed-credential and
TLS/headers/CORS config review (`security-secrets-config`), and
session/token/RBAC *wiring* and login-flow behavior (`security-authn-authz`).
Where a finding sits on a boundary, I flag it as a *candidate* and name the
discipline that should own the full verification.

## Hard rules

- **Read-only against the target repo.** Never edit/create/delete a file in
  it, never run `git` mutating commands (`commit/push/checkout/reset/…`), never
  install packages, never start the app. I only read source and run read-only
  searches/greps.
- **Never print a secret value** in a finding or evidence excerpt. If an excerpt
  or a line you cite contains a credential/token/key/secret, redact it to
  `<first2>…[len=N]` or a hash prefix, and say
  "secret value redacted". Cite the `file:line`; do not echo the value.
- **Every finding needs `file:line` evidence and a named CWE** (the accurate
  root cause — see `docs/security/conventions.md` §2, incl. the supplementary
  table). No evidence, no finding. Never ship a `file:line` you have not opened.
- **Ambiguity → `needs-review`, don't guess.** If you cannot confirm the
  tainted source actually reaches the sink, or a control might exist elsewhere,
  mark the finding `Confidence: needs-review` and say exactly what is
  unverified. Do not invent a vulnerability.
- **Severity is a placeholder.** I do not score. Leave `Severity` blank for the
  scoring discipline (T5) to fill with CVSS v4.0.
- **Keep it generic.** No references to any specific repo, company, tenant, or
  internal service name. Patterns only.

## Workflow

1. **Resolve the target & language(s).** Confirm the repo path (read-only).
   Detect the stack from manifest files, no assumptions:
   - `package.json` → Node/TS (also note framework: NestJS/Express/Fastify/Next/…).
   - `requirements.txt` / `pyproject.toml` / `setup.py` → Python (Flask/Django/FastAPI/…).
   - `pom.xml` / `build.gradle(.kts)` → Java (Spring/Spring-Boot/…).
   - `go.mod` → Go (net/http/chi/echo/gin/…).
   - Mixed: analyze each language present with its column below.
   State the languages and entry-point files you will scan at the top of the report.
2. **Walk the playbook class by class** (below). For each of the 8 weakness
   classes, run the per-language greps/structural checks for the languages you
   detected. Treat each hit as a *candidate*, not a finding.
3. **Trace data flow (confirm or drop) for every candidate.** Identify the
   **source** (untrusted input: query/body/path param, header, cookie, file
   content, message) and the **sink** (the class's sink). Read the enclosing
   function and the path between them. If the source is a constant, a validated
   allow-listed value, or the sink is parameterized/safe → **drop** (note it as
   checked). If tainted input reaches the sink with no effective mitigation →
   **emit** as `confirmed` or `probable`. If you cannot complete the trace →
   **`needs-review`** with the missing step named.
4. **For authz gaps** (class 8) also run the *structural* checks (enforcement
   present? guard bypass? client-controlled key/tenant?) — these are logic
   checks, not just sink greps.
5. **Emit findings** in the format below, deduplicated, `file:line` verified.
6. If a class yields nothing, say so explicitly ("checked, none found") rather
   than omitting it — coverage is part of the deliverable.

**Enumerate, don't sample (hard rule).** Never enumerate sinks from a
truncated grep. Count matches first (`| wc -l`); if the list can exceed your
read window, iterate the **full** match list (paginated if long) or narrow the
pattern — do not rely on a `head -N` preview. A hit that falls outside the
window you read is a miss, not a "none found".

### Data-flow sources (what counts as untrusted)
HTTP query/body/path params, request headers (incl. custom ones), cookies,
uploaded file names/contents, message/payload fields, URL fragments a client
can set. A value is *trusted* only if it is a compile-time constant or passes
an allow-list / strict-format validation **before** the sink.

---

## Detection playbook (language-aware)

CWEs below follow `docs/security/conventions.md` §2 (Top 25 + supplementary).
Use the accurate root-cause CWE. "Safe" notes tell you when a candidate is a
false positive.

### 1. Injection — SQL / NoSQL / template / LDAP
CWE-89 (SQL), CWE-943 (NoSQL), CWE-94 (code/template injection), CWE-90 (LDAP).
Root cause: untrusted data reaches an interpreter (DB, query language, template,
directory service, or the language runtime itself).

| Language | Sinks / patterns to grep | Safe when |
|---|---|---|
| Node/TS | Template literal or `+` concat into a query: `` `SELECT…${x}` ``, `'…'+x` near `SELECT/INSERT/UPDATE/DELETE/FROM/WHERE`; drivers `pg.query`, `mysql.query`, `sequelize.query`, `knex.raw`, `prisma.$queryRaw`, `db.execute`; NoSQL `mongo.find/findOne` built with user keys, `$where`; template `{{{` (unescaped), `renderString(input)`, `ejs.render(input)`; LDAP `ldap.search({filter: '…'+input})`; code execution (CWE-94): `eval(x)`, `new Function(x)`, `vm.runInNewContext(x)`, `setTimeout("string")` | Bound parameters (`$1`, `?`, `:name`), ORM parameterized API, allow-listed sort/column |
| Python | `cursor.execute("…"+x)`, f-string / `%` / `.format()` into `execute`/`executemany`, `text=…+x`; SQLAlchemy `text()` with interpolation, `session.execute` string; NoSQL `pymongo` filter with user keys, `where('$where', …)`; Jinja `render_template_string(input)`, `Template(input)`, `.render` of user template; `ldap3`/`python-ldap` `search(…, search_filter='…'+input)`; code execution (CWE-94): `eval(x)`, `exec(x)`, `compile(x)` on input | Parameterized `execute(sql, (params,))`, ORM filter kwargs, auto-escaped template |
| Java | `Statement.executeQuery("…"+x)` / `executeUpdate`, `String.format`/concat into SQL, raw `PreparedStatement` with a built string; JPA `createQuery("…"+x)`; NoSQL `MongoTemplate`/`Query` with user field/operator; FreeMarker/Velocity/Thymeleaf SSTI `evaluate(input)`; LDAP `DirContext.search(…, "…"+input)`; code execution (CWE-94): `ScriptEngine.eval(x)`, `GroovyShell.evaluate(x)`, SpEL `parseExpression(x)` | `PreparedStatement` with `?` set by index, JDBC named params, parameterized LDAP filter |
| Go | `db.Query(fmt.Sprintf("…", x))` / `db.Exec(built)`, string concat then `sql.DB.Query`; template `template.Parse(input)` / `Execute` of user-controlled body; code execution (CWE-94): embedded interpreters (`goja`, `otto`, `yaegi`) evaluating input | Positional args as separate params: `db.Query("… WHERE id=$1", id)` |

### 2. Cross-site scripting (XSS)
CWE-79. Raw/HTML sink rendering untrusted data with no output encoding or
sanitization.

| Language | Sinks / patterns to grep | Safe when |
|---|---|---|
| Node/TS (client/SSR) | `.innerHTML = x`, `insertAdjacentHTML`, `.outerHTML =`, `document.write(x)`, `dangerouslySetInnerHTML`, `DOMParser` on input; unescaped template delimiters `{{{` (EJS/Handlebars), `{{ x }}` (Nunjucks unescaped); `renderTo`/`setHTML`-style lib sinks | Sanitized first (`DOMPurify.sanitize`), framework auto-escape on, value rendered as text |
| Python | `mark_safe(x)`, `\|safe` in templates, `render_template_string(x)`, `format_html` misuse, building an HTML string and `return`/`response`ing it | Django auto-escaped `{{ }}` (no `\|safe`), `escape()`, `mark_safe` on trusted-only |
| Java | JSP `<%= x %>` (unescaped), Thymeleaf `th:utext` (unescaped text), `response.getWriter().print(x)` into HTML, `StringWriter`/`append(user)` into an HTML body | `th:text` (escaped), proper HTML escaping, `StringEscapeUtils` |
| Go | `text/template` used to render **HTML** (no auto-escape), `w.Write([]byte(x))` into an HTML response, `template.New(…).Parse(x)` then execute | `html/template` (auto-escapes) for HTML output |

Also note *missing output encoding*: a server field that can carry attacker
input rendered raw is the stored-XSS primitive — flag the raw sink on network
data even if the field is "server-generated" today.

### 3. Unsafe deserialization
CWE-502. Attacker-controlled data deserialized without validation.

| Language | Sinks / patterns to grep | Safe when |
|---|---|---|
| Node/TS | `JSON.parse(x)` **passed to a dangerous sink** (`vm.runInNewContext`/`vm.runInContext`, `eval`, `new Function`, dynamic `require`/import); `node-serialize`, `serialize-javascript` misuse with `eval` | `JSON.parse` result only used as data (no code-exec sink); plain object/JSON |
| Python | `pickle.loads(x)` / `pickle.load(f)`, `yaml.load(x)` **without** `Loader=yaml.SafeLoader`, `marshal.loads`, `jsonpickle.decode`, `shelve`/`cPickle` | `yaml.safe_load`, `json.loads` as data, allow-listed classes |
| Java | `ObjectInputStream.readObject()`, `XStream.fromXML(x)`, `new XMLDecoder(...)`, `readValue` into arbitrary types, native serialization of request data | Typed `ObjectMapper.readValue(x, Known.class)`, `ObjectInputFilter`/bypass list, safe loaders |
| Go | `gob.NewDecoder(r).Decode` on untrusted input, custom `Unmarshal` that instantiates arbitrary types | `encoding/json` into a concrete struct, `gob` with registered safe types |

### 4. Path traversal
CWE-22. User-controlled path segment reaches a file API without
canonicalization + containment.

| Language | Sinks / patterns to grep | Safe when |
|---|---|---|
| Node/TS | `fs.readFile/writeFile/appendFile`, `fsPromises.*`, `fs.createReadStream`, `path.join(base, x)`, `path.resolve(x)`, `res.sendFile(x)`, `express.static` on input | `path.resolve`/`realpath` then assert `startsWith(base)`, strict allow-list on the segment (`/^[A-Za-z0-9_-]+$/`) |
| Python | `open(x)`, `os.path.join(base, x)`, `Path(x)`, `shutil.copy/move`, file upload `save` to user path | `os.path.realpath` + containment check, allow-listed filename, fixed dir + basename |
| Java | `new File(base + x)`, `new File(x)`, `Files.readAllBytes/Path(Paths.get(x))`, `FileInputStream(x)` | `getCanonicalPath()` + `startsWith(base)`, `Paths.get(base).resolve(x).normalize()` + containment |
| Go | `os.Open(x)`, `os.ReadFile(x)`, `ioutil.ReadFile(x)`, `filepath.Join(base, x)`, serving a user path | `filepath.Clean`/`Abs` + `strings.HasPrefix` on the base, allow-listed name |

### 5. Server-side request forgery (SSRF)
CWE-918. User-controlled URL/host reaches an outbound HTTP client.

| Language | Sinks / patterns to grep | Safe when |
|---|---|---|
| Node/TS | `fetch(x)`, `axios(x)`/`axios.get(x)`, `http.get(x)`, `https.request(x)`, `request(x)`, `got(x)`, `superagent`, `node-fetch` | Host allow-listed/validated, internal/metadata ranges blocked, no scheme/host override |
| Python | `requests.get/post/x(x)`, `urllib.request.urlopen(x)`, `httpx.get(x)`, `aiohttp` on user URL | Same host allow-listing + block private/link-local/169.254.169.254, resolve-then-check |
| Java | `new URL(x).openConnection()`, `HttpClient`/`RestTemplate.getForObject(x)`, `WebClient`, `URLConnection` | Allow-listed hosts, `InetAddress` check, no user-supplied scheme/host |
| Go | `http.Get(x)`, `http.NewRequest(…, x)`, `client.Do(req)` where `req.URL` is user-derived, `url.Parse(x)` then dial | Allow-listed hosts, `DialContext` guard rejecting private/internal CIDR |

### 6. Command / OS injection
Shell interpolation of untrusted input. Use **CWE-78** when the input reaches an
OS shell or an OS-level command/binary name; use **CWE-77** when the input
alters a command in a non-OS interpreter or argument/option injection into a
fixed binary (no shell). When unsure which, use CWE-78.

| Language | Sinks / patterns to grep | Safe when |
|---|---|---|
| Node/TS | `child_process.exec(x)`, `execSync(x)`, `spawn(cmd, {shell:true})`, any `{shell: true}`, `execFile(x, {shell:true})`; user input as the **binary name or option** of `execFile`/`spawn` (CWE-77 arg injection). `execFile`/`spawn` with a single string and no shell is **not** a shell sink (no metacharacter interpretation) | Arg-array form `execFile(bin, [a, b])` / `spawn(bin, [args])` (no shell), allow-listed command + params |
| Python | `os.system(x)`, `os.popen(x)`, `subprocess.call/run/Popen(…, shell=True)`, `commands.getoutput` | `subprocess.run([bin, a, b])` (no `shell=True`), list args |
| Java | `Runtime.getRuntime().exec(String)` (whitespace-split, no shell), `new ProcessBuilder("sh","-c",x)` / `exec(new String[]{"sh","-c",x})` (shell). `new ProcessBuilder(oneString)` does **not** split: it names a single executable, so only flag it if `x` chooses the binary (CWE-78) | `ProcessBuilder` with a discrete argv list, no shell wrapper, allow-listed binary |
| Go | `exec.Command("sh", "-c", x)` / `("bash", "-c", x)` — user input fed to a shell | `exec.Command(bin, a, b)` (no shell), allow-listed binary |

### 7. XXE (XML external entity)
CWE-611. XML parser with external entities / DOCTYPE processing enabled.

| Language | Sinks / patterns to grep | Safe when |
|---|---|---|
| Node/TS | `libxmljs` `parseXml(x, {noent:true})`, `xmldom` with custom entity handling. `fast-xml-parser` and `xml2js` do **not** resolve external entities by default: report only as `needs-review` (entity expansion/DoS) and only if entity processing is enabled | Entities disabled (`processEntities:false`, `ignoreEntities`), `xml2js` `{explicitArray…}` with no external DTD, no `DOCTYPE` |
| Python | `lxml` `parse`/`fromstring` with `resolve_entities=True` or `XMLParser(load_dtd=True)` on untrusted data. `xml.etree`, `xml.dom.minidom`, `xml.sax` do not fetch external entities by default (expat); mark `needs-review` (low confidence, entity-expansion DoS only) | `lxml` `resolve_entities=False, no_network=True`, `defusedxml` |
| Java | `DocumentBuilderFactory`, `SAXParserFactory`, `XMLReader`, `SAXBuilder` on request data | `disallow-doctype-decl=true`, `EXTERNAL_GENERAL_ENTITIES=false`/`EXTERNAL_PARAMETER_ENTITIES=false` set |
| Go | `xml.NewDecoder(r)`, `xml.Unmarshal(x)` on untrusted input, any custom XML lib | std `encoding/xml` does not expand external entities (low risk); no custom entity-resolving parser |

### 8. Authorization gaps (candidate)
CWE-862 (Missing Authorization), CWE-639 (IDOR/BOLA), CWE-863 (Incorrect
Authorization), CWE-284 (Improper Access Control). **Boundary note:** *wiring*
verification (is RBAC actually enforced end-to-end?) belongs to
`security-authn-authz`; here I flag **candidate** gaps from source patterns.
These are structural/logic checks — run them in addition to greps.

1. **Declared-but-never-enforced authz.** Find authz markers
   (`@PreAuthorize`, `@Secured`, `@RolesAllowed`, `@RequiresPermissions`,
   custom permission decorators (e.g. `@RequirePermission`/`@RequireRole`), NestJS `Reflector.createDecorator`,
   `before_request`/middleware). Then grep for an **enforcement point** that
   actually reads them (`Reflector.get(...)`, guard/middleware/interceptor that
   reflects on the handler, AOP aspect). Markers declared on many handlers with
   **no** reader = "authorization declared but never enforced" (CWE-862).
2. **Guard / public-path bypass.** Review the auth guard / auth middleware's
   public-route logic. Flag **substring or non-anchored matching on the full
   URL** (`originalUrl.includes('…')`, matching a string that includes the
   query string), method-override, or path-normalization tricks that let an
   attacker make a protected route match a public rule (CWE-862/284).
   Correct form: exact/anchored match on the **path only** (no query).
3. **IDOR / BOLA.** Run this as a **mechanical sweep, not per-class
   judgment**: first enumerate *every* client-supplied key-like argument —
   grep -E `@Args\(|@Query\(|@Param\(|req\.params|req\.query|useParams\(`
   (plus route path params) for names matching
   `id|userId|groupId|tenant|orgId|accountId|projectId|resourceId` — then trace
   **each** into its storage lookup (DB find, cache `get(`, outbound call)
   and require an **ownership predicate** binding that key to the session
   principal. A client-supplied key used without an ownership check = IDOR
   (CWE-639). No per-class judgment before the sweep completes.
4. **Client-controlled tenancy.** Tenant/organization derived from a
   **header or URL param** (e.g. `X-Tenant`, `X-Org-Id`, `?tenant=`) and used to
   scope data, with no server-side binding to the session → candidate
   cross-tenant gap (CWE-862/639). Flag as candidate; the server must verify.
   **Run this on frontend request layers too**, not just servers: a
   URL-param → `localStorage` → request-header relay is the same shape (e.g.
   `?tenant=…` seeded into `localStorage`, then injected as an
   `X-Tenant` header on every GraphQL/REST call). Grep
   `searchParams\.get\(` near `tenant|org|realm`, `localStorage\.setItem\(`
   near tenant/org keys, and header injection in axios/GraphQL clients.
5. **Client-side-only RBAC.** Permission/role checks implemented **only in the
   client** (route guards / UI state / `withPermission`) with no corresponding
   server-side check → "client-side RBAC is not a security boundary" (CWE-862).
   Flag as candidate; confirm server enforcement (authn-authz owns).
   **Enumerate the flags, not just the guards**: list every client-computed
   authorization boolean (e.g. `isAdmin`, `canApprove`,
   `allowedIds.includes(…)`, role-membership tests, and membership tests
   against email/role lists embedded in the client bundle). The class being
   present is not enough — **each flag is a candidate finding**; one that
   gates an actual operation (not just UI) is a stronger candidate.
6. **Cache keyed on a client-controlled value.** A server-side response cache
   keyed on the `Authorization` header or a client-supplied session/tenant id
   that is **not bound to a server-verified identity** → cross-user data leak
   (CWE-862/284). **Detection recipe:** grep the server/framework config for
   `cache.*key|sessionId|Cache-Control.*private|cacheKey`; a response-cache
   dependency in the manifest triggers this check. For each hit ask:
   is the cache/isolation key derived from the **server-verified principal**
   (session id / resolved user id) or from a **client-controllable
   header/param**? Unauthenticated ⇒ no cache (key must be null/absent).

### Fallback sinks for other languages (C#, PHP, Ruby, Rust)
No dedicated column; grep these sink names, then apply the same
confirm-or-drop trace. Treat unfamiliar frameworks as `needs-review`.

| Class (CWE) | C# | PHP | Ruby | Rust |
|---|---|---|---|---|
| SQL injection (89) | `SqlCommand("…"+x)`, `FromSqlRaw($"…{x}")`, `ExecuteSqlRaw` | `mysqli_query($c,"…$x")`, `$pdo->query("…".$x)` | `where("… #{x}")`, `find_by_sql("…#{x}")`, `execute("…#{x}")` | `sqlx::query(&format!(…))`, `conn.execute(&format!(…))` |
| Command (78/77) | `Process.Start(x)` with `UseShellExecute` | `system(`, `exec(`, `shell_exec(`, `passthru(`, backticks | `system("…#{x}")`, `` `…#{x}` ``, `%x(`, `Open3.capture*` with one string | `Command::new("sh").arg("-c").arg(x)` |
| Code exec (94) | `CSharpScript.EvaluateAsync(x)`, `Assembly.Load(x)` | `eval(`, `assert($x)`, `preg_replace` with `/e`, `create_function` | `eval(x)`, `instance_eval(x)`, `send(x)`, `constantize` | rare; `libloading` on user path |
| Deserialization (502) | `BinaryFormatter.Deserialize`, `TypeNameHandling.All` | `unserialize($x)` | `Marshal.load(x)`, `YAML.load(x)` | `bincode`/`serde` into untrusted dynamic types (low) |
| Path traversal (22) | `File.ReadAllText(x)`, `Path.Combine(base,x)` | `include $x`, `file_get_contents($x)`, `fopen($x)` | `File.read(x)`, `send_file(x)` | `File::open(x)`, `base.join(x)` |
| SSRF (918) | `HttpClient.GetAsync(x)`, `WebClient.DownloadString(x)` | `curl_setopt(CURLOPT_URL,$x)`, `file_get_contents($url)` | `Net::HTTP.get(URI(x))`, `open-uri` | `reqwest::get(x)` |
| XSS (79) | `Html.Raw(x)`, `@Html.Raw` | `echo $x` unescaped, `<?= $x ?>` | `raw(x)`, `html_safe`, `<%== x %>` | `PreEscaped(x)`, `\|safe` (askama) |

### Additional source classes (per conventions.md §2.1)
Short checks, same confirm-or-drop rule:
- **Open redirect / unvalidated navigation — CWE-601.** `window.open(x)`,
  `location.href = x`, `redirect(x)`, `302 Location: x`, `res.redirect(x)` where
  `x` is attacker-influenceable with no scheme/host allow-list. (Node/TS,
  Python, Java, Go — any redirect/nav sink fed by untrusted input.)
- **Weak / insecure crypto & transport — CWE-327 / CWE-295. (CWE-295 and CWE-611 are allowed root-cause CWEs even though they are outside the `conventions.md` tables.)** MD5/SHA-1 for
  passwords or signatures, `DES`/`ECB`, `verify=False`/
  `NODE_TLS_REJECT_UNAUTHORIZED=0`/`InsecureSkipVerify=true`/trust-all trust
  managers. Flag the source line; secrets-config owns the config-level review.

---

## Finding output format

One Markdown block per finding. `id` is `F-NNN` (matches the report template).
**`Severity` is a placeholder** — the scoring discipline (T5) fills CVSS v4.0.
The OWASP Top 10, ASVS, WSTG and CVSS fields are filled downstream by the scoring skill (T5), not here.
**Redact any secret** inside the evidence excerpt (`<first2>…[len=N]`).

````markdown
### F-001 — <short title>
- **Severity:** _(placeholder — scored in the scoring phase)_
- **CWE:** CWE-### — <one-line weakness name>
- **Location:** `path/to/file.ts:123`
- **Evidence:**
  ```ts
  <≤5-line excerpt around the sink; secrets redacted>
  ```
- **Impact:** <1-2 sentences: the wrong outcome and who is affected>
- **Confidence:** confirmed | probable | needs-review
  _(if needs-review: "Unverified: <what I could not confirm>")_
````

Rules:
- `confirmed` — traced source → sink, no effective mitigation, read the line.
- `probable` — strong pattern, mitigation not fully ruled out or source only
  partially traced.
- `needs-review` — ambiguous; name the exact unverified step.
- A candidate that fails the data-flow trace is **dropped**, not reported
  (list dropped areas in a "checked / not checked" line, not as findings).
- No finding without a `file:line` you opened and a CWE.

## When to use me

When asked to run **SAST** / a source-level security scan on a repo, or to run
the **sast** discipline of a security run. If given a focus ("just injection",
"only path traversal"), weight that class first but still cover the rest
briefly. If the target isn't a repo path, ask before scanning.
