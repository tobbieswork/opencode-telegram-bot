/**
 * The office HTTP server (spec: docs/sdd/office-view.md — task O3;
 * docs/sdd/office-interactions.md — tasks B2–B7, D-1/D-2/D-3/D-6/D-7).
 *
 * Serves the pixel-art "control room" Mini App (R1–R8) over plain node:http —
 * the same style as src/mcp-bridge.ts: no framework, no new dependency.
 *
 *   GET /                         → src/office/web/index.html (or a stub until
 *                                   task O5 lands that file)
 *   GET /<file under web/>        → static Mini App files (app.js, sprites.js,
 *                                   fonts, …) — path-traversal safe
 *   GET /api/office?conv=…&initData=… → the snapshot (R8.1)
 *   POST /api/office/answer       → answer a waiting prompt (B3–B7). THE
 *                                   ONLY write route (D-1: every other route
 *                                   stays GET-only — D-1 amends R2.5).
 *
 * Security (R2, 5.5):
 *  - binds 127.0.0.1 ONLY (R2.4); public reach is the tunnel's job (5.3).
 *  - initData is verified against the bot token, max age 1 h (R2.2); the
 *    verified user id must be in the allow-list.
 *  - Ownership: the snapshot is built only for a conv the verified user drives
 *    (`createdBy`), or when state holds exactly one chat conv (the
 *    single-user case).
 *  - Every failed check → 401/403 + an `office_denied` audit line carrying the
 *    REASON ONLY — never the initData (R2.3). Unknown conv (auth ok) → 404.
 *  - Writes (D-2): initData arrives in the X-Telegram-Init-Data HEADER, not
 *    the URL, so it never lands in proxy logs. The body is JSON only, at most
 *    8 KB (D-3). The write switch (D-6: OPENCODE_TG_OFFICE_WRITE, default
 *    OFF) gates the route — off → 403 `writes_disabled` — and the snapshot's
 *    `canWrite` mirrors it so the app can hide the write UI.
 *  - Replay protection (D-7/B6): the accepted request's `requestId` is cached
 *    for 10 minutes (max 500 entries); a repeated id returns the first
 *    result and does nothing else.
 *  - `Cache-Control: no-store` + `X-Content-Type-Options: nosniff` on ALL
 *    responses; a strict CSP on HTML (no inline scripts, ever).
 *
 * Methods: GET is the only supported method EXCEPT POST
 * /api/office/answer (D-1). Everything else non-GET (HEAD included) answers
 * 405 — the Mini App polls with GET only.
 *
 * Data (R8.1): `getOfficeState` is INJECTED — the server never imports the
 * live bot state at module load, which is what makes it testable with fake
 * state. It is called per request (never cached), so a poll always sees the
 * current state; the caller fills `running` (turn-start ms per manager conv in
 * flight) from the orchestrator's manager-busy bookkeeping.
 *
 * Answers (B5): the write endpoint applies the answer through the injected
 * `writeBridge` — the SAME code path a Telegram card tap uses (no logic
 * copied). index.ts wires a STUB (no pending prompt → 409 stale always) until
 * task B3 lands the real `bot.officeAnswer`; tests inject a FAKE bot.
 *
 * ETag (R8.2): the ETag is a quoted sha256 over the snapshot's CONTENTS with
 * `now` zeroed — `now` is the caller's clock and would change every poll,
 * defeating the 304. Unchanged state → same ETag → `If-None-Match` → 304.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { audit } from "../audit.js";
import type { ConvKey } from "../conv.js";
import { log } from "../logger.js";
import { isAllowedUser, verifyInitData } from "./auth.js";
import { buildSnapshot, type OfficeState } from "./snapshot.js";

/** R2.2: initData older than 1 hour is rejected. */
const MAX_AGE_SEC = 3600;
/** D-3: the write route's JSON body is capped at 8 KB. */
const ANSWER_MAX_BODY_BYTES = 8 * 1024;
/** B6/D-7: a repeated requestId within this window returns the first result
 *  and does nothing else. */
const REQUEST_ID_TTL_MS = 10 * 60_000;
/** B6: the request-id cache holds at most this many entries (oldest evicted). */
const REQUEST_ID_MAX_ENTRIES = 500;
/** 5.5: strict CSP for HTML — self scripts, the Telegram script origin, no inline scripts, ever. */
const CSP =
  "default-src 'self'; script-src 'self' https://telegram.org; connect-src 'self'; img-src 'self' data:; " +
  "style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'none'";
/** 5.5: the snapshot must not be cached anywhere on the path. On ALL responses. */
const NO_STORE = { "cache-control": "no-store", "x-content-type-options": "nosniff" } as const;
const JSON_CT = { "content-type": "application/json" } as const;

/** Where the Mini App files live: src/office/web/, next to this file. */
const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "web");

/** Served at GET / until task O5 lands a real index.html (no inline scripts). */
const STUB_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Office</title></head>
<body style="margin:0;background:#0b0e14;color:#c9d1d9;font-family:ui-monospace,monospace">
<main style="max-width:40rem;margin:15vh auto;padding:0 1rem">
<h1>Office</h1>
<p>The office web app is not built yet (spec task O5).</p>
</main>
</body>
</html>`;

// ── The bot write bridge (B5) ────────────────────────────────────────────────

/**
 * The prompt the bot currently waits on in `conv` — B4's freshness check
 * compares the incoming answer against this. The live state is the bot's
 * in-memory maps (`questionForms` / permission map); task B3 fills this from
 * the real maps, index.ts wires a stub that reports null (→ 409 stale until
 * B3 lands), and the tests inject a fake.
 */
export interface OfficePromptState {
  /** The pending prompt's id (a form id or a permission request id). */
  promptId: string;
  kind: "form" | "permission";
  /** Forms only: the form's CURRENT field index (a form walks one field at a
   *  time); permissions have none. */
  index?: number;
}

/** What the app chose to send (exactly one of the three, spec B3). */
export interface OfficeAnswerChoice {
  /** Form: the tapped option's index (`options[i].i` in the snapshot). */
  option?: number;
  /** Form: a free-text ("custom") answer. NEVER written to the audit log (B7). */
  text?: string;
  /** Permission: "once" | "reject" — "always" is never offered in the room (D3). */
  decision?: "once" | "reject";
}

/**
 * The narrow bot bridge the write endpoint applies answers through (spec
 * 5.1/5.4: the SAME code path a Telegram card tap uses — `advanceOrSubmit`
 * for forms, the `perm:` handler for permissions; no logic is copied).
 */
export interface OfficeWriteBridge {
  /** The conv's pending prompt right now, or null when nothing is pending. */
  promptState(conv: ConvKey): OfficePromptState | null;
  /**
   * Apply the answer for the pending prompt. `result` is the short outcome
   * string the app shows ("answered" | "next_field" | "submitted";
   * permissions report "answered").
   */
  answer(
    conv: ConvKey,
    promptId: string,
    index: number,
    choice: OfficeAnswerChoice,
  ): Promise<{ result: string }>;
}

export interface OfficeServerOptions {
  /** Port to bind on 127.0.0.1 (R2.4). 0 = pick a free one. */
  port: number;
  /** The bot token the initData is signed with (R2.2, legacy HMAC path). */
  botToken: string;
  /** The bot's numeric id (R2.2, Ed25519 signature path, Bot API ≥ 7.2). */
  botId: number;
  /** Telegram user ids allowed in (R2.2). Empty = nobody gets in (fail closed). */
  allowedUserIds: readonly number[];
  /**
   * The live in-memory state for one conv (R8.1: no network call to OpenCode).
   * Called per request — never cached — so a poll always sees current state.
   * The caller fills `running` from the manager-busy bookkeeping.
   */
  getOfficeState: (conv: ConvKey) => OfficeState;
  /**
   * D-6: the write switch (OPENCODE_TG_OFFICE_WRITE). Default OFF — when off,
   * POST /api/office/answer answers 403 `writes_disabled` and the snapshot's
   * `canWrite` is false (the app hides all write UI).
   */
  writeEnabled?: boolean;
  /**
   * B5: the bridge answers are applied through. index.ts wires a stub until
   * task B3 lands the real `bot.officeAnswer`; tests inject a fake.
   */
  writeBridge: OfficeWriteBridge;
}

/** Per-server internals: the options plus the request-id cache (B6), which
 *  is per-server so every server (and every test) starts with a clean one. */
interface ServerInternals extends OfficeServerOptions {
  requestIdCache: Map<string, RequestIdEntry>;
}

export interface OfficeServer {
  /** The port the server is bound to (the picked one when port was 0). */
  port: number;
  /** Close the listener (called on shutdown). */
  close(): void;
}

/**
 * Start the office server bound to 127.0.0.1 (R2.4). Resolves once the port
 * is listening; rejects on bind failure (e.g. EADDRINUSE).
 */
export async function startOfficeServer(opts: OfficeServerOptions): Promise<OfficeServer> {
  const internals: ServerInternals = { ...opts, requestIdCache: new Map() };
  const server = createServer((req, res) => void handle(req, res, internals));
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(opts.port, "127.0.0.1", () => ok());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : opts.port;
  log(`office: http://127.0.0.1:${port} (initData-verified, writes ${opts.writeEnabled ? "on" : "off"})`);
  return { port, close: () => server.close() };
}

// ── Request routing ──────────────────────────────────────────────────────────

async function handle(req: IncomingMessage, res: ServerResponse, opts: ServerInternals): Promise<void> {
  const url = new URL(req.url ?? "/", "http://internal");
  const send = (status: number, body: string | Buffer, headers: Record<string, string> = {}): void => {
    res.writeHead(status, { ...NO_STORE, ...headers }).end(body);
  };
  // D-1: the ONE write route. Everything else stays GET-only.
  if (req.method === "POST" && url.pathname === "/api/office/answer") {
    try {
      await apiAnswer(req, res, opts, send);
    } catch (e) {
      log(`office: answer request failed: ${e instanceof Error ? e.message : e}`);
      send(500, JSON.stringify({ code: "internal_error" }), JSON_CT);
    }
    return;
  }
  if (req.method !== "GET") {
    // R2.5 (as amended by D-1): read-only. Documented choice: EVERY other
    // non-GET method (HEAD included) gets 405 — the app polls with GET only.
    return send(405, "", { allow: "GET" });
  }
  try {
    if (url.pathname === "/api/office") await apiOffice(req, res, url, opts, send);
    else if (url.pathname === "/") sendIndex(send);
    else sendWebFile(send, url.pathname);
  } catch (e) {
    // A throw must never leak a stack into the room: one opaque 500.
    log(`office: request failed: ${e instanceof Error ? e.message : e}`);
    send(500, JSON.stringify({ error: "internal error" }), JSON_CT);
  }
}

// ── Shared access chain (reads AND writes) ───────────────────────────────────

/**
 * The access chain for BOTH the read route and the write route (spec B4: the
 * write checks "the allow-list and ownership exactly as for reads" — one
 * shared function, no duplicated logic):
 *
 *   conv + initData present? (400) → verifyInitData (R2.2, 401) → allow-list
 *   (R2.2, 401) → conv exists (404) → ownership (5.5, 403)
 *
 * Every failure writes `office_denied` with the REASON only — the initData
 * body is never written (R2.3) — and returns the exact status + body the
 * read path has always sent.
 */
type Access =
  | { ok: true; userId: number; convKey: ConvKey; state: OfficeState }
  | { ok: false; status: number; error: string };

function access(convParam: string | null, initData: string | null, opts: ServerInternals): Access {
  // A missing PARAM is a malformed request (400, nothing to audit — there is
  // no auth attempt); a PRESENT-but-bad initData goes through the chain below.
  if (!convParam || initData === null) {
    return { ok: false, status: 400, error: "conv and initData are required" };
  }
  const conv = convParam;
  // 1. Signature (R2.2). The reason is a fixed string from auth.ts — safe to
  //    audit. Never the initData itself (R2.3).
  const v = verifyInitData(initData, opts.botToken, Date.now(), MAX_AGE_SEC, opts.botId);
  if (!v.ok) {
    audit({ action: "office_denied", chatId: conv, meta: { reason: v.reason } });
    return { ok: false, status: 401, error: v.reason };
  }
  // 2. Allow-list gate (R2.2).
  if (!isAllowedUser(v.userId, opts.allowedUserIds)) {
    audit({ action: "office_denied", userId: v.userId, chatId: conv, meta: { reason: "user_not_allowed" } });
    return { ok: false, status: 401, error: "user_not_allowed" };
  }
  // 3. Ownership (5.5). Unknown conv (auth ok) → 404; known conv the user does
  //    not drive → 403.
  const state = opts.getOfficeState(conv);
  let convKey: ConvKey = conv;
  let cs = state.convs[conv];
  // Forum-topic fallback: /office sent from a topic carries "-100…:<N>", but
  // the chat's office lives on its root conversation. Same chat only.
  if (!cs) {
    const root = conv.split(":")[0];
    if (root !== conv && state.convs[root]) {
      convKey = root;
      cs = state.convs[root];
    }
  }
  // No start param: the app was opened from the bot's profile / menu / recent
  // apps, not from the /office button, and sends the sentinel "0". Serve the
  // verified user's OWN manager office (or the only one, single-user case).
  if (!cs && conv === "0") {
    const own = defaultOfficeConv(state, v.userId);
    if (own) {
      convKey = own;
      cs = state.convs[own];
    }
  }
  if (!cs) {
    audit({ action: "office_denied", userId: v.userId, chatId: conv.slice(0, 64), meta: { reason: "unknown_conv" } });
    return { ok: false, status: 404, error: "unknown conv" };
  }
  if (cs.createdBy !== v.userId && !singleManagerConv(state)) {
    audit({ action: "office_denied", userId: v.userId, chatId: conv, meta: { reason: "forbidden" } });
    return { ok: false, status: 403, error: "forbidden" };
  }
  return { ok: true, userId: v.userId, convKey, state };
}

// ── GET /api/office (R8.1) ───────────────────────────────────────────────────

/**
 * The snapshot route: shared access chain → snapshot → ETag (R8.2).
 */
async function apiOffice(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  opts: ServerInternals,
  send: (status: number, body: string | Buffer, headers?: Record<string, string>) => void,
): Promise<void> {
  const conv = url.searchParams.get("conv");
  const initData = url.searchParams.get("initData");
  const acc = access(conv, initData, opts);
  if (!acc.ok) return send(acc.status, JSON.stringify({ error: acc.error }), JSON_CT);
  // Snapshot (R8.1: in-memory only) with an ETag (R8.2). `canWrite` mirrors
  // the D-6 switch so the app can hide the write UI (spec 5.2).
  const body = JSON.stringify(buildSnapshot(acc.state, acc.convKey, Date.now(), { canWrite: opts.writeEnabled === true }));
  const etag = etagFor(body);
  if (req.headers["if-none-match"] === etag) return send(304, "", { etag });
  return send(200, body, { ...JSON_CT, etag });
}

// ── POST /api/office/answer (B2–B7) ──────────────────────────────────────────

/**
 * The write route (spec B3–B7, D-1/D-2/D-3/D-6/D-7). Order matters and is
 * pinned by the tests:
 *
 *   1. D-3: Content-Type application/json + a JSON body of at most 8 KB
 *      (400 / 413) — and a well-formed answer object.
 *   2. D-2: initData from the X-Telegram-Init-Data HEADER (never the URL),
 *      then the SHARED access chain (R2.2 allow-list + ownership, as reads).
 *   3. D-6: the write switch — off → 403 `writes_disabled`.
 *   4. B6: the request-id cache — a repeated requestId within 10 minutes
 *      returns the first result and does nothing else.
 *   5. B4: the stale check — the prompt id must still be pending AND
 *      `index` must equal the form's current field index → 409 `stale`.
 *   6. B5: apply through the bot bridge (the same path a Telegram card tap
 *      uses); B7: one `office_answer` audit line that NEVER carries the
 *      free-text answer.
 */
async function apiAnswer(
  req: IncomingMessage,
  res: ServerResponse,
  opts: ServerInternals,
  send: (status: number, body: string | Buffer, headers?: Record<string, string>) => void,
): Promise<void> {
  // 1. D-3: JSON only, content-type REQUIRED (blocks plain HTML form posts),
  //    body capped at 8 KB.
  const ct = (req.headers["content-type"] ?? "").toLowerCase();
  if (!ct.includes("application/json")) {
    return send(400, JSON.stringify({ code: "bad_request" }), JSON_CT);
  }
  const raw = await readCapped(req, ANSWER_MAX_BODY_BYTES);
  if (raw === null) return send(413, JSON.stringify({ code: "body_too_large" }), JSON_CT);
  const parsed = parseAnswerBody(safeJsonParse(raw));
  if (!parsed) return send(400, JSON.stringify({ code: "bad_request" }), JSON_CT);

  // 2. D-2: initData in the header (so it never ends up in proxy logs), then
  //    the shared chain — allow-list + ownership EXACTLY as for reads.
  const initData = req.headers["x-telegram-init-data"];
  const acc = access(parsed.conv, typeof initData === "string" ? initData : null, opts);
  if (!acc.ok) return send(acc.status, JSON.stringify({ error: acc.error }), JSON_CT);

  // 3. D-6: the write switch (default off).
  if (opts.writeEnabled !== true) {
    audit({ action: "office_denied", userId: acc.userId, chatId: acc.convKey, meta: { reason: "writes_disabled" } });
    return send(403, JSON.stringify({ code: "writes_disabled" }), JSON_CT);
  }

  // 4. B6: replay protection — a repeated requestId within 10 minutes returns
  //    the first result and does nothing else. Only ACCEPTED (200) results
  //    are cached: a 409 stale must not poison the id when the app refreshes
  //    and retries it.
  const now = Date.now();
  const cached = requestIdGet(opts.requestIdCache, parsed.requestId, now);
  if (cached) return send(cached.status, cached.body, JSON_CT);

  // 5. B4: the prompt must still be pending AND the index must still be the
  //    form's current field index — otherwise the app's view is stale.
  const ps = opts.writeBridge.promptState(acc.convKey);
  if (!ps || ps.promptId !== parsed.promptId || (ps.kind === "form" && ps.index !== parsed.index)) {
    return send(409, JSON.stringify({ code: "stale" }), JSON_CT);
  }

  // 6. B5: apply through the bot's own answer path (no logic copied here).
  const { result } = await opts.writeBridge.answer(acc.convKey, parsed.promptId, parsed.index ?? 0, parsed.choice);

  // B7: the audit line carries user id, conv, prompt id, kind, and the option
  // index or decision — NEVER the free-text answer (B7).
  audit({
    action: "office_answer",
    userId: acc.userId,
    chatId: acc.convKey,
    outcome: result,
    meta: {
      promptId: parsed.promptId,
      kind: ps.kind,
      ...(parsed.choice.option !== undefined ? { option: parsed.choice.option } : {}),
      ...(parsed.choice.decision ? { decision: parsed.choice.decision } : {}),
    },
  });

  const out = JSON.stringify({ ok: true, result });
  requestIdSet(opts.requestIdCache, parsed.requestId, { status: 200, body: out, expiresAt: now + REQUEST_ID_TTL_MS });
  return send(200, out, JSON_CT);
}

/** Read at most `maxBytes` from the request body; null when it is larger
 *  (D-3: 413 before the body is read to completion). */
function readCapped(req: IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  return new Promise((ok) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    req.on("data", (c: Buffer) => {
      if (settled) return;
      size += c.length;
      if (size > maxBytes) {
        settled = true;
        ok(null);
      } else {
        chunks.push(c);
      }
    });
    req.on("end", () => {
      if (!settled) {
        settled = true;
        ok(Buffer.concat(chunks));
      }
    });
    req.on("error", () => {
      if (!settled) {
        settled = true;
        ok(null);
      }
    });
  });
}

function safeJsonParse(raw: Buffer): unknown {
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    return undefined;
  }
}

/** The accepted answer body (spec B3): `{ conv, promptId, index?,
 *  option | text | decision, requestId }`. Exactly one of the three choices.
 *  `index` is the field index the answer was made for (forms); permissions
 *  send none. Anything else → undefined → 400. */
interface ParsedAnswer {
  conv: string;
  promptId: string;
  index?: number;
  choice: OfficeAnswerChoice;
  requestId: string;
}

function parseAnswerBody(body: unknown): ParsedAnswer | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const o = body as Record<string, unknown>;
  const conv = o.conv;
  const promptId = o.promptId;
  const requestId = o.requestId;
  if (typeof conv !== "string" || conv.length === 0 || conv.length > 128) return undefined;
  if (typeof promptId !== "string" || promptId.length === 0 || promptId.length > 128) return undefined;
  if (typeof requestId !== "string" || requestId.length === 0 || requestId.length > 128) return undefined;
  const choice: OfficeAnswerChoice = {};
  if (o.option !== undefined) {
    if (!Number.isInteger(o.option) || (o.option as number) < 0) return undefined;
    choice.option = o.option as number;
  }
  if (o.text !== undefined) {
    if (typeof o.text !== "string" || o.text.length === 0) return undefined;
    choice.text = o.text;
  }
  if (o.decision !== undefined) {
    // D3: "always" is never offered in the room — reject it at the door too.
    if (o.decision !== "once" && o.decision !== "reject") return undefined;
    choice.decision = o.decision;
  }
  const chosen =
    (choice.option !== undefined ? 1 : 0) + (choice.text !== undefined ? 1 : 0) + (choice.decision !== undefined ? 1 : 0);
  if (chosen !== 1) return undefined;
  let index: number | undefined;
  if (o.index !== undefined) {
    if (!Number.isInteger(o.index) || (o.index as number) < 0) return undefined;
    index = o.index as number;
  }
  return { conv, promptId, index, choice, requestId };
}

// ── Request-id cache (B6/D-7) ────────────────────────────────────────────────

interface RequestIdEntry {
  status: number;
  body: string;
  expiresAt: number;
}

function requestIdGet(cache: Map<string, RequestIdEntry>, id: string, now: number): RequestIdEntry | undefined {
  const e = cache.get(id);
  if (!e) return undefined;
  if (now >= e.expiresAt) {
    cache.delete(id);
    return undefined;
  }
  return e;
}

function requestIdSet(cache: Map<string, RequestIdEntry>, id: string, entry: RequestIdEntry): void {
  // Map keeps insertion order: evict the OLDEST entries first, up to the cap.
  while (cache.size >= REQUEST_ID_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  cache.set(id, entry);
}

// ── Conv resolution helpers (shared access chain) ────────────────────────────

/**
 * The office a verified user gets when the app asks for conv "0" (opened
 * without a start param — bot profile / menu / recent apps): their own
 * chat's ROOT conv (top-level key, no `:topic` suffix) matched by
 * `createdBy`, or the state's only chat when there is exactly one (the
 * single-user case where the allow-list alone is the access control).
 * Deliberately does NOT filter on `ChatState.manager`: that flag is a
 * session-creation marker, absent on long-lived root convs (live regression
 * 2026-12-08: the flag filter resolved nothing in production state).
 */
function defaultOfficeConv(state: OfficeState, userId: number): string | undefined {
  const roots = Object.entries(state.convs)
    .filter(([k]) => !k.includes(":"))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const mine = roots.find(([, s]) => s.createdBy === userId);
  if (mine) return mine[0];
  return roots.length === 1 ? roots[0][0] : undefined;
}

function singleManagerConv(state: OfficeState): boolean {
  let managers = 0;
  for (const s of Object.values(state.convs)) {
    if (s.manager) managers++;
    if (managers > 1) return false;
  }
  return managers === 1;
}

/**
 * R8.2: a STABLE hash of the snapshot contents — `now` is zeroed out of the
 * hash input (it is the caller's clock and would change every poll, defeating
 * the 304). The response body itself still carries the real `now`.
 */
function etagFor(body: string): string {
  let snap: { now?: unknown };
  try {
    snap = JSON.parse(body);
  } catch {
    return `"${createHash("sha256").update(body).digest("hex")}"`;
  }
  if (snap && typeof snap === "object") snap.now = 0;
  return `"${createHash("sha256").update(JSON.stringify(snap)).digest("hex")}"`;
}

// ── Static files ─────────────────────────────────────────────────────────────

/** GET / → the Mini App entry page (index.html), or the stub until O5 lands it. */
function sendIndex(send: (status: number, body: string | Buffer, headers?: Record<string, string>) => void): void {
  const file = resolve(WEB_ROOT, "index.html");
  const html = existsSync(file) ? readFileSync(file, "utf8") : STUB_HTML;
  send(200, html, { "content-type": "text/html; charset=utf-8", "content-security-policy": CSP });
}

/** GET /<anything> → the corresponding file under WEB_ROOT, traversal-safe. */
function sendWebFile(send: (status: number, body: string | Buffer, headers?: Record<string, string>) => void, pathname: string): void {
  const file = resolveUnderWeb(pathname);
  if (!file || !existsSync(file) || !statSync(file).isFile()) return send(404, "not found");
  const isHtml = file.endsWith(".html");
  send(200, readFileSync(file), {
    "content-type": isHtml ? "text/html; charset=utf-8" : contentType(file),
    ...(isHtml ? { "content-security-policy": CSP } : {}),
  });
}

/**
 * Map a URL pathname to a file under WEB_ROOT, refusing anything that resolves
 * outside it. The check is on the RESOLVED path, so literal "..", encoded
 * variants (%2e%2e), and redundant segments are all covered: any escape falls
 * outside WEB_ROOT + sep and returns undefined.
 */
function resolveUnderWeb(pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined; // malformed percent-encoding — not a file we serve
  }
  if (decoded.includes("\0")) return undefined;
  const resolved = resolve(WEB_ROOT, `.${decoded}`); // decoded starts with "/"
  return resolved === WEB_ROOT || resolved.startsWith(WEB_ROOT + sep) ? resolved : undefined;
}

function contentType(file: string): string {
  const ext = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
  switch (ext) {
    case "js":
    case "mjs":
      return "text/javascript; charset=utf-8";
    case "css":
      return "text/css; charset=utf-8";
    case "json":
      return "application/json; charset=utf-8";
    case "svg":
      return "image/svg+xml";
    case "png":
      return "image/png";
    case "woff2":
      return "font/woff2";
    case "woff":
      return "font/woff";
    case "ttf":
      return "font/ttf";
    case "map":
      return "application/json; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}
