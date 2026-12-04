/**
 * Checks the DNS/VPN self-heal state machine (src/dns-heal.ts): the failure
 * threshold, the heal cooldown, the single-in-flight guarantee, the success
 * reset, and the resolvectl probe parsing. PURE logic only — this test must
 * never spawn sudo or touch the network.
 *
 * Run:  npx tsx scripts/test-dns-heal.ts
 */
import {
  DnsHealConfig,
  HealState,
  DNS_HEAL_CMD,
  DNS_PROBE_CMD,
  freshHealState,
  recordNetworkFailure,
  recordSuccess,
  shouldHeal,
  startHeal,
  finishHeal,
  probeShowsStaleDns,
  parseResolvConf,
  bypassesResolved,
  isDnsLookupError,
  shouldEnableFallback,
  shouldDisableFallback,
  DNS_RECOVERY_NOTICE_MS,
  recoverySummary,
} from "../src/dns-heal.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

const MIN = 60_000;
const STALE = "192.0.2.53"; // sample/demo address (TEST-NET-1), not a real server
const cfg: DnsHealConfig = { enabled: true, staleIp: STALE, minFailures: 3, cooldownMs: 10 * MIN, fallbackServers: ["1.1.1.1", "8.8.8.8"] };
const T = 1_000_000_000; // arbitrary "now"

/** A state with `n` consecutive failures (no heal yet). */
function failed(n: number): HealState {
  const s = freshHealState();
  for (let i = 0; i < n; i++) recordNetworkFailure(s, T);
  return s;
}

// ── constants ───────────────────────────────────────────────────────────────
{
  check("heal cmd is the sudo -n systemctl restart", DNS_HEAL_CMD === "sudo -n systemctl restart systemd-resolved");
  check("probe cmd is the read-only resolvectl status", DNS_PROBE_CMD === "resolvectl status");
}

// ── fresh state: nothing to heal ────────────────────────────────────────────
{
  const s = freshHealState();
  check("fresh: zero failures, never healed, not in flight", s.consecutiveFailures === 0 && s.lastHealAt === 0 && s.healCount === 0 && !s.healInFlight);
  check("fresh: fallback resolver off", s.fallbackActive === false && s.fallbackSince === 0);
  check("fresh: shouldHeal is false", shouldHeal(s, T, cfg) === false);
}

// ── threshold ───────────────────────────────────────────────────────────────
{
  check("threshold: 2 < 3 failures → no heal", shouldHeal(failed(2), T, cfg) === false);
  check("threshold: exactly 3 failures → heal", shouldHeal(failed(3), T, cfg) === true);
  check("threshold: 7 failures → heal", shouldHeal(failed(7), T, cfg) === true);
}

// ── cooldown ────────────────────────────────────────────────────────────────
{
  // A heal finished 1 minute ago: within the 10-minute cooldown.
  const s = failed(5);
  s.lastHealAt = T - 1 * MIN;
  check("cooldown: 1 min after last heal → blocked", shouldHeal(s, T, cfg) === false);

  // Exactly at the cooldown boundary: allowed (>=).
  const s2 = failed(3);
  s2.lastHealAt = T - 10 * MIN;
  check("cooldown: exactly cooldown elapsed → allowed", shouldHeal(s2, T, cfg) === true);

  // Well past the cooldown: allowed.
  const s3 = failed(3);
  s3.lastHealAt = T - 11 * MIN;
  check("cooldown: 11 min after last heal → allowed", shouldHeal(s3, T, cfg) === true);
}

// ── in-flight: a second heal must never start while one is running ──────────
{
  const s = failed(5);
  startHeal(s, T);
  check("in-flight: startHeal sets the flag", s.healInFlight === true);
  check("in-flight: blocks a second heal (threshold+cooldown met)", shouldHeal(s, T, cfg) === false);
  finishHeal(s, T + 2_000);
  check("in-flight: finishHeal clears the flag", s.healInFlight === false);
}

// ── startHeal/finishHeal bookkeeping ───────────────────────────────────────
{
  const s = failed(4);
  startHeal(s, T + 100);
  check("bookkeeping: healCount increments", s.healCount === 1);
  check("bookkeeping: lastHealAt stamped on start", s.lastHealAt === T + 100);
  finishHeal(s, T + 3_000);
  check("bookkeeping: lastHealAt refreshed on finish (cooldown runs from finish)", s.lastHealAt === T + 3_000);
  startHeal(s, T + 4_000);
  finishHeal(s, T + 5_000);
  check("bookkeeping: healCount is per-heal, not per-failure", s.healCount === 2);
}

// ── success resets the failure streak ──────────────────────────────────────
{
  const s = failed(9);
  recordSuccess(s);
  check("success: streak resets to 0", s.consecutiveFailures === 0);
  check("success: streak below threshold again → no heal", shouldHeal(s, T, cfg) === false);

  // A failure streak rebuilt after a success still reaches the threshold.
  recordNetworkFailure(s, T);
  recordNetworkFailure(s, T);
  recordNetworkFailure(s, T);
  check("success: a fresh streak of 3 still heals (never healed before)", shouldHeal(s, T, cfg) === true);
}

// ── failure/success interplay: a success between failures breaks the streak ─
{
  const s = freshHealState();
  recordNetworkFailure(s, T);
  recordNetworkFailure(s, T);
  recordSuccess(s); // blip recovered
  recordNetworkFailure(s, T);
  check("interleaved: 2 failures, success, 1 failure → streak is 1, no heal", s.consecutiveFailures === 1 && shouldHeal(s, T, cfg) === false);
}

// ── master switch ───────────────────────────────────────────────────────────
{
  check("disabled: enabled=false never heals even at threshold", shouldHeal(failed(10), T, { ...cfg, enabled: false }) === false);
}

// ── probe parsing: stale VPN DNS detection in resolvectl output ────────────
{
  const withStale = `
Global
        Protocols: -LLMNR -mDNS -DNSSD -DNSOverTLS DNSSEC=no+support
         Resolvconf: /etc/resolv.conf
Current DNS Servers: 192.0.2.53 8.8.8.8
       DNS Servers: 192.0.2.53 8.8.8.8
`;
  const clean = `
Global
        Protocols: -LLMNR -mDNS -DNSSD -DNSOverTLS DNSSEC=no+support
         Resolvconf: /etc/resolv.conf
Current DNS Servers: 8.8.8.8 1.1.1.1
`;
  check("probe: stale server listed → true", probeShowsStaleDns(withStale, STALE) === true);
  check("probe: only public servers → false", probeShowsStaleDns(clean, STALE) === false);
  check("probe: empty output → false", probeShowsStaleDns("", STALE) === false);
  check("probe: empty staleIp never matches", probeShowsStaleDns(withStale, "") === false);
  check("probe: IP prefix does not match a longer IP", probeShowsStaleDns("Current DNS Servers: 192.0.2.530 8.8.8.8", STALE) === false);
}


// ── F1: /etc/resolv.conf parsing + systemd-resolved bypass detection ────────
{
  const stub = `
# This is a managed file; have look at systemd-resolved(8).
nameserver 127.0.0.53
options edns0 trust-ad
search lan
`;
  const tailscale = `
# Tailscale DNS
nameserver 100.100.100.100
options ndots:0
`;
  const openvpn = `
# OpenVPN internal DNS
nameserver 10.8.0.1
`;
  const empty = `
# no nameservers here
options edns0
search lan
`;

  const pStub = parseResolvConf(stub);
  check("parse stub: nameservers [127.0.0.53], isStub true",
    pStub.nameservers.length === 1 && pStub.nameservers[0] === "127.0.0.53" && pStub.isStub === true, JSON.stringify(pStub));

  const pTail = parseResolvConf(tailscale);
  check("parse tailscale: nameservers [100.100.100.100], isStub false",
    pTail.nameservers.length === 1 && pTail.nameservers[0] === "100.100.100.100" && pTail.isStub === false, JSON.stringify(pTail));

  const pVpn = parseResolvConf(openvpn);
  check("parse openvpn: internal nameserver, isStub false",
    pVpn.nameservers.length === 1 && pVpn.nameservers[0] === "10.8.0.1" && pVpn.isStub === false, JSON.stringify(pVpn));

  const pEmpty = parseResolvConf(empty);
  check("parse no-nameserver file: empty list, isStub false",
    pEmpty.nameservers.length === 0 && pEmpty.isStub === false, JSON.stringify(pEmpty));

  const pMulti = parseResolvConf("nameserver 1.1.1.1\nnameserver 8.8.8.8\n");
  check("parse: multiple nameservers kept in order",
    pMulti.nameservers.join(",") === "1.1.1.1,8.8.8.8" && pMulti.isStub === false, JSON.stringify(pMulti));

  const pComments = parseResolvConf("# nameserver 9.9.9.9\n; nameserver 149.112.112.112\nnameserver 1.1.1.1\n");
  check("parse: comment lines (# and ;) are ignored",
    pComments.nameservers.length === 1 && pComments.nameservers[0] === "1.1.1.1", JSON.stringify(pComments));

  check("bypass: stub file (127.0.0.53) -> false", bypassesResolved(stub) === false);
  check("bypass: tailscale file -> true", bypassesResolved(tailscale) === true);
  check("bypass: openvpn file -> true", bypassesResolved(openvpn) === true);
  check("bypass: no nameservers -> false (do not act on empty)", bypassesResolved(empty) === false);
  check("bypass: mixed stub + other -> false (stub present)", bypassesResolved("nameserver 127.0.0.53\nnameserver 1.1.1.1\n") === false);
}


// ── F2: in-process fallback resolver — pure decisions ───────────────────────
{
  // isDnsLookupError matrix
  check("dns-err: direct EAI_AGAIN -> true", isDnsLookupError({ code: "EAI_AGAIN", message: "x" }) === true);
  check("dns-err: direct ENOTFOUND -> true", isDnsLookupError({ code: "ENOTFOUND" }) === true);
  check("dns-err: direct EAI_NODATA -> true", isDnsLookupError({ code: "EAI_NODATA" }) === true);
  check("dns-err: nested cause.cause.code -> true",
    isDnsLookupError({ code: "FETCH_FAILED", cause: { code: "UND_ERR", cause: { code: "EAI_AGAIN" } } }) === true);
  check("dns-err: non-DNS code (ECONNRESET) -> false", isDnsLookupError({ code: "ECONNRESET" }) === false);
  check("dns-err: nested non-DNS code -> false", isDnsLookupError({ code: "X", cause: { code: "ECONNRESET" } }) === false);
  check("dns-err: plain Error without code -> false", isDnsLookupError(new Error("plain")) === false);
  check("dns-err: null/undefined safe", isDnsLookupError(null) === false && isDnsLookupError(undefined) === false);
  check("dns-err: deeper than 3 cause levels is not walked",
    isDnsLookupError({ cause: { cause: { cause: { cause: { code: "EAI_AGAIN" } } } } }) === false);

  // shouldEnableFallback decision table
  const on = { ...cfg }; // enabled, servers, threshold 3
  check("fb-enable: below minFailures -> false", shouldEnableFallback(failed(2), T, on) === false);
  check("fb-enable: at minFailures -> true", shouldEnableFallback(failed(3), T, on) === true);
  check("fb-enable: already active -> false", (() => { const s = failed(3); s.fallbackActive = true; return shouldEnableFallback(s, T, on); })() === false);
  check("fb-enable: empty servers (disabled) -> false", shouldEnableFallback(failed(5), T, { ...on, fallbackServers: [] }) === false);
  check("fb-enable: master switch off -> false", shouldEnableFallback(failed(5), T, { ...on, enabled: false }) === false);
  check("fb-enable: heal in flight -> false (shares shouldHeal guard)", (() => { const s = failed(3); s.healInFlight = true; return shouldEnableFallback(s, T, on); })() === false);
  check("fb-enable: within heal cooldown -> false (shares shouldHeal guard)",
    (() => { const s = failed(3); s.lastHealAt = T - 1 * MIN; return shouldEnableFallback(s, T, on); })() === false);

  // shouldDisableFallback
  check("fb-disable: active + system lookup ok -> true", (() => { const s = freshHealState(); s.fallbackActive = true; return shouldDisableFallback(s, true); })() === true);
  check("fb-disable: active but system lookup failing -> false", (() => { const s = freshHealState(); s.fallbackActive = true; return shouldDisableFallback(s, false); })() === false);
  check("fb-disable: not active -> false", (() => { const s = freshHealState(); return shouldDisableFallback(s, true); })() === false);
}


// ── F3: post-incident recovery notice — pure bookkeeping ────────────────────
{
  check("notice-const: DNS_RECOVERY_NOTICE_MS is 10 minutes", DNS_RECOVERY_NOTICE_MS === 10 * 60_000);

  // streak bookkeeping: set on first failure, kept, cleared on success
  const s = freshHealState();
  check("streak: fresh state has no streak", s.streakStartedAt === 0);
  recordNetworkFailure(s, T);
  check("streak: stamped on the FIRST failure", s.streakStartedAt === T);
  recordNetworkFailure(s, T + 100);
  recordNetworkFailure(s, T + 200);
  check("streak: NOT overwritten by later failures", s.streakStartedAt === T && s.consecutiveFailures === 3);
  recordSuccess(s);
  check("streak: cleared on success", s.streakStartedAt === 0 && s.consecutiveFailures === 0);
  recordNetworkFailure(s, T + 500);
  check("streak: a fresh streak re-stamps from the new first failure", s.streakStartedAt === T + 500);

  // recoverySummary
  check("summary: no streak -> null", recoverySummary(freshHealState(), T) === null);
  const short = freshHealState();
  recordNetworkFailure(short, T);
  check("summary: short streak (< 10 min) -> null", recoverySummary(short, T + 9 * MIN) === null);
  check("summary: just under the threshold -> null", recoverySummary(short, T + DNS_RECOVERY_NOTICE_MS - 1) === null);
  const long = freshHealState();
  recordNetworkFailure(long, T);
  recordNetworkFailure(long, T + MIN);
  const r = recoverySummary(long, T + 11 * MIN);
  check("summary: >= threshold -> non-null with downMs + failures",
    r !== null && r.downMs === 11 * MIN && r.failures === 2, JSON.stringify(r));
  check("summary: exactly at the threshold -> non-null", recoverySummary(long, T + DNS_RECOVERY_NOTICE_MS) !== null);
  recordSuccess(long);
  check("summary: after a success the streak is gone -> null", recoverySummary(long, T + 60 * MIN) === null);
}

console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
