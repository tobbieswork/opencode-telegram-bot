/**
 * Mini App access control (spec: docs/sdd/office-view.md, R2.2 / 5.1 / 5.5).
 *
 * Pure logic, no I/O — the office server (src/office/server.ts) calls
 * `verifyInitData` with the raw `initData` the Mini App sends with every API
 * request, then `isAllowedUser` to check the verified id against the allow
 * list. The result object never embeds the raw initData (R2.3): reasons are
 * fixed strings, safe to write to the audit log.
 *
 * Two verification paths (Bot API ≥ 7.2 ships initData in a new shape):
 *
 *  A. Ed25519 "signature" (current Telegram clients, Bot API ≥ 7.2).
 *     initData carries a `signature` param — an Ed25519 signature over
 *     `${botId}:WebAppData\n` + the sorted `key=value` pairs (excluding
 *     `hash` and `signature`), verifiable against TELEGRAM'S public key
 *     (no bot token needed). The `chat` JSON param is replaced by flat
 *     `chat_type`/`chat_instance` params; the classic `hash` no longer
 *     verifies over them.
 *
 *  B. Classic HMAC (legacy clients).
 *     1. data_check_string = all params except `hash`, each as a `key=value`
 *        line, sorted by line in ASCII ascending order, joined with "\n".
 *     2. secret_key = HMAC-SHA256(key=botToken, data="WebAppData").
 *     3. expected   = HMAC-SHA256(key=secret_key, data=data_check_string), hex.
 *     4. `expected` must equal the provided `hash` (constant-time compare).
 *
 * Path A is used whenever `signature` is present (it requires `botId`);
 * path B covers initData without it.
 */
import {
  createHmac,
  createPublicKey,
  timingSafeEqual,
  verify as ed25519Verify,
  type KeyObject,
} from "node:crypto";

export type VerifyInitDataResult =
  | { ok: true; userId: number; userName?: string }
  | { ok: false; reason: string };

/**
 * Telegram's Ed25519 public keys for third-party initData validation
 * ("Using Telegram Public Key", docs.telegram-mini-apps.com/platform/init-data).
 * Raw 32-byte keys, hex.
 */
const TELEGRAM_ED25519_PUB = {
  production: "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d",
  /** Telegram BotFather "test environment" apps. */
  test: "40055058a4ee38156a06562e52eece92a771bcd8346a8c4615cb7376eddf72ec",
} as const;

export { TELEGRAM_ED25519_PUB };

// Ed25519 public key (hex) → KeyObject. SPKI DER = fixed prefix + raw 32 bytes.
const keyCache = new Map<string, KeyObject>();
function ed25519Key(pubHex: string): KeyObject {
  let key = keyCache.get(pubHex);
  if (!key) {
    const raw = Buffer.from(pubHex, "hex");
    if (raw.length !== 32) throw new Error("ed25519 public key must be 32 bytes");
    const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]);
    key = createPublicKey({ key: spki, format: "der", type: "spki" });
    keyCache.set(pubHex, key);
  }
  return key;
}

/**
 * Decode the `signature` value: base64url alphabet, padding OFTEN omitted
 * (Telegram's docs explicitly warn signatures arrive under-padded).
 * Returns the 64-byte Ed25519 signature, or undefined when malformed.
 */
function decodeEdSignature(b64url: string): Buffer | undefined {
  const std = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const padded = std + "=".repeat((4 - (std.length % 4)) % 4);
  if (padded.length === 0 || padded.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(padded)) {
    return undefined;
  }
  const buf = Buffer.from(padded, "base64");
  return buf.length === 64 ? buf : undefined;
}

/**
 * Path A: Ed25519 third-party validation. message =
 * `${botId}:WebAppData\n` + sorted `key=value` lines of every param except
 * `hash` and `signature`.
 */
function verifyEdSignature(params: URLSearchParams, botId: number, pubHex: string): boolean {
  const sig = decodeEdSignature(params.get("signature") ?? "");
  if (!sig) return false;
  const lines: string[] = [];
  for (const [key, value] of params) {
    if (key !== "hash" && key !== "signature") lines.push(`${key}=${value}`);
  }
  lines.sort();
  const message = `${botId}:WebAppData\n${lines.join("\n")}`;
  try {
    return ed25519Verify(null, Buffer.from(message, "utf8"), ed25519Key(pubHex), sig);
  } catch {
    return false;
  }
}

/**
 * Verify Telegram Mini App `initData` (a URL-encoded query string containing
 * `hash` and `auth_date` among its params; `signature` since Bot API 7.2).
 *
 * @param raw       The initData string exactly as received.
 * @param botToken  The bot token the initData was signed with (path B).
 * @param now       Current time in ms (injected, so tests are deterministic).
 * @param maxAgeSec Maximum allowed age of `auth_date` (R2.2: 3600).
 * @param botId     The bot's numeric id (path A: binds the signature to THIS
 *                  bot — initData issued to another bot is rejected).
 * @param pubKey    The Ed25519 public key (raw 32-byte hex) to trust for
 *                  `signature` (path A). Defaults to Telegram's production
 *                  key; pass a synthetic key in tests.
 *
 * Never throws: malformed input yields a `{ ok: false }` result.
 */
export function verifyInitData(
  raw: string,
  botToken: string,
  now: number,
  maxAgeSec: number,
  botId?: number,
  pubKey: string = TELEGRAM_ED25519_PUB.production
): VerifyInitDataResult {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    // Not even a parseable query string — cannot have a valid signature.
    return { ok: false, reason: "bad_hash" };
  }

  // Path selection: `signature` present → Ed25519 (current Telegram);
  // otherwise classic HMAC (legacy clients).
  if (params.has("signature")) {
    if (botId === undefined) {
      // Misconfiguration (server did not supply its bot id) — fail closed.
      return { ok: false, reason: "no_bot_id" };
    }
    if (!verifyEdSignature(params, botId, pubKey)) {
      return { ok: false, reason: "bad_signature" };
    }
  } else {
    // Classic HMAC (legacy).
    const providedHash = params.get("hash");
    if (!providedHash) return { ok: false, reason: "missing_hash" };
    const lines: string[] = [];
    for (const [key, value] of params) {
      if (key !== "hash") lines.push(`${key}=${value}`);
    }
    lines.sort(); // UTF-16 code-unit sort = ASCII ascending for this data.
    const dataCheckString = lines.join("\n");
    // Double HMAC per the Telegram docs.
    const secretKey = createHmac("sha256", botToken).update("WebAppData").digest();
    const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
    // Constant-time compare; timingSafeEqual throws on length mismatch, so
    // guard the lengths first (a hash of a different length is bad).
    const provided = Buffer.from(providedHash, "utf8");
    const expected = Buffer.from(expectedHash, "utf8");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      return { ok: false, reason: "bad_hash" };
    }
  }

  // Expiry is checked only AFTER the signature verifies (an unsigned payload
  // must not leak which check failed). A missing or non-numeric
  // auth_date is treated as expired — it cannot be from Telegram.
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || now - authDate * 1000 > maxAgeSec * 1000) {
    return { ok: false, reason: "expired" };
  }

  // The signed-in user object (URL-encoded JSON in the `user` param).
  const userRaw = params.get("user");
  if (!userRaw) return { ok: false, reason: "bad_user" };
  let user: unknown;
  try {
    user = JSON.parse(userRaw);
  } catch {
    return { ok: false, reason: "bad_user" };
  }
  if (typeof user !== "object" || user === null) return { ok: false, reason: "bad_user" };
  const obj = user as Record<string, unknown>;
  const userId = obj.id;
  if (typeof userId !== "number" || !Number.isSafeInteger(userId)) {
    return { ok: false, reason: "bad_user" };
  }

  const first = typeof obj.first_name === "string" ? obj.first_name : "";
  const last = typeof obj.last_name === "string" ? obj.last_name : "";
  const userName = `${first} ${last}`.trim() || undefined;

  return { ok: true, userId, ...(userName ? { userName } : {}) };
}

/**
 * Allow-list gate (R2.2): the verified userId must be in `allowedUserIds`.
 * `allowAny` semantics live in the caller (config); this function only tests
 * membership.
 */
export function isAllowedUser(userId: number, allowedUserIds: readonly number[]): boolean {
  return allowedUserIds.includes(userId);
}
