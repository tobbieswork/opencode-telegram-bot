/**
 * Pure state machine for DNS/VPN self-healing in the Telegram polling loop.
 *
 * Failure mode this fixes: the box runs OpenVPN; when the VPN session dies
 * uncleanly, systemd-resolved keeps the VPN's internal DNS server
 * (its IP is configured via OPENCODE_TG_DNS_STALE_IP, not hardcoded) as a live resolver. Every lookup then times out (~15s) and
 * undici throws `fetch failed` from getUpdates in a tight loop, even though
 * the local OpenCode service (127.0.0.1) is fine. The working recovery is
 * `sudo -n systemctl restart systemd-resolved` (NOPASSWD for exactly that
 * command).
 *
 * This module is deliberately PURE (no fs/child_process): the shell work
 * (probe + heal spawn) lives in telegram.ts, and everything decided here is
 * unit-testable like reminders.ts.
 */

/** Read-only probe: lists the DNS servers systemd-resolved currently uses. */
export const DNS_PROBE_CMD = "resolvectl status";
/** The fix: restart systemd-resolved so it drops the stale VPN DNS server. */
export const DNS_HEAL_CMD = "sudo -n systemctl restart systemd-resolved";

export interface DnsHealConfig {
  /** Master switch (OPENCODE_TG_DNS_HEAL). Also off when `staleIp` is empty. */
  enabled: boolean;
  /**
   * The VPN's internal DNS server that lingers after an unclean VPN stop
   * (OPENCODE_TG_DNS_STALE_IP). The resolver is restarted ONLY when `resolvectl`
   * still lists it — so an ordinary internet outage never restarts DNS.
   */
  staleIp: string;
  /** Consecutive network failures required before a heal is allowed. */
  minFailures: number;
  /** Minimum gap between two heals, ms (OPENCODE_TG_DNS_HEAL_COOLDOWN_MS). */
  cooldownMs: number;
  /**
   * Public DNS servers for the in-process fallback resolver (F2). Empty = the
   * fallback is disabled. (OPENCODE_TG_DNS_FALLBACK)
   */
  fallbackServers: string[];
}

/** Per-process bookkeeping for the heal (kept on the Telegram client). */
export interface HealState {
  /** Consecutive network failures since the last successful poll. */
  consecutiveFailures: number;
  /** When the last heal finished (ms epoch); 0 = never healed. */
  lastHealAt: number;
  /** How many heals have been started since process start. */
  healCount: number;
  /** True while a heal command is running — blocks a second overlapping heal. */
  healInFlight: boolean;
  /** True while the in-process fallback resolver (F2) is serving lookups. */
  fallbackActive: boolean;
  /** When the fallback resolver was enabled (ms epoch); 0 = never. */
  fallbackSince: number;
  /**
   * When the current unbroken failure streak started (ms epoch); 0 = no streak.
   * Set on the first failure, cleared on the first success — this is what makes
   * the post-incident notice fire at most once per incident.
   */
  streakStartedAt: number;
}

export function freshHealState(): HealState {
  return {
    consecutiveFailures: 0,
    lastHealAt: 0,
    healCount: 0,
    healInFlight: false,
    fallbackActive: false,
    fallbackSince: 0,
    streakStartedAt: 0,
  };
}

/** One getUpdates attempt failed at the network level (undici `fetch failed`). */
export function recordNetworkFailure(state: HealState, now: number): void {
  state.consecutiveFailures++;
  // Stamp the streak start on the FIRST failure only, so the whole incident's
  // duration (and the one-shot recovery notice) is anchored to its beginning.
  if (state.streakStartedAt === 0) state.streakStartedAt = now;
}

/** Any successful round-trip (HTTP response or clean poll) resets the streak. */
export function recordSuccess(state: HealState): void {
  state.consecutiveFailures = 0;
  state.streakStartedAt = 0;
}

/** Mark a heal as running: counts it, stamps the time, and sets the in-flight flag. */
export function startHeal(state: HealState, now: number): void {
  state.healInFlight = true;
  state.healCount++;
  state.lastHealAt = now;
}

/** Mark the heal as done: clears the in-flight flag and refreshes the cooldown stamp. */
export function finishHeal(state: HealState, now: number): void {
  state.healInFlight = false;
  state.lastHealAt = now;
}

/**
 * True when a heal should start now: the failure streak reached the threshold,
 * the cooldown since the last heal has elapsed, and no heal is in flight.
 * `enabled=false` disables the whole mechanism.
 */
export function shouldHeal(state: HealState, now: number, cfg: DnsHealConfig): boolean {
  if (!cfg.enabled) return false;
  if (state.healInFlight) return false;
  if (state.consecutiveFailures < cfg.minFailures) return false;
  if (state.lastHealAt > 0 && now - state.lastHealAt < cfg.cooldownMs) return false;
  return true;
}

/** Parse `resolvectl status` output: true when the stale VPN DNS server is still listed. */
export function probeShowsStaleDns(output: string, staleIp: string): boolean {
  if (!staleIp) return false;
  // Match whole tokens so "10.0.0.1" doesn't match "10.0.0.12".
  return output.split(/[\s,]+/).includes(staleIp);
}

/**
 * The stub listener systemd-resolved binds at 127.0.0.53. When /etc/resolv.conf
 * points here, Node's lookups go through systemd-resolved (and the resolver
 * restart in runDnsHeal can fix a stale VPN server). Any other nameserver
 * means Node reads the file's servers directly, bypassing resolved entirely.
 */
export const RESOLVED_STUB_IP = "127.0.0.53";

/**
 * Parse the `nameserver` lines of an /etc/resolv.conf file. Blank lines and
 * comment lines (starting with `#` or `;`) are ignored; other directives
 * (search, options, ...) are skipped. Returns the nameservers in file order
 * plus `isStub` — true when systemd-resolved's stub (127.0.0.53) is present.
 */
export function parseResolvConf(text: string): { nameservers: string[]; isStub: boolean } {
  const nameservers: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const m = /^nameserver\s+(\S+)/.exec(line);
    if (m) nameservers.push(m[1]);
  }
  return { nameservers, isStub: nameservers.includes(RESOLVED_STUB_IP) };
}

/**
 * True when the file names at least one nameserver and NONE of them is
 * systemd-resolved's stub — i.e. Node bypasses systemd-resolved, so restarting
 * resolved cannot help (the file's servers are what Node actually queries).
 * A file with no nameservers returns false: there is nothing to act on.
 */
export function bypassesResolved(text: string): boolean {
  const { nameservers, isStub } = parseResolvConf(text);
  return nameservers.length > 0 && !isStub;
}


/** DNS error codes that mean the lookup itself failed (not a dropped connection). */
const DNS_LOOKUP_CODES = new Set(["EAI_AGAIN", "ENOTFOUND", "EAI_NODATA"]);

/**
 * True when `errLike` — or any error in its `cause` chain up to 3 levels deep —
 * carries a DNS-lookup failure code (EAI_AGAIN / ENOTFOUND / EAI_NODATA). This
 * is what lets us tell "system DNS is broken" apart from an ordinary transport
 * error (ECONNRESET, TLS drop, ...) when deciding to switch to the fallback
 * resolver. Pure and null-safe: non-error inputs simply return false.
 */
export function isDnsLookupError(errLike: unknown): boolean {
  let cur: any = errLike;
  for (let depth = 0; cur != null && depth <= 3; depth++) {
    if (typeof cur.code === "string" && DNS_LOOKUP_CODES.has(cur.code)) return true;
    cur = cur.cause;
  }
  return false;
}

/**
 * True when the in-process fallback resolver (F2) should be switched on now.
 * Shares shouldHeal's gate — master switch, failure threshold, and the
 * in-flight/cooldown guards — because the fallback and the resolver restart are
 * two views of the same "system DNS is stuck" situation and should not fight:
 * we do not flip the dispatcher while a restart is already in flight, and we
 * give a fresh restart its cooldown window before reaching for the fallback.
 * On top of that it needs a configured, non-empty server list and the fallback
 * to not already be active.
 */
export function shouldEnableFallback(state: HealState, now: number, cfg: DnsHealConfig): boolean {
  if (!cfg.enabled) return false;
  if (cfg.fallbackServers.length === 0) return false;
  if (state.fallbackActive) return false;
  if (state.consecutiveFailures < cfg.minFailures) return false;
  if (state.healInFlight) return false;
  if (state.lastHealAt > 0 && now - state.lastHealAt < cfg.cooldownMs) return false;
  return true;
}

/**
 * True when the fallback resolver should be switched off again: it is active
 * and a plain system lookup now succeeds, i.e. the system DNS has recovered and
 * we can hand lookups back to the OS resolver.
 */
export function shouldDisableFallback(state: HealState, systemLookupOk: boolean): boolean {
  return state.fallbackActive && systemLookupOk;
}


/** A failure streak this long (ms) is worth a post-incident recovery notice. */
export const DNS_RECOVERY_NOTICE_MS = 10 * 60_000;

/**
 * Summarize an ending failure streak for the post-incident notice. Non-null only
 * when there IS a streak (`streakStartedAt > 0`), it lasted at least
 * DNS_RECOVERY_NOTICE_MS, and it had real failures — so short blips send nothing
 * and it can fire at most once per incident (the streak is cleared on success).
 * Call it BEFORE recordSuccess, which zeroes the streak.
 */
export function recoverySummary(
  state: HealState,
  now: number,
): { downMs: number; failures: number } | null {
  if (state.streakStartedAt === 0) return null;
  if (state.consecutiveFailures <= 0) return null;
  const downMs = now - state.streakStartedAt;
  if (downMs < DNS_RECOVERY_NOTICE_MS) return null;
  return { downMs, failures: state.consecutiveFailures };
}
