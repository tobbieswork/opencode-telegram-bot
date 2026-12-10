/**
 * Checks the /vpn pure logic (src/vpn.ts): sessions-list parsing (connected /
 * stale-auth-failed / none), status derivation, arg parsing, the up poll
 * decision, the down command sequence, and the status/up/down orchestration
 * with a STUBBED command runner — this test never spawns openvpn3, sudo, or
 * touches the network.
 *
 * Run:  npx tsx scripts/test-vpn.ts
 */
import {
  parseSessionsList,
  isConnected,
  deriveStatus,
  parseVpnArg,
  upPollDecision,
  findDownTarget,
  disconnectCommands,
  extractFirstUrl,
  runVpnStatus,
  runVpnUp,
  runVpnDown,
  formatVpnStatus,
  formatVpnUpResult,
  formatVpnDownResult,
  vpnUsage,
  DEFAULT_VPN_PROFILE,
  VPN_WEB_AUTH_MARKER,
  type VpnRunner,
  type VpnCmd,
  type RunResult,
} from "../src/vpn.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

// ── fixtures: real openvpn3 sessions-list shapes (from the box) ─────────────
const CONNECTED = `
-----------------------------------------------------------------------------
        Path: /net/openvpn/v3/sessions/aaaabbbb11112222
     Created: 2026-12-10 08:00:00                       PID: 111
       Owner: phatnd12                               Device: tun0
 Config name: phatnd12-CADS.ovpn  (Config not available)
      Connected to: vpn.cads.example:443
      Status: Connection, Client connected
-----------------------------------------------------------------------------
`;
const STALE = `
-----------------------------------------------------------------------------
        Path: /net/openvpn/v3/sessions/a3e24868s5a50s4769sb3f9s4d63410a02cb
     Created: 2026-12-09 09:52:49                       PID: 3292114
       Owner: phatnd12                               Device:
 Config name: phatnd12-CADS.ovpn  (Config not available)
      Status: Connection, Client authentication failed: Authentication failed
-----------------------------------------------------------------------------
`;
const NONE = "";

// ── stub runner: scripted outputs, call recording ───────────────────────────
interface StubOpts {
  /** sessions-list outputs per call (index 0 = pre-check; the last one is reused once exhausted). */
  listOutputs: string[];
  /** Captured stdout of the spawned session-start (drives the SSO banner detection). */
  startStdout?: string;
  /** Exit code for `session-manage --disconnect`. */
  disconnectExit?: number;
  /** Exit code for `session-manage --cleanup`. */
  cleanupExit?: number;
  /** Exit code for the sudo resolved-restart. */
  sudoExit?: number;
  /** stdout of `openvpn3 log`. */
  logOutput?: string;
  /** Force every sessions-list call to fail with this exit code. */
  listExit?: number;
}

function makeStub(o: StubOpts): { runner: VpnRunner; calls: Array<{ cmd: string; args: string[] }>; spawned: VpnCmd[] } {
  const calls: Array<{ cmd: string; args: string[] }> = [];
  const spawned: VpnCmd[] = [];
  let li = 0;
  const ok = (stdout = ""): RunResult => ({ stdout, stderr: "", exit: 0, timedOut: false });
  const fail = (code: number): RunResult => ({ stdout: "", stderr: "", exit: code, timedOut: false });
  const runner: VpnRunner = {
    run: async (c: VpnCmd) => {
      calls.push({ cmd: c.cmd, args: c.args });
      if (c.cmd === "openvpn3" && c.args[0] === "sessions-list") {
        if (o.listExit !== undefined) return fail(o.listExit);
        const out = o.listOutputs[Math.min(li, Math.max(0, o.listOutputs.length - 1))] ?? "";
        li++;
        return ok(out);
      }
      if (c.cmd === "openvpn3" && c.args[0] === "log") return ok(o.logOutput ?? "");
      if (c.cmd === "openvpn3" && c.args[0] === "session-manage") {
        if (c.args[1] === "--cleanup") return o.cleanupExit !== undefined ? fail(o.cleanupExit) : ok();
        return o.disconnectExit !== undefined ? fail(o.disconnectExit) : ok();
      }
      if (c.cmd === "sudo") return o.sudoExit !== undefined ? fail(o.sudoExit) : ok();
      return ok();
    },
    spawn: (c: VpnCmd) => {
      spawned.push(c);
      return {
        readStdout: () => o.startStdout ?? "",
        onExit: () => new Promise<RunResult>(() => {}), // a live session-start never exits
        kill: () => {},
      };
    },
  };
  return { runner, calls, spawned };
}

/** Injectable clock: `now()` advances by tickMs on every awaited sleep. */
function clock(tickMs: number): { now: () => number; sleep: () => Promise<void> } {
  let t = 0;
  return { now: () => t, sleep: async () => { t += tickMs; } };
}

const SSO_BANNER = "Web based authentication required. Session running, awaiting external authentication.";
const AUTH_LOG = "2026-12-10 08:00:03 I | Redirecting to https://sso.cads.example/auth?code=abc for login";
const SSO_CFG = { ssoDeadlineMs: 90_000, timeoutMs: 120_000 };

// ── parseSessionsList ───────────────────────────────────────────────────────
{
  const c = parseSessionsList(CONNECTED);
  check("parse: connected → 1 session", c.length === 1, JSON.stringify(c));
  if (c.length === 1) {
    const s = c[0];
    check("parse: device tun0", s.device === "tun0", String(s.device));
    check("parse: peer captured", s.peer === "vpn.cads.example:443", String(s.peer));
    check("parse: config name", s.config === "phatnd12-CADS.ovpn", String(s.config));
    check("parse: status text", s.status === "Connection, Client connected", s.status);
    check("parse: isConnected true", isConnected(s));
  }

  const st = parseSessionsList(STALE);
  check("parse: stale → 1 session", st.length === 1, JSON.stringify(st));
  if (st.length === 1) {
    check("parse: stale device null", st[0].device === null, String(st[0].device));
    check("parse: stale peer null", st[0].peer === null, String(st[0].peer));
    check("parse: stale status mentions auth failure", st[0].status.includes("authentication failed"), st[0].status);
    check("parse: stale isConnected false", !isConnected(st[0]));
  }

  check("parse: empty output → []", parseSessionsList(NONE).length === 0);
  const mixed = parseSessionsList(STALE + CONNECTED);
  check("parse: two blocks → 2 sessions", mixed.length === 2, String(mixed.length));
  check("parse: mixed still finds the live one", deriveStatus(mixed).state === "connected");
}

// ── deriveStatus ────────────────────────────────────────────────────────────
{
  const c = deriveStatus(parseSessionsList(CONNECTED));
  check("status: connected", c.state === "connected" && c.device === "tun0" && c.peer === "vpn.cads.example:443", JSON.stringify(c));
  const s = deriveStatus(parseSessionsList(STALE));
  check("status: stale (auth failed, no device)", s.state === "stale" && s.stale.length === 1 && s.device === null, JSON.stringify(s));
  const n = deriveStatus(parseSessionsList(NONE));
  check("status: none", n.state === "none" && n.stale.length === 0, JSON.stringify(n));
}

// ── parseVpnArg ─────────────────────────────────────────────────────────────
{
  check("arg: '' → status", parseVpnArg("") === "status");
  check("arg: '  ' → status", parseVpnArg("   ") === "status");
  check("arg: 'up' → up", parseVpnArg("up") === "up");
  check("arg: 'DOWN' → down (case-insensitive)", parseVpnArg("DOWN") === "down");
  check("arg: ' status ' → null (usage)", parseVpnArg("status") === null);
  check("arg: 'off' → null (usage)", parseVpnArg("off") === null);
  check("arg: 'up extra' → null (usage)", parseVpnArg("up extra") === null);
}

// ── upPollDecision ──────────────────────────────────────────────────────────
{
  const live = parseSessionsList(CONNECTED);
  const dead = parseSessionsList(STALE);
  const d = (sessions: ReturnType<typeof parseSessionsList>, startOutput: string, elapsedMs: number) =>
    upPollDecision({ sessions, startOutput, elapsedMs }, SSO_CFG);

  check("poll: live tunnel always wins (even past both deadlines)",
    d(live, SSO_BANNER, 200_000).action === "done" && d(live, SSO_BANNER, 200_000).outcome.kind === "connected");
  check("poll: connected carries peer + device",
    JSON.stringify(d(live, "", 0).outcome) === JSON.stringify({ kind: "connected", peer: "vpn.cads.example:443", device: "tun0" }));
  check("poll: dead session, no banner, early → continue", d(dead, "", 10_000).action === "continue");
  check("poll: no session, no banner, early → continue", d([], "", 10_000).action === "continue");
  check("poll: banner, just before SSO deadline → continue", d([], SSO_BANNER, 89_999).action === "continue");
  check("poll: banner, at SSO deadline → sso-auth",
    d([], SSO_BANNER, 90_000).action === "done" && d([], SSO_BANNER, 90_000).outcome.kind === "sso-auth");
  check("poll: banner, past hard timeout → still sso-auth (not timeout)",
    d([], SSO_BANNER, 120_000).action === "done" && d([], SSO_BANNER, 120_000).outcome.kind === "sso-auth");
  check("poll: marker match is case-insensitive",
    d([], SSO_BANNER.toLowerCase(), 90_000).action === "done" && d([], SSO_BANNER.toLowerCase(), 90_000).outcome.kind === "sso-auth");
  check("poll: no banner, at hard timeout → timeout",
    d([], "", 120_000).action === "done" && d([], "", 120_000).outcome.kind === "timeout");
  check("poll: no banner, just under hard timeout → continue", d([], "", 119_999).action === "continue");
  check("marker constant is the CLI's exact phrase", VPN_WEB_AUTH_MARKER === "web based authentication required");
}

// ── extractFirstUrl ─────────────────────────────────────────────────────────
{
  check("url: finds https URL in log text", extractFirstUrl(`x https://sso.example/a?b=c y`) === "https://sso.example/a?b=c");
  check("url: finds http URL", extractFirstUrl("http://a.b/c") === "http://a.b/c");
  check("url: none → null", extractFirstUrl("no urls here") === null);
  check("url: empty → null", extractFirstUrl("") === null);
}

// ── findDownTarget + disconnectCommands ─────────────────────────────────────
{
  check("down: no live session → null", findDownTarget(parseSessionsList(STALE)) === null);
  check("down: live session found by device", findDownTarget(parseSessionsList(CONNECTED))?.device === "tun0");

  const cmds = disconnectCommands("tun0");
  check("down: 3 commands in order", cmds.length === 3, JSON.stringify(cmds));
  check("down: [0] disconnect -I tun0 (critical)",
    cmds[0].cmd === "openvpn3" && JSON.stringify(cmds[0].args) === JSON.stringify(["session-manage", "--disconnect", "-I", "tun0"]) && cmds[0].critical !== false);
  check("down: [1] separate --cleanup (best-effort)",
    cmds[1].cmd === "openvpn3" && JSON.stringify(cmds[1].args) === JSON.stringify(["session-manage", "--cleanup"]) && cmds[1].critical === false);
  check("down: [2] sudo resolved restart (best-effort, array args)",
    cmds[2].cmd === "sudo" && JSON.stringify(cmds[2].args) === JSON.stringify(["-n", "systemctl", "restart", "systemd-resolved"]) && cmds[2].critical === false);
}

// ── runVpnStatus (stubbed) ──────────────────────────────────────────────────
{
  const a = await runVpnStatus(makeStub({ listOutputs: [CONNECTED] }).runner);
  check("runStatus: connected ok", a.ok && a.status.state === "connected" && a.status.device === "tun0", JSON.stringify(a));
  const b = await runVpnStatus(makeStub({ listOutputs: [STALE] }).runner);
  check("runStatus: stale ok", b.ok && b.status.state === "stale", JSON.stringify(b));
  const e = await runVpnStatus(makeStub({ listOutputs: [], listExit: 1 }).runner);
  check("runStatus: failing sessions-list → error", !e.ok, JSON.stringify(e));
}

// ── runVpnUp (stubbed runner + clock) ───────────────────────────────────────
{
  // already connected → no spawn
  {
    const { runner, spawned } = makeStub({ listOutputs: [CONNECTED] });
    const r = await runVpnUp({ runner, profile: "/p.ovpn" });
    check("up: already connected → 'already', no spawn", r.kind === "already" && r.device === "tun0" && spawned.length === 0, JSON.stringify(r));
  }
  // pre-check + poll at t=0 see STALE; poll after one 5s sleep sees CONNECTED
  {
    const { runner, spawned } = makeStub({ listOutputs: [STALE, STALE, CONNECTED] });
    const c = clock(5_000);
    const r = await runVpnUp({ runner, profile: "/p.ovpn", sleep: c.sleep, now: c.now });
    check("up: connects after polling → 'connected' with ms + peer",
      r.kind === "connected" && r.ms === 5_000 && r.peer === "vpn.cads.example:443", JSON.stringify(r));
    check("up: spawned session-start --config <profile>",
      spawned.length === 1 && spawned[0].cmd === "openvpn3" && JSON.stringify(spawned[0].args) === JSON.stringify(["session-start", "--config", "/p.ovpn"]),
      JSON.stringify(spawned));
  }
  // SSO banner → sso-auth at the 90s deadline, auth URL from `openvpn3 log`
  {
    const { runner } = makeStub({ listOutputs: [STALE], startStdout: SSO_BANNER, logOutput: AUTH_LOG });
    const c = clock(30_000);
    const r = await runVpnUp({ runner, profile: "/p.ovpn", sleep: c.sleep, now: c.now });
    check("up: SSO banner → 'sso-auth' at 90s with auth URL",
      r.kind === "sso-auth" && r.ms === 90_000 && r.authUrl === "https://sso.cads.example/auth?code=abc", JSON.stringify(r));
  }
  // SSO banner but no URL in the log → authUrl null (reply still says browser)
  {
    const { runner } = makeStub({ listOutputs: [STALE], startStdout: SSO_BANNER, logOutput: "no urls in here" });
    const c = clock(30_000);
    const r = await runVpnUp({ runner, profile: "/p.ovpn", sleep: c.sleep, now: c.now });
    check("up: SSO banner, no URL found → authUrl null", r.kind === "sso-auth" && r.authUrl === null, JSON.stringify(r));
  }
  // nothing ever connects, no banner → hard timeout
  {
    const { runner } = makeStub({ listOutputs: [NONE] });
    const c = clock(30_000);
    const r = await runVpnUp({ runner, profile: "/p.ovpn", sleep: c.sleep, now: c.now });
    check("up: no progress → 'timeout' at 120s", r.kind === "timeout" && r.ms === 120_000, JSON.stringify(r));
  }
  // sessions-list itself fails
  {
    const { runner, spawned } = makeStub({ listOutputs: [], listExit: 1 });
    const r = await runVpnUp({ runner, profile: "/p.ovpn" });
    check("up: failing sessions-list → 'error', no spawn", r.kind === "error" && spawned.length === 0, JSON.stringify(r));
  }
}

// ── runVpnDown (stubbed) ────────────────────────────────────────────────────
{
  // live tunnel → full 3-step sequence
  {
    const { runner, calls } = makeStub({ listOutputs: [CONNECTED] });
    const r = await runVpnDown({ runner });
    check("down: live → 'down' with device", r.kind === "down" && r.device === "tun0", JSON.stringify(r));
    const seq = calls.map((c) => `${c.cmd} ${c.args.join(" ")}`);
    check("down: exact command sequence", JSON.stringify(seq) === JSON.stringify([
      "openvpn3 sessions-list",
      "openvpn3 session-manage --disconnect -I tun0",
      "openvpn3 session-manage --cleanup",
      "sudo -n systemctl restart systemd-resolved",
    ]), JSON.stringify(seq));
  }
  // nothing live → already-down, no mutations
  {
    const { runner, calls } = makeStub({ listOutputs: [NONE] });
    const r = await runVpnDown({ runner });
    const mutations = calls.filter((c) => c.cmd === "sudo" || (c.args[0] === "session-manage"));
    check("down: none → 'already-down', no mutation calls", r.kind === "already-down" && mutations.length === 0, JSON.stringify(r));
  }
  // stale-only → already-down
  {
    const { runner } = makeStub({ listOutputs: [STALE] });
    const r = await runVpnDown({ runner });
    check("down: stale-only → 'already-down'", r.kind === "already-down", JSON.stringify(r));
  }
  // critical disconnect fails → error, no follow-up steps
  {
    const { runner, calls } = makeStub({ listOutputs: [CONNECTED], disconnectExit: 1 });
    const r = await runVpnDown({ runner });
    const seq = calls.map((c) => c.args[0]);
    check("down: disconnect fails → 'error' (no cleanup/sudo after)",
      r.kind === "error" && JSON.stringify(seq) === JSON.stringify(["sessions-list", "session-manage"]), JSON.stringify(r));
  }
  // best-effort steps fail → still 'down'
  {
    const { runner } = makeStub({ listOutputs: [CONNECTED], cleanupExit: 1, sudoExit: 1 });
    const r = await runVpnDown({ runner });
    check("down: cleanup+sudo failures tolerated → 'down'", r.kind === "down", JSON.stringify(r));
  }
}

// ── reply formatting (vi default, en fallback) ──────────────────────────────
{
  const st = deriveStatus(parseSessionsList(CONNECTED));
  const vi = formatVpnStatus(st, "ok", "vi");
  check("fmt status vi: connected + peer + probe OK", vi.includes("✅ VPN đang kết nối") && vi.includes("vpn.cads.example:443") && vi.includes("🔎"), vi);
  check("fmt status vi: probe fail line", formatVpnStatus(st, "fail", "vi").includes("không với tới"));
  const en = formatVpnStatus(st, "ok", "en");
  check("fmt status en: English + probe", en.includes("VPN connected") && en.includes("Intranet Jira: OK"), en);
  check("fmt status: probe 'skip' prints no Jira line", formatVpnStatus(st, "skip", "vi").split("\n").length === 2);
  const stale = formatVpnStatus(deriveStatus(parseSessionsList(STALE)), "skip", "vi");
  check("fmt status vi: stale mentions lingering session", stale.includes("VPN đang tắt") && stale.includes("phiên cũ"), stale);
  check("fmt status vi: none", formatVpnStatus(deriveStatus(parseSessionsList(NONE)), "skip", "vi") === "❌ VPN đang tắt");

  const u = vpnUsage("vi");
  check("fmt usage: lists /vpn, up, down", u.includes("/vpn") && u.includes("/vpn up") && u.includes("/vpn down"), u);

  check("fmt up: sso (no URL)", formatVpnUpResult({ kind: "sso-auth", authUrl: null, ms: 90_000 }, "vi").includes("SSO"));
  check("fmt up: sso (with URL) includes it", formatVpnUpResult({ kind: "sso-auth", authUrl: "https://sso.example/a", ms: 90_000 }, "vi").includes("https://sso.example/a"));
  check("fmt up: connected with seconds", formatVpnUpResult({ kind: "connected", peer: "p:443", device: "tun0", ms: 5_000 }, "vi").includes("5s"));
  check("fmt up: already → no seconds line", !formatVpnUpResult({ kind: "already", peer: null, device: "tun0" }, "vi").includes("⏱️"));
  check("fmt up: timeout mentions seconds", formatVpnUpResult({ kind: "timeout", ms: 120_000 }, "en").includes("120s"));

  check("fmt down: done", formatVpnDownResult({ kind: "down", device: "tun0" }, "vi").includes("VPN đã tắt"));
  check("fmt down: already-down", formatVpnDownResult({ kind: "already-down" }, "vi") === "❌ VPN đang tắt");
  check("fmt down: error", formatVpnDownResult({ kind: "error", message: "disconnect failed (exit 1)" }, "vi").includes("Không tắt được"));
}

// ── constants ───────────────────────────────────────────────────────────────
{
  check("const: default profile path", DEFAULT_VPN_PROFILE === "/home/phatnd12/vpn-profiles/phatnd12-CADS.ovpn", DEFAULT_VPN_PROFILE);
}

console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
