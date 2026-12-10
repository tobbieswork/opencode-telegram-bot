/**
 * /vpn — pure VPN status/control logic for the box's CADS tunnel (openvpn3).
 *
 * Deliberately PURE (no child_process, no network): everything here is
 * injectable and unit-testable (scripts/test-vpn.ts), like dns-heal.ts.
 * The real execFile/spawn runner and the intranet HTTP probe live in
 * src/commands/vpn.ts, which also owns the Telegram replies.
 *
 * CLI facts this module assumes (verified on the box):
 *   - `openvpn3 sessions-list` prints one block per session with
 *     `Path:` / `Device:` / `Config name:` / `Connected to:` / `Status:`
 *     lines. A live VPN is a session with `Device: tunX` AND
 *     `Status: … Client connected`. Dead sessions linger with
 *     `Status: … Client authentication failed` and no device.
 *   - `openvpn3 session-start --config <profile>` BLOCKS while the session
 *     is live — spawn it detached and poll sessions-list instead of
 *     awaiting it.
 *   - `openvpn3 session-manage --disconnect -I <device>` disconnects by
 *     interface; `--cleanup` is a SEPARATE best-effort call.
 *   - After the tunnel drops, systemd-resolved can keep a stale VPN DNS
 *     server globally — the sanctioned fix is `sudo -n systemctl restart
 *     systemd-resolved` (NOPASSWD), run best-effort after every down.
 *
 * Security: never echoes profile paths, credential material, or raw CLI
 * dumps into replies — only parsed, whitelisted fields.
 */
import { errorText, tr } from "./i18n.js";
import { UI_ICON } from "./ui/icons.js";
import type { Lang } from "./state.js";

// ── sessions-list parsing ───────────────────────────────────────────────────

export interface VpnSession {
  /** The D-Bus session path (e.g. /net/openvpn/v3/sessions/…). */
  path: string;
  /** Tunnel interface (e.g. "tun0"), or null when the session has no device. */
  device: string | null;
  /** Full status text after `Status:` ("" when the line is absent). */
  status: string;
  /** Peer after `Connected to:` (e.g. "vpn.example:443"), or null. */
  peer: string | null;
  /** Config file name, or null. */
  config: string | null;
}

/**
 * Parse `openvpn3 sessions-list` output. Blocks start at a `Path:` line;
 * separator dashes and blank lines are skipped. Tolerant of label order and
 * multiple labels on one line (e.g. `Owner: x   Device: tun0`).
 */
export function parseSessionsList(output: string): VpnSession[] {
  const sessions: VpnSession[] = [];
  let cur: VpnSession | null = null;
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^-+$/.test(line)) continue;
    if (line.startsWith("Path:")) {
      cur = { path: line.slice(5).trim(), device: null, status: "", peer: null, config: null };
      sessions.push(cur);
      continue;
    }
    if (!cur) continue;
    if (line.includes("Device:")) {
      cur.device = line.slice(line.indexOf("Device:") + 7).trim() || null;
    } else if (line.includes("Config name:")) {
      const rest = line.slice(line.indexOf("Config name:") + 12).trim();
      cur.config = rest ? rest.split(/\s+/)[0] : null;
    } else if (line.includes("Connected to:")) {
      cur.peer = line.slice(line.indexOf("Connected to:") + 13).trim() || null;
    } else if (line.startsWith("Status:")) {
      cur.status = line.slice(7).trim();
    }
  }
  return sessions;
}

/** A live tunnel: it has a device AND its status says client connected. */
export function isConnected(s: VpnSession): boolean {
  return s.device !== null && /client connected/i.test(s.status);
}

export type VpnStatusState = "connected" | "stale" | "none";

export interface VpnStatus {
  state: VpnStatusState;
  /** Live session's device (only when connected). */
  device: string | null;
  /** Live session's peer (only when connected). */
  peer: string | null;
  /** Present-but-not-connected sessions (e.g. auth-failed with no device). */
  stale: VpnSession[];
}

/** connected → the live session; otherwise stale (something lingers) or none. */
export function deriveStatus(sessions: VpnSession[]): VpnStatus {
  const live = sessions.find(isConnected);
  if (live) return { state: "connected", device: live.device, peer: live.peer, stale: [] };
  return { state: sessions.length ? "stale" : "none", device: null, peer: null, stale: sessions };
}

// ── /vpn argument parsing ───────────────────────────────────────────────────

export type VpnAction = "status" | "up" | "down";

/** "" → status; "up"/"down" (case-insensitive) → that; anything else → null (usage). */
export function parseVpnArg(arg: string): VpnAction | null {
  const a = arg.trim().toLowerCase();
  if (a === "") return "status";
  if (a === "up") return "up";
  if (a === "down") return "down";
  return null;
}

// ── runner interface (implemented in src/commands/vpn.ts) ───────────────────

export interface RunResult {
  stdout: string;
  stderr: string;
  /** 0 on success, else the exit code (1 when killed by a signal). */
  exit: number;
  /** true only for the runner's own timeout kill. */
  timedOut: boolean;
}

export interface VpnCmd {
  /** Executable (never a shell). */
  cmd: string;
  /** Array args — no shell strings, ever. */
  args: string[];
  /** Default true: failure is an error. false = best-effort step. */
  critical?: boolean;
}

export interface VpnSpawnHandle {
  /** stdout captured so far (detects e.g. the SSO auth banner). */
  readStdout(): string;
  /** Resolves when the spawned process exits (or is killed). */
  onExit(): Promise<RunResult>;
  /** Best-effort kill of the spawned process group. */
  kill(): void;
}

export interface VpnRunner {
  /** Run to completion with a timeout; never throws (see RunResult). */
  run(c: VpnCmd, timeoutMs: number): Promise<RunResult>;
  /** Spawn detached in the background, capturing output for later inspection. */
  spawn(c: VpnCmd): VpnSpawnHandle;
}

// ── timeouts (exported for tests) ───────────────────────────────────────────

export const DEFAULT_VPN_PROFILE = "/home/phatnd12/vpn-profiles/phatnd12-CADS.ovpn";
export const VPN_LIST_TIMEOUT_MS = 10_000;
export const VPN_MANAGE_TIMEOUT_MS = 15_000;
export const VPN_SUDO_TIMEOUT_MS = 15_000;
/** /vpn up polling cadence. */
export const VPN_POLL_MS = 5_000;
/** Report "SSO auth needed" once the start banner is seen and this much time has passed. */
export const VPN_SSO_DEADLINE_MS = 90_000;
/** Hard stop for a /vpn up attempt. */
export const VPN_UP_TIMEOUT_MS = 120_000;
/** Bounded read of `openvpn3 log` when hunting for the SSO auth URL. */
export const VPN_LOG_TIMEOUT_MS = 4_000;

// ── /vpn up: poll decision (pure) ───────────────────────────────────────────

/** Case-insensitive marker `session-start` prints when SSO/web auth is pending. */
export const VPN_WEB_AUTH_MARKER = "web based authentication required";

export interface UpPollObs {
  sessions: VpnSession[];
  /** Captured stdout of the session-start process so far. */
  startOutput: string;
  elapsedMs: number;
}

export interface UpPollCfg {
  ssoDeadlineMs: number;
  timeoutMs: number;
}

export type UpOutcome =
  | { kind: "connected"; peer: string | null; device: string | null }
  | { kind: "sso-auth" }
  | { kind: "timeout" };

export type UpPollDecision = { action: "continue" } | { action: "done"; outcome: UpOutcome };

/**
 * One tick of the /vpn up poll: connected → done; SSO banner seen AND past
 * the SSO deadline → done (sso-auth); past the hard timeout → done (timeout);
 * otherwise keep polling. Order matters: a live tunnel always wins, and the
 * SSO deadline wins over the hard timeout once the banner is seen.
 */
export function upPollDecision(obs: UpPollObs, cfg: UpPollCfg): UpPollDecision {
  const live = obs.sessions.find(isConnected);
  if (live) return { action: "done", outcome: { kind: "connected", peer: live.peer, device: live.device } };
  const wantsSso = obs.startOutput.toLowerCase().includes(VPN_WEB_AUTH_MARKER);
  if (wantsSso && obs.elapsedMs >= cfg.ssoDeadlineMs) return { action: "done", outcome: { kind: "sso-auth" } };
  if (obs.elapsedMs >= cfg.timeoutMs) return { action: "done", outcome: { kind: "timeout" } };
  return { action: "continue" };
}

/** First http(s) URL in free text (used to surface the SSO auth URL), else null. */
export function extractFirstUrl(text: string): string | null {
  const m = /https?:\/\/[^\s"'<>]+/i.exec(text);
  return m ? m[0] : null;
}

// ── /vpn up: orchestration (async, injectable runner/sleep/now) ─────────────

export type UpResult =
  | { kind: "already"; peer: string | null; device: string | null }
  | { kind: "connected"; peer: string | null; device: string | null; ms: number }
  | { kind: "sso-auth"; authUrl: string | null; ms: number }
  | { kind: "timeout"; ms: number }
  | { kind: "error"; message: string };

export interface UpOptions {
  runner: VpnRunner;
  profile: string;
  pollMs?: number;
  ssoDeadlineMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (line: string) => void;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Connect: if already connected, say so (no duplicate session). Else spawn
 * `session-start --config <profile>` detached and poll sessions-list until
 * connected / the SSO deadline (banner seen) / the hard timeout. On
 * sso-auth/timeout the spawned session is LEFT RUNNING (the user may still
 * finish the SSO login in the desktop browser).
 */
export async function runVpnUp(opts: UpOptions): Promise<UpResult> {
  const { runner, profile } = opts;
  const ssoDeadlineMs = opts.ssoDeadlineMs ?? VPN_SSO_DEADLINE_MS;
  const timeoutMs = opts.timeoutMs ?? VPN_UP_TIMEOUT_MS;
  const pollMs = opts.pollMs ?? VPN_POLL_MS;
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? Date.now;
  const log = opts.log ?? (() => {});

  const pre = await runner.run({ cmd: "openvpn3", args: ["sessions-list"] }, VPN_LIST_TIMEOUT_MS);
  if (pre.timedOut || pre.exit !== 0) {
    return { kind: "error", message: `sessions-list failed (exit ${pre.timedOut ? "timeout" : pre.exit})` };
  }
  const preStatus = deriveStatus(parseSessionsList(pre.stdout));
  if (preStatus.state === "connected") {
    return { kind: "already", peer: preStatus.peer, device: preStatus.device };
  }

  log("session-start spawned");
  const handle = runner.spawn({ cmd: "openvpn3", args: ["session-start", "--config", profile] });

  const t0 = now();
  for (;;) {
    const elapsedMs = now() - t0;
    const list = await runner.run({ cmd: "openvpn3", args: ["sessions-list"] }, VPN_LIST_TIMEOUT_MS);
    const obs: UpPollObs = {
      sessions: list.exit === 0 && !list.timedOut ? parseSessionsList(list.stdout) : [],
      startOutput: handle.readStdout(),
      elapsedMs,
    };
    const d = upPollDecision(obs, { ssoDeadlineMs, timeoutMs });
    if (d.action === "done") {
      if (d.outcome.kind === "connected") {
        log(`connected in ${elapsedMs}ms`);
        return { kind: "connected", peer: d.outcome.peer, device: d.outcome.device, ms: elapsedMs };
      }
      if (d.outcome.kind === "sso-auth") {
        log("sso-auth deadline hit; leaving session running for browser login");
        return { kind: "sso-auth", authUrl: await findAuthUrl(runner), ms: elapsedMs };
      }
      log(`up timeout after ${elapsedMs}ms; leaving session running`);
      return { kind: "timeout", ms: elapsedMs };
    }
    await sleep(pollMs);
  }
}

/** Best-effort: read a short window of `openvpn3 log` and return any auth URL. */
async function findAuthUrl(runner: VpnRunner): Promise<string | null> {
  try {
    const r = await runner.run({ cmd: "openvpn3", args: ["log"], critical: false }, VPN_LOG_TIMEOUT_MS);
    return extractFirstUrl(`${r.stdout}\n${r.stderr}`);
  } catch {
    return null;
  }
}

// ── /vpn down: orchestration (async, injectable runner) ─────────────────────

export type DownResult =
  | { kind: "already-down" }
  | { kind: "down"; device: string }
  | { kind: "error"; message: string };

export interface DownOptions {
  runner: VpnRunner;
  log?: (line: string) => void;
}

/** The live tunnel's session (the one with a device), or null when down. */
export function findDownTarget(sessions: VpnSession[]): VpnSession | null {
  return sessions.find(isConnected) ?? null;
}

/**
 * The exact command sequence for a /vpn down, in order:
 *   1. session-manage --disconnect -I <device>  (critical)
 *   2. session-manage --cleanup                  (best-effort, separate call)
 *   3. sudo -n systemctl restart systemd-resolved (best-effort: clears the
 *      stale global VPN DNS that otherwise breaks ALL name resolution)
 */
export function disconnectCommands(device: string): VpnCmd[] {
  return [
    { cmd: "openvpn3", args: ["session-manage", "--disconnect", "-I", device], critical: true },
    { cmd: "openvpn3", args: ["session-manage", "--cleanup"], critical: false },
    { cmd: "sudo", args: ["-n", "systemctl", "restart", "systemd-resolved"], critical: false },
  ];
}

export async function runVpnDown(opts: DownOptions): Promise<DownResult> {
  const { runner } = opts;
  const log = opts.log ?? (() => {});

  const list = await runner.run({ cmd: "openvpn3", args: ["sessions-list"] }, VPN_LIST_TIMEOUT_MS);
  if (list.timedOut || list.exit !== 0) {
    return { kind: "error", message: `sessions-list failed (exit ${list.timedOut ? "timeout" : list.exit})` };
  }
  const target = findDownTarget(parseSessionsList(list.stdout));
  if (!target || !target.device) return { kind: "already-down" };

  const timeoutFor = (c: VpnCmd) => (c.cmd === "sudo" ? VPN_SUDO_TIMEOUT_MS : VPN_MANAGE_TIMEOUT_MS);

  for (const c of disconnectCommands(target.device)) {
    const r = await runner.run(c, timeoutFor(c));
    if (r.timedOut || r.exit !== 0) {
      if (c.critical === false) {
        log(`best-effort step failed (ignored): ${c.args[0]}`);
        continue;
      }
      return { kind: "error", message: `disconnect failed (exit ${r.timedOut ? "timeout" : r.exit})` };
    }
  }
  log(`disconnected device ${target.device}`);
  return { kind: "down", device: target.device };
}

// ── /vpn status: orchestration (async, injectable runner) ───────────────────

export type StatusResult = { ok: true; status: VpnStatus } | { ok: false; message: string };

export async function runVpnStatus(runner: VpnRunner): Promise<StatusResult> {
  const r = await runner.run({ cmd: "openvpn3", args: ["sessions-list"] }, VPN_LIST_TIMEOUT_MS);
  if (r.timedOut || r.exit !== 0) {
    return { ok: false, message: `sessions-list failed (exit ${r.timedOut ? "timeout" : r.exit})` };
  }
  return { ok: true, status: deriveStatus(parseSessionsList(r.stdout)) };
}

// ── reply formatting (Vietnamese default, English fallback) ─────────────────

export function vpnUsage(lang: Lang): string {
  return tr(
    lang,
    "Cú pháp:\n/vpn — trạng thái\n/vpn up — kết nối\n/vpn down — ngắt",
    "Usage:\n/vpn — status\n/vpn up — connect\n/vpn down — disconnect",
  );
}

export function formatVpnStatus(s: VpnStatus, probe: "ok" | "fail" | "skip", lang: Lang): string {
  if (s.state === "connected") {
    const lines = [`${UI_ICON.success} ${tr(lang, "VPN đang kết nối", "VPN connected")}`];
    if (s.peer) lines.push(`🌐 ${s.peer}`);
    if (probe === "ok") lines.push(tr(lang, "🔎 Jira nội bộ: OK", "🔎 Intranet Jira: OK"));
    else if (probe === "fail") lines.push(tr(lang, "🔎 Jira nội bộ: không với tới", "🔎 Intranet Jira: unreachable"));
    return lines.join("\n");
  }
  if (s.state === "stale") {
    return tr(
      lang,
      `${UI_ICON.error} VPN đang tắt\n${UI_ICON.warning} Còn phiên cũ chưa xác thực thành công (chưa giữ đường hầm)`,
      `${UI_ICON.error} VPN is down\n${UI_ICON.warning} A stale unauthenticated session lingers (no tunnel)`,
    );
  }
  return `${UI_ICON.error} ${tr(lang, "VPN đang tắt", "VPN is down")}`;
}

export function formatVpnUpResult(r: UpResult, lang: Lang): string {
  if (r.kind === "already" || r.kind === "connected") {
    const lines = [`${UI_ICON.success} ${tr(lang, "VPN đang kết nối", "VPN connected")}`];
    if (r.peer) lines.push(`🌐 ${r.peer}`);
    if (r.kind === "connected") {
      lines.push(tr(lang, `⏱️ kết nối sau ${Math.round(r.ms / 1000)}s`, `⏱️ connected after ${Math.round(r.ms / 1000)}s`));
    }
    return lines.join("\n");
  }
  if (r.kind === "sso-auth") {
    const base = tr(
      lang,
      "🌐 VPN yêu cầu xác thực SSO — hãy hoàn tất đăng nhập ở trình duyệt trên máy.",
      "🌐 VPN requires SSO auth — finish logging in on the machine's browser.",
    );
    return r.authUrl ? `${base}\n🔗 ${r.authUrl}` : base;
  }
  if (r.kind === "timeout") {
    return tr(
      lang,
      `⏱️ VPN chưa kết nối sau ${Math.round(r.ms / 1000)}s — xem màn hình máy hoặc thử lại /vpn up.`,
      `⏱️ VPN did not connect after ${Math.round(r.ms / 1000)}s — check the machine's screen or retry /vpn up.`,
    );
  }
  return errorText(lang, r.message);
}

export function formatVpnDownResult(r: DownResult, lang: Lang): string {
  if (r.kind === "already-down") return `${UI_ICON.error} ${tr(lang, "VPN đang tắt", "VPN is down")}`;
  if (r.kind === "down") return `${UI_ICON.success} ${tr(lang, "VPN đã tắt", "VPN disconnected")}`;
  return `${UI_ICON.error} ${tr(lang, `Không tắt được VPN: ${r.message}`, `Could not disconnect: ${r.message}`)}`;
}
