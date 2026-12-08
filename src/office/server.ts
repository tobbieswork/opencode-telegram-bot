/**
 * The office HTTP server (spec: docs/sdd/office-view.md — task O3).
 *
 * Serves the pixel-art "control room" Mini App (R1–R8) over plain node:http —
 * the same style as src/mcp-bridge.ts: no framework, no new dependency.
 *
 *   GET /                         → src/office/web/index.html (or a stub until
 *                                   task O5 lands that file)
 *   GET /<file under web/>        → static Mini App files (app.js, sprites.js,
 *                                   fonts, …) — path-traversal safe
 *   GET /api/office?conv=…&initData=… → the snapshot (R8.1) — the ONLY data
 *                                   route; read-only, GET only (R2.5)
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
 *  - `Cache-Control: no-store` + `X-Content-Type-Options: nosniff` on ALL
 *    responses; a strict CSP on HTML (no inline scripts, ever).
 *
 * Methods: GET is the only supported method (R2.5). HEAD included, everything
 * else answers 405 — the Mini App only polls with GET, so HEAD support buys
 * nothing and a uniform 405 is the simplest honest answer.
 *
 * Data (R8.1): `getOfficeState` is INJECTED — the server never imports the
 * live bot state at module load, which is what makes it testable with fake
 * state. It is called per request (never cached), so a poll always sees the
 * current state; the caller fills `running` (turn-start ms per manager conv in
 * flight) from the orchestrator's manager-busy bookkeeping.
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
  const server = createServer((req, res) => void handle(req, res, opts));
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(opts.port, "127.0.0.1", () => ok());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : opts.port;
  log(`office: http://127.0.0.1:${port} (initData-verified, read-only)`);
  return { port, close: () => server.close() };
}

// ── Request routing ──────────────────────────────────────────────────────────

async function handle(req: IncomingMessage, res: ServerResponse, opts: OfficeServerOptions): Promise<void> {
  const url = new URL(req.url ?? "/", "http://internal");
  const send = (status: number, body: string | Buffer, headers: Record<string, string> = {}): void => {
    res.writeHead(status, { ...NO_STORE, ...headers }).end(body);
  };
  if (req.method !== "GET") {
    // R2.5: read-only. Documented choice: EVERY non-GET method (HEAD included)
    // gets 405 — the app polls with GET only.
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

/**
 * The ONLY data route (R8.1): auth chain → ownership → snapshot.
 *
 *   verifyInitData (R2.2) → isAllowedUser (R2.2) → conv exists → ownership
 *   (5.5) → buildSnapshot → ETag (R8.2).
 *
 * Every failure writes `office_denied` with the REASON only — the initData
 * body is never written (R2.3).
 */
async function apiOffice(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  opts: OfficeServerOptions,
  send: (status: number, body: string | Buffer, headers?: Record<string, string>) => void,
): Promise<void> {
  const conv = url.searchParams.get("conv");
  const initData = url.searchParams.get("initData");
  // A missing PARAM is a malformed request (400, nothing to audit — there is
  // no auth attempt); a PRESENT-but-bad initData goes through the chain below.
  if (!conv || initData === null) {
    return send(400, JSON.stringify({ error: "conv and initData are required" }), JSON_CT);
  }

  // 1. Signature (R2.2). The reason is a fixed string from auth.ts — safe to
  //    audit. Never the initData itself (R2.3).
  const v = verifyInitData(initData, opts.botToken, Date.now(), MAX_AGE_SEC, opts.botId);
  if (!v.ok) {
    audit({ action: "office_denied", chatId: conv, meta: { reason: v.reason } });
    return send(401, JSON.stringify({ error: v.reason }), JSON_CT);
  }
  // 2. Allow-list gate (R2.2).
  if (!isAllowedUser(v.userId, opts.allowedUserIds)) {
    audit({ action: "office_denied", userId: v.userId, chatId: conv, meta: { reason: "user_not_allowed" } });
    return send(401, JSON.stringify({ error: "user_not_allowed" }), JSON_CT);
  }
  // 3. Ownership (5.5). Unknown conv (auth ok) → 404; known conv the user does
  //    not drive → 403.
  const state = opts.getOfficeState(conv);
  let convKey: string = conv;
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
    return send(404, JSON.stringify({ error: "unknown conv" }), JSON_CT);
  }
  if (cs.createdBy !== v.userId && !singleManagerConv(state)) {
    audit({ action: "office_denied", userId: v.userId, chatId: conv, meta: { reason: "forbidden" } });
    return send(403, JSON.stringify({ error: "forbidden" }), JSON_CT);
  }
  // 4. Snapshot (R8.1: in-memory only) with an ETag (R8.2).
  const body = JSON.stringify(buildSnapshot(state, convKey, Date.now()));
  const etag = etagFor(body);
  if (req.headers["if-none-match"] === etag) return send(304, "", { etag });
  return send(200, body, { ...JSON_CT, etag });
}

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
