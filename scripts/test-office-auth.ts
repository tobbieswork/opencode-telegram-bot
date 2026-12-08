/**
 * Unit tests for src/office/auth.ts — Mini App initData verification
 * (docs/sdd/office-view.md R2.2, 5.5).
 *
 * One static regression vector (payload + hash computed once against the
 * Telegram docs algorithm) plus dynamic vectors built with node:crypto.
 *
 * Run:  npx tsx scripts/test-office-auth.ts
 */
import { createHmac } from "node:crypto";
import { verifyInitData, isAllowedUser } from "../src/office/auth.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

// ── static regression vector ──────────────────────────────────────────────────
// Computed ONCE with a scratch script (node:crypto, Telegram docs algorithm)
// for the fixed token / payload below — if verifyInitData's algorithm ever
// drifts, this exact pair stops matching.
const BOT_TOKEN = "123456789:AAFakeTokenForTests0000000000";
const AUTH_DATE = 1799000000; // 2026-12-24, fixed
const V1_USER_JSON =
  '{"id":111222333,"first_name":"Phat","last_name":"Nguyễn","username":"phat_nd","language_code":"vi"}';
const V1_HASH = "495580593cf85dd66367cd070c649bdefa47622d428f2d6b5ca063678def5c8c";
const V1_RAW =
  `auth_date=${AUTH_DATE}&chat_instance=1234567890&user=${encodeURIComponent(V1_USER_JSON)}&hash=${V1_HASH}`;
// Note: raw param order is deliberately NOT sorted — the verifier must sort
// the data_check_string itself, and the user JSON is percent-encoded
// (non-ASCII "Nguyễn" → %E1%BB%85) to confirm URL-decoding.

// Dynamic signer: builds a valid hash for arbitrary params (docs algorithm).
function sign(params: Record<string, string>): string {
  const dcs = Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");
  const secret = createHmac("sha256", BOT_TOKEN).update("WebAppData").digest();
  return createHmac("sha256", secret).update(dcs).digest("hex");
}
function buildRaw(params: Record<string, string>, hash: string): string {
  return Object.entries({ ...params, hash })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
}

const NOW = (AUTH_DATE + 60) * 1000; // 60 s after signing
const MAX_AGE = 3600; // R2.2: 1 hour

// ── happy path (static vector) ───────────────────────────────────────────────
{
  const r = verifyInitData(V1_RAW, BOT_TOKEN, NOW, MAX_AGE);
  check("static vector verifies", r.ok, JSON.stringify(r));
  if (r.ok) {
    check("userId parsed", r.userId === 111222333, String(r.userId));
    check("userName from first+last (non-ASCII)", r.userName === "Phat Nguyễn", String(r.userName));
  }
  // Boundary: exactly maxAgeSec old is still accepted (reject is strict >).
  const atLimit = verifyInitData(V1_RAW, BOT_TOKEN, (AUTH_DATE + MAX_AGE) * 1000, MAX_AGE);
  check("exactly maxAge old is accepted", atLimit.ok, JSON.stringify(atLimit));
}

// ── bad_hash ─────────────────────────────────────────────────────────────────
{
  // Flip one character in a signed value (user id 333 → 344).
  const tamperedUser = V1_USER_JSON.replace("111222333", "111222344");
  const r = verifyInitData(
    `auth_date=${AUTH_DATE}&chat_instance=1234567890&user=${encodeURIComponent(tamperedUser)}&hash=${V1_HASH}`,
    BOT_TOKEN,
    NOW,
    MAX_AGE
  );
  check("tampered value → bad_hash", !r.ok && r.reason === "bad_hash", JSON.stringify(r));

  // Tamper auth_date itself.
  const r2 = verifyInitData(V1_RAW.replace(`auth_date=${AUTH_DATE}`, `auth_date=${AUTH_DATE + 1}`), BOT_TOKEN, NOW, MAX_AGE);
  check("tampered auth_date → bad_hash", !r2.ok && r2.reason === "bad_hash", JSON.stringify(r2));

  // Wrong bot token (same length, different key).
  const r3 = verifyInitData(V1_RAW, BOT_TOKEN.replace("123456789", "123456788"), NOW, MAX_AGE);
  check("wrong bot token → bad_hash", !r3.ok && r3.reason === "bad_hash", JSON.stringify(r3));

  // Length-mismatched hash (timingSafeEqual would throw without the guard).
  const r4 = verifyInitData(V1_RAW.replace(V1_HASH, V1_HASH.slice(0, 10)), BOT_TOKEN, NOW, MAX_AGE);
  check("short hash → bad_hash (no throw)", !r4.ok && r4.reason === "bad_hash", JSON.stringify(r4));

  // Uppercase hex is a different string → rejected.
  const r5 = verifyInitData(V1_RAW.replace(V1_HASH, V1_HASH.toUpperCase()), BOT_TOKEN, NOW, MAX_AGE);
  check("uppercased hash → bad_hash", !r5.ok && r5.reason === "bad_hash", JSON.stringify(r5));
}

// ── missing_hash ─────────────────────────────────────────────────────────────
{
  const noHash = V1_RAW.replace(`&hash=${V1_HASH}`, "");
  const r = verifyInitData(noHash, BOT_TOKEN, NOW, MAX_AGE);
  check("missing hash → missing_hash", !r.ok && r.reason === "missing_hash", JSON.stringify(r));

  const emptyHash = verifyInitData(`auth_date=${AUTH_DATE}&hash=`, BOT_TOKEN, NOW, MAX_AGE);
  check("empty hash → missing_hash", !emptyHash.ok && emptyHash.reason === "missing_hash", JSON.stringify(emptyHash));
}

// ── expired (checked AFTER the hash verifies) ────────────────────────────────
{
  const staleNow = (AUTH_DATE + MAX_AGE + 1) * 1000;
  const r = verifyInitData(V1_RAW, BOT_TOKEN, staleNow, MAX_AGE);
  check("valid hash but stale → expired", !r.ok && r.reason === "expired", JSON.stringify(r));

  // A forged payload must report bad_hash (never expiry) for a stale date.
  const forged = buildRaw({ auth_date: String(AUTH_DATE), user: V1_USER_JSON }, "0".repeat(64));
  const r2 = verifyInitData(forged, BOT_TOKEN, staleNow, MAX_AGE);
  check("forged stale payload → bad_hash, not expired", !r2.ok && r2.reason === "bad_hash", JSON.stringify(r2));

  // Signed payload with no auth_date at all → treated as expired.
  const noDate = buildRaw({ user: V1_USER_JSON }, sign({ user: V1_USER_JSON }));
  const r3 = verifyInitData(noDate, BOT_TOKEN, NOW, MAX_AGE);
  check("signed but no auth_date → expired", !r3.ok && r3.reason === "expired", JSON.stringify(r3));
}

// ── bad_user (hash is valid) ─────────────────────────────────────────────────
{
  // Static signed vector whose user param is not JSON.
  const v2Hash = "b3222673447b954cceb0bce74a0a261d6b641568a5e9bd20a37848fd479f4b21";
  const v2Raw = `auth_date=${AUTH_DATE}&user=not-json&hash=${v2Hash}`;
  const r = verifyInitData(v2Raw, BOT_TOKEN, NOW, MAX_AGE);
  check("valid hash, malformed user JSON → bad_user", !r.ok && r.reason === "bad_user", JSON.stringify(r));

  // Signed payload with no user param at all.
  const noUser = buildRaw({ auth_date: String(AUTH_DATE) }, sign({ auth_date: String(AUTH_DATE) }));
  const r2 = verifyInitData(noUser, BOT_TOKEN, NOW, MAX_AGE);
  check("valid hash, missing user → bad_user", !r2.ok && r2.reason === "bad_user", JSON.stringify(r2));

  // user JSON without a numeric id.
  const noId = buildRaw({ auth_date: String(AUTH_DATE), user: '{"first_name":"x"}' }, sign({ auth_date: String(AUTH_DATE), user: '{"first_name":"x"}' }));
  const r3 = verifyInitData(noId, BOT_TOKEN, NOW, MAX_AGE);
  check("user without numeric id → bad_user", !r3.ok && r3.reason === "bad_user", JSON.stringify(r3));

  // user with names only: ok, but no userName.
  const namesOnly = buildRaw({ auth_date: String(AUTH_DATE), user: '{"id":42}' }, sign({ auth_date: String(AUTH_DATE), user: '{"id":42}' }));
  const r4 = verifyInitData(namesOnly, BOT_TOKEN, NOW, MAX_AGE);
  check("user with only id → ok, no userName", r4.ok && r4.userId === 42 && r4.userName === undefined, JSON.stringify(r4));
}

// ── malformed raw input never throws ─────────────────────────────────────────
{
  const cases: Array<[string, string]> = [
    ["", "missing_hash"],
    ["###not-a-query###", "missing_hash"],
    ["hash=" + "f".repeat(64), "bad_hash"], // unforgeable-by-us hash, nothing else to check
  ];
  for (const [raw, want] of cases) {
    let r: ReturnType<typeof verifyInitData>;
    let threw = false;
    try {
      r = verifyInitData(raw, BOT_TOKEN, NOW, MAX_AGE);
    } catch {
      threw = true;
      r = { ok: false, reason: "threw" };
    }
    check(`no throw on ${JSON.stringify(raw.slice(0, 24))}`, !threw && !r.ok && r.reason === want, JSON.stringify(r));
  }
}

// ── isAllowedUser ────────────────────────────────────────────────────────────
{
  const allowed = [111222333, 42];
  check("allowed id passes", isAllowedUser(111222333, allowed) === true);
  check("other id rejected", isAllowedUser(999, allowed) === false);
  check("empty allow-list rejects all", isAllowedUser(111222333, []) === false);
  check("non-number id rejected", isAllowedUser(NaN, allowed) === false);
}


// ── Ed25519 "signature" path (Bot API ≥ 7.2) ────────────────────────────────
// Current Telegram clients sign initData with an Ed25519 `signature` over
// `${botId}:WebAppData\n` + sorted params (excl. hash, signature), verified
// against Telegram's public key. We sign with a synthetic keypair (hermetic)
// and pin ONE real production vector captured from a live phone (2026-12-07).
import { generateKeyPairSync, sign as ed25519Sign } from "node:crypto";

const TEST_BOT_ID = 8635324226;
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const TEST_PUB_HEX = publicKey
  .export({ type: "spki", format: "der" })
  .subarray(-32)
  .toString("hex");

/** Sign params per the third-party validation spec → base64url, no padding. */
function edSign(params: Record<string, string>, botId: number = TEST_BOT_ID): string {
  const dcs = Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");
  const message = `${botId}:WebAppData\n${dcs}`;
  const sig = ed25519Sign(null, Buffer.from(message, "utf8"), privateKey);
  return sig.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const ED_USER =
  '{"id":1470953552,"first_name":"Tob","last_name":"","username":"tobbi3s","language_code":"en"}';
const ED_PARAMS: Record<string, string> = {
  auth_date: String(AUTH_DATE),
  chat_instance: "-6771116949241494358",
  chat_type: "supergroup",
  start_param: "LTEwMDQ0OTU4MjA3MDY",
  user: ED_USER,
};

function edRaw(params: Record<string, string>, sig: string): string {
  return [
    ...Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`),
    `hash=${"0".repeat(64)}`, // ignored when signature is present
    `signature=${sig}`,
  ].join("&");
}

{
  const sig = edSign(ED_PARAMS);
  const r = verifyInitData(edRaw(ED_PARAMS, sig), BOT_TOKEN, NOW, MAX_AGE, TEST_BOT_ID, TEST_PUB_HEX);
  check("ed25519 vector verifies", r.ok, JSON.stringify(r));
  if (r.ok) {
    check("ed25519 userId parsed", r.userId === 1470953552, String(r.userId));
    check("ed25519 userName parsed", r.userName === "Tob", String(r.userName));
  }

  // Tampered value → bad signature.
  const tampered = { ...ED_PARAMS, user: ED_USER.replace("1470953552", "1470953553") };
  const rTampered = verifyInitData(edRaw(tampered, sig), BOT_TOKEN, NOW, MAX_AGE, TEST_BOT_ID, TEST_PUB_HEX);
  check("ed25519 tampered value → bad_signature", !rTampered.ok && rTampered.reason === "bad_signature", JSON.stringify(rTampered));

  // Same signature, wrong bot id (replay against another bot) → rejected.
  const rWrongBot = verifyInitData(edRaw(ED_PARAMS, sig), BOT_TOKEN, NOW, MAX_AGE, TEST_BOT_ID + 1, TEST_PUB_HEX);
  check("ed25519 wrong botId → bad_signature", !rWrongBot.ok && rWrongBot.reason === "bad_signature", JSON.stringify(rWrongBot));

  // Malformed signature (not 64 bytes once decoded) → bad_signature.
  const rMalformed = verifyInitData(edRaw(ED_PARAMS, "abc"), BOT_TOKEN, NOW, MAX_AGE, TEST_BOT_ID, TEST_PUB_HEX);
  check("ed25519 malformed signature → bad_signature", !rMalformed.ok && rMalformed.reason === "bad_signature", JSON.stringify(rMalformed));

  // `signature` present but the server was not given its bot id → fail closed.
  const rNoBotId = verifyInitData(edRaw(ED_PARAMS, sig), BOT_TOKEN, NOW, MAX_AGE, undefined, TEST_PUB_HEX);
  check("ed25519 without botId → no_bot_id (fail closed)", !rNoBotId.ok && rNoBotId.reason === "no_bot_id", JSON.stringify(rNoBotId));

  // Expiry still enforced on the ed25519 path (auth_date 2 h old).
  const rExpired = verifyInitData(edRaw(ED_PARAMS, sig), BOT_TOKEN, (AUTH_DATE + 7200) * 1000, MAX_AGE, TEST_BOT_ID, TEST_PUB_HEX);
  check("ed25519 expired auth_date → expired", !rExpired.ok && rExpired.reason === "expired", JSON.stringify(rExpired));

  // A `signature` from the WRONG key (another bot's app) → bad_signature.
  const other = generateKeyPairSync("ed25519");
  const otherSig = ed25519Sign(
    null,
    Buffer.from(`${TEST_BOT_ID}:WebAppData\n${Object.entries(ED_PARAMS).map(([k, v]) => `${k}=${v}`).sort().join("\n")}`, "utf8"),
    other.privateKey
  ).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const rOtherKey = verifyInitData(edRaw(ED_PARAMS, otherSig), BOT_TOKEN, NOW, MAX_AGE, TEST_BOT_ID, TEST_PUB_HEX);
  check("ed25519 signature from another key → bad_signature", !rOtherKey.ok && rOtherKey.reason === "bad_signature", JSON.stringify(rOtherKey));
}

// Real production regression vector: initData captured from a live iPhone
// (Telegram, 2026-12-07), verified against Telegram's PRODUCTION public key.
// Verification-only — no signing required, so this stays valid forever and
// pins the exact wire format of the current client generation.
{
  const REAL = new URLSearchParams({
    auth_date: "1796656675",
    chat_instance: "-6771116949241494358",
    chat_type: "supergroup",
    start_param: "LTEwMDQ0OTU4MjA3MDY",
    user: '{"id":1470953552,"first_name":"Tob","last_name":"","username":"tobbi3s","language_code":"en","allows_write_to_pm":true,"photo_url":"https:\\/\\/t.me\\/i\\/userpic\\/320\\/CQOmxTAjw06LCypBr1-zp-kkoQ0bOdkdWFGDZJv6Ams.svg"}',
    hash: "d8c9661000426cc05d0448a270b620e417b2218c46296bc5494364d87a2b79cf",
    signature: "zMe84KrgNgtZMqFTVITiq_CErRQANvNslUSiMt_quFecYf3vcy2hmAr-1e2X-6wctVW97tXlP9wtPWXdXnvACg",
  }).toString();
  const r = verifyInitData(REAL, BOT_TOKEN, 1796656675 * 1000 + 60_000, MAX_AGE, TEST_BOT_ID);
  check("real Telegram production initData verifies", r.ok, JSON.stringify(r));
  if (r.ok) {
    check("real vector userId", r.userId === 1470953552, String(r.userId));
  }
}

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nAll office-auth checks passed.");
