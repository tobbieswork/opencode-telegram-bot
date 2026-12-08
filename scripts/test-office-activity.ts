/**
 * Unit tests for the bot's per-conv office activity map (task A2 of
 * docs/sdd/office-interactions.md): showActivity records the current label,
 * finishActivity (tool/shell done) and clearActivity (turn end) remove it,
 * the accessor returns a plain copy (the server must not see the Map grow
 * later), labels are kept AS GIVEN (redaction is the snapshot layer's job —
 * A2 says "do not redact twice"), and the Telegram activity-line gate
 * (cfg.activity) applies.
 *
 * The REAL Bot class with mocked Telegram/OpenCode clients — the same
 * harness as scripts/test-watch-working-button.ts. No OpenCode service,
 * no Telegram API, no timers beyond microtask flushing.
 *
 * Run:  npx tsx scripts/test-office-activity.ts
 */
import { Bot } from "../src/bot.js";
import { StateManager } from "../src/state.js";
import { configureAudit } from "../src/audit.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

const tmpRoot = mkdtempSync(join(tmpdir(), "ocbot-office-activity-"));
let n = 0;
configureAudit({ path: join(tmpRoot, "audit.log") });

/** Drain pending microtasks (chained promises need a couple of ticks). */
const flush = async (): Promise<void> => {
  await new Promise<void>((r) => setImmediate(r));
  await new Promise<void>((r) => setImmediate(r));
  await new Promise<void>((r) => setImmediate(r));
};

const MGR = "42"; // manager conv (bare chat id)
const W1 = "-1004495820706:7"; // worker topic conv
const W2 = "-1004495820706:9"; // second worker topic conv

/** Same fake shapes as scripts/test-office-snapshot.ts — deterministic, no
 *  live credentials; a real secret pattern to prove the bot does NOT redact. */
const GH_PAT = `ghp_${"a1B2c3D4".repeat(4)}xyZw`;

/** A real Bot with the activity line wired to mocks. */
function makeBot(opts: { activity?: boolean } = {}) {
  n++;
  configureAudit({ path: join(tmpRoot, `audit-${n}.log`) });
  const sent: { conv: string; text: string }[] = [];
  const edits: { conv: string; msgId: number; text: string }[] = [];
  const tg: any = {
    onThreadNotFound: undefined,
    onMessageReaction: undefined,
    sendMessage: async () => {},
    sendHtml: async () => {},
    sendChatAction: async () => {},
    deleteMessage: async () => {},
    editMessageText: async (conv: string, msgId: number, text: string) => {
      edits.push({ conv, msgId, text });
    },
    sendMessageId: async (conv: string, text: string) => {
      sent.push({ conv, text });
      return 1000 + sent.length;
    },
  };
  const oc: any = {
    listMessages: async () => [],
    sessionState: async () => ({ busy: false }),
    promptAndWait: async () => ({ reply: "done", outcome: "succeeded", interrupted: false, elapsedMs: 1 }),
  };
  const st = new StateManager(join(tmpRoot, `state-${n}.json`));
  const cfg: any = {
    stateFile: join(tmpRoot, `state-${n}.json`),
    maxSchedules: 5,
    working: true,
    watchActive: false,
    watch: false,
    stream: false,
    allowAny: true,
    activity: opts.activity !== false, // the live activity line is on by default
  };
  return { bot: new Bot(tg, oc, st, cfg), sent, edits, st };
}

/** The A2 accessor, tolerant of the pre-implementation state (red phase). */
const officeMap = (bot: any): Record<string, string> | null =>
  typeof bot.officeActivityMap === "function" ? bot.officeActivityMap() : null;

// ── 1. showActivity records the label, as given (no redaction here) ────────
{
  const { bot, sent } = makeBot();
  const label = `Reading src/bot.ts with ${GH_PAT}`;
  await (bot as any).showActivity(MGR, label);
  await flush();
  const map = officeMap(bot);
  check("showActivity records the label in officeActivityMap", map?.[MGR] === label, JSON.stringify(map));
  check("…and the label is kept as given (the snapshot layer redacts, not the bot)",
    map?.[MGR] === label && label.includes(GH_PAT), JSON.stringify(map?.[MGR] ?? null));
  check("…the Telegram activity line is still posted (unchanged behavior)",
    sent.some((m) => m.conv === MGR && m.text === label), JSON.stringify(sent));
}

// ── 2. a second showActivity updates the same conv's label ─────────────────
{
  const { bot } = makeBot();
  await (bot as any).showActivity(MGR, "Reading src/bot.ts");
  await flush();
  await (bot as any).showActivity(MGR, "Running shell: npm test");
  await flush();
  check("second showActivity replaces the label", officeMap(bot)?.[MGR] === "Running shell: npm test", JSON.stringify(officeMap(bot)));
}

// ── 3. finishActivity clears the label — for ok AND for error ──────────────
{
  const { bot } = makeBot();
  await (bot as any).showActivity(MGR, "Reading src/bot.ts");
  await flush();
  await (bot as any).finishActivity(MGR, true);
  await flush();
  check("finishActivity(ok) clears the label on turn/tool end", officeMap(bot)?.[MGR] === undefined, JSON.stringify(officeMap(bot)));

  await (bot as any).showActivity(MGR, "Running shell: npm test");
  await flush();
  await (bot as any).finishActivity(MGR, false); // tool FAILED — still cleared
  await flush();
  check("finishActivity(error) clears the label too (regardless of ok)", officeMap(bot)?.[MGR] === undefined, JSON.stringify(officeMap(bot)));
}

// ── 4. finishActivity with no activity in flight: no throw, map stays empty ─
{
  const { bot } = makeBot();
  await (bot as any).finishActivity(MGR, true);
  await flush();
  check("finishActivity without a label is a no-op (no throw, empty map)", JSON.stringify(officeMap(bot)) === "{}", JSON.stringify(officeMap(bot)));
}

// ── 5. clearActivity (turn end) clears the label, even without a finish ────
{
  const { bot } = makeBot();
  await (bot as any).showActivity(MGR, "▶ Running shell…");
  await flush();
  bot.clearActivity(MGR); // the turn ended out-of-band before the tool finished
  check("clearActivity (turn end) clears the label", officeMap(bot)?.[MGR] === undefined, JSON.stringify(officeMap(bot)));
}

// ── 6. per-conv isolation: clearing one conv keeps the others ──────────────
{
  const { bot } = makeBot();
  await (bot as any).showActivity(W1, "Reading src/office/server.ts");
  await (bot as any).showActivity(W2, "Editing src/bot.ts");
  await flush();
  const m1 = officeMap(bot);
  check("each conv carries its own label", m1?.[W1] === "Reading src/office/server.ts" && m1?.[W2] === "Editing src/bot.ts", JSON.stringify(m1));
  await (bot as any).finishActivity(W1, true);
  await flush();
  const m2 = officeMap(bot);
  check("finishing W1 leaves W2's label intact", m2?.[W1] === undefined && m2?.[W2] === "Editing src/bot.ts", JSON.stringify(m2));
}

// ── 7. the accessor returns a PLAIN COPY (not the live Map) ────────────────
{
  const { bot } = makeBot();
  await (bot as any).showActivity(MGR, "A");
  await flush();
  const first = officeMap(bot);
  check("officeActivityMap returns a plain object (not a Map)", first !== null && !(first instanceof Map) && typeof first === "object", String(first?.constructor?.name));
  await (bot as any).showActivity(MGR, "B");
  await flush();
  check("…a copy: a later label does not appear in the earlier snapshot", first?.[MGR] === "A" && officeMap(bot)?.[MGR] === "B", `first=${JSON.stringify(first)} now=${JSON.stringify(officeMap(bot))}`);
  first![MGR] = "mutated by the caller";
  check("…mutating the copy does not reach the bot's map", officeMap(bot)?.[MGR] === "B", JSON.stringify(officeMap(bot)));
}

// ── 8. cfg.activity=false: the line is off, so no label is recorded ────────
{
  const { bot, sent } = makeBot({ activity: false });
  await (bot as any).showActivity(MGR, "Reading src/bot.ts");
  await flush();
  check("activity disabled → nothing recorded (the bubble mirrors the line)", JSON.stringify(officeMap(bot)) === "{}", JSON.stringify(officeMap(bot)));
  check("activity disabled → no Telegram line either (unchanged behavior)", sent.length === 0, JSON.stringify(sent));
}

console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
