import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { loadDotEnv, loadConfig, watchStartupWarning } from "./config.js";
import { sweepAsrDirs, sweepUploads, ASR_MAX_TOTAL_BYTES, UPLOADS_MAX_TOTAL_BYTES } from "./uploads.js";
import { OpenCodeCtl } from "./opencode.js";
import { Telegram } from "./telegram.js";
import { StateManager } from "./state.js";
import { Bot } from "./bot.js";
import { log, warn, error } from "./logger.js";
import { registeredPrefixes } from "./callbacks.js";
import { configureAudit } from "./audit.js";
import { startOfficeServer, type OfficeServer, type OfficeWriteBridge, type OfficeTaskBridge } from "./office/server.js";
import type { ConvKey } from "./conv.js";
import { initHoneytoken } from "./honeytoken.js";
import { scrubSecretEnv } from "./secrets.js";
import net from "node:net";

// This machine has no IPv6 route (IPv6 connect → ENETUNREACH). Node's
// autoSelectFamily (happy-eyeballs, the default for fetch/undici and
// net.connect) misbehaves when the IPv6 candidate is unreachable: the IPv4
// candidate then times out even though a plain family:4 connect to the same
// address succeeds (verified live against api.telegram.org on Node v24.21.0).
// That silently broke every Telegram CDN file download (getFile → "fetch
// failed"). Force the traditional single-family behavior for this process.
net.setDefaultAutoSelectFamily(false);

const root = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * The snapshot's `running` map (spec 5.2): the manager convs with a turn in
 * flight RIGHT NOW, from the orchestrator's manager-busy bookkeeping. The
 * orchestrator tracks busy-ness but NOT a turn-start timestamp, so the value
 * is the conv's last known activity (`lastRelayedTime` — when the previous
 * assistant reply was relayed), which slightly OVERESTIMATES the running
 * turn's age on the "Mission" wall screen; Date.now() when unknown.
 */
function officeRunning(bot: Bot): Record<ConvKey, number> {
  const running: Record<ConvKey, number> = {};
  for (const conv of Object.keys(bot.st.all())) {
    if (bot.orch.isManagerBusy(conv)) running[conv] = bot.st.peek(conv)?.lastRelayedTime ?? Date.now();
  }
  return running;
}

async function main(): Promise<void> {
  loadDotEnv();
  const cfg = loadConfig(root);
  log("Starting OpenCode Telegram bot…");
  log(`Telegram token source: ${cfg.telegramTokenSource}`);
  for (const w of cfg.telegramTokenWarnings) warn(w);
  // The bot's secrets now live in cfg. Drop them from the environment so the
  // OpenCode service this process may auto-start (and the agents it run) and
  // sandboxed worker scripts cannot read them with `printenv`. Must stay AFTER
  // loadConfig and BEFORE any child is spawned.
  const scrubbedSecrets = scrubSecretEnv(process.env);
  if (scrubbedSecrets.length) log(`scrubbed ${scrubbedSecrets.length} secret env var(s): ${scrubbedSecrets.join(", ")}`);

  // Connect to OpenCode first — fail fast if the service is unreachable.
  const oc = new OpenCodeCtl();
  const connected = await oc.connect(cfg.opencodeServiceUrl, cfg.opencodeServiceUser, cfg.opencodeServicePassword);
  log(`Connected to OpenCode ${connected.version ?? "?"} @ ${connected.url}`);

  const tg = new Telegram(cfg.telegramToken, {
    enabled: cfg.dnsHeal && cfg.dnsStaleIp !== "",
    staleIp: cfg.dnsStaleIp,
    minFailures: cfg.dnsHealMinFailures,
    cooldownMs: cfg.dnsHealCooldownMs,
    fallbackServers: cfg.dnsFallbackServers,
  });
  const me = await tg.getMe();
  log(`Telegram bot: @${me.username ?? "?"} (id ${me.id}) · topics in private chats: ${me.has_topics_enabled ? "on" : "off"}`);

  if (cfg.allowAny) {
    warn("OPENCODE_TG_ALLOW_ANY=1 — the bot will respond to ANYONE. Prefer TELEGRAM_ALLOWED_USER_IDS.");
  } else {
    log(`Allowlist: ${cfg.allowedUserIds.join(", ")}`);
  }
  log(`Default directory: ${cfg.opencodeDirectory}`);
  log(`State file: ${cfg.stateFile}`);
  // W6.7: /watch is compiled in but can't run while the streaming preview is
  // on — log it ONCE so the operator knows /watch is inactive, not broken.
  const watchWarn = watchStartupWarning(cfg);
  if (watchWarn) warn(watchWarn);

  const st = new StateManager(cfg.stateFile);
  // Append-only trail of prompts / spawns / dispatch decisions, next to the state file.
  const auditFile = join(dirname(cfg.stateFile), "audit.log");
  configureAudit({ path: auditFile });
  log(`Audit log: ${auditFile}`);
  // Honeypot (src/honeytoken.ts): plant a decoy token next to the state file and arm
  // the egress trip check for all outbound text. Fail-open.
  void initHoneytoken(join(dirname(cfg.stateFile), "honeytoken.json")).then((ht) => {
    if (ht) log("honeypot: decoy token active (trips so far: " + ht.trips + ")");
  });
  // Sweep stale uploads (TTL + 500 MB cap) — data/uploads is bot-owned, never
  // part of a user repo (see src/uploads.ts). One log line per startup.
  const sweep = sweepUploads(join(dirname(cfg.stateFile), "uploads"), Date.now(), {
    ttlMs: cfg.uploadTtlDays * 86_400_000,
    maxBytes: UPLOADS_MAX_TOTAL_BYTES,
  });
  log(`uploads sweep: deleted ${sweep.files} files (${(sweep.bytes / 1024 / 1024).toFixed(1)} MB)`);
  // Voice scratch lives seconds; this is the net for crash leftovers.
  const asrSweep = sweepAsrDirs(join(dirname(cfg.stateFile), "tmp", "asr"), Date.now(), {
    ttlMs: 3_600_000, // 1h
    maxBytes: ASR_MAX_TOTAL_BYTES,
  });
  log(`asr sweep: deleted ${asrSweep.files} file(s) (${(asrSweep.bytes / 1024 / 1024).toFixed(1)} MB)`);
  const bot = new Bot(tg, oc, st, cfg, me.id);
  bot.start(); // relay OpenCode question forms to Telegram
  // C1.2 self-check (docs/sdd/callback-registry.md): list every registered
  // callback prefix at startup so a missing registration is visible in the
  // journal. A duplicate already threw at module load (both owners named).
  log(`callback registry: ${registeredPrefixes().length} prefixes \u2014 ${registeredPrefixes().join(", ")}`);
  // Office view (spec O3, R9.1/R9.2): the read-only Mini App server. Started
  // only when the feature is on AND a port is set; otherwise exactly ONE
  // config line, no server. The server never sees the token in state — its
  // data comes from the injected getOfficeState (in-memory only, R8.1).
  let office: OfficeServer | undefined;
  if (cfg.office && cfg.officePort > 0) {
    // B3: the write bridge — promptState resolves the pending prompt the app
    // is about to answer (stale check, B4), answer applies it through the bot's
    // real card-tap path (bot.officeAnswer, B5). A bridge error (a prompt that
    // vanished in the race) is a 500; the app re-polls and settles (B8).
    const officeWriteBridge: OfficeWriteBridge = {
      promptState: (conv) => bot.officePromptState(conv),
      answer: (conv, promptId, index, choice) => bot.officeAnswer(conv, promptId, index, choice),
    };
    // C2: the task bridge — bot.officeTask posts the silent redacted echo
    // and hands the FULL text to Orchestrator.promptManager (the same entry
    // a typed message uses), queueing when the Manager is busy (D5). A bridge
    // error (queue full / busy-without-queue) is a 500; the app re-polls.
    const officeTaskBridge: OfficeTaskBridge = {
      task: (conv, text) => bot.officeTask(conv, text),
    };
    office = await startOfficeServer({
      port: cfg.officePort,
      botToken: cfg.telegramToken,
      botId: me.id,
      allowedUserIds: cfg.allowedUserIds,
      // B3: `prompts` is B1's previously inert field, now fed from the bot's
      // LIVE maps (a pendingPrompts-only prompt is absent by design — B8).
      getOfficeState: (conv) => ({ convs: bot.st.all(), running: officeRunning(bot), activity: bot.officeActivityMap(), prompts: bot.officePendingPrompts() }),
      writeEnabled: cfg.officeWrite,
      writeBridge: officeWriteBridge,
      taskBridge: officeTaskBridge,
    });
  } else {
    log(`office: disabled (OPENCODE_TG_OFFICE=${cfg.office ? 1 : 0}, OPENCODE_TG_OFFICE_PORT=${cfg.officePort})`);
  }

  // Recover any reply a previous (crashed/restarted) process produced but never
  // relayed. Fire-and-forget so polling starts immediately.
  void bot.recoverOrphanedReplies().catch((e) => warn("reply recovery:", e?.message));

  // Graceful shutdown: the FIRST signal starts a drain (stop polling, let
  // in-flight turns finish and their final replies be sent); a SECOND signal
  // while draining exits immediately. The drain cap must stay below the unit's
  // TimeoutStopSec (90s) so systemd's SIGKILL escalation is always the backstop,
  // never the normal path.
  const DRAIN_TIMEOUT_MS = 45_000;
  let shuttingDown = false;
  const shutdown = (sig: string): void => {
    if (shuttingDown) {
      log(`${sig} received while draining — exiting immediately`);
      process.exit(0);
    }
    shuttingDown = true;
    log(`${sig} received — draining in-flight turns (cap ${DRAIN_TIMEOUT_MS / 1000}s)…`);
    // 1. Stop polling first: unacked updates get redelivered on the next start
    //    instead of being acked by a process that is about to die.
    tg.stop();
    // 2. No new scheduled work, no new dashboard logins, no office polls.
    bot.stopScheduler();
    bot.stopDashboard();
    office?.close();
    // 3. Keep the OpenCode service + event stream ALIVE for the drain (no
    //    teardown yet): in-flight turns finish and their terminal events
    //    arrive over the stream; the final send only needs Telegram.
    void bot
      .drainInflight({ timeoutMs: DRAIN_TIMEOUT_MS })
      .then((settled) => {
        log(settled ? "drain: all turns settled — exiting" : "drain: cap reached — exiting");
        process.exit(0);
      })
      .catch((e) => {
        error("drain failed:", (e as Error)?.message ?? e);
        process.exit(0);
      });
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("unhandledRejection", (e) => error("Unhandled rejection:", e));

  await tg.poll((u) => bot.enqueue(u), {
    onDnsHeal: () => bot.notifyDnsHeal(),
    onDnsRecovered: (rec) => bot.notifyDnsRecovered(rec),
  });
}

main().catch((e) => {
  error("Fatal:", e?.stack ?? e);
  process.exit(1);
});
