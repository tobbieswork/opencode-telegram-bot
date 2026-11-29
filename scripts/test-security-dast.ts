/**
 * Unit test: T8 DAST target/RoE validation — the pure logic in
 * src/security/dast.ts (address classification, layered host gate, RoE
 * parsing/policy, redirect gate, opt-ins) plus the command-layer
 * parseSecurityArgs --dast handling and checkDastTarget (fake resolver —
 * no live network).
 *
 *  D0  classifyAddress — public / loopback / private / deny (IPv4 + IPv6)
 *  D1  ipInCidr — exact IP, CIDR inside/outside, malformed
 *  D2  parseDastRoe — hosts, methods, rps, loopback/private opt-ins
 *  D3  checkDastRoe — write methods refused, rps ceiling, empty RoE
 *  D4  checkResolvedHost — layered policy (denylist > hard-deny > opt-in >
 *      allowlist)
 *  D5  checkRedirectLocation — allowlist + denylist + protocol
 *  D6  deriveOptIns / allowlistFor / effectiveLimits / dastMethods
 *  D7  parseSecurityArgs --dast — position, missing args, single-dast reject
 *  D8  checkDastTarget — URL scheme, unresolvable, metadata IP, loopback
 *      opt-in via RoE, write-method RoE, rps ceiling, ok path
 *  D9  secr/secdx callback round-trip + byte cap
 *
 * Run:  npx tsx scripts/test-security-dast.ts
 */
import {
  DAST_DEFAULTS,
  allowlistFor,
  checkDastRoe,
  checkRedirectLocation,
  checkResolvedHost,
  classifyAddress,
  dastMethods,
  deriveOptIns,
  effectiveLimits,
  ipInCidr,
  parseDastRoe,
} from "../src/security/dast.js";
import { secRoeCb, secRoeCancelCb } from "../src/security/run.js";
import { checkDastTarget, parseSecurityArgs, _setDastResolverForTest } from "../src/commands/security.js";
import type { Bot } from "../src/bot.js";
import type { Config } from "../src/config.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

// ── D0: classifyAddress ─────────────────────────────────────────────────────
{
  const t: [string, string][] = [
    // public
    ["93.184.216.34", "public"],
    ["8.8.8.8", "public"],
    ["203.0.112.1", "public"], // just below TEST-NET-3
    ["2001:4860:4860::8888", "public"],
    ["2606:4700::1111", "public"],
    // loopback
    ["127.0.0.1", "loopback"],
    ["127.8.9.10", "loopback"],
    ["::1", "loopback"],
    // private (RFC1918 / ULA / NAT64)
    ["10.1.2.3", "private"],
    ["172.16.0.1", "private"],
    ["172.31.255.255", "private"],
    ["192.168.1.1", "private"],
    ["fc00::1", "private"],
    ["fd12:3456::1", "private"],
    ["64:ff9b::1", "private"],
    ["::ffff:10.0.0.1", "private"], // IPv4-mapped private
    // hard deny
    ["169.254.169.254", "deny"], // cloud metadata
    ["169.254.0.1", "deny"],
    ["0.0.0.0", "deny"],
    ["0.1.2.3", "deny"],
    ["100.64.0.1", "deny"], // CGNAT
    ["100.127.255.255", "deny"],
    ["192.0.2.1", "deny"], // TEST-NET-1
    ["198.18.0.1", "deny"],
    ["198.19.255.255", "deny"],
    ["198.51.100.7", "deny"], // TEST-NET-2
    ["203.0.113.1", "deny"], // TEST-NET-3
    ["224.0.0.1", "deny"], // multicast
    ["239.255.255.255", "deny"],
    ["240.0.0.1", "deny"], // reserved
    ["255.255.255.255", "deny"],
    ["fe80::1", "deny"], // IPv6 link-local
    ["ff02::1", "deny"], // IPv6 multicast
    ["::", "deny"], // unspecified
    ["2001:db8::1", "deny"], // documentation
  ];
  for (const [ip, kind] of t) {
    const got = classifyAddress(ip);
    check(`D0: ${ip} → ${kind}`, got === kind, `got ${got}`);
  }
}

// ── D1: ipInCidr ────────────────────────────────────────────────────────────
{
  check("D1: exact IP match", ipInCidr("10.0.0.1", "10.0.0.1"));
  check("D1: CIDR inside", ipInCidr("10.1.2.3", "10.0.0.0/8"));
  check("D1: CIDR boundary in", ipInCidr("10.255.255.255", "10.0.0.0/8"));
  check("D1: CIDR boundary out", !ipInCidr("11.0.0.1", "10.0.0.0/8"));
  check("D1: /32", ipInCidr("169.254.169.254", "169.254.169.254/32") && !ipInCidr("169.254.169.253", "169.254.169.254/32"));
  check("D1: partial-octet CIDR", ipInCidr("192.168.1.50", "192.168.1.0/24") && !ipInCidr("192.168.2.1", "192.168.1.0/24"));
  check("D1: bad mask", !ipInCidr("1.2.3.4", "1.2.3.4/33"));
  check("D1: bad IP", !ipInCidr("not-an-ip", "10.0.0.0/8"));
}

// ── D2: parseDastRoe ────────────────────────────────────────────────────────
{
  const p = parseDastRoe("Read-only GET/HEAD probing of api.example.com and app.example.com:8080, 2 rps, no writes.");
  check("D2: hosts extracted", p.hosts.includes("api.example.com") && p.hosts.includes("app.example.com"), JSON.stringify(p.hosts));
  check("D2: port stripped", p.hosts.every((h) => !h.includes(":")));
  check("D2: methods extracted", p.methods.includes("GET") && p.methods.includes("HEAD") && p.methods.length === 2, JSON.stringify(p.methods));
  check("D2: rps extracted", p.rps === 2);
  check("D2: no loopback opt-in", p.loopbackOptIn === false);

  const p2 = parseDastRoe("Probe the localstack at 127.0.0.1 and 192.168.0.0/16 (localhost ok).");
  check("D2: loopback opt-in via 127.x", p2.loopbackOptIn);
  check("D2: loopback opt-in via localhost", parseDastRoe("localhost is fine").loopbackOptIn);
  check("D2: loopback opt-in via ::1", parseDastRoe("use ::1").loopbackOptIn);
  check("D2: private opt-in via 192.168.x", p2.privateOptIn);
  check("D2: private opt-in via 172.16", parseDastRoe("172.16.5.9 is ours").privateOptIn);
  check("D2: private opt-in via 10.x", parseDastRoe("10.20.30.40 only").privateOptIn);
  check("D2: no private opt-in for public", !parseDastRoe("93.184.216.34").privateOptIn);
}

// ── D3: checkDastRoe ────────────────────────────────────────────────────────
{
  check("D3: empty RoE refused", checkDastRoe("").ok === false);
  check("D3: whitespace RoE refused", checkDastRoe("   ").ok === false);
  const w = checkDastRoe("POST /api/login allowed");
  check("D3: write method refused", w.ok === false && w.ok === false && (w.ok === false ? w.error.includes("POST") : false));
  for (const m of ["PUT", "PATCH", "DELETE", "TRACE"]) {
    const r = checkDastRoe(`${m} ok`);
    check(`D3: ${m} refused`, r.ok === false);
  }
  check("D3: OPTIONS allowed", checkDastRoe("OPTIONS and GET").ok === true);
  const fast = checkDastRoe("10 rps is fine");
  check("D3: rps above ceiling refused", fast.ok === false && (fast.ok === false ? fast.error.includes("ceiling") : false));
  check("D3: rps at ceiling ok", checkDastRoe("5 rps").ok === true);
  check("D3: rps below ceiling ok", checkDastRoe("2 rps").ok === true);
  check("D3: default maxRps honored", checkDastRoe("6 rps", { maxRps: 3 }).ok === false);
}

// ── D4: checkResolvedHost (layered policy) ──────────────────────────────────
{
  const base = { loopbackOptIn: false, privateOptIn: false, denylist: [] as string[], allowlist: [] as string[] };
  check("D4: public host allowed", checkResolvedHost("api.example.com", ["93.184.216.34"], base).ok === true);
  check("D4: no resolution refused", checkResolvedHost("gone.example", [], base).ok === false);

  // hard-deny beats everything
  const md = checkResolvedHost("meta.example", ["169.254.169.254"], { ...base, loopbackOptIn: true, privateOptIn: true, denylist: [], allowlist: ["meta.example"] });
  check("D4: metadata IP refused even with opt-ins + allowlist", md.ok === false);
  check("D4: refusal carries the address", !md.ok && md.refused.some((r) => r.address === "169.254.169.254" && r.reason.includes("hard-deny")));

  // loopback / private need opt-ins
  check("D4: loopback refused without opt-in", checkResolvedHost("localhost", ["127.0.0.1"], base).ok === false);
  const lb = checkResolvedHost("localhost", ["127.0.0.1"], { ...base, loopbackOptIn: true });
  check("D4: loopback allowed with opt-in", lb.ok === true);
  check("D4: private refused without opt-in", checkResolvedHost("intranet", ["192.168.1.10"], base).ok === false);
  check("D4: private allowed with opt-in", checkResolvedHost("intranet", ["192.168.1.10"], { ...base, privateOptIn: true }).ok === true);
  check("D4: loopback opt-in does not cover private", checkResolvedHost("intranet", ["192.168.1.10"], { ...base, loopbackOptIn: true }).ok === false);

  // mixed: one bad address refuses the host
  const mixed = checkResolvedHost("dual.example", ["93.184.216.34", "169.254.169.254"], base);
  check("D4: mixed addrs → refused", mixed.ok === false && !mixed.ok && mixed.refused.length === 1);

  // denylist beats allowlist and opt-ins
  const dl = checkResolvedHost("evil.example", ["93.184.216.34"], { ...base, allowlist: ["evil.example"], denylist: ["evil.example"] });
  check("D4: denylist beats allowlist", dl.ok === false && dl.error.includes("denylist"));
  const dlIp = checkResolvedHost("any.example", ["10.0.0.5"], { ...base, privateOptIn: true, denylist: ["10.0.0.0/8"] });
  check("D4: CIDR denylist beats private opt-in", dlIp.ok === false);

  // allowlist (when non-empty) gates the name
  check("D4: allowlist gates host name", checkResolvedHost("other.example", ["93.184.216.34"], { ...base, allowlist: ["api.example.com"] }).ok === false);
  check("D4: allowlisted host passes", checkResolvedHost("api.example.com", ["93.184.216.34"], { ...base, allowlist: ["api.example.com"] }).ok === true);
}

// ── D5: checkRedirectLocation ───────────────────────────────────────────────
{
  const allow = { hosts: ["api.example.com"], denylist: ["bad.example.com"] };
  check("D5: same-host redirect ok", checkRedirectLocation("https://api.example.com/x", allow).ok === true);
  check("D5: off-allowlist refused", checkRedirectLocation("https://evil.example/x", allow).ok === false);
  check("D5: denylisted refused", checkRedirectLocation("https://bad.example.com/x", allow).ok === false);
  check("D5: non-http protocol refused", checkRedirectLocation("ftp://api.example.com/x", allow).ok === false);
  check("D5: unparseable refused", checkRedirectLocation("not a url", allow).ok === false);
  check("D5: empty allowlist refuses everything", checkRedirectLocation("https://api.example.com/x", { hosts: [], denylist: [] }).ok === false);
}

// ── D6: opt-ins / allowlist / limits / methods ──────────────────────────────
{
  const roe = parseDastRoe("probe 127.0.0.1 and 10.0.0.0/8, 2 rps");
  const ins = deriveOptIns("127.0.0.1", roe);
  check("D6: URL naming loopback → opt-in", ins.loopbackOptIn && ins.privateOptIn); // roe names 10.0.0.0/8
  const ins2 = deriveOptIns("api.example.com", parseDastRoe("GET only"));
  check("D6: public URL, plain RoE → no opt-ins", !ins2.loopbackOptIn && !ins2.privateOptIn);

  check("D6: allowlist = target + roe hosts", JSON.stringify(allowlistFor("Api.Example.com", parseDastRoe("also extra.example.com"))) === JSON.stringify(["api.example.com", "extra.example.com"]));

  check("D6: no rps in RoE → S3 default", effectiveLimits(null).rps === DAST_DEFAULTS.maxRps);
  check("D6: rps in RoE tightens", effectiveLimits(2).rps === 2);
  check("D6: rps cannot loosen (clamped)", effectiveLimits(99).rps === DAST_DEFAULTS.maxRps);
  check("D6: limits carry the S3 constants", JSON.stringify(effectiveLimits(2)) === JSON.stringify({ rps: 2, requestTimeoutSec: 10, runCapMin: 30, burstWindow: 10, burst5xxStop: 10 }));

  check("D6: methods default GET/HEAD", JSON.stringify(dastMethods(parseDastRoe("read-only"))) === JSON.stringify(["GET", "HEAD"]));
  check("D6: RoE OPTIONS appended", JSON.stringify(dastMethods(parseDastRoe("GET + OPTIONS"))) === JSON.stringify(["GET", "HEAD", "OPTIONS"]));
  check("D6: no duplicates", JSON.stringify(dastMethods(parseDastRoe("GET GET HEAD"))) === JSON.stringify(["GET", "HEAD"]));
}

// ── D7: parseSecurityArgs --dast ────────────────────────────────────────────
{
  const a = parseSecurityArgs("/repo --dast http://t.example/ --roe read-only");
  check("D7: path + --dast", a.ok === true && !a.discipline && a.targetArg === "/repo" && a.dastUrl === "http://t.example/" && a.dastRoe === "read-only");
  const b = parseSecurityArgs("sca /repo --dast http://t/ --roe r");
  check("D7: disc + path + --dast", b.ok === true && b.discipline === "sca" && b.targetArg === "/repo" && b.dastUrl === "http://t/");
  const a2 = parseSecurityArgs("/repo --dast http://t.example/ read-only");
  check("D7: RoE without --roe → error (spec shape is --roe <text>)", a2.ok === false && a2.reason === "dast: missing URL or RoE");
  const c = parseSecurityArgs("/repo --dast");
  check("D7: --dast missing args → error", c.ok === false && c.reason === "dast: missing URL or RoE");
  const d = parseSecurityArgs("/repo --dast http://t/");
  check("D7: --dast missing RoE → error", d.ok === false && d.reason === "dast: missing URL or RoE");
  const e = parseSecurityArgs("dast /repo --dast http://t/ r");
  check("D7: single dast needs --dast anyway → error", e.ok === false && e.reason === "dast: missing URL or RoE");
  const f = parseSecurityArgs("/repo");
  check("D7: plain path unaffected", f.ok === true && !f.dastUrl);
  const g = parseSecurityArgs("a b c d --dast http://t/ --roe r");
  check("D7: too many args still errors", g.ok === false && g.reason === "too many args");
}

// ── D8: checkDastTarget (fake resolver — no live network) ──────────────────
{
  const resolver = async (host: string): Promise<string[]> => {
    const table: Record<string, string[]> = {
      "victim.example": ["93.184.216.34"],
      "meta.example": ["169.254.169.254"],
      "loop": ["127.0.0.1"],
      "intra": ["192.168.1.10"],
      "denied.example": ["8.8.4.4"],
      "gone.example": [],
    };
    if (host === "boom") throw new Error("ENOTFOUND");
    return table[host] ?? [];
  };
  _setDastResolverForTest(resolver);
  const fakeBot = (over: Partial<Config> = {}) =>
    ({ cfg: { dastHosts: [], dastDeny: [], dastDefaultRps: 5, ...over } }) as unknown as Bot;

  const r1 = await checkDastTarget(fakeBot(), "ftp://victim.example/", "read-only", "en");
  check("D8: non-http scheme refused", r1.ok === false && r1.ok === false && r1.error.includes("http/https"));

  const r2 = await checkDastTarget(fakeBot(), "http://nohost", "read-only", "en");
  check("D8: unparseable URL refused", r2.ok === false);

  const r3 = await checkDastTarget(fakeBot(), "http://meta.example/", "read-only", "en");
  check("D8: metadata IP refused", r3.ok === false && r3.ok === false && r3.error.includes("refused"));

  const r4 = await checkDastTarget(fakeBot(), "http://loop/", "read-only", "en");
  check("D8: loopback resolved, not named → refused", r4.ok === false);

  const r5 = await checkDastTarget(fakeBot(), "http://loop/", "read-only on 127.0.0.1", "en");
  check("D8: loopback opt-in via RoE → allowed", r5.ok === true && r5.ok === true && r5.dast.loopbackOptIn === true);
  check("D8: opt-in recorded in config", r5.ok === true && r5.dast.resolved[0].addresses[0].kind === "loopback");

  const r6 = await checkDastTarget(fakeBot(), "http://intra/", "probe 192.168.0.0/16", "en");
  check("D8: private opt-in via RoE → allowed", r6.ok === true);

  const r7 = await checkDastTarget(fakeBot(), "http://victim.example/", "POST ok", "en");
  check("D8: write-method RoE refused", r7.ok === false && r7.ok === false && r7.error.includes("RoE violates"));

  const r8 = await checkDastTarget(fakeBot(), "http://victim.example/", "10 rps", "en");
  check("D8: rps over ceiling refused", r8.ok === false && r8.ok === false && r8.error.includes("ceiling"));

  const r9 = await checkDastTarget(fakeBot({ dastDeny: ["denied.example"] }), "http://denied.example/", "read-only", "en");
  check("D8: denylisted host refused", r9.ok === false);

  const r10 = await checkDastTarget(fakeBot({ dastHosts: ["other.example"] }), "http://victim.example/", "read-only", "en");
  check("D8: allowlist (non-empty) gates target host", r10.ok === false);

  const r11 = await checkDastTarget(fakeBot(), "http://gone.example/", "read-only", "en");
  check("D8: unresolvable host refused", r11.ok === false);

  const r12 = await checkDastTarget(fakeBot(), "http://boom/", "read-only", "en");
  check("D8: resolver error → refused cleanly", r12.ok === false);

  const r13 = await checkDastTarget(fakeBot({ dastDefaultRps: 2 }), "http://victim.example/", "read-only GET", "en");
  check("D8: ok path → config populated", r13.ok === true && r13.ok === true &&
    r13.dast.targetUrl === "http://victim.example/" &&
    r13.dast.roe === "read-only GET" &&
    r13.dast.roeConfirmed === false &&
    r13.dast.methods.join(",") === "GET,HEAD" &&
    r13.dast.allowlist.includes("victim.example") &&
    r13.dast.rps === 2 && // default rps from config (RoE states none)
    r13.dast.resolved.length === 1);
  _setDastResolverForTest(null);
}

// ── D9: RoE callback wire format ────────────────────────────────────────────
{
  const runId = "sec-lz0abc12-1a2b";
  const e1 = secRoeCb.encode({ runId });
  check("D9: secr wire form", e1 === `secr:${runId}`);
  check("D9: secr decodes", JSON.stringify(secRoeCb.decode(runId)) === JSON.stringify({ runId }));
  check("D9: secr byte cap", Buffer.byteLength(e1) <= 64, `${Buffer.byteLength(e1)}B`);
  const e2 = secRoeCancelCb.encode({ runId });
  check("D9: secdx wire form", e2 === `secdx:${runId}`);
  check("D9: secdx decodes", JSON.stringify(secRoeCancelCb.decode(runId)) === JSON.stringify({ runId }));
  check("D9: secdx byte cap", Buffer.byteLength(e2) <= 64);
  check("D9: empty runId refused", secRoeCb.decode("") === null);
}

if (failures) {
  console.error(`\n${failures} FAILURE(S) in test-security-dast`);
  process.exit(1);
}
console.log("\nALL PASSED — test-security-dast");
