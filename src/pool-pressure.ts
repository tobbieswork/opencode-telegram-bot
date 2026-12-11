/**
 * MCP pool pressure canary — read-only observability for the state.json
 * reattach list, the direct driver of the `opencode serve` MCP RAM leak.
 *
 * Mechanism (verified 2026-12-03, 83-restart OOM storm): `opencode serve`
 * holds a per-session MCP connection pool for EVERY session re-attached from
 * state.json topics — one stdio MCP server set per directory — and churns the
 * whole pool (~45-60s teardown+rebuild) across all of them. The pool tracks
 * state.json topic entries 1:1 (proven: all 32 pooled dirs matched state.json
 * topic dirs; a dir with 136 DB sessions but no state entry was NOT pooled).
 * So the number of state entries carrying a sessionID IS the pool size, and a
 * bloated list is a linear RAM leak. OpenCode v2.5.0 (2026-12-09) addresses
 * the same per-directory connection cost for remote MCP servers ("with many
 * directories open added up to hundreds of connections").
 *
 * The bot logs this at startup: below the threshold it is a plain info line,
 * at/above it a warning pointing at /prune. Nothing here mutates state.
 */

/** Worker statuses that mark a topic as /prune-eligible (see src/prune.ts). */
const FINISHED_WORKER_STATUSES = new Set(["done", "failed", "stopped"]);

export interface PoolPressure {
  /** State entries that carry a sessionID — each one reattaches and joins the MCP pool. */
  pooled: number;
  /** Pooled entries whose worker is finished — the /prune candidates. */
  pruneable: number;
}

/**
 * At/above this many reattached topics the startup log escalates to a
 * warning. 3 topics ≈ steady state after the 2026-12-03 incident fix; 10 is
 * the first level where per-dir MCP churn on a 14Gi box is a realistic OOM
 * risk (88 topics → OOM in ~20 min).
 */
export const POOL_PRESSURE_WARN = 10;

export function measurePoolPressure(state: Record<string, unknown>): PoolPressure {
  let pooled = 0;
  let pruneable = 0;
  for (const [key, raw] of Object.entries(state)) {
    if (key === "__machine__" || raw === null || typeof raw !== "object") continue;
    const v = raw as Record<string, unknown>;
    if (typeof v.sessionID !== "string" || v.sessionID === "") continue;
    pooled++;
    const w = v.worker;
    if (w !== null && typeof w === "object") {
      const status = (w as Record<string, unknown>).status;
      if (typeof status === "string" && FINISHED_WORKER_STATUSES.has(status)) pruneable++;
    }
  }
  return { pooled, pruneable };
}

// ── OpenCode version awareness ───────────────────────────────────────────────
// OpenCode v2.5.0 (changelog 2026-12-09) shares ONE connection per remote MCP
// server across all open directories instead of opening one per directory
// ("with many directories open added up to hundreds of connections"). Builds
// before it pay the same per-directory connection cost that drives the pool
// churn documented in this file's header, so the startup canary can point at
// the upgrade lever in addition to /prune.

/** The OpenCode release that pools remote MCP connections across directories. */
export const MCP_POOLING_FIX: [number, number, number] = [2, 5, 0];

/** Parse the leading numeric triple of a version string; undefined when it has none. */
export function parseVersion(version: string | null | undefined): [number, number, number] | undefined {
  if (!version) return undefined;
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(version.trim());
  if (!m) return undefined;
  return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
}

/**
 * Compare a running OpenCode service version against MCP_POOLING_FIX:
 * true = below the fix, false = at/above it, undefined = unknown version
 * (no claim either way — callers must not print a hint for undefined).
 */
export function belowMcpPoolingFix(version: string | null | undefined): boolean | undefined {
  const v = parseVersion(version);
  if (!v) return undefined;
  for (let i = 0; i < 3; i++) {
    if (v[i] !== MCP_POOLING_FIX[i]) return v[i] < MCP_POOLING_FIX[i];
  }
  return false;
}
