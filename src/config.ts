import { parseAsrConfig } from "./asr.js";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { isUnderRoot } from "./fsbrowser.js";
import { warn } from "./logger.js";
import { resolveBotToken, type TokenSource } from "./secrets.js";
import type { ModelRef } from "./state.js";
import { AGENT_IDS, LEGACY_AGENT, resolveAgent, type AgentId } from "./advisor/agents.js";

/**
 * Minimal .env loader (no dependency). Existing environment variables win,
 * so `env FOO=1 node ...` still overrides a value from the file.
 */
export function loadDotEnv(file = ".env"): void {
  if (!existsSync(file)) return;
  for (const rawLine of readFileSync(file, "utf8").split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

export interface Config {
  telegramToken: string;
  /** Where the token came from (never the token itself). */
  telegramTokenSource: TokenSource;
  /** Advisories about how the token is stored; logged at startup. */
  telegramTokenWarnings: string[];
  allowedUserIds: number[];
  allowAny: boolean;
  /** openvpn3 profile used by /vpn (OPENCODE_TG_VPN_PROFILE). */
  vpnProfile: string;
  opencodeDirectory: string;
  opencodeServiceUrl?: string;
  opencodeServiceUser?: string;
  opencodeServicePassword?: string;
  stateFile: string;
  replyMaxLen: number;
  /** Prepend a "ask via the question tool" note to the first prompt of each session. */
  guideQuestions: boolean;
  /** Set a per-session "reply in the user's language" instruction (stops CJK leaks); off removes it. */
  guideLanguage: boolean;
  /** Show a live "agent is doing…" activity line while a turn runs. */
  activity: boolean;
  /** Show a "⏳ Đang xử lý…" line in the General top-level while the Manager works (native typing doesn't render there). */
  working: boolean;
  /** Remind the user about a pending question-form / permission they haven't answered. */
  remind: boolean;
  /** Base delay (ms) before the FIRST reminder for a pending form/permission. */
  remindBaseMs: number;
  /** Multiplier applied after each reminder (exponential backoff, not a fixed interval). */
  remindFactor: number;
  /** Max number of reminders before we stop nudging (the prompt stays pending). */
  remindMax: number;
  defaultAgent?: string;
  defaultModel?: ModelRef;
  /** Default reasoning variant applied to each session (e.g. "xhigh"); overridable via /variants. */
  defaultVariant: string;
  /** Directories the folder browser is allowed to walk (also where workers may run). */
  browseRoots: string[];
  /** Where each chat's Manager session lives (`<managerDir>/<chatId>`); holds its agent file. */
  managerDir: string;
  /** Max workers per chat that may be busy at once (running or waiting). */
  maxWorkers: number;
  /**
   * T7 (security-team-agent): wall-clock budget for a single /security run —
   * a run still not delivered after this many minutes is failed (its running
   * workers are stopped). 0/negative is clamped to a minimum of 1 minute.
   */
  securityRunMaxMinutes: number;
  /** DAST (T8) host allowlist (hostnames). Empty = allow any resolving host (denylist + gate still apply). */
  dastHosts: string[];
  /** DAST (T8) denylist (hostnames or IPv4 CIDRs). Beats the allowlist and opt-ins. */
  dastDeny: string[];
  /** DAST (T8) default rate (rps) when the RoE states none. Capped at the S3 ceiling (5). */
  dastDefaultRps: number;
  /** DAST sprint (T3): default per-account request budget when the owner states none (clamped 1..500). */
  sprintBudgetDefault: number;
  /** Git worktree isolation for writing workers: "auto" (when another writer shares the repo), "always", "off". */
  worktreeMode: "auto" | "always" | "off";
  /** Port of the Manager's local MCP bridge (0 = pick a free one). */
  bridgePort: number;
  /** Port of the read-only web dashboard (0 = off; see src/dashboard.ts). */
  dashboardPort: number;
  /** OIDC client id override (default: the bot own numeric id from BotFather). */
  dashboardClientId: number;
  /** OIDC client secret (BotFather, Login Widget). */
  dashboardClientSecret: string;
  /** Public base URL of the dashboard (redirect_uri origin; no trailing slash). */
  dashboardPublicUrl: string;
  /** Close a worker's topic when the worker finishes (the user reopens it by messaging in it). */
  autoClose: boolean;
  /**
   * At startup, FULLY RETIRE (delete topic + worktree + session + state)
   * finished workers (done/failed/stopped) untouched for more than this many
   * days — the /prune policy applied automatically at every boot. `0`
   * disables the auto-purge (finished topics are then only closed by
   * autoClose and cleaned up via /prune).
   */
  autoPurgeDays: number;
  /**
   * One-shot maintenance hook: comma-separated `chatId:threadId` topics to
   * delete at startup — for topics the bot has lost track of (no longer in
   * state.json), which the Bot API cannot enumerate (no list-topics call).
   * Topics still tracked in state are skipped (never delete a live topic);
   * idempotent (deleting a gone topic just logs the error). Off by default.
   */
  orphanTopicDeletes: { chatId: number; threadId: number }[];
  /** Nudge the user to reboot the machine when uptime passes the threshold (kernel updates). */
  uptimeMonitor: boolean;
  /** Reboot the machine (with confirmation) when uptime reaches this many days. */
  uptimeThresholdDays: number;
  /** After a snooze, how many days before the reboot reminder fires again. */
  uptimeRemindIntervalDays: number;
  /** Delay (ms) between tapping "confirm reboot" and the actual reboot, so the message gets delivered. */
  rebootDelayMs: number;
  /** /health disk probe: warn (not fail) when the filesystem free space drops below this many bytes. */
  diskWarnFreeBytes: number;
  /**
   * Auto-respawn a worker that died from context overflow (a fresh session in
   * the SAME directory/worktree, handed the original task + git evidence).
   * Bounded to one respawn per original task. Default OFF (it spends tokens and runs
   * a write agent unattended): enable with OPENCODE_TG_RECOVER_OVERFLOW=1.
   */
  recoverOverflow: boolean;
  /** Self-heal stale VPN DNS: restart systemd-resolved after repeated fetch failures. */
  dnsHeal: boolean;
  /** The VPN's DNS server IP that lingers after an unclean VPN stop (empty = heal stays off). */
  dnsStaleIp: string;
  /** Consecutive network failures before the DNS heal is allowed to run. */
  dnsHealMinFailures: number;
  /** Minimum gap between two DNS heals, ms. */
  dnsHealCooldownMs: number;
  /**
   * Public DNS servers for the in-process fallback resolver (F2): used by
   * undici when system DNS is broken but the internet is up. Empty = disabled.
   */
  dnsFallbackServers: string[];
  /** Send final model replies as native rich Markdown (server-side GFM) instead of hand-rolled HTML. */
  richReplies: boolean;
  /**
   * Stream a LIVE preview of in-progress replies via `sendMessageDraft`
   * (Bot API 10.1+). Pure preview layer: the final-message path is unchanged
   * (the ephemeral draft is wiped when the real reply is sent). Default OFF.
   */
  stream: boolean;
  /**
   * /watch: post a self-updating live card that follows the conversation's
   * session. Default ON (off only on an explicit "0"). A pure view — nothing
   * else in the bot changes. It is inert while the streaming preview
   * (OPENCODE_TG_STREAM) is on, so the two live views never edit the chat at
   * the same time (W6.1). See watchActive.
   */
  watch: boolean;
  /** /watch card edit throttle, ms (accepted range 2000–5000; the core clamps). */
  watchIntervalMs: number;
  /** /watch card lifetime cap, minutes (then it freezes; W3.5). */
  watchMaxMin: number;
  /**
   * Derived ONCE at load: /watch runs only when the feature is on AND the
   * streaming preview is off. The command, the /history Live button and the
   * W6.7 startup warning all gate on this. No watch code runs when it is false.
   */
  watchActive: boolean;
  /**
   * Accept document/photo uploads: save them under data/uploads/<conv>/ and
   * attach their path to the prompt. Default OFF; enable with
   * OPENCODE_TG_UPLOADS=1. When off the bot behaves exactly as before.
   */
  uploads: boolean;
  /** Per-file upload cap, bytes (the Bot API ceiling is 20 MB). */
  uploadMaxBytes: number;
  /** How long an uploaded file may live before the startup sweep removes it, days. */
  uploadTtlDays: number;
  /**
   * Voice → transcript via the loopback Qwen3-ASR sidecar (voice-asr-spec.md
   * §6). null = OFF (OPENCODE_TG_ASR unset/empty): voice handling stays the
   * text-only ack, byte-identical to pre-feature behaviour.
   */
  asr: { url: string; token: string; maxS: number; maxB: number } | null;
  /** /usage: percentage of the context window at/above which a session is flagged with a warning mark. */
  usageWarnPct: number;
  /** /usage: maximum number of per-session rows to render (the rest are counted, not listed). */
  usageMaxRows: number;
  /** /usage: a session untouched for this many hours is shown as "dead" (collapsed). */
  usageActiveHours: number;
  /**
   * Watch the configured GitHub repo for PR activity (merged / new review
   * comments / CI status / reviews) and post ONE line to the main chat per
   * change. GitHub has no self-hosted webhook here, so this polls on an
   * interval. Default OFF: enable with OPENCODE_TG_PR_WATCH=1.
   */
  prWatch: boolean;
   /** The GitHub repo to watch, "owner/repo" (empty = watcher stays off even if enabled). */
  prWatchRepo: string;
  /** Poll interval for the PR watcher, ms (floor 60s). */
  prWatchIntervalMs: number;
  /**
   * Telegram reaction UX: the user reacts to indexed messages (🔥 spawn a
   * worker, 👍 approve / 👎 reject a worker's DONE report) and the bot itself
   * reacts (🤔 on a new prompt, 🎉 on a worker done, 👎 on a failed turn).
   * Default OFF: enable with OPENCODE_TG_REACT=1 (needs "message_reaction"
   * delivery — the bot is admin, and the update is in allowed_updates).
   */
  react: boolean;
  /**
   * What happens to a message that arrives while a turn is still running:
   * "ask" (default: busy reply with Queue / Steer / note buttons), "queue"
   * (auto-enqueue, no tap needed) or "off" (exactly today's behaviour).
   * Invalid values fall back to "ask" with a warning.
   */
  busyMode: "ask" | "queue" | "off";
  /**
   * Master switch for the rule-based next-step buttons shown when a turn
   * ends (Review / Board / New session, keep context). Default ON; "0",
   * "false" or "off" disables it (behaviour is then exactly as before).
   * Invalid values fall back to on with a warning.
   */
  nextSteps: boolean;
  /**
   * Master switch for quick replies (model-written `[OPTIONS: …]` buttons).
   * Default OFF; "1"/"true"/"on" enables it (behaviour is then identical to
   * today when off — no instruction, no buttons). Invalid values fall back to
   * off with a warning. (R5.1)
   */
  suggest: boolean;
  /**
   * Minimum turn length (seconds) before the Review button is offered on a
   * plain session (default 90).
   */
  nextMinSecs: number;
  /**
   * Master switch for /schedule (automated prompts). Default ON; "0" disables.
   * The on/off is enforced by the caller (slice 3 starts the Scheduler only when
   * true) — the Scheduler itself is config-agnostic (deps-injected).
   */
  schedule: boolean;
  /** IANA timezone used as the DEFAULT for new schedules (each schedule stores its own at creation). */
  scheduleTz: string;
  /** Max number of schedules allowed; the store's `add` throws beyond this. */
  maxSchedules: number;
  /** A due run late by at most this many ms still fires once (catchup); later is skipped. */
  scheduleGraceMs: number;
  /** A scheduled run still running/waiting after this long is interrupted (slice 3). */
  scheduleTimeoutMs: number;
  /**
   * /spec: list the docs/sdd/ specs of the conversation's git repo with
   * progress, and show a spec's task list with status (spec-to-tasks S2).
   * Default ON; only an explicit "0" disables it (S6.1).
   */
  spec: boolean;
  /**
   * Advisor: consult another model (Claude, Gemini/agy) on the advisor
   * daemon's machine over Tailscale for a second opinion (pure advice — no
   * code). Default OFF; enable by setting both ADVISOR_URL and ADVISOR_TOKEN
   * (the older MAC_ADVISOR_* names still work).
   */
  advisor: boolean;
  /** Base URL of the advisor daemon (e.g. http://100.75.153.113:8391). */
  advisorUrl: string;
  /** Shared bearer token — must equal the daemon's ADVISOR_TOKEN. */
  advisorToken: string;
  /** Agent /ask and consult use when none is named (ADVISOR_DEFAULT_AGENT; default claude). */
  advisorDefaultAgent: AgentId;
  /** Max /ask exchanges in one advisor thread before forcing a fresh session. */
  advisorMaxTurnsPerSession: number;
  /** An advisor thread idle this long is treated as closed (mirrors the Mac TTL). */
  advisorIdleTtlMs: number;
  /**
   * Manager rotation (M3): auto-rotate the Manager's session to a fresh one when
   * its context FLOOR (min sent-context over 24h) drifts above this — in
   * thousands of tokens, no confirm. Default 110K. See src/rotation.ts.
   */
  rotationAutoFloorK: number;
  /**
   * Manager rotation (M3): when the floor is above this (and below the auto
   * threshold) and the Manager is idle, offer a one-time confirm button instead
   * of auto-rotating. Thousands of tokens. Default 90K.
   */
  rotationConfirmFloorK: number;
  /** Manager rotation (M3): minimum gap between two rotations (idempotency), ms. */
  rotationMinIntervalMs: number;
  /** Manager rotation (M3): don't re-offer the confirm more often than this, ms. */
  rotationConfirmRepromptMs: number;
  /**
   * Office view (spec O3, R9.1): master switch for the read-only Mini App
   * server. Default OFF — only an explicit "1"/"true" enables it.
   */
  office: boolean;
  /**
   * Office view (R9.1): port of the office HTTP server (127.0.0.1). 0 = the
   * feature stays inactive even when `office` is on (R9.2: no server started).
   */
  officePort: number;
  /**
   * Office view (R9.1): public HTTPS base URL of the server (no trailing
   * slash). Only the /office command uses it (task O4); the server itself
   * never needs it.
   */
  officeUrl: string;
  /**
   * Office view (spec office-interactions.md D-6): the write-endpoints
   * switch (POST /api/office/answer, and /api/office/task later). Default
   * OFF — only an explicit "1"/"true" enables it. When OFF the write routes
   * answer 403 `writes_disabled` and the snapshot's `canWrite` is false, so
   * the app hides all write UI.
   */
  officeWrite: boolean;
}

export function loadConfig(root: string): Config {
  const { token, source: tokenSource, warnings: tokenWarnings } = resolveBotToken(process.env);

  const rawIds = process.env.TELEGRAM_ALLOWED_USER_IDS?.trim();
  const allowedUserIds = rawIds
    ? rawIds.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n))
    : [];
  const allowAny = process.env.OPENCODE_TG_ALLOW_ANY === "1";
  if (allowedUserIds.length === 0 && !allowAny) {
    throw new Error(
      "TELEGRAM_ALLOWED_USER_IDS is required (comma-separated numeric Telegram user IDs). " +
        "Find yours via @userinfobot. Set OPENCODE_TG_ALLOW_ANY=1 to disable this check (not recommended).",
    );
  }

  const dir = resolve(process.env.OPENCODE_DIRECTORY?.trim() || process.cwd());
  // Live-view toggles (W6.1). watchActive is derived ONCE here: /watch runs
  // only when the feature is on AND the streaming preview is off, so the two
  // live views can never edit the chat at the same time.
  const stream = process.env.OPENCODE_TG_STREAM === "1" || process.env.OPENCODE_TG_STREAM === "true";
  const watch = process.env.OPENCODE_TG_WATCH !== "0";
  const cfg: Config = {
    telegramToken: token,
    telegramTokenSource: tokenSource,
    telegramTokenWarnings: tokenWarnings,
    allowedUserIds,
    allowAny,
    vpnProfile: process.env.OPENCODE_TG_VPN_PROFILE?.trim() || "/home/phatnd12/vpn-profiles/phatnd12-CADS.ovpn",
    opencodeDirectory: dir,
    opencodeServiceUrl: process.env.OPENCODE_SERVICE_URL?.trim() || undefined,
    opencodeServiceUser: process.env.OPENCODE_SERVICE_USER?.trim() || undefined,
    opencodeServicePassword: process.env.OPENCODE_SERVICE_PASSWORD?.trim() || undefined,
    stateFile: resolve(process.env.STATE_FILE?.trim() || resolve(root, "data/state.json")),
    replyMaxLen: Math.max(500, Number(process.env.TELEGRAM_REPLY_MAX_LEN?.trim() || 4000)),
    guideQuestions: process.env.OPENCODE_TG_GUIDE !== "0",
    guideLanguage: process.env.OPENCODE_TG_LANGUAGE !== "0",
    activity: process.env.OPENCODE_TG_ACTIVITY !== "0",
    working: process.env.OPENCODE_TG_WORKING !== "0",
    remind: process.env.OPENCODE_TG_REMIND !== "0",
    // parseIntSetting/parseFloatSetting guard against a non-numeric env value (e.g.
    // OPENCODE_TG_REMIND_MAX=abc) yielding NaN, which would make the backoff fire ~every ms.
    remindBaseMs: parseIntSetting("OPENCODE_TG_REMIND_BASE_MS", 5 * 60_000, 1000),
    remindFactor: parseFloatSetting("OPENCODE_TG_REMIND_FACTOR", 2, 1),
    remindMax: parseIntSetting("OPENCODE_TG_REMIND_MAX", 4, 1),
    defaultVariant: process.env.OPENCODE_DEFAULT_VARIANT?.trim() || "xhigh",
    browseRoots: [],
    managerDir: resolve(process.env.OPENCODE_TG_MANAGER_DIR?.trim() || resolve(root, "data/manager")),
    maxWorkers: parseIntSetting("OPENCODE_TG_MAX_WORKERS", 5, 1),
    securityRunMaxMinutes: parseIntSetting("OPENCODE_TG_SECURITY_RUN_MAX_MINUTES", 60, 1),
    // DAST (T8): host allowlist + denylist, and the default rate when the RoE
    // states none (never above the S3 ceiling of 5 rps — that one is hard).
    dastHosts: process.env.OPENCODE_TG_DAST_HOSTS
      ? process.env.OPENCODE_TG_DAST_HOSTS.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)
      : [],
    dastDeny: process.env.OPENCODE_TG_DAST_DENY
      ? process.env.OPENCODE_TG_DAST_DENY.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)
      : [],
    dastDefaultRps: Math.min(5, parseIntSetting("OPENCODE_TG_DAST_DEFAULT_RPS", 5, 1)),
    sprintBudgetDefault: Math.min(500, Math.max(1, parseIntSetting("OPENCODE_TG_SPRINT_BUDGET_DEFAULT", 200, 1))),
    worktreeMode: parseWorktreeMode(process.env.OPENCODE_TG_WORKTREE),
    bridgePort: parseIntSetting("OPENCODE_TG_BRIDGE_PORT", 0, 0),
    autoClose: process.env.OPENCODE_TG_AUTO_CLOSE !== "0",
    // 0 disables the startup auto-purge (min 0, so an explicit 0 is honored).
    autoPurgeDays: parseIntSetting("OPENCODE_TG_AUTO_PURGE_DAYS", 14, 0),
    orphanTopicDeletes: parseOrphanTopicDeletes(process.env.OPENCODE_TG_DELETE_TOPICS),
    uptimeMonitor: process.env.OPENCODE_TG_UPTIME_MONITOR !== "0",
    uptimeThresholdDays: parseIntSetting("OPENCODE_TG_UPTIME_THRESHOLD_DAYS", 30, 1),
    uptimeRemindIntervalDays: parseIntSetting("OPENCODE_TG_UPTIME_REMIND_INTERVAL_DAYS", 3, 1),
    rebootDelayMs: parseIntSetting("OPENCODE_TG_REBOOT_DELAY_MS", 15000, 1000),
    // /health disk probe: warn when free space is below this (GiB -> bytes).
    diskWarnFreeBytes: parseIntSetting("OPENCODE_TG_DISK_WARN_FREE_GB", 10, 1) * 1024 * 1024 * 1024,
    // Read-only web dashboard with Login-with-Telegram (OIDC); off unless a port is set.
    dashboardPort: parseIntSetting("OPENCODE_TG_DASHBOARD_PORT", 0, 1),
    dashboardClientId: parseIntSetting("OPENCODE_TG_DASHBOARD_CLIENT_ID", 0, 0),
    dashboardClientSecret: process.env.OPENCODE_TG_DASHBOARD_CLIENT_SECRET ?? "",
    dashboardPublicUrl: (process.env.OPENCODE_TG_DASHBOARD_PUBLIC_URL ?? "").replace(/\/+$/, ""),
    recoverOverflow: process.env.OPENCODE_TG_RECOVER_OVERFLOW === "1" || process.env.OPENCODE_TG_RECOVER_OVERFLOW === "true",
    dnsHeal: process.env.OPENCODE_TG_DNS_HEAL !== "0",
    dnsStaleIp: process.env.OPENCODE_TG_DNS_STALE_IP?.trim() ?? "",
    dnsHealMinFailures: parseIntSetting("OPENCODE_TG_DNS_HEAL_MIN_FAILURES", 3, 1),
    dnsHealCooldownMs: parseIntSetting("OPENCODE_TG_DNS_HEAL_COOLDOWN_MS", 10 * 60_000, 1000),
    dnsFallbackServers: parseDnsFallbackServers(process.env.OPENCODE_TG_DNS_FALLBACK),
    // Default OFF: only an explicit "1"/"true" enables rich (server-side GFM) replies.
    richReplies: process.env.OPENCODE_TG_RICH === "1" || process.env.OPENCODE_TG_RICH === "true",
    // Default OFF: only an explicit "1"/"true" enables live streaming drafts.
    stream,
    // Default ON: /watch is available unless explicitly "0" (inert while the
    // streaming preview is on — see watchActive below, W6.1).
    watch,
    // Base edit throttle (ms). The accepted range [2000, 5000] is enforced by
    // the core's clampWatchInterval at watch creation; here we only guard
    // against NaN / below-min (parseIntSetting), defaulting to 3000.
    watchIntervalMs: parseIntSetting("OPENCODE_TG_WATCH_INTERVAL_MS", 3000, 2000),
    // Card lifetime cap, minutes (W3.5).
    watchMaxMin: parseIntSetting("OPENCODE_TG_WATCH_MAX_MIN", 10, 1),
    // W6.1: one derived value, computed once at load (see the consts above).
    watchActive: watch && !stream,
    // Default OFF: only an explicit "1"/"true" accepts document/photo uploads.
    uploads: process.env.OPENCODE_TG_UPLOADS === "1" || process.env.OPENCODE_TG_UPLOADS === "true",
    // Per-file cap in MB (Bot API ceiling 20) → bytes; TTL in days.
    uploadMaxBytes: parseIntSetting("OPENCODE_TG_UPLOAD_MAX_MB", 20, 1) * 1024 * 1024,
    uploadTtlDays: parseIntSetting("OPENCODE_TG_UPLOAD_TTL_DAYS", 7, 1),
    // Voice → transcript via the loopback Qwen3-ASR sidecar (voice-asr-spec.md).
    // null = OFF: the voice path stays the text-only ack, byte-identical.
    asr: parseAsrConfig(process.env),
    usageWarnPct: parseIntSetting("OPENCODE_TG_USAGE_WARN_PCT", 80, 1),
    usageMaxRows: parseIntSetting("OPENCODE_TG_USAGE_MAX_ROWS", 10, 1),
    usageActiveHours: parseIntSetting("OPENCODE_TG_USAGE_ACTIVE_HOURS", 24, 1),
    prWatch: process.env.OPENCODE_TG_PR_WATCH === "1" || process.env.OPENCODE_TG_PR_WATCH === "true",
    prWatchRepo: process.env.OPENCODE_TG_PR_WATCH_REPO?.trim() ?? "",
    prWatchIntervalMs: parseIntSetting("OPENCODE_TG_PR_WATCH_INTERVAL_MS", 5 * 60_000, 60_000),
    // Default OFF: only an explicit "1"/"true" enables the reaction UX.
    react: process.env.OPENCODE_TG_REACT === "1" || process.env.OPENCODE_TG_REACT === "true",
    busyMode: parseBusyMode(process.env.OPENCODE_TG_BUSY_MODE),
    // --- Rule-based next-step buttons (engine: src/nextsteps.ts) ---
    // Default ON; "0"/"false"/"off" disables it (behaves exactly as before).
    nextSteps: parseNextSteps(process.env.OPENCODE_TG_NEXT_STEPS),
    // --- Quick replies (engine: src/suggest.ts) ---
    // Default OFF; only an explicit "1"/"true"/"on" enables (R5.1).
    suggest: parseSuggest(process.env.OPENCODE_TG_SUGGEST),
    // 0 is allowed (disables the length gate); anything else must be an integer >= 0.
    nextMinSecs: parseIntSetting("OPENCODE_TG_NEXT_MIN_SECS", 90, 0),
    // --- /schedule (slice 2 engine; slice 3 wires the command + dispatch) ---
    // Default ON; only an explicit "0" disables (the tick loop is started by slice 3 only when true).
    schedule: process.env.OPENCODE_TG_SCHEDULE !== "0",
    scheduleTz: parseTzSetting(process.env.OPENCODE_TG_TIMEZONE?.trim() ?? ""),
    maxSchedules: parseIntSetting("OPENCODE_TG_MAX_SCHEDULES", 10, 1),
    // Minute-valued env → ms (the scheduler works in ms; decideRun/nextRunAfter too).
    scheduleGraceMs: parseIntSetting("OPENCODE_TG_SCHEDULE_GRACE_MIN", 60, 1) * 60_000,
    scheduleTimeoutMs: parseIntSetting("OPENCODE_TG_SCHEDULE_TIMEOUT_MIN", 30, 1) * 60_000,
    // --- /spec (spec-to-tasks S2: list + detail; running comes in S4) ---
    // Default ON; only an explicit "0" disables it (S6.1).
    spec: process.env.OPENCODE_TG_SPEC !== "0",
    // --- Advisor (consult Claude / Gemini on another machine over Tailscale) ---
    ...advisorConfig(),
    // --- Manager rotation (floor-driven; see src/rotation.ts) ---
    // Floor thresholds in thousands of tokens; intervals env in hours → ms.
    rotationAutoFloorK: parseIntSetting("OPENCODE_TG_ROTATION_AUTO_FLOOR_K", 110, 1),
    rotationConfirmFloorK: parseIntSetting("OPENCODE_TG_ROTATION_CONFIRM_FLOOR_K", 90, 1),
    rotationMinIntervalMs: parseIntSetting("OPENCODE_TG_ROTATION_MIN_INTERVAL_H", 24, 1) * 3600_000,
    rotationConfirmRepromptMs: parseIntSetting("OPENCODE_TG_ROTATION_CONFIRM_REPROMPT_H", 12, 1) * 3600_000,
    // --- Office view (spec O3, R9.1): the read-only Mini App server ---
    // Default OFF: only an explicit "1"/"true" enables it (like uploads/react).
    office: process.env.OPENCODE_TG_OFFICE === "1" || process.env.OPENCODE_TG_OFFICE === "true",
    officePort: parseIntSetting("OPENCODE_TG_OFFICE_PORT", 0, 0),
    officeUrl: (process.env.OPENCODE_TG_OFFICE_URL ?? "").replace(/\/+$/, ""),
    // --- Office view (write endpoints, spec office-interactions.md D-6) ---
    // Default OFF: only an explicit "1"/"true" enables them (like the office
    // feature itself).
    officeWrite: process.env.OPENCODE_TG_OFFICE_WRITE === "1" || process.env.OPENCODE_TG_OFFICE_WRITE === "true",
  };
  const agent = process.env.OPENCODE_DEFAULT_AGENT?.trim();
  if (agent) cfg.defaultAgent = agent;
  const modelId = process.env.OPENCODE_DEFAULT_MODEL_ID?.trim();
  const modelProvider = process.env.OPENCODE_DEFAULT_MODEL_PROVIDER?.trim();
  if (modelId && modelProvider) cfg.defaultModel = { id: modelId, providerID: modelProvider };
  cfg.browseRoots = loadBrowseRoots(cfg.opencodeDirectory);
  return cfg;
}

/**
 * W6.7: the ONE startup warning to log when /watch is switched on but can't
 * run because the streaming preview is also on. Returns the message only in
 * that single state (watch on AND stream on); null in the other three, so the
 * other three states log nothing. index.ts logs it once at startup.
 */
export function watchStartupWarning(cfg: Config): string | null {
  if (cfg.watch && cfg.stream) {
    return "OPENCODE_TG_WATCH is on but OPENCODE_TG_STREAM is also on — /watch is INACTIVE while the live preview runs. Set OPENCODE_TG_STREAM=0 to use /watch.";
  }
  return null;
}

/** An integer setting; anything unparsable or below `min` falls back to the default (with a warning). */
function parseIntSetting(name: string, fallback: number, min: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
   if (Number.isInteger(n) && n >= min) return n;
   warn(`${name}=${raw} is not a whole number >= ${min} — using ${fallback}`);
   return fallback;
}

/**
 * OPENCODE_TG_DNS_FALLBACK: comma-separated public DNS servers for the
 * in-process fallback resolver (F2). Defaults to 1.1.1.1,8.8.8.8; an empty
 * (or whitespace) value disables the fallback entirely.
 */
function parseDnsFallbackServers(raw: string | undefined): string[] {
  if (raw === undefined) return ["1.1.1.1", "8.8.8.8"];
  const t = raw.trim();
  if (t === "") return [];
  return t.split(",").map((x) => x.trim()).filter(Boolean);
}

type AdvisorConfig = Pick<
  Config,
  "advisor" | "advisorUrl" | "advisorToken" | "advisorDefaultAgent" | "advisorMaxTurnsPerSession" | "advisorIdleTtlMs"
>;

/** The advisor settings alone — also used by `npm run advisor:doctor`, which has no bot token. */
export function advisorConfig(): AdvisorConfig {
  const url = process.env[advisorEnvName("URL")] ?? "";
  const token = process.env[advisorEnvName("TOKEN")]?.trim() ?? "";
  return {
    advisorUrl: normalizeAdvisorUrl(url),
    advisorToken: token,
    advisor: Boolean(url.trim() && token),
    advisorDefaultAgent: parseAdvisorAgent(),
    advisorMaxTurnsPerSession: parseIntSetting(advisorEnvName("MAX_TURNS_PER_SESSION"), 10, 1),
    advisorIdleTtlMs: parseIntSetting(advisorEnvName("IDLE_TTL_MS"), 24 * 3600 * 1000, 1),
  };
}

/** ADVISOR_<suffix> when set, else the pre-rename MAC_ADVISOR_<suffix> (both work). */
function advisorEnvName(suffix: string): string {
  return process.env[`ADVISOR_${suffix}`] !== undefined ? `ADVISOR_${suffix}` : `MAC_ADVISOR_${suffix}`;
}

/** ADVISOR_DEFAULT_AGENT: an agent id or alias ("gemini"); unknown → claude, with a warning. */
function parseAdvisorAgent(): AgentId {
  const name = advisorEnvName("DEFAULT_AGENT");
  const raw = process.env[name]?.trim();
  if (!raw) return LEGACY_AGENT;
  const id = resolveAgent(raw);
  if (id) return id;
  warn(`${name}=${raw} is not a known agent (${AGENT_IDS.join(", ")}) — using ${LEGACY_AGENT}`);
  return LEGACY_AGENT;
}

/** ADVISOR_URL may be a bare host:port (no scheme); the client fetches
 *  `${url}${path}`, so a missing scheme would be read as a relative URL. */
function normalizeAdvisorUrl(raw: string): string {
  const u = raw.trim();
  if (!u) return "";
  return /^https?:\/\//i.test(u) ? u : `http://${u}`;
}

/** A float setting; anything non-finite or below `min` falls back to the default (with a warning). */
function parseFloatSetting(name: string, fallback: number, min: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (Number.isFinite(n) && n >= min) return n;
  warn(`${name}=${raw} is not a number >= ${min} — using ${fallback}`);
  return fallback;
}

function parseWorktreeMode(raw?: string): Config["worktreeMode"] {
  const v = raw?.trim().toLowerCase();
  return v === "always" || v === "off" ? v : "auto";
}

/**
 * OPENCODE_TG_DELETE_TOPICS: comma-separated `chatId:threadId` topics to
 * delete at startup (the orphan-topic maintenance hook). Malformed entries
 * are skipped with a warning instead of throwing — a mistyped entry can at
 * worst target a nonexistent topic, and the hook logs that failure.
 */
export function parseOrphanTopicDeletes(raw: string | undefined): { chatId: number; threadId: number }[] {
  const out: { chatId: number; threadId: number }[] = [];
  for (const part of (raw ?? "").split(",")) {
    const t = part.trim();
    if (!t) continue;
    const m = /^(-?\d+):(\d+)$/.exec(t);
    if (!m) {
      warn(`OPENCODE_TG_DELETE_TOPICS: skipping malformed entry "${t}" (expected chatId:threadId)`);
      continue;
    }
    out.push({ chatId: Number(m[1]), threadId: Number(m[2]) });
  }
  return out;
}
/** OPENCODE_TG_BUSY_MODE: "ask" (default) / "queue" / "off"; anything else → "ask" (with a warning). */
function parseBusyMode(raw?: string): Config["busyMode"] {
  const v = raw?.trim().toLowerCase();
  if (v === "queue" || v === "off") return v;
  if (!v || v === "ask") return "ask";
  warn(`OPENCODE_TG_BUSY_MODE=${raw} is not a valid mode (ask/queue/off) — using "ask"`);
  return "ask";
}

/** OPENCODE_TG_NEXT_STEPS: on (default) / "0" / "false" / "off"; anything else → on (with a warning). */
function parseNextSteps(raw?: string): boolean {
  const v = raw?.trim().toLowerCase();
  if (v === "0" || v === "false" || v === "off") return false;
  if (!v || v === "1" || v === "true") return true;
  warn(`OPENCODE_TG_NEXT_STEPS=${raw} is not a valid value (1/true/0/false/off) — using on`);
  return true;
}

/** OPENCODE_TG_SUGGEST: off (default) / "1" / "true" / "on"; anything else → off (with a warning). */
function parseSuggest(raw?: string): boolean {
  const v = raw?.trim().toLowerCase();
  if (v === "1" || v === "true" || v === "on") return true;
  if (!v || v === "0" || v === "false" || v === "off") return false;
  warn(`OPENCODE_TG_SUGGEST=${raw} is not a valid value (1/true/on/0/false/off) — using off`);
  return false;
}

/** The system IANA timezone, with a hard fallback when Intl reports nothing. */
function defaultTz(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Ho_Chi_Minh";
  } catch {
    return "Asia/Ho_Chi_Minh";
  }
}

/**
 * The default timezone for NEW schedules. Empty/absent → system tz; a value that
 * Intl rejects → warn + system tz (an invalid tz would throw on every nextRunAfter).
 * Each schedule stores its own tz at creation, so editing this does not move existing ones.
 */
function parseTzSetting(raw: string): string {
  if (!raw) return defaultTz();
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw });
    return raw;
  } catch {
    warn(`OPENCODE_TG_TIMEZONE=${raw} is not a valid IANA timezone — using ${defaultTz()}`);
    return defaultTz();
  }
}

/**
 * Roots the folder browser may walk. Defaults to the home directory; the
 * configured working directory is always included so the project you run the
 * bot from stays reachable.
 */
function loadBrowseRoots(workingDir: string): string[] {
  const raw = process.env.OPENCODE_TG_BROWSE_ROOTS?.trim();
  const candidates = raw
    ? raw.split(",").map((s) => s.trim()).filter(Boolean).map((s) => resolve(s))
    : [homedir()];
  const roots: string[] = [];
  for (const r of candidates) {
    if (roots.includes(r)) continue;
    if (existsSync(r)) roots.push(r);
    else warn(`BROWSE_ROOTS: ignoring missing directory ${r}`);
  }
  if (!roots.some((r) => isUnderRoot(workingDir, [r]))) roots.push(workingDir);
  return roots;
}
