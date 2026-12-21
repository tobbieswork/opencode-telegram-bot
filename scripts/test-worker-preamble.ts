/**
 * Focused harness for the worker preamble (workerPreamble in
 * src/orchestrator.ts) — the block prepended to every worker task.
 *
 * Asserts the final-report contract:
 *  - the worker must END with a short summary (max ~10 lines);
 *  - the summary covers: what was done, files changed, KEY DECISIONS + why,
 *    how to verify, anything blocking. The decisions clause is the direct
 *    response to the 2026-12 OpenAI oversight study (researchers identified
 *    only 51% of their agents' most important decisions; the agents
 *    disclosed just under half of their decisions by default) — workers
 *    must surface their decisions instead of burying them;
 *  - the `question` tool guidance (multiple-choice, one at a time) is intact;
 *  - only the build agent gets the script-mode note.
 *
 * Run:  npx tsx scripts/test-worker-preamble.ts
 */
import { workerPreamble } from "../src/orchestrator.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

const p = workerPreamble("demo");
const low = (s: string) => s.toLowerCase();

check("worker name appears in the preamble", p.includes('worker "demo"'));
check("question tool: multiple-choice options", p.includes("multiple-choice"));
check("question tool: ONE question at a time", /one question at a time/i.test(p));

// ── final-report contract ────────────────────────────────────────────────────
check("must END with a short summary", /end your final message/i.test(p));
check("summary capped at ~10 lines", /max ~10 lines/i.test(p));
check("summary: what you did", low(p).includes("what you did"));
check("summary: files changed", low(p).includes("files changed"));
check("summary: key decisions + why", /key decisions[^.]*why/i.test(p), p.match(/key decisions[^.]{0,40}/)?.[0] ?? "no match");
check("summary: how to verify", low(p).includes("how to verify"));
check("summary: anything blocking", low(p).includes("anything blocking"));

// ── script-mode note only for the build agent ────────────────────────────────
check("build agent gets the script-mode note", low(workerPreamble("demo", "build")).includes("script mode"));
check("plan agent does NOT get the script-mode note", !low(workerPreamble("demo", "plan")).includes("script mode"));

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nAll worker-preamble checks passed.");
