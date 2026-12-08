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
import type { OfficeAnswerChoice, OfficePromptState, OfficeTaskBridge, OfficeWriteBridge } from "../src/office/server.js";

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

// ── B2 write bridge: the FAKE bot the in-process server talks to ────────────
// The REAL bridge lands in task B3 (bot.officeAnswer); the tests drive this
// fake — a mutable pending prompt plus a call log — through the exact
// OfficeWriteBridge shape src/office/server.ts exports.
let fakePending: OfficePromptState | null = null;
let fakeAnswers: Array<{ conv: string; promptId: string; index: number; choice: OfficeAnswerChoice }> = [];
let fakeResult = "answered";
const fakeBridge: OfficeWriteBridge = {
  promptState: () => fakePending,
  answer: async (conv, promptId, index, choice) => {
    fakeAnswers.push({ conv, promptId, index, choice });
    return { result: fakeResult };
  },
};
/** The read-only server carries a stub: no pending prompt, no answers. */
const stubBridge: OfficeWriteBridge = {
  promptState: () => null,
  answer: async () => {
    throw new Error("stub write bridge (the real one lands in task B3)");
  },
};

// ── C1 task bridge: the FAKE bot the in-process server talks to ─────────────
// The REAL bridge lands in task C2 (bot.officeTask); the tests drive this
// fake — a mutable result + a call log — through the exact OfficeTaskBridge
// shape src/office/server.ts exports.
let fakeTasks: Array<{ conv: string; text: string }> = [];
let fakeTaskResult: { result: "sent" | "queued"; position?: number } = { result: "sent" };
let fakeTaskThrow: Error | null = null;
const fakeTaskBridge: OfficeTaskBridge = {
  task: async (conv, text) => {
    if (fakeTaskThrow) throw fakeTaskThrow;
    fakeTasks.push({ conv, text });
    return { ...fakeTaskResult };
  },
};
const stubTaskBridge: OfficeTaskBridge = {
  task: async () => {
    throw new Error("stub task bridge (the real one lands in task C2)");
  },
};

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
    // C3 fixtures: two worker convs ALICE owns (createdBy — that is what
    // gets them through the shared access chain), a TOPIC worker and a
    // BACKGROUND (topic-less) worker. Neither may accept a task
    // (C3: not_manager_conv).
    "6666666:301": { worker: mkWorker("c-topic-worker", "running"), createdBy: ALICE },
    "8888888": { worker: mkWorker("c-bg-worker", "idle"), createdBy: ALICE },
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
    writeBridge: stubBridge,
    taskBridge: stubTaskBridge,
  });
  const base = `http://127.0.0.1:${server.port}`;
  const api = (params: Record<string, string | undefined>) => {
    const u = new URL(`${base}/api/office`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
    return u.toString();
  };
  // The write-enabled twin (D-6 switch ON + the fake bot bridge). The MAIN
  // server above keeps the switch OFF — it pins the read path and the
  // 403 writes_disabled case.
  const writeServer = await startOfficeServer({
    port: 0,
    botToken: BOT_TOKEN,
    botId: 123456789,
    allowedUserIds: [ALICE],
    getOfficeState: () => state,
    writeEnabled: true,
    writeBridge: fakeBridge,
    taskBridge: fakeTaskBridge,
  });
  // C1 twins: the rate limit and the request-id cache are PER-SERVER, so a
  // fresh server gives sections 21–22 a clean 5-task budget for ALICE.
  const taskServer = await startOfficeServer({
    port: 0,
    botToken: BOT_TOKEN,
    botId: 123456789,
    allowedUserIds: [ALICE],
    getOfficeState: () => state,
    writeEnabled: true,
    writeBridge: fakeBridge,
    taskBridge: fakeTaskBridge,
  });
  // C6 twin: two allowed users, so the per-user independence of the rate
  // limit is observable (fresh server ⇒ fresh limiter).
  const rateServer = await startOfficeServer({
    port: 0,
    botToken: BOT_TOKEN,
    botId: 123456789,
    allowedUserIds: [ALICE, BOB],
    getOfficeState: () => state,
    writeEnabled: true,
    writeBridge: fakeBridge,
    taskBridge: fakeTaskBridge,
  });
  const apiWrite = (params: Record<string, string | undefined>) => {
    const u = new URL(`http://127.0.0.1:${writeServer.port}/api/office`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
    return u.toString();
  };

  /** POST a JSON body to /api/office/answer (D-2: initData in the header). */
  const postAnswer = async (
    port: number,
    body: string | Record<string, unknown>,
    opts: { initData?: string; contentType?: string } = {},
  ): Promise<{ status: number; text: string; json: any }> => {
    const r = await fetch(`http://127.0.0.1:${port}/api/office/answer`, {
      method: "POST",
      headers: {
        "content-type": opts.contentType ?? "application/json",
        "x-telegram-init-data": opts.initData ?? validInitData(ALICE),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await r.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: r.status, text, json };
  };

  /** POST a JSON body to /api/office/task (D-2: initData in the header). */
  const postTask = async (
    port: number,
    body: string | Record<string, unknown>,
    opts: { initData?: string; contentType?: string } = {},
  ): Promise<{ status: number; text: string; json: any }> => {
    const r = await fetch(`http://127.0.0.1:${port}/api/office/task`, {
      method: "POST",
      headers: {
        "content-type": opts.contentType ?? "application/json",
        "x-telegram-init-data": opts.initData ?? validInitData(ALICE),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await r.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: r.status, text, json };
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


    // ── 12. POST /api/office/answer: body gate, then the shared auth chain ──
    {
      const good = (over: Record<string, unknown> = {}) => ({
        conv: "1234567",
        promptId: "frm_1",
        index: 0,
        option: 1,
        requestId: "rid-12",
        ...over,
      });

      const r1 = await postAnswer(writeServer.port, JSON.stringify({ conv: "1234567", promptId: "frm_1", requestId: "rid-big", text: "x".repeat(9_000) }));
      check("12.1: body over the 8 KB cap → 413", r1.status === 413, `status ${r1.status}: ${r1.text.slice(0, 120)}`);
      check("12.1: 413 carries a machine code", r1.json?.code === "body_too_large", r1.text);

      const r2 = await postAnswer(writeServer.port, "this is not json");
      check("12.2: non-JSON body → 400", r2.status === 400, `status ${r2.status}`);
      check("12.2: 400 carries the bad_request code", r2.json?.code === "bad_request", r2.text);

      const r3 = await postAnswer(writeServer.port, good(), { contentType: "text/plain" });
      check("12.3: non-JSON content-type (D-3) → 400", r3.status === 400, `status ${r3.status}`);

      const r4 = await postAnswer(writeServer.port, { conv: "1234567", promptId: "frm_1", option: 1 });
      check("12.4: missing requestId → 400", r4.status === 400, `status ${r4.status}`);
      const r4b = await postAnswer(writeServer.port, { conv: "1234567", promptId: "frm_1", requestId: "rid-12" });
      check("12.4: none of option/text/decision → 400", r4b.status === 400, `status ${r4b.status}`);
      const r4c = await postAnswer(writeServer.port, { conv: "1234567", promptId: "perm_1", decision: "always", requestId: "rid-12" });
      check("12.4: decision \"always\" is never accepted (D3) → 400", r4c.status === 400, `status ${r4c.status}`);

      const tampered = validInitData(ALICE).replace(`auth_date=${Math.floor(NOW / 1000)}`, `auth_date=${Math.floor(NOW / 1000) + 1}`);
      const r5 = await postAnswer(writeServer.port, good(), { initData: tampered });
      check("12.5: tampered initData → 401", r5.status === 401, `status ${r5.status}`);

      const r6 = await postAnswer(writeServer.port, good(), { initData: validInitData(ALICE, 7_200) });
      check("12.6: expired auth_date → 401 expired", r6.status === 401 && r6.json?.error === "expired", `status ${r6.status}: ${r6.text}`);

      const r7 = await postAnswer(writeServer.port, good(), { initData: validInitData(BOB) });
      check("12.7: signed user NOT in the allow-list → 401 (exactly as reads)", r7.status === 401 && r7.json?.error === "user_not_allowed", `status ${r7.status}: ${r7.text}`);

      const r8 = await postAnswer(writeServer.port, good({ conv: "7654321" }));
      check("12.8: conv owned by another user → 403 forbidden (as reads)", r8.status === 403 && r8.json?.error === "forbidden", `status ${r8.status}: ${r8.text}`);

      const r9 = await postAnswer(writeServer.port, good({ conv: "does-not-exist" }));
      check("12.9: unknown conv (auth ok) → 404", r9.status === 404, `status ${r9.status}`);
    }

    // ── 13. write switch (D-6): off → 403 writes_disabled; on → proceeds ───
    {
      const body = { conv: "1234567", promptId: "frm_1", index: 0, option: 1, requestId: "rid-13" };
      const r = await postAnswer(server.port, body);
      check("13.1: switch OFF → 403 writes_disabled", r.status === 403 && r.json?.code === "writes_disabled", `status ${r.status}: ${r.text}`);

      const r2 = await postAnswer(writeServer.port, body);
      check("13.2: switch ON → proceeds past the switch (reaches 409 stale)", r2.status === 409 && r2.json?.code === "stale", `status ${r2.status}: ${r2.text}`);

      const g = await fetch(apiWrite({ conv: "1234567", initData: validInitData(ALICE) }));
      const snap = JSON.parse(await g.text());
      check("13.3: snapshot canWrite mirrors the switch (ON → true)", snap.canWrite === true, JSON.stringify(snap.canWrite));
      const g2 = await fetch(api({ conv: "1234567", initData: validInitData(ALICE) }));
      check("13.4: …and false on the switch-off server", JSON.parse(await g2.text()).canWrite === false);
    }

    // ── 14. request-id cache (B6): one apply per id per 10-minute window ───
    {
      fakePending = { promptId: "frm_1", kind: "form", index: 0 };
      fakeResult = "answered";
      fakeAnswers = [];
      const body = (rid: string, over: Record<string, unknown> = {}) =>
        ({ conv: "1234567", promptId: "frm_1", index: 0, option: 1, requestId: rid, ...over });

      const r1 = await postAnswer(writeServer.port, body("rid-100"));
      check("14.1: first request applies (200 { ok, result }, bridge called once)",
        r1.status === 200 && r1.json?.ok === true && r1.json?.result === "answered" && fakeAnswers.length === 1,
        `status ${r1.status}: ${r1.text} calls=${fakeAnswers.length}`);
      check("14.1: bridge got the resolved conv, prompt id, index and choice",
        fakeAnswers[0]?.conv === "1234567" && fakeAnswers[0]?.promptId === "frm_1" &&
        fakeAnswers[0]?.index === 0 && fakeAnswers[0]?.choice?.option === 1,
        JSON.stringify(fakeAnswers[0]));

      const r2 = await postAnswer(writeServer.port, body("rid-100"));
      check("14.2: same requestId again → the FIRST result, NOT applied again",
        r2.status === 200 && r2.json?.ok === true && r2.json?.result === "answered" && fakeAnswers.length === 1,
        `status ${r2.status}: ${r2.text} calls=${fakeAnswers.length}`);

      const r3 = await postAnswer(writeServer.port, body("rid-100", { option: 2 }));
      check("14.3: same requestId with a DIFFERENT body → still the first result",
        r3.status === 200 && r3.json?.result === "answered" && fakeAnswers.length === 1,
        `status ${r3.status}: ${r3.text} calls=${fakeAnswers.length}`);

      const r4 = await postAnswer(writeServer.port, body("rid-200"));
      check("14.4: a NEW requestId applies normally", r4.status === 200 && fakeAnswers.length === 2, `calls=${fakeAnswers.length}`);

      // 14.5 max 500 entries: fill the cache (rid-300…rid-799) — the oldest
      // entries (rid-100, rid-200) must be evicted.
      let fillFailed = false;
      for (let i = 300; i <= 799 && !fillFailed; i++) {
        const r = await postAnswer(writeServer.port, body(`rid-${i}`));
        if (r.status !== 200) {
          check(`14.5: fill request rid-${i} → 200`, false, `status ${r.status}: ${r.text}`);
          fillFailed = true;
        }
      }
      const before = fakeAnswers.length;
      const rOld = await postAnswer(writeServer.port, body("rid-100"));
      check("14.5: evicted (oldest) requestId applies again once full",
        rOld.status === 200 && fakeAnswers.length === before + 1,
        `status ${rOld.status} calls before=${before} after=${fakeAnswers.length}`);
      const rNew = await postAnswer(writeServer.port, body("rid-799"));
      check("14.5: a recent requestId is still cached (no re-apply)",
        rNew.status === 200 && rNew.json?.result === "answered" && fakeAnswers.length === before + 1,
        `status ${rNew.status} calls=${fakeAnswers.length}`);
    }

    // ── 15. stale check (B4): the prompt must be pending AND index current ──
    {
      let n = 0;
      const fresh = (over: Record<string, unknown> = {}) =>
        ({ conv: "1234567", promptId: "frm_1", index: 0, option: 1, requestId: `rid-15-${++n}`, ...over });
      const before = fakeAnswers.length;

      fakePending = null;
      const r1 = await postAnswer(writeServer.port, fresh());
      check("15.1: nothing pending → 409 { code: stale }, nothing applied",
        r1.status === 409 && r1.json?.code === "stale" && fakeAnswers.length === before,
        `status ${r1.status}: ${r1.text}`);

      fakePending = { promptId: "frm_1", kind: "form", index: 0 };
      const r2 = await postAnswer(writeServer.port, fresh({ promptId: "frm_2" }));
      check("15.2: prompt id is not the pending one → 409 stale", r2.status === 409 && r2.json?.code === "stale", `status ${r2.status}`);

      const r3 = await postAnswer(writeServer.port, fresh({ index: 1 }));
      check("15.3: index ≠ the form's current field index → 409 stale", r3.status === 409 && r3.json?.code === "stale", `status ${r3.status}`);

      const r4 = await postAnswer(writeServer.port, fresh({ index: undefined }));
      check("15.4: a form answer without an index cannot match → 409 stale", r4.status === 409 && r4.json?.code === "stale", `status ${r4.status}`);

      fakePending = { promptId: "perm_9", kind: "permission" };
      const r5 = await postAnswer(writeServer.port, fresh({ promptId: "perm_9", index: undefined, option: undefined, decision: "once" }));
      check("15.5: a permission decision applies (200) — no field index required",
        r5.status === 200 && r5.json?.ok === true, `status ${r5.status}: ${r5.text}`);
      const last = fakeAnswers[fakeAnswers.length - 1];
      check("15.5: bridge got the permission decision", last?.promptId === "perm_9" && last?.choice?.decision === "once", JSON.stringify(last));

      // 15.6 a rejected (stale) request must NOT cache its requestId: once the
      // prompt is back, the same id applies for real.
      fakePending = null;
      const staleRid = "rid-15-stale";
      const r6 = await postAnswer(writeServer.port, { conv: "1234567", promptId: "frm_1", index: 0, option: 1, requestId: staleRid });
      check("15.6: rejected (stale) request …", r6.status === 409 && r6.json?.code === "stale", `status ${r6.status}`);
      fakePending = { promptId: "frm_1", kind: "form", index: 0 };
      const r7 = await postAnswer(writeServer.port, { conv: "1234567", promptId: "frm_1", index: 0, option: 1, requestId: staleRid });
      check("15.6: …does not poison the requestId — the retry applies", r7.status === 200 && r7.json?.ok === true, `status ${r7.status}: ${r7.text}`);
    }

    // ── 16. happy path + audit (B5/B7) ─────────────────────────────────────
    {
      const auditBefore = auditLines().length;
      fakePending = { promptId: "frm_7", kind: "form", index: 0 };
      fakeResult = "next_field";
      const callsBefore = fakeAnswers.length;

      const r1 = await postAnswer(writeServer.port, { conv: "1234567", promptId: "frm_7", index: 0, option: 0, requestId: "rid-16-1" });
      check("16.1: form option → 200 { ok: true, result } with the bridge's result",
        r1.status === 200 && r1.json?.ok === true && r1.json?.result === "next_field",
        `status ${r1.status}: ${r1.text}`);
      check("16.1: applied through the bridge exactly once", fakeAnswers.length === callsBefore + 1);

      const la = auditLines().slice(auditBefore).find((l) => l.action === "office_answer");
      check("16.2: an office_answer audit line was written", !!la, JSON.stringify(auditLines().slice(auditBefore)));
      check("16.2: audit carries user id, conv, prompt id, kind and option",
        la?.userId === ALICE && la?.chatId === "1234567" &&
        la?.meta?.promptId === "frm_7" && la?.meta?.kind === "form" && la?.meta?.option === 0,
        JSON.stringify(la));

      fakeResult = "answered";
      const canary = "SECRET-FREE-TEXT-CANARY-12345";
      const r2 = await postAnswer(writeServer.port, { conv: "1234567", promptId: "frm_7", index: 0, text: canary, requestId: "rid-16-2" });
      check("16.3: a custom (free-text) answer → 200 { ok: true }", r2.status === 200 && r2.json?.ok === true, `status ${r2.status}: ${r2.text}`);
      check("16.3: the free-text answer is NEVER in the audit log (B7)", !readFileSync(auditFile, "utf8").includes(canary));
      const lt = auditLines().slice(auditBefore).filter((l) => l.action === "office_answer").at(-1);
      check("16.3: …and its audit line has no text field at all", !!lt && !("text" in lt) && !lt?.meta?.text, JSON.stringify(lt));

      fakePending = { promptId: "perm_8", kind: "permission" };
      const r3 = await postAnswer(writeServer.port, { conv: "1234567", promptId: "perm_8", decision: "reject", requestId: "rid-16-3" });
      check("16.4: a permission reject → 200 { ok: true }", r3.status === 200 && r3.json?.ok === true, `status ${r3.status}: ${r3.text}`);
      const lp = auditLines().slice(auditBefore).filter((l) => l.action === "office_answer").at(-1);
      check("16.4: audit carries the decision (kind permission, no option)",
        lp?.meta?.decision === "reject" && lp?.meta?.kind === "permission" && !("option" in (lp?.meta ?? {})),
        JSON.stringify(lp));
    }

    // ── 17. POST /api/office/task: body gate + text bounds (code points) ──
    {
      fakeTaskResult = { result: "sent" };
      let n = 0;
      const good = (over: Record<string, unknown> = {}) =>
        ({ conv: "1234567", text: "hi", requestId: `rid-t17-${++n}`, ...over });

      const r1 = await postTask(writeServer.port, JSON.stringify(good({ text: "x".repeat(9_000) })));
      check("17.1: body over the 8 KB cap → 413", r1.status === 413, `status ${r1.status}: ${r1.text.slice(0, 120)}`);
      check("17.1: 413 carries a machine code", r1.json?.code === "body_too_large", r1.text);

      const r2 = await postTask(writeServer.port, "this is not json");
      check("17.2: non-JSON body → 400 bad_request", r2.status === 400 && r2.json?.code === "bad_request", `status ${r2.status}: ${r2.text}`);

      const r3 = await postTask(writeServer.port, good(), { contentType: "text/plain" });
      check("17.3: non-JSON content-type (D-3) → 400 bad_request", r3.status === 400 && r3.json?.code === "bad_request", `status ${r3.status}: ${r3.text}`);

      const r4a = await postTask(writeServer.port, { conv: "1234567", requestId: `rid-t17-${++n}` });
      check("17.4: missing text → 400", r4a.status === 400 && r4a.json?.code === "bad_request", `status ${r4a.status}: ${r4a.text}`);
      const r4b = await postTask(writeServer.port, { conv: "1234567", text: "hi" });
      check("17.4: missing requestId → 400", r4b.status === 400 && r4b.json?.code === "bad_request", `status ${r4b.status}: ${r4b.text}`);
      const r4c = await postTask(writeServer.port, { text: "hi", requestId: `rid-t17-${++n}` });
      check("17.4: missing conv → 400", r4c.status === 400 && r4c.json?.code === "bad_request", `status ${r4c.status}: ${r4c.text}`);
      const r4d = await postTask(writeServer.port, good({ text: 12345 }));
      check("17.4: non-string text → 400", r4d.status === 400 && r4d.json?.code === "bad_request", `status ${r4d.status}: ${r4d.text}`);

      const r5 = await postTask(writeServer.port, good({ text: "" }));
      check("17.5: empty text (0 code points) → 400", r5.status === 400 && r5.json?.code === "bad_request", `status ${r5.status}: ${r5.text}`);

      const r6 = await postTask(writeServer.port, good({ text: "x" }));
      check("17.6: 1 code point → 200 { ok, result }", r6.status === 200 && r6.json?.ok === true && r6.json?.result === "sent", `status ${r6.status}: ${r6.text}`);

      const r7 = await postTask(writeServer.port, good({ text: "x".repeat(2_000) }));
      check("17.7: 2000 code points → 200", r7.status === 200 && r7.json?.ok === true, `status ${r7.status}: ${r7.text.slice(0, 120)}`);

      const r8 = await postTask(writeServer.port, good({ text: "x".repeat(2_001) }));
      check("17.8: 2001 code points → 400", r8.status === 400 && r8.json?.code === "bad_request", `status ${r8.status}: ${r8.text}`);

      // C2: the bound counts CODE POINTS, not UTF-16 units — this text is
      // 2000 code points but 3999 UTF-16 units (1999 emoji, each one code
      // point / two UTF-16 units, plus one ASCII). A UTF-16 check would 400 it.
      const uni = "😀".repeat(1_999) + "x";
      const r9 = await postTask(writeServer.port, good({ text: uni }));
      check("17.9: 2000 code points (3999 UTF-16 units) → 200", r9.status === 200 && r9.json?.ok === true, `status ${r9.status}: ${r9.text.slice(0, 120)}`);
      const lt = auditLines().filter((l) => l.action === "office_task").at(-1);
      check("17.9: …and the audit line counts code points (length 2000, not 3999)", lt?.meta?.length === 2000, JSON.stringify(lt));
    }

    // ── 18. manager-only (C3): a worker conv never accepts a task ──────────
    {
      fakeTaskResult = { result: "sent" };
      let n = 0;
      const task = (conv: string) => ({ conv, text: "do it", requestId: `rid-t18-${++n}` });

      const r1 = await postTask(writeServer.port, task("6666666:301"));
      check("18.1: a TOPIC worker conv (owner-verified) → 403 not_manager_conv",
        r1.status === 403 && r1.json?.code === "not_manager_conv", `status ${r1.status}: ${r1.text}`);
      const d1 = auditLines().filter((l) => l.action === "office_denied" && l.meta?.reason === "not_manager_conv").at(-1);
      check("18.1: …audited office_denied (verified user + the resolved conv, no text)",
        d1?.userId === ALICE && d1?.chatId === "6666666:301", JSON.stringify(d1));

      const r2 = await postTask(writeServer.port, task("8888888"));
      check("18.2: a BACKGROUND (topic-less) worker conv (owner-verified) → 403 not_manager_conv",
        r2.status === 403 && r2.json?.code === "not_manager_conv", `status ${r2.status}: ${r2.text}`);

      const r3 = await postTask(writeServer.port, task("1234567"));
      check("18.3: a manager conv (no worker record) → accepted (200)",
        r3.status === 200 && r3.json?.ok === true, `status ${r3.status}: ${r3.text}`);

      const r4 = await postTask(writeServer.port, task("1234567:101"));
      check("18.4: a worker topic the user does NOT own → 403 forbidden (the access chain, before C3)",
        r4.status === 403 && r4.json?.error === "forbidden", `status ${r4.status}: ${r4.text}`);
    }

    // ── 19. task auth + the D-6 switch (exactly as for reads) ──────────────
    {
      const good = { conv: "1234567", text: "hi", requestId: "rid-t-19" };

      const tampered = validInitData(ALICE).replace(`auth_date=${Math.floor(NOW / 1000)}`, `auth_date=${Math.floor(NOW / 1000) + 1}`);
      const r1 = await postTask(writeServer.port, good, { initData: tampered });
      check("19.1: tampered initData → 401", r1.status === 401, `status ${r1.status}: ${r1.text}`);

      const r2 = await postTask(writeServer.port, good, { initData: validInitData(ALICE, 7_200) });
      check("19.2: expired auth_date → 401 expired", r2.status === 401 && r2.json?.error === "expired", `status ${r2.status}: ${r2.text}`);

      const r3 = await postTask(writeServer.port, good, { initData: validInitData(BOB) });
      check("19.3: signed user NOT in the allow-list → 401 (exactly as reads)", r3.status === 401 && r3.json?.error === "user_not_allowed", `status ${r3.status}: ${r3.text}`);

      const r4 = await postTask(writeServer.port, { ...good, conv: "7654321" });
      check("19.4: conv owned by another user → 403 forbidden (as reads)", r4.status === 403 && r4.json?.error === "forbidden", `status ${r4.status}: ${r4.text}`);

      const r5 = await postTask(writeServer.port, { ...good, conv: "does-not-exist" });
      check("19.5: unknown conv (auth ok) → 404", r5.status === 404 && r5.json?.error === "unknown conv", `status ${r5.status}: ${r5.text}`);

      const r6 = await postTask(server.port, good);
      check("19.6: switch OFF → 403 writes_disabled (same as the answer route)", r6.status === 403 && r6.json?.code === "writes_disabled", `status ${r6.status}: ${r6.text}`);
      const d6 = auditLines().filter((l) => l.action === "office_denied" && l.meta?.reason === "writes_disabled").at(-1);
      check("19.6: …audited office_denied writes_disabled (user + conv)", d6?.userId === ALICE && d6?.chatId === "1234567", JSON.stringify(d6));
    }

    // ── 20. rate limit (C6): 5 acceptances per user per 10 minutes ─────────
    {
      const bobTask = (rid: string) => ({ conv: "7654321", text: "bob task", requestId: rid });
      let ok = 0;
      for (let i = 1; i <= 5; i++) {
        const r = await postTask(rateServer.port, bobTask(`rid-t20-bob-${i}`), { initData: validInitData(BOB) });
        if (r.status === 200 && r.json?.ok === true) ok++;
      }
      check("20.1: the first 5 tasks are accepted (200)", ok === 5, `ok=${ok}/5`);

      const r6 = await postTask(rateServer.port, bobTask("rid-t20-bob-6"), { initData: validInitData(BOB) });
      check("20.2: the 6th within the window → 429 { code: rate_limited }", r6.status === 429 && r6.json?.code === "rate_limited", `status ${r6.status}: ${r6.text}`);
      check("20.2: retryAfterSec is plausible (1..600 — until the oldest slot frees)",
        typeof r6.json?.retryAfterSec === "number" && r6.json.retryAfterSec >= 1 && r6.json.retryAfterSec <= 600,
        JSON.stringify(r6.json));

      const before = fakeTasks.length;
      const r7 = await postTask(rateServer.port, bobTask("rid-t20-bob-1"), { initData: validInitData(BOB) });
      check("20.3: a REPEATED id over the limit → 429 too (the limiter runs BEFORE the replay cache)",
        r7.status === 429 && r7.json?.code === "rate_limited", `status ${r7.status}: ${r7.text}`);
      check("20.3: …and the bridge is not called again", fakeTasks.length === before, `calls ${before} → ${fakeTasks.length}`);

      const aliceTask = (rid: string) => ({ conv: "1234567", text: "alice task", requestId: rid });
      const r8 = await postTask(rateServer.port, { conv: "1234567", text: "x".repeat(2_001), requestId: "rid-t20-a-400" });
      check("20.4: a 400 (oversized text) …", r8.status === 400 && r8.json?.code === "bad_request", `status ${r8.status}: ${r8.text}`);
      let aOk = 0;
      for (let i = 1; i <= 5; i++) {
        const r = await postTask(rateServer.port, aliceTask(`rid-t20-a-${i}`));
        if (r.status === 200 && r.json?.ok === true) aOk++;
      }
      check("20.4: …consumes no slot — ALICE's 5 tasks all still get through", aOk === 5, `ok=${aOk}/5`);

      const r9 = await postTask(rateServer.port, bobTask("rid-t20-bob-7"), { initData: validInitData(BOB) });
      check("20.5: per-user windows — ALICE's 5 acceptances do not open BOB's (still 429)", r9.status === 429 && r9.json?.code === "rate_limited", `status ${r9.status}: ${r9.text}`);
    }

    // ── 21. request-id replay (C7) — the shared 10-minute cache ────────────
    {
      fakeTaskResult = { result: "sent" };
      const before = fakeTasks.length;

      const r1 = await postTask(taskServer.port, { conv: "1234567", text: "replay me", requestId: "rid-t21-1" });
      check("21.1: first request applies (200, bridge called once)",
        r1.status === 200 && r1.json?.ok === true && r1.json?.result === "sent" && fakeTasks.length === before + 1,
        `status ${r1.status}: ${r1.text} calls=${fakeTasks.length - before}`);

      const r2 = await postTask(taskServer.port, { conv: "1234567", text: "replay me", requestId: "rid-t21-1" });
      check("21.2: same requestId again → the FIRST result, NOT applied again",
        r2.status === 200 && r2.json?.ok === true && r2.json?.result === "sent" && fakeTasks.length === before + 1,
        `status ${r2.status}: ${r2.text} calls=${fakeTasks.length - before}`);

      const r3 = await postTask(taskServer.port, { conv: "1234567", text: "DIFFERENT text", requestId: "rid-t21-1" });
      check("21.3: same requestId with a DIFFERENT body → still the first result",
        r3.status === 200 && r3.json?.result === "sent" && fakeTasks.length === before + 1,
        `status ${r3.status}: ${r3.text} calls=${fakeTasks.length - before}`);

      const r4 = await postTask(taskServer.port, { conv: "1234567", text: "another", requestId: "rid-t21-2" });
      check("21.4: a NEW requestId applies normally", r4.status === 200 && fakeTasks.length === before + 2, `calls=${fakeTasks.length - before}`);

      // C7 reuses the SHARED request-id cache: an id the ANSWER route used
      // returns the answer's first result on the task route (requestIds are
      // random per request, so reuse is the designed behavior — pinned here).
      fakePending = { promptId: "frm_21", kind: "form", index: 0 };
      fakeResult = "answered";
      const ansBefore = fakeAnswers.length;
      const ra = await postAnswer(taskServer.port, { conv: "1234567", promptId: "frm_21", index: 0, option: 1, requestId: "rid-t21-x" });
      check("21.5: an answer applies under requestId rid-t21-x", ra.status === 200 && ra.json?.result === "answered" && fakeAnswers.length === ansBefore + 1, `status ${ra.status}: ${ra.text}`);
      const beforeX = fakeTasks.length;
      const rx = await postTask(taskServer.port, { conv: "1234567", text: "cross-route", requestId: "rid-t21-x" });
      check("21.5: the SAME id on the task route → the answer's first result (shared cache)",
        rx.status === 200 && rx.json?.ok === true && rx.json?.result === "answered" && fakeTasks.length === beforeX,
        `status ${rx.status}: ${rx.text} calls=${fakeTasks.length - beforeX}`);
    }

    // ── 22. a throwing bridge (500, no slot) + happy paths + audit (C2/C8) ─
    {
      // The stub index.ts wires (task C2 replaces it) throws — the endpoint
      // must answer 500 { code: internal_error } via the existing handler,
      // write no office_task audit line, and consume NO rate-limit slot
      // (C6: only accepted requests count).
      fakeTaskThrow = new Error("office task bridge not implemented yet (task C2)");
      const auditBefore500 = auditLines().length;
      let fifty = 0;
      for (let i = 1; i <= 5; i++) {
        const r = await postTask(writeServer.port, { conv: "1234567", text: "boom", requestId: `rid-t22-500-${i}` });
        if (r.status === 500 && r.json?.code === "internal_error") fifty++;
      }
      check("22.0: a throwing bridge → 500 { code: internal_error } (via the existing handler)", fifty === 5, `n=${fifty}/5`);
      check("22.0: …and no office_task audit line for a failed task", auditLines().length === auditBefore500, `+${auditLines().length - auditBefore500}`);
      fakeTaskThrow = null;
      const r0 = await postTask(writeServer.port, { conv: "1234567", text: "works now", requestId: "rid-t22-500-6" });
      check("22.0: five failed tasks consumed no slots — the next one is accepted", r0.status === 200 && r0.json?.ok === true, `status ${r0.status}: ${r0.text}`);

      const auditBefore = auditLines().length;
      fakeTaskResult = { result: "sent" };
      const r1 = await postTask(taskServer.port, { conv: "1234567", text: "build the cart", requestId: "rid-t22-1" });
      check('22.1: bridge "sent" → 200 { ok, result: "sent" }',
        r1.status === 200 && r1.json?.ok === true && r1.json?.result === "sent" && !("position" in (r1.json ?? {})),
        `status ${r1.status}: ${r1.text}`);
      const lastCall = fakeTasks.at(-1);
      check("22.1: the bridge got the RESOLVED conv and the raw text", lastCall?.conv === "1234567" && lastCall?.text === "build the cart", JSON.stringify(lastCall));

      const la = auditLines().slice(auditBefore).find((l) => l.action === "office_task");
      check("22.2: an office_task audit line was written", !!la, JSON.stringify(auditLines().slice(auditBefore)));
      check("22.2: audit carries userId, conv, the text LENGTH and the outcome (sent)",
        la?.userId === ALICE && la?.chatId === "1234567" && la?.outcome === "sent" &&
        la?.meta?.length === Array.from("build the cart").length && !("position" in (la?.meta ?? {})),
        JSON.stringify(la));

      fakeTaskResult = { result: "queued", position: 2 };
      const r2 = await postTask(taskServer.port, { conv: "1234567", text: "queue this one", requestId: "rid-t22-2" });
      check('22.3: bridge "queued" position 2 → 200 with the queue position',
        r2.status === 200 && r2.json?.ok === true && r2.json?.result === "queued" && r2.json?.position === 2,
        `status ${r2.status}: ${r2.text}`);
      const lq = auditLines().slice(auditBefore).filter((l) => l.action === "office_task").at(-1);
      check("22.3: audit carries the outcome (queued) and the position",
        lq?.outcome === "queued" && lq?.meta?.position === 2 && lq?.meta?.length === Array.from("queue this one").length,
        JSON.stringify(lq));

      const canary = "SECRET-TASK-CANARY-98765";
      const r3 = await postTask(taskServer.port, { conv: "1234567", text: canary, requestId: "rid-t22-3" });
      check("22.4: a task with a canary text → 200 { ok }", r3.status === 200 && r3.json?.ok === true, `status ${r3.status}: ${r3.text}`);
      check("22.4: the task text is NEVER in the audit log (C8)", !readFileSync(auditFile, "utf8").includes(canary));
      const lt = auditLines().slice(auditBefore).filter((l) => l.action === "office_task").at(-1);
      check("22.4: …and its audit line has no text field at all", !!lt && !("text" in lt) && !lt?.meta?.text, JSON.stringify(lt));
    }
  } finally {
    server.close();
    writeServer.close();
    taskServer.close();
    rateServer.close();
    rmSync(auditDir, { recursive: true, force: true });
  }

  console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("test harness crashed:", e);
  process.exit(1);
});
