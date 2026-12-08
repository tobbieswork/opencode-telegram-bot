/**
 * In-process HTTP tests for src/office/server.ts (task O3 of
 * docs/sdd/office-view.md: R2.2–R2.5, R8.2, R9.1/R9.2, 5.5).
 *
 * Starts the real server on an ephemeral 127.0.0.1 port with FAKE state
 * (a manager conv + 3 workers covering idle/running/waiting, plus one conv
 * with a foreign createdBy) and a fake bot token, then drives it with real
 * fetch requests. initData is built with the SAME double-HMAC algorithm
 * against the fake token (see scripts/test-office-auth.ts).
 *
 * Method policy (documented choice, per the task): every non-GET method —
 * HEAD included — gets 405; the Mini App polls with GET only.
 *
 * Run:  npx tsx scripts/test-office-server.ts
 */
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHmac } from "node:crypto";
import * as http from "node:http";
import { configureAudit } from "../src/audit.js";
import { startOfficeServer } from "../src/office/server.js";
import type { OfficeState } from "../src/office/snapshot.js";
import type { StateMap, WorkerInfo, WorkerStatus } from "../src/state.js";

const NOW = Date.now();
const ALICE = 111222333; // the only allowed user
const BOB = 987654321; // NOT in the allow-list; owns the foreign conv
const BOT_TOKEN = "7654321:AAFofficeTestToken0000000000"; // fake, deterministic

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

// ── initData signing (same double-HMAC as the Telegram docs) ────────────────
function buildInitData(params: Record<string, string>, token: string, hashOverride?: string): string {
  const dcs = Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");
  const secret = createHmac("sha256", token).update("WebAppData").digest();
  const hash = hashOverride ?? createHmac("sha256", secret).update(dcs).digest("hex");
  return Object.entries({ ...params, hash })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
}
const userJson = (id: number) => JSON.stringify({ id, first_name: "Test", last_name: "User", language_code: "vi" });
function validInitData(userId: number, authAgeSec = 0): string {
  return buildInitData(
    { auth_date: String(Math.floor(NOW / 1000) - authAgeSec), chat_instance: "42", user: userJson(userId) },
    BOT_TOKEN,
  );
}

/** Raw HTTP request with an EXACT path (no client-side normalization) — for
 *  the literal "/../" traversal case, which fetch() would normalize away. */
function rawGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((ok, fail) => {
    const req = http.request({ host: "127.0.0.1", port, path, method: "GET" }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => ok({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", fail);
    req.end();
  });
}

async function main(): Promise<void> {
  const auditDir = mkdtempSync(join(tmpdir(), "office-server-test-"));
  const auditFile = join(auditDir, "audit.log");
  configureAudit({ path: auditFile });
  const auditLines = (): Record<string, any>[] =>
    readFileSync(auditFile, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));

  // ── fake state: manager conv (Alice's) + 3 workers + foreign conv (Bob's) ──
  // The directory-looking paths below live in fields snapshot.ts DROPS
  // (ChatState.directory, WorkerInfo.repoRoot / worktree.root) — if any of
  // them ever reaches the response body, test 8 catches it.
  const mkWorker = (name: string, status: WorkerStatus, extra: Partial<WorkerInfo> = {}): WorkerInfo => ({
    name,
    status,
    spawnedBy: "manager",
    createdAt: NOW - 3_600_000,
    updatedAt: NOW - 1_000,
    ...extra,
  });
  const convs: StateMap = {
    "1234567": {
      manager: true,
      sessionID: "ses_fake_mgr",
      createdBy: ALICE,
      lastRelayedTime: NOW - 60_000,
      directory: "/home/phatnd12/fpt/secret-proj",
    },
    "1234567:101": {
      worker: mkWorker("cart-api", "running", { task: "Implement the cart API", repoRoot: "/home/phatnd12/fpt/secret-repo" }),
      directory: "/home/phatnd12/fpt/secret-proj",
    },
    "1234567:102": {
      worker: mkWorker("qa-worker", "waiting", { worktree: { root: "/home/phatnd12/fpt/secret-worktree", branch: "feat/leak", base: "main" } }),
      directory: "/home/phatnd12/fpt/secret-proj",
    },
    "1234567:103": { worker: mkWorker("idle-worker", "idle") },
    "7654321": { manager: true, sessionID: "ses_fake_mgr2", createdBy: BOB, directory: "/home/phatnd12/fpt/secret-proj2" },
  };
  const state: OfficeState = {
    convs,
    running: { "1234567": NOW - 5_000 }, // the manager turn is in flight
  };

  const server = await startOfficeServer({
    port: 0, // ephemeral
    botToken: BOT_TOKEN,
    botId: 123456789,
    allowedUserIds: [ALICE],
    getOfficeState: () => state,
  });
  const base = `http://127.0.0.1:${server.port}`;
  const api = (params: Record<string, string | undefined>) => {
    const u = new URL(`${base}/api/office`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
    return u.toString();
  };

  try {
    // ── 1. valid initData + own conv → 200, snapshot shape ─────────────────
    {
      const r = await fetch(api({ conv: "1234567", initData: validInitData(ALICE) }));
      const body = await r.text();
      const snap = JSON.parse(body);
      check("1: valid initData + own conv → 200", r.status === 200, `status ${r.status}: ${body.slice(0, 200)}`);
      check("1: version is 2 (v2 shape, writes off by default)", snap.version === 2 && snap.canWrite === false, JSON.stringify({ v: snap.version, cw: snap.canWrite }));
      check("1: desks is an array", Array.isArray(snap.desks));
      check("1: wall is an object with the R6.1 fields",
        snap.wall && typeof snap.wall === "object" && "agentsOn" in snap.wall && "agentsRunning" in snap.wall &&
        "missionSince" in snap.wall && "lastError" in snap.wall, JSON.stringify(snap.wall));
      check("1: content-type is json", (r.headers.get("content-type") ?? "").includes("application/json"));
      check("1: cache-control no-store on the data route", r.headers.get("cache-control") === "no-store");
      check("1: nosniff on the data route", r.headers.get("x-content-type-options") === "nosniff");
      check("1: 4 desks (manager + 3 workers)", snap.desks.length === 4, JSON.stringify(snap.desks.map((d: any) => d.id)));
      const mgr = snap.desks.find((d: any) => d.id === "manager");
      check("1: manager desk is running (conv in the running map)", mgr?.status === "running", JSON.stringify(mgr));
      check("1: missionSince = the turn-start value from the running map", snap.wall.missionSince === NOW - 5_000);
      for (const want of [
        { id: "w:cart-api", status: "running" },
        { id: "w:qa-worker", status: "waiting" },
        { id: "w:idle-worker", status: "idle" },
      ]) {
        const d = snap.desks.find((x: any) => x.id === want.id);
        check(`1: worker ${want.id} has status ${want.status}`, d?.status === want.status, JSON.stringify(d));
      }
    }

    // ── 2. tampered initData → 401 + audited bad_hash, never the initData ──
    {
      const tampered = validInitData(ALICE).replace(`auth_date=${Math.floor(NOW / 1000)}`, `auth_date=${Math.floor(NOW / 1000) + 1}`);
      const r = await fetch(api({ conv: "1234567", initData: tampered }));
      const body = await r.text();
      check("2: tampered initData → 401", r.status === 401, `status ${r.status}: ${body}`);
      check("2: 401 carries no-store/nosniff", r.headers.get("cache-control") === "no-store" && r.headers.get("x-content-type-options") === "nosniff");
      const lines = auditLines().filter((l) => l.action === "office_denied");
      const line = lines.find((l) => l.meta?.reason === "bad_hash");
      check("2: audit captured office_denied with reason bad_hash", !!line, JSON.stringify(lines));
      const raw = readFileSync(auditFile, "utf8");
      check("2: audit file never contains the initData", !raw.includes(tampered));
      check("2: audit file never contains the tampered hash value", !raw.includes(tampered.split("hash=")[1] ?? "⟨no-hash⟩"));
    }

    // ── 3. expired auth_date → 401 expired; unknown user → 401 ────────────
    {
      const r = await fetch(api({ conv: "1234567", initData: validInitData(ALICE, 7_200) })); // 2 h old
      check("3: expired auth_date → 401", r.status === 401, `status ${r.status}`);
      check("3: reason is expired", JSON.parse(await r.text()).error === "expired");
      const r2 = await fetch(api({ conv: "1234567", initData: validInitData(BOB) })); // signed fine, not allowed
      check("3: user not in allowedUserIds → 401", r2.status === 401, `status ${r2.status}`);
      const l2 = auditLines().find((l) => l.action === "office_denied" && l.meta?.reason === "user_not_allowed");
      check("3: user_not_allowed audited with the verified userId", l2?.userId === BOB, JSON.stringify(l2));
    }

    // ── 4. ownership: foreign conv → 403 + audit; single-manager → 200 ────
    {
      const r = await fetch(api({ conv: "7654321", initData: validInitData(ALICE) })); // Bob's conv, two managers in state
      check("4: conv owned by another user → 403", r.status === 403, `status ${r.status}`);
      check("4: reason is forbidden", JSON.parse(await r.text()).error === "forbidden");
      const l3 = auditLines().find((l) => l.action === "office_denied" && l.meta?.reason === "forbidden");
      check("4: 403 audited with reason forbidden (and the verified userId)", l3?.userId === ALICE && l3?.chatId === "7654321", JSON.stringify(l3));
      const r2 = await fetch(api({ conv: "does-not-exist", initData: validInitData(ALICE) }));
      check("4: unknown conv (auth ok) → 404", r2.status === 404, `status ${r2.status}`);

      // Single-manager state: the foreign conv is now the ONLY manager conv →
      // any allowed user may view it (the single-user case, 5.5).
      const foreignOnly: OfficeState = { convs: { "7654321": convs["7654321"] }, running: {} };
      const realState = state.convs;
      state.convs = foreignOnly.convs;
      state.running = foreignOnly.running;
      const r3 = await fetch(api({ conv: "7654321", initData: validInitData(ALICE) }));
      const snap3 = JSON.parse(await r3.text());
      check("4: single-manager-conversation state → allowed (200)", r3.status === 200, `status ${r3.status}`);
      check("4: …and the snapshot is that conv's", snap3.desks.length === 1 && snap3.desks[0].id === "manager", JSON.stringify(snap3.desks));
      state.convs = realState;
      state.running = { "1234567": NOW - 5_000 };
    }

    // ── 4b. forum-topic fallback: "-100…:<N>" → root conv of the same chat ─
    {
      const r = await fetch(api({ conv: "1234567:42", initData: validInitData(ALICE) }));
      const snap = JSON.parse(await r.text());
      check("4b: topic conv falls back to the chat's root office (200)", r.status === 200, `status ${r.status}`);
      check("4b: …serving the root conv's snapshot", snap.desks.some((d: { id: string }) => d.id === "manager"), JSON.stringify(snap.desks.map((d: { id: string }) => d.id)));
      const r2 = await fetch(api({ conv: "9999999:42", initData: validInitData(ALICE) }));
      check("4b: unknown chat's topic conv → still 404 (no cross-chat leak)", r2.status === 404, `status ${r2.status}`);
    }

    // ── 4c. "0" (no start param: opened from the bot profile / menu) → the
    //        verified user's OWN manager office; never another user's ──────
    {
      const r = await fetch(api({ conv: "0", initData: validInitData(ALICE) }));
      const snap = JSON.parse(await r.text());
      check("4c: conv 0 → the user's own manager office (200)", r.status === 200, `status ${r.status}`);
      check("4c: …with that office's workers", snap.desks.some((d: { id: string }) => d.id === "w:cart-api"), JSON.stringify(snap.desks.map((d: { id: string }) => d.id)));

      // Two chats, neither created by Alice → no own chat, and not a
      // single-chat state either → the fallback must not guess → 404.
      const realConvs = state.convs;
      state.convs = { "7654321": realConvs["7654321"], "5555555": { manager: true, createdBy: 42 } };
      const r2 = await fetch(api({ conv: "0", initData: validInitData(ALICE) }));
      check("4c: no manager of this user among several → still 404", r2.status === 404, `status ${r2.status}`);
      state.convs = realConvs;
    }

    // ── 4d. LIVE shape (2026-12-08 regression): a root conv carrying
    //        createdBy + sessionID but NO `manager` flag — long-lived root
    //        convs predate the flag — conv "0" must still resolve it ───────
    {
      const realConvs = state.convs;
      state.convs = {
        "9999999": { sessionID: "ses_live_root", createdBy: ALICE, lastRelayedTime: NOW - 30_000 },
        "9999999:55": { worker: mkWorker("live-worker", "idle") },
      };
      const r = await fetch(api({ conv: "0", initData: validInitData(ALICE) }));
      const snap = JSON.parse(await r.text());
      check("4d: conv 0 resolves a flag-less root conv (live shape) → 200", r.status === 200, `status ${r.status}`);
      check(
        "4d: …serving that root's snapshot (manager desk + its worker)",
        snap.desks.some((d: { id: string }) => d.id === "manager") && snap.desks.some((d: { id: string }) => d.id === "w:live-worker"),
        JSON.stringify(snap.desks.map((d: { id: string }) => d.id)),
      );
      state.convs = realConvs;
    }

    // ── 5. ETag: 200 → 304 with If-None-Match → state change → new ETag ───
    {
      const r1 = await fetch(api({ conv: "1234567", initData: validInitData(ALICE) }));
      const etag1 = r1.headers.get("etag");
      await r1.text();
      check("5: first 200 sets an ETag", r1.status === 200 && !!etag1, `etag=${etag1}`);

      const r2 = await fetch(api({ conv: "1234567", initData: validInitData(ALICE) }), {
        headers: { "if-none-match": etag1! },
      });
      const b2 = await r2.text();
      check("5: unchanged state + If-None-Match → 304", r2.status === 304, `status ${r2.status}`);
      check("5: 304 body is empty", b2 === "", JSON.stringify(b2));
      check("5: 304 repeats the same ETag", r2.headers.get("etag") === etag1);
      check("5: 304 carries no-store", r2.headers.get("cache-control") === "no-store");

      convs["1234567:102"].worker!.status = "done"; // mutate the fake state
      const r3 = await fetch(api({ conv: "1234567", initData: validInitData(ALICE) }), {
        headers: { "if-none-match": etag1! },
      });
      const etag3 = r3.headers.get("etag");
      const snap3 = JSON.parse(await r3.text());
      check("5: mutated state → 200 again with a NEW ETag", r3.status === 200 && etag3 !== etag1, `old=${etag1} new=${etag3}`);
      check("5: the mutation is visible in the new snapshot", snap3.desks.find((d: any) => d.id === "w:qa-worker")?.status === "done");
      convs["1234567:102"].worker!.status = "waiting"; // restore
    }

    // ── 6. GET / → HTML + CSP; GET /app.js → file if present, else 404 ────
    {
      const r = await fetch(`${base}/`);
      const body = await r.text();
      check("6: GET / → 200 HTML", r.status === 200 && (r.headers.get("content-type") ?? "").includes("text/html"), `status ${r.status}`);
      const csp = r.headers.get("content-security-policy") ?? "";
      check("6: HTML route carries the strict CSP",
        csp.includes("default-src 'self'") && csp.includes("script-src 'self' https://telegram.org") &&
        csp.includes("object-src 'none'") && !csp.includes("script-src 'unsafe-inline'"), csp);
      check("6: page is HTML", body.includes("<html") || body.includes("<!doctype"), body.slice(0, 80));
      check("6: GET / has no-store + nosniff", r.headers.get("cache-control") === "no-store" && r.headers.get("x-content-type-options") === "nosniff");

      const appJs = existsSync(fileURLToPath(new URL("../src/office/web/app.js", import.meta.url)));
      const r2 = await fetch(`${base}/app.js`);
      if (appJs) {
        check("6: GET /app.js → 200 when the file exists", r2.status === 200, `status ${r2.status}`);
        check("6: app.js served as javascript", (r2.headers.get("content-type") ?? "").includes("javascript"));
      } else {
        check("6: GET /app.js → 404 while O5 has not landed it (parallel worker)", r2.status === 404, `status ${r2.status}`);
      }
    }

    // ── 7. path traversal never escapes the web dir ───────────────────────
    {
      const marker = "loadDotEnv"; // a string that only src/config.ts contains
      const cases: Array<[string, (p: number, path: string) => Promise<{ status: number; body: string }>]> = [
        ["encoded /%2e%2e/", (p) => fetch(`${base}/%2e%2e/src/config.ts`).then(async (r) => ({ status: r.status, body: await r.text() }))],
        ["encoded double /%2e%2e/%2e%2e/", (p) => fetch(`${base}/%2e%2e/%2e%2e/src/config.ts`).then(async (r) => ({ status: r.status, body: await r.text() }))],
        ["literal /../ (raw socket, no client normalization)", (p, path) => rawGet(p, path)],
        ["encoded inside a subpath /web/%2e%2e/config.ts", (p) => fetch(`${base}/web/%2e%2e/config.ts`).then(async (r) => ({ status: r.status, body: await r.text() }))],
      ];
      for (const [label, fn] of cases) {
        const r = await fn(server.port, label.startsWith("literal") ? "/../src/config.ts" : "/");
        check(`7: ${label} → 404/400`, r.status === 404 || r.status === 400, `status ${r.status}`);
        check(`7: ${label} never leaks config.ts contents`, !r.body.includes(marker) && r.body.length < 200, r.body.slice(0, 80));
      }
    }

    // ── 8. the 200 body leaks nothing ─────────────────────────────────────
    {
      const r = await fetch(api({ conv: "1234567", initData: validInitData(ALICE) }));
      const body = await r.text();
      check("8: 200 body contains no /home path (dropped fields stay dropped)", !body.includes("/home"), body.slice(0, 300));
      check("8: 200 body contains no bot token", !body.includes(BOT_TOKEN));
      check("8: 200 body contains no secret-repo/worktree path", !body.includes("secret-repo") && !body.includes("secret-worktree"));
    }

    // ── 9. non-GET methods → 405 (HEAD included — documented choice) ──────
    {
      const r = await fetch(`${base}/api/office?conv=1234567&initData=${encodeURIComponent(validInitData(ALICE))}`, { method: "POST" });
      check("9: POST → 405", r.status === 405, `status ${r.status}`);
      check("9: 405 advertises allow: GET", (r.headers.get("allow") ?? "") === "GET");
      const h = await fetch(`${base}/`, { method: "HEAD" });
      check("9: HEAD → 405 (documented: the app polls with GET only)", h.status === 405, `status ${h.status}`);
      const del = await fetch(`${base}/`, { method: "DELETE" });
      check("9: DELETE → 405", del.status === 405, `status ${del.status}`);
    }

    // ── 10. malformed requests ─────────────────────────────────────────────
    {
      const r = await fetch(`${base}/api/office?conv=1234567`); // missing initData
      check("10: missing initData param → 400", r.status === 400, `status ${r.status}`);
      const r2 = await fetch(`${base}/nope`);
      check("10: unknown path → 404", r2.status === 404, `status ${r2.status}`);
    }

    // ── 11. v2 A2: per-conv activity labels flow through OfficeState.activity ─
    {
      // The bot fills OfficeState.activity from its per-conv map (set in
      // showActivity); here we feed the same shape the index.ts closure will.
      state.activity = {
        "1234567": "Reading src/bot.ts", // running manager
        "1234567:101": "Running shell: npm test", // running worker
        "1234567:102": "Asking the user a question", // WAITING worker — must not show
      };
      const r = await fetch(api({ conv: "1234567", initData: validInitData(ALICE) }));
      const snap = JSON.parse(await r.text());
      const mgr = snap.desks.find((d: any) => d.id === "manager");
      const running = snap.desks.find((d: any) => d.id === "w:cart-api");
      const waiting = snap.desks.find((d: any) => d.id === "w:qa-worker");
      const idle = snap.desks.find((d: any) => d.id === "w:idle-worker");
      check("11: running manager desk carries the activity label", mgr?.activity === "Reading src/bot.ts", JSON.stringify(mgr));
      check("11: running worker desk carries its label", running?.activity === "Running shell: npm test", JSON.stringify(running));
      check("11: waiting desk never carries activity (A1: running only)", !("activity" in (waiting ?? {})), JSON.stringify(waiting));
      check("11: idle desk without a label has no activity field", !("activity" in (idle ?? {})), JSON.stringify(idle));

      // Turn end: the bot cleared the labels (finishActivity/clearActivity) →
      // the next poll serves them gone.
      state.activity = {};
      const r2 = await fetch(api({ conv: "1234567", initData: validInitData(ALICE) }));
      const snap2 = JSON.parse(await r2.text());
      check("11: labels cleared on turn end → no desk carries activity",
        r2.status === 200 && snap2.desks.every((d: any) => !("activity" in d)), JSON.stringify(snap2.desks.map((d: any) => d.id)));
      delete state.activity;
    }

  } finally {
    server.close();
    rmSync(auditDir, { recursive: true, force: true });
  }

  console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("test harness crashed:", e);
  process.exit(1);
});
