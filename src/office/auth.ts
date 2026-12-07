/**
 * Mini App access control (spec: docs/sdd/office-view.md, R2.2 / 5.1 / 5.5).
 *
 * Pure logic, no I/O — the office server (src/office/server.ts) calls
 * `verifyInitData` with the raw `initData` the Mini App sends with every API
 * request, then `isAllowedUser` to check the verified id against the allow
 * list. Verification follows Telegram's "Validating data received via the
 * Mini App" algorithm:
 *
 *   1. data_check_string = all params except `hash`, each as a `key=value`
 *      line, sorted by line in ASCII ascending order, joined with "\n".
 *   2. secret_key = HMAC-SHA256(key=botToken, data="WebAppData").
 *   3. expected   = HMAC-SHA256(key=secret_key, data=data_check_string), hex.
 *   4. `expected` must equal the provided `hash` (constant-time compare).
 *
 * The result object never embeds the raw initData (R2.3): reasons are fixed
 * strings, safe to write to the audit log.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export type VerifyInitDataResult =
  | { ok: true; userId: number; userName?: string }
  | { ok: false; reason: string };

/**
 * Verify Telegram Mini App `initData` (a URL-encoded query string containing
 * `hash` and `auth_date` among its params).
 *
 * @param raw       The initData string exactly as received.
 * @param botToken  The bot token the initData was signed with.
 * @param now       Current time in ms (injected, so tests are deterministic).
 * @param maxAgeSec Maximum allowed age of `auth_date` (R2.2: 3600).
 *
 * Never throws: malformed input yields an `{ ok: false }` result.
 */
export function verifyInitData(
  raw: string,
  botToken: string,
  now: number,
  maxAgeSec: number
): VerifyInitDataResult {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    // Not even a parseable query string — cannot have a valid hash.
    return { ok: false, reason: "bad_hash" };
  }

  const providedHash = params.get("hash");
  if (!providedHash) return { ok: false, reason: "missing_hash" };

  // 1. data_check_string: every param except `hash`, sorted, `key=value\n`.
  const lines: string[] = [];
  for (const [key, value] of params) {
    if (key !== "hash") lines.push(`${key}=${value}`);
  }
  lines.sort(); // UTF-16 code-unit sort = ASCII ascending for this data.
  const dataCheckString = lines.join("\n");

  // 2./3. Double HMAC per the Telegram docs.
  const secretKey = createHmac("sha256", botToken).update("WebAppData").digest();
  const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  // 4. Constant-time compare; timingSafeEqual throws on length mismatch, so
  //    guard the lengths first (provided hash of a different length => bad).
  const provided = Buffer.from(providedHash, "utf8");
  const expected = Buffer.from(expectedHash, "utf8");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return { ok: false, reason: "bad_hash" };
  }

  // 5. Expiry is checked only AFTER the hash verifies (an unsigned payload
  //    must not leak which check failed). A missing or non-numeric
  //    auth_date is treated as expired — it cannot be from Telegram.
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || now - authDate * 1000 > maxAgeSec * 1000) {
    return { ok: false, reason: "expired" };
  }

  // 6. The signed-in user object (URL-encoded JSON in the `user` param).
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
