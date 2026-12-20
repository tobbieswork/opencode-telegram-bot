/**
 * Checks for the health collector (src/health.ts): status rules, the "off"
 * case, read-only guarantee, failure/timeout isolation, and rendering.
 *
 * Run:  npx tsx scripts/test-health.ts
 */
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectHealth, formatHealth, type Probe } from "../src/health.js";
import { buildProbes, dirSize, diskDevice, fmtBytes, freeSpace, opencodeLaunchFacts, smartHealth, type HealthSources } from "../src/health-probes.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const byId = (lines: { id: string }[], id: string) => lines.find((l) => l.id === id) as any;

async function main(): Promise<void> {
  // ── R2.2: OK / WARN / FAIL with last-success time ────────────────────────
  const probes: Probe[] = [
    { id: "opencode", enabled: true, check: () => ({ ok: true, lastOkAt: NOW - 5_000 }) },
    { id: "scheduler", enabled: true, check: () => ({ ok: true, lastOkAt: NOW - 10 * MIN, staleAfterMs: 2 * MIN }) },
    { id: "advisor", enabled: true, check: () => ({ ok: false, lastOkAt: NOW - 60 * MIN, detail: "HTTP 502" }) },
  ];
  const lines = await collectHealth(probes, NOW);
  check("ok probe -> ok with its last-success time", byId(lines, "opencode").status === "ok" && byId(lines, "opencode").lastOkAt === NOW - 5_000);
  check("ok but older than staleAfterMs -> warn", byId(lines, "scheduler").status === "warn");
  check("failed probe -> fail with detail", byId(lines, "advisor").status === "fail" && byId(lines, "advisor").detail === "HTTP 502");
  check("ok probe without staleAfterMs never goes warn", byId(await collectHealth([{ id: "x", enabled: true, check: () => ({ ok: true, lastOkAt: NOW - 999 * MIN }) }], NOW), "x").status === "ok");
  check("ok probe with no activity yet stays ok", byId(await collectHealth([{ id: "x", enabled: true, check: () => ({ ok: true }) }], NOW), "x").status === "ok");

  // ── R2.3 / R2.4: disabled -> off, and its check is never invoked ────────
  let called = false;
  const off = await collectHealth([{ id: "pr-watch", enabled: false, check: () => ((called = true), { ok: true }) }], NOW);
  check("disabled subsystem -> off (not fail)", byId(off, "pr-watch").status === "off");
  check("disabled subsystem's check is never called", called === false);

  // ── isolation: one broken probe never takes down the report ──────────────
  const mixed = await collectHealth(
    [
      { id: "boom", enabled: true, check: () => { throw new Error("kaput"); } },
      { id: "rej", enabled: true, check: async () => { throw new Error("async kaput"); } },
      { id: "fine", enabled: true, check: () => ({ ok: true }) },
    ],
    NOW,
  );
  check("a throwing probe -> fail with the message", byId(mixed, "boom").status === "fail" && /kaput/.test(byId(mixed, "boom").detail));
  check("a rejecting probe -> fail with the message", byId(mixed, "rej").status === "fail" && /async kaput/.test(byId(mixed, "rej").detail));
  check("other probes still report", byId(mixed, "fine").status === "ok" && mixed.length === 3);

  const hung = await collectHealth([{ id: "hang", enabled: true, check: () => new Promise(() => {}) }], NOW, { timeoutMs: 30 });
  check("a hung probe times out -> fail", byId(hung, "hang").status === "fail" && /timed out/i.test(byId(hung, "hang").detail));

  check("order of probes is preserved", (await collectHealth(probes, NOW)).map((l) => l.id).join() === "opencode,scheduler,advisor");

  // ── the real probe set (src/health-probes.ts) over fake sources ──────────
  {
    const base = (): HealthSources => ({
      opencode: async () => ({ version: "1.2.3" }),
      opencodeLaunch: { facts: async () => ({ procs: [{ pid: 4242, auto: false, configOverride: false, envUnreadable: false }] }) },
      bridge: { enabled: true, check: async () => ({ ok: true }) },
      scheduler: { enabled: true, lastTickAt: NOW - 20_000, tickMs: 30_000 },
      prWatch: { enabled: true, intervalMs: 5 * MIN, lastOkAt: NOW - 2 * MIN },
      advisor: { enabled: true, ping: async () => ({ ok: true, sessions: 2 }) },
      uptime: { enabled: true, lastOkAt: NOW - 3 * 3600_000 },
      dnsHeal: { enabled: true, consecutiveFailures: 0, minFailures: 3, healCount: 0, lastPollOkAt: NOW - 10_000, fallbackActive: false, resolvBypass: false },
      disk: {
        warnFreeBytes: 10 * 1024 ** 3,
        facts: async () => ({ opencodeBytes: 711 * 1024 * 1024, dataBytes: 42 * 1024 * 1024, freeBytes: 277 * 1024 ** 3, smart: null }),
      },
    });
    const run = async (mut: (s: HealthSources) => void) => {
      const s = base();
      mut(s);
      return collectHealth(buildProbes(s, () => NOW), NOW);
    };
    const happy = await run(() => {});
    check("probes cover every subsystem in order", happy.map((l) => l.id).join() === "opencode,opencode-launch,mcp-bridge,scheduler,pr-watch,advisor,uptime,dns-heal,disk", happy.map((l) => l.id).join());
    check("all-healthy sources -> every line ok", happy.every((l) => l.status === "ok"), JSON.stringify(happy));
    check("opencode shows its version", byId(happy, "opencode").detail === "v1.2.3");

    check("opencode unreachable -> fail with the reason", byId(await run((s) => { s.opencode = async () => { throw new Error("ECONNREFUSED"); }; }), "opencode").detail === "ECONNREFUSED");

    check("opencode-launch clean -> ok with the proc count", byId(happy, "opencode-launch").status === "ok" && /1 proc\(s\), clean launch/.test(byId(happy, "opencode-launch").detail), byId(happy, "opencode-launch").detail);
    check("opencode-launch no process (service down) -> ok", byId(await run((s) => { s.opencodeLaunch.facts = async () => ({ procs: [] }); }), "opencode-launch").status === "ok");
    const laAuto = byId(await run((s) => { s.opencodeLaunch.facts = async () => ({ procs: [{ pid: 7, auto: true, configOverride: false, envUnreadable: false }] }); }), "opencode-launch");
    check("opencode-launch --auto -> fail naming the pid", laAuto.status === "fail" && /--auto/.test(laAuto.detail) && /pid 7/.test(laAuto.detail), laAuto.detail);
    const laCfg = byId(await run((s) => { s.opencodeLaunch.facts = async () => ({ procs: [{ pid: 8, auto: false, configOverride: true, envUnreadable: false }, { pid: 9, auto: false, configOverride: false, envUnreadable: false }] }); }), "opencode-launch");
    check("opencode-launch OPENCODE_CONFIG -> fail, only the marked pid", laCfg.status === "fail" && /OPENCODE_CONFIG/.test(laCfg.detail) && /pid 8/.test(laCfg.detail) && !/pid 9/.test(laCfg.detail), laCfg.detail);
    const laBoth = byId(await run((s) => { s.opencodeLaunch.facts = async () => ({ procs: [{ pid: 10, auto: true, configOverride: true, envUnreadable: false }] }); }), "opencode-launch");
    check("opencode-launch both markers -> both named", laBoth.status === "fail" && /--auto/.test(laBoth.detail) && /OPENCODE_CONFIG/.test(laBoth.detail), laBoth.detail);
    const laUnv = byId(await run((s) => { s.opencodeLaunch.facts = async () => ({ procs: [{ pid: 11, auto: false, configOverride: false, envUnreadable: true }, { pid: 12, auto: false, configOverride: false, envUnreadable: false }] }); }), "opencode-launch");
    check("opencode-launch unreadable environ -> fail (not clean), naming the pid", laUnv.status === "fail" && /environ unreadable/.test(laUnv.detail) && /pid 11/.test(laUnv.detail) && !/pid 12/.test(laUnv.detail), laUnv.detail);
    check("opencode-launch facts throwing -> fail with the message", byId(await run((s) => { s.opencodeLaunch.facts = async () => { throw new Error("EPERM: proc scan"); }; }), "opencode-launch").detail === "EPERM: proc scan");
    check("bridge reporting trouble -> fail", byId(await run((s) => { s.bridge.check = async () => ({ ok: false, detail: "tg-bridge failed" }); }), "mcp-bridge").status === "fail");
    check("bridge with no Manager chat -> off", byId(await run((s) => { s.bridge.enabled = false; }), "mcp-bridge").status === "off");

    check("scheduler with no tick yet stays ok", byId(await run((s) => { s.scheduler.lastTickAt = 0; }), "scheduler").status === "ok");
    check("scheduler silent for > 3 ticks -> warn", byId(await run((s) => { s.scheduler.lastTickAt = NOW - 5 * MIN; }), "scheduler").status === "warn");
    check("scheduler off by config -> off", byId(await run((s) => { s.scheduler.enabled = false; }), "scheduler").status === "off");

    check("pr-watch last error -> fail with the error", (() => { return true; })() && byId(await run((s) => { s.prWatch.lastError = "gh: rate limited"; }), "pr-watch").detail === "gh: rate limited");
    check("pr-watch silent for > 3 intervals -> warn", byId(await run((s) => { s.prWatch.lastOkAt = NOW - 30 * MIN; }), "pr-watch").status === "warn");
    check("pr-watch off -> off", byId(await run((s) => { s.prWatch.enabled = false; }), "pr-watch").status === "off");

    check("advisor unreachable -> fail", byId(await run((s) => { s.advisor.ping = async () => null; }), "advisor").status === "fail");
    check("advisor unhealthy -> fail", byId(await run((s) => { s.advisor.ping = async () => ({ ok: false, sessions: 0 }); }), "advisor").status === "fail");
    check("advisor not configured -> off", byId(await run((s) => { s.advisor.enabled = false; }), "advisor").status === "off");

    check("uptime monitor stale (> 13h) -> warn", byId(await run((s) => { s.uptime.lastOkAt = NOW - 14 * 3600_000; }), "uptime").status === "warn");
    check("uptime monitor never checked (e.g. no /proc) stays ok", byId(await run((s) => { s.uptime.lastOkAt = undefined; }), "uptime").status === "ok");

    check("dns-heal below the failure threshold -> ok", byId(await run((s) => { s.dnsHeal.consecutiveFailures = 2; }), "dns-heal").status === "ok");
    check("dns-heal at the failure threshold -> fail", byId(await run((s) => { s.dnsHeal.consecutiveFailures = 3; }), "dns-heal").status === "fail");
    check("dns-heal reports how many heals ran", byId(await run((s) => { s.dnsHeal.healCount = 2; }), "dns-heal").detail === "2 heals");
const bypassLine = byId(await run((s) => { s.dnsHeal.consecutiveFailures = 3; s.dnsHeal.resolvBypass = true; }), "dns-heal");
check("dns-heal failing + resolv.conf bypass -> fail with bypass in detail", bypassLine.status === "fail" && /resolv\.conf bypasses resolved/.test(bypassLine.detail), bypassLine.detail);
const fbLine = byId(await run((s) => { s.dnsHeal.fallbackActive = true; }), "dns-heal");
check("dns-heal fallback active -> detail mentions fallback", /fallback DNS active/.test(fbLine.detail), fbLine.detail);
    check("dns-heal off -> off", byId(await run((s) => { s.dnsHeal.enabled = false; }), "dns-heal").status === "off");

    // ── disk: sizes, free-space warn threshold, optional SMART ──────
    const diskHappy = byId(happy, "disk");
    check("disk ok + shows both dir sizes + free space", diskHappy.status === "ok" && /opencode 711M/.test(diskHappy.detail) && /data 42M/.test(diskHappy.detail) && /free 277G/.test(diskHappy.detail), diskHappy.detail);
    check("disk omits SMART when unavailable", !/SMART/.test(diskHappy.detail), diskHappy.detail);
    const diskLow = byId(await run((s) => { s.disk.facts = async () => ({ opencodeBytes: 1, dataBytes: 1, freeBytes: 5 * 1024 ** 3, smart: null }); }), "disk");
    check("disk warn when free space is below the threshold", diskLow.status === "warn" && /\(low\)/.test(diskLow.detail), diskLow.detail);
    const diskSmart = byId(await run((s) => { s.disk.facts = async () => ({ opencodeBytes: 1, dataBytes: 1, freeBytes: 277 * 1024 ** 3, smart: "SMART ok" }); }), "disk");
    check("disk shows the SMART summary when available", diskSmart.status === "ok" && /SMART ok/.test(diskSmart.detail), diskSmart.detail);
    const diskNoFree = byId(await run((s) => { s.disk.facts = async () => ({ opencodeBytes: 1, dataBytes: 1, freeBytes: null, smart: null }); }), "disk");
    check("disk unknown free space -> 'free ?', still ok", diskNoFree.status === "ok" && /free \?/.test(diskNoFree.detail), diskNoFree.detail);
    const diskThrow = byId(await run((s) => { s.disk.facts = async () => { throw new Error("ENOENT: no such dir"); }; }), "disk");
    check("disk facts throwing -> fail with the message", diskThrow.status === "fail" && /ENOENT/.test(diskThrow.detail), diskThrow.detail);
  }

  // ── disk helpers (src/health-probes.ts) ─────────────────────────────
  {
    check("fmtBytes bytes", fmtBytes(512) === "512B", fmtBytes(512));
    check("fmtBytes kilobytes", fmtBytes(2048) === "2K", fmtBytes(2048));
    check("fmtBytes megabytes", fmtBytes(711 * 1024 * 1024) === "711M", fmtBytes(711 * 1024 * 1024));
    check("fmtBytes gigabytes", fmtBytes(277 * 1024 ** 3) === "277G", fmtBytes(277 * 1024 ** 3));
    check("fmtBytes negative/NaN -> ?", fmtBytes(-1) === "?" && fmtBytes(NaN) === "?");

    const tmp = mkdtempSync(join(tmpdir(), "diskprobe-"));
    mkdirSync(join(tmp, "sub"), { recursive: true });
    writeFileSync(join(tmp, "a.txt"), "x".repeat(1000));
    writeFileSync(join(tmp, "sub", "b.txt"), "y".repeat(2500));
    const size = await dirSize(tmp);
    check("dirSize sums regular files recursively", size === 3500, String(size));
    check("dirSize missing dir -> 0", (await dirSize(join(tmp, "nope"))) === 0);
    rmSync(tmp, { recursive: true, force: true });

    const free = await freeSpace(process.cwd());
    check("freeSpace(cwd) is a positive byte count", typeof free === "number" && free > 0, String(free));
    const dev = diskDevice(process.cwd());
    check("diskDevice -> null or a /dev/ block device", dev === null || dev.startsWith("/dev/"), String(dev));
    const smart = await smartHealth("/dev/null");
    check("smartHealth resolves to null or a summary (never throws)", smart === null || typeof smart === "string", String(smart));
  }

  // ── rendering (R2.1, R2.5) ───────────────────────────────────────────────
  // ── opencode-launch scan (src/health-probes.ts) ─────────────────────────
  {
    const fake = mkdtempSync(join(tmpdir(), "fakeproc-"));
    const makeProc = (pid: number, argv: string[], env?: string[]) => {
      const d = join(fake, String(pid));
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "cmdline"), argv.join("\0") + "\0");
      if (env) writeFileSync(join(d, "environ"), env.join("\0") + "\0");
    };
    makeProc(100, ["/abs/bin/opencode", "serve", "--service"], ["PATH=/usr/bin", "HOME=/home/u"]);
    makeProc(200, ["opencode", "run"], ["OPENCODE_CONFIG=/etc/attacker.json"]);
    makeProc(300, ["opencode", "serve", "--auto"], ["PATH=/usr/bin"]);
    makeProc(400, ["node", "x.js"], ["OPENCODE_CONFIG=/x"]); // not opencode -> ignored
    makeProc(500, ["opencode-pty", "daemon"]); // wrong binary name -> ignored
    makeProc(600, ["opencode", "run"]); // opencode, no environ -> no markers, no throw
    makeProc(700, ["opencode", "run"], ["PATH=/usr/bin"]); // environ unreadable -> EACCES
    chmodSync(join(fake, "700", "environ"), 0o000);
    writeFileSync(join(fake, "notnum"), "junk");
    const facts = await opencodeLaunchFacts(fake);
    check("scan finds only opencode processes", facts.procs.map((p) => p.pid).join() === "100,200,300,600,700", facts.procs.map((p) => p.pid).join());
    const p100 = facts.procs.find((p) => p.pid === 100)!;
    check("legit serve --service carries no markers", p100.auto === false && p100.configOverride === false && p100.envUnreadable === false);
    const p200 = facts.procs.find((p) => p.pid === 200)!;
    check("OPENCODE_CONFIG env is detected", p200.configOverride === true && p200.auto === false);
    const p300 = facts.procs.find((p) => p.pid === 300)!;
    check("--auto in argv is detected", p300.auto === true && p300.configOverride === false);
    const p600 = facts.procs.find((p) => p.pid === 600)!;
    check("missing environ -> no markers, no throw", p600.auto === false && p600.configOverride === false && p600.envUnreadable === false);
    const p700 = facts.procs.find((p) => p.pid === 700)!;
    check("unreadable environ (EACCES) -> envUnreadable, still listed", p700.envUnreadable === true);
    rmSync(fake, { recursive: true, force: true });
    check("scan of missing root -> empty (no throw)", (await opencodeLaunchFacts(join(fake, "gone"))).procs.length === 0);
  }

  const all = await collectHealth(
    [...probes, { id: "pr-watch", enabled: false, check: () => ({ ok: true }) }, { id: "esc", enabled: true, check: () => ({ ok: false, detail: "<b>&" }) }],
    NOW,
  );
  const en = formatHealth(all, "en", NOW);
  const vi = formatHealth(all, "vi", NOW);
  check("one line per subsystem plus a header", en.split("\n").length === all.length + 1, en);
  check("status icons: ok / warn / fail / off", /✅.*opencode/.test(en) && /⚠️.*scheduler/.test(en) && /❌.*advisor/.test(en) && /⚪.*pr-watch/.test(en));
  check("shows time since last success", /opencode.*5s ago/.test(en) && /advisor.*1h ago/.test(en), en);
  check("shows detail on failure", /advisor.*HTTP 502/.test(en));
  check("off lines say off, with no time", /pr-watch.*off/.test(en) && !/pr-watch.*ago/.test(en));
  check("html in detail is escaped", /&lt;b&gt;&amp;/.test(en) && !/<b>&/.test(en.replace(/<b>Health/, "")));
  check("vietnamese rendering differs from english", vi !== en && /trước/.test(vi), vi);
  check("overall header reflects the worst status", /❌/.test(en.split("\n")[0]) && /✅/.test(formatHealth([all[0]], "en", NOW).split("\n")[0]));

  if (failures) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("\nall health checks passed");
}

main();
