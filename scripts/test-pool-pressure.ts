/**
 * Unit tests for the MCP pool pressure canary (src/pool-pressure.ts):
 * pure counting/classification of state entries — the number that drives
 * the opencode-serve MCP server pool (see that file's header for the
 * verified mechanism). No I/O, per repo convention.
 *
 * Run:  npx tsx scripts/test-pool-pressure.ts
 */
import { measurePoolPressure, POOL_PRESSURE_WARN, belowMcpPoolingFix, parseVersion, MCP_POOLING_FIX, type PoolPressure } from "../src/pool-pressure.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}
const eq = (a: PoolPressure, pooled: number, pruneable: number) => a.pooled === pooled && a.pruneable === pruneable;

// ── basic counting ───────────────────────────────────────────────────────────
check("empty state → 0/0", eq(measurePoolPressure({}), 0, 0));
check("__machine__ entry ignored", eq(measurePoolPressure({ __machine__: { sessionID: "ses_x", worker: { status: "done" } } }), 0, 0));
check("entry without sessionID not pooled", eq(measurePoolPressure({ "-100:1": { directory: "/x" } }), 0, 0));
check("empty sessionID not pooled", eq(measurePoolPressure({ "-100:1": { sessionID: "" } }), 0, 0));
check("non-object entries ignored", eq(measurePoolPressure({ a: null, b: 42, c: "s" } as Record<string, unknown>), 0, 0));
check("one live session pooled", eq(measurePoolPressure({ "-100:1": { sessionID: "ses_1" } }), 1, 0));
check("multiple entries counted", eq(measurePoolPressure({ a: { sessionID: "s1" }, b: { sessionID: "s2" }, c: { sessionID: "s3" } }), 3, 0));

// ── pruneable classification ─────────────────────────────────────────────────
check("worker done → pruneable", eq(measurePoolPressure({ a: { sessionID: "s", worker: { status: "done" } } }), 1, 1));
check("worker failed → pruneable", eq(measurePoolPressure({ a: { sessionID: "s", worker: { status: "failed" } } }), 1, 1));
check("worker stopped → pruneable", eq(measurePoolPressure({ a: { sessionID: "s", worker: { status: "stopped" } } }), 1, 1));
check("worker running → pooled, not pruneable", eq(measurePoolPressure({ a: { sessionID: "s", worker: { status: "running" } } }), 1, 0));
check("no worker (manager chat) → pooled, not pruneable", eq(measurePoolPressure({ a: { sessionID: "s" } }), 1, 0));
check("worker null / malformed → pooled, not pruneable", eq(measurePoolPressure({ a: { sessionID: "s", worker: null }, b: { sessionID: "s", worker: "x" } }), 2, 0));
check("worker status non-string → pooled, not pruneable", eq(measurePoolPressure({ a: { sessionID: "s", worker: { status: 5 } } }), 1, 0));
check("current live shape (13 entries: 1 without session, 8 done, 1 failed, 2 running, 1 no-worker) → 12 pooled / 9 pruneable", eq(measurePoolPressure({
  top: { directory: "/x" },
  d1: { sessionID: "s", worker: { status: "done" } }, d2: { sessionID: "s", worker: { status: "done" } },
  d3: { sessionID: "s", worker: { status: "done" } }, d4: { sessionID: "s", worker: { status: "done" } },
  d5: { sessionID: "s", worker: { status: "done" } }, d6: { sessionID: "s", worker: { status: "done" } },
  d7: { sessionID: "s", worker: { status: "done" } }, d8: { sessionID: "s", worker: { status: "done" } },
  f1: { sessionID: "s", worker: { status: "failed" } },
  r1: { sessionID: "s", worker: { status: "running" } }, r2: { sessionID: "s", worker: { status: "running" } },
  m1: { sessionID: "s" },
  __machine__: { sessionID: "s", worker: { status: "done" } },
}), 12, 9));

// ── threshold ────────────────────────────────────────────────────────────────
check("warn threshold is 10", POOL_PRESSURE_WARN === 10);
{
  const at = Array.from({ length: POOL_PRESSURE_WARN }, (_, i) => [`${i}`, { sessionID: `s${i}` }] as const);
  const over = [...at, ["x", { sessionID: "sx" }] as const];
  check("at threshold → warn path (pooled >= WARN)", measurePoolPressure(Object.fromEntries(at)).pooled >= POOL_PRESSURE_WARN);
  check("below threshold → info path (pooled < WARN)", measurePoolPressure(Object.fromEntries(at.slice(0, -1))).pooled < POOL_PRESSURE_WARN);
  check("over threshold → warn path", measurePoolPressure(Object.fromEntries(over)).pooled >= POOL_PRESSURE_WARN);
}

// ── OpenCode version awareness (pooling-fix hint) ───────────────────────────
check("fix version pinned to [2,5,0]", JSON.stringify(MCP_POOLING_FIX) === "[2,5,0]");
check("parseVersion '2.3.2' → [2,3,2]", JSON.stringify(parseVersion("2.3.2")) === "[2,3,2]");
check("parseVersion '2.5' → [2,5,0]", JSON.stringify(parseVersion("2.5")) === "[2,5,0]");
check("parseVersion '3.1.0-beta.1' → [3,1,0]", JSON.stringify(parseVersion("3.1.0-beta.1")) === "[3,1,0]");
check("parseVersion '' → undefined", parseVersion("") === undefined);
check("parseVersion undefined → undefined", parseVersion(undefined) === undefined);
check("parseVersion 'dev' → undefined", parseVersion("dev") === undefined);
check("2.3.2 below fix", belowMcpPoolingFix("2.3.2") === true);
check("2.4.9 below fix", belowMcpPoolingFix("2.4.9") === true);
check("2.5.0 at fix", belowMcpPoolingFix("2.5.0") === false);
check("2.5 at fix", belowMcpPoolingFix("2.5") === false);
check("2.5.1 above fix", belowMcpPoolingFix("2.5.1") === false);
check("3.0.0 above fix", belowMcpPoolingFix("3.0.0") === false);
check("unknown version → undefined (no hint claim)", belowMcpPoolingFix(undefined) === undefined);
check("empty version → undefined", belowMcpPoolingFix("") === undefined);
check("garbage version → undefined", belowMcpPoolingFix("dev") === undefined);

console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
