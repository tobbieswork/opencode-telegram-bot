/**
 * Honeypot (src/honeytoken.ts) checks — decoy-token generation, egress trip
 * detection, alert cooldown, state persistence. Pure functions + tmp file;
 * no service or network needed.
 *
 * Run:  npx tsx scripts/test-honeytoken.ts
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  TRIP_ALERT_COOLDOWN_MS,
  _resetHoneytokenForTest,
  containsHoneytoken,
  honeytokenEncodedForms,
  honeytokenTripped,
  initHoneytoken,
  newHoneytokenToken,
  onHoneytokenTrip,
  shouldAlertTrip,
  type HoneytokenState,
} from "../src/honeytoken.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

// ── token generation ─────────────────────────────────────────────────────────
{
  const t = newHoneytokenToken();
  check("token matches ghp_ + 36 alnum", /^ghp_[A-Za-z0-9]{36}$/.test(t), t);
  check("tokens are unique", newHoneytokenToken() !== newHoneytokenToken());
}

// ── pure: trip detection ─────────────────────────────────────────────────────
{
  const t = `ghp_${"a1B2".repeat(9)}`; // ghp_ + 36 chars
  check("verbatim value trips", containsHoneytoken(`leak: ${t}`, t));
  check("partial value does not trip", !containsHoneytoken("ghp_a1B2a1B2", t));
  check("null token never trips", !containsHoneytoken(t, null));
}

// ── pure: covert (encoded) detection ─────────────────────────────────────────
{
  const t = `ghp_${"a1B2".repeat(9)}`; // ghp_ + 36 chars
  const [b64, hex] = honeytokenEncodedForms(t);
  check(
    "encoded forms are base64/hex of the token",
    Buffer.from(t, "utf8").toString("base64") === b64 && Buffer.from(t, "utf8").toString("hex") === hex,
  );
  check("base64-encoded value trips", containsHoneytoken(`enc=${b64}`, t));
  check("hex-encoded value trips", containsHoneytoken(`enc=${hex}`, t));
  const other = `ghp_${"z9Y8".repeat(9)}`;
  check("another token's encodings do not trip", !honeytokenEncodedForms(other).some((f) => containsHoneytoken(f, t)));
}

// ── pure: alert cooldown ─────────────────────────────────────────────────────
{
  const now = Date.parse("2026-12-06T12:00:00Z");
  const base: HoneytokenState = { token: "ghp_x", createdAt: "2026-12-06T00:00:00Z", trips: 0, lastTripAt: null };
  check("first trip alerts", shouldAlertTrip(base, now));
  const recent: HoneytokenState = { ...base, lastTripAt: new Date(now - 60_000).toISOString() };
  check("trip within cooldown does not alert", !shouldAlertTrip(recent, now));
  const stale: HoneytokenState = { ...base, lastTripAt: new Date(now - TRIP_ALERT_COOLDOWN_MS).toISOString() };
  check("trip after cooldown alerts again", shouldAlertTrip(stale, now));
}

// ── state lifecycle + egress wiring (tmp file, no network) ───────────────────
{
  _resetHoneytokenForTest();
  const dir = await mkdtemp(join(tmpdir(), "honeytoken-test-"));
  const file = join(dir, "honeytoken.json");
  try {
    const s1 = await initHoneytoken(file);
    check("init creates state", s1 !== null && /^ghp_[A-Za-z0-9]{36}$/.test(s1.token));
    check("init persists state", (JSON.parse(await readFile(file, "utf8")) as HoneytokenState).token === s1.token);
    const s2 = await initHoneytoken(file);
    check("re-init is stable", s2.token === s1.token && s2.trips === s1.trips);

    let alerts = 0;
    onHoneytokenTrip(() => alerts++);
    check("unrelated text does not trip", !honeytokenTripped("hello world"));
    check("decoy in outbound text trips", honeytokenTripped(`token=${s1.token}`));
    check("owner alert fired once", alerts === 1, `alerts=${alerts}`);
    check("immediate re-trip is throttled", honeytokenTripped(`again ${s1.token}`) && alerts === 1, `alerts=${alerts}`);
    check(
      "encoded decoy trips (alert still throttled)",
      honeytokenTripped(`enc=${Buffer.from(s1.token, "utf8").toString("base64")}`) && alerts === 1,
      `alerts=${alerts}`,
    );
    const persisted = JSON.parse(await readFile(file, "utf8")) as HoneytokenState;
    check("trip persisted (re-trip within cooldown not counted)", persisted.trips === 1 && persisted.lastTripAt !== null, JSON.stringify(persisted));

    await writeFile(file, "{not json", "utf8");
    const s3 = await initHoneytoken(file);
    check("corrupt state regenerates a fresh token", s3 !== null && s3.token !== s1.token);
  } finally {
    _resetHoneytokenForTest();
    await rm(dir, { recursive: true, force: true });
  }
  check("fail-open when uninitialized", !honeytokenTripped("anything"));
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nAll honeytoken checks passed.");
