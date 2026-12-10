/**
 * /vpn — control the box's CADS VPN (openvpn3) from Telegram.
 *
 * Thin command layer over the pure logic in src/vpn.ts:
 *   - the real runner (execFile + detached spawn; array args, timeouts,
 *     NO shell strings — see the security model of src/commands/cmd.ts)
 *   - the intranet sanity probe (https://jira.cads.live/, ~6s)
 *   - the owner gate, usage, ack + reply (always replies — project rule #105)
 *
 * Usage: /vpn (status) · /vpn up (connect) · /vpn down (disconnect)
 *
 * Security model (same mechanism as /security and /sprint):
 *   - Owner gate: only a configured TELEGRAM_ALLOWED_USER_IDS may use /vpn;
 *     the onMessage allowlist gate additionally rejects everyone else before
 *     any command dispatches.
 *   - Mutations (up/down) run as the bot user via openvpn3; the only
 *     privileged step is the sanctioned NOPASSWD `sudo -n systemctl restart
 *     systemd-resolved` (stale-VPN-DNS fix, best-effort, never escalated).
 *   - Replies are parsed/whitelisted only — no raw CLI output, no profile
 *     path or credential material ever echoed.
 */
import { execFile, spawn } from "node:child_process";
import { audit } from "../audit.js";
import type { Bot } from "../bot.js";
import type { ConvKey } from "../conv.js";
import { tr } from "../i18n.js";
import { UI_ICON } from "../ui/icons.js";
import type { Lang } from "../state.js";
import {
  DEFAULT_VPN_PROFILE,
  VPN_LIST_TIMEOUT_MS,
  VPN_MANAGE_TIMEOUT_MS,
  VPN_SUDO_TIMEOUT_MS,
  formatVpnDownResult,
  formatVpnStatus,
  formatVpnUpResult,
  parseVpnArg,
  runVpnDown,
  runVpnStatus,
  runVpnUp,
  vpnUsage,
  type DownResult,
  type RunResult,
  type UpResult,
  type VpnCmd,
  type VpnRunner,
  type VpnSpawnHandle,
} from "../vpn.js";

const JIRA_PROBE_URL = "https://jira.cads.live/";
const JIRA_PROBE_TIMEOUT_MS = 6_000;

// ── the real runner: execFile (to completion) + detached spawn ──────────────

/** Run a command to completion via execFile (array args, never a shell). Never throws. */
function execOnce(cmd: string, args: string[], timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        const e = err as { code?: unknown; killed?: boolean } | null;
        let exit = 0;
        if (e) exit = typeof e.code === "number" ? e.code : 1;
        resolve({ stdout: stdout ?? "", stderr: stderr ?? "", exit, timedOut: !!(e && e.killed) });
      },
    );
  });
}

/** Spawn detached (its own process group), capturing stdout/stderr for later inspection. */
function spawnDetached(cmd: string, args: string[]): VpnSpawnHandle {
  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], detached: true });
  let out = "";
  let err = "";
  child.stdout.on("data", (d: Buffer) => {
    out += String(d);
  });
  child.stderr.on("data", (d: Buffer) => {
    err += String(d);
  });
  let exitPromise: Promise<RunResult> | null = null;
  const pid = child.pid;
  return {
    readStdout: () => out,
    onExit: () => {
      if (!exitPromise) {
        exitPromise = new Promise((resolve) => {
          child.on("close", (code) => resolve({ stdout: out, stderr: err, exit: code ?? 1, timedOut: false }));
          child.on("error", () => resolve({ stdout: out, stderr: err, exit: 1, timedOut: false }));
        });
      }
      return exitPromise;
    },
    kill: () => {
      if (pid == null) return;
      try {
        process.kill(-pid, "SIGTERM"); // process group (session-start + session)
      } catch {
        try {
          process.kill(pid, "SIGTERM");
        } catch {
          /* already gone */
        }
      }
    },
  };
}

/** The production runner — inject a stub in tests instead. */
export function makeLocalRunner(): VpnRunner {
  return {
    run: (c: VpnCmd, timeoutMs: number) => execOnce(c.cmd, c.args, timeoutMs),
    spawn: (c: VpnCmd) => spawnDetached(c.cmd, c.args),
  };
}

// ── intranet sanity probe ───────────────────────────────────────────────────

/**
 * True-ish when the CADS intranet is reachable: a successful TLS round-trip
 * (2xx/3xx — Jira may redirect to its login) counts; timeouts, DNS failures
 * and 4xx/5xx count as unreachable. Bounded by a short abort timeout.
 */
export async function probeIntranet(
  url: string = JIRA_PROBE_URL,
  timeoutMs: number = JIRA_PROBE_TIMEOUT_MS,
): Promise<"ok" | "fail"> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { redirect: "manual", signal: ac.signal });
    return res.status < 400 ? "ok" : "fail";
  } catch {
    return "fail";
  } finally {
    clearTimeout(t);
  }
}

// ── command handler ─────────────────────────────────────────────────────────

/** Format an unexpected error for the catch-all reply (never leaks the stack). */
function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * One CADS tunnel per box → at most one in-flight mutation (up/down). The
 * dispatcher (bot.ts) fire-and-forgets this handler via trackPending (the
 * /ask pattern), so the conversation queue is free while a 2-minute connect
 * attempt runs; the guard is what stops a second /vpn up from spawning a
 * duplicate session in the meantime.
 */
let vpnMutationInFlight = false;

/**
 * `/vpn [up|down]` — owner-gated. `status` answers inline (fast); `up`/`down`
 * ack immediately and answer when done (the handler promise is what the
 * dispatcher tracks, so shutdown drains the long tail). Every path replies —
 * including unexpected throws (project rule #105).
 */
export async function cmdVpn(bot: Bot, conv: ConvKey, arg: string, uid: number): Promise<void> {
  const lang: Lang = bot.userPrefs.getLang(String(uid));
  // Owner gate — the same mechanism /security and /sprint use: only a
  // configured owner id may touch the box's VPN (and its sudo DNS fix).
  if (!bot.cfg.allowedUserIds.includes(uid)) {
    await bot.tg
      .sendMessage(conv, tr(lang, "⛔ Chỉ owner mới dùng được /vpn.", "⛔ /vpn is for the owner only."))
      .catch(() => {});
    return;
  }
  const action = parseVpnArg(arg);
  if (action === null) {
    await bot.tg.sendMessage(conv, vpnUsage(lang)).catch(() => {});
    return;
  }
  const runner = makeLocalRunner();
  const profile = bot.cfg.vpnProfile || DEFAULT_VPN_PROFILE;

  if (action === "status") {
    try {
      const res = await runVpnStatus(runner);
      if (!res.ok) {
        await bot.tg
          .sendMessage(conv, `${UI_ICON.error} ${tr(lang, `Không đọc được trạng thái VPN: ${res.message}`, `Could not read VPN status: ${res.message}`)}`)
          .catch(() => {});
        return;
      }
      const probe = res.status.state === "connected" ? await probeIntranet() : "skip";
      await bot.tg.sendMessage(conv, formatVpnStatus(res.status, probe, lang)).catch(() => {});
    } catch (err) {
      await bot.tg
        .sendMessage(conv, `${UI_ICON.error} ${tr(lang, `Lỗi khi đọc trạng thái VPN: ${errMsg(err)}`, `VPN status failed: ${errMsg(err)}`)}`)
        .catch(() => {});
    }
    return;
  }

  if (vpnMutationInFlight) {
    await bot
      .tg.sendMessage(conv, tr(lang, "⏳ Đã có thao tác VPN đang chạy — đợi kết quả của nó.", "⏳ A VPN operation is already in flight — wait for its result."))
      .catch(() => {});
    return;
  }
  vpnMutationInFlight = true;
  try {
    await bot
      .tg.sendMessage(
        conv,
        action === "up"
          ? tr(lang, "🔌 Đang kết nối VPN… (tối đa ~2 phút)", "🔌 Connecting the VPN… (up to ~2 min)")
          : tr(lang, "🔌 Đang tắt VPN…", "🔌 Disconnecting the VPN…"),
      )
      .catch(() => {});
    const outcome: UpResult | DownResult = action === "up" ? await runVpnUp({ runner, profile }) : await runVpnDown({ runner });
    const reply = action === "up" ? formatVpnUpResult(outcome as UpResult, lang) : formatVpnDownResult(outcome as DownResult, lang);
    audit({ action: action === "up" ? "vpn_up" : "vpn_down", userId: uid, chatId: conv, outcome: outcome.kind, text: reply.slice(0, 120) });
    await bot.tg.sendMessage(conv, reply).catch(() => {});
  } finally {
    vpnMutationInFlight = false;
  }
}
