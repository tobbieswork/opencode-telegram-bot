/**
 * Unit tests for the office task bridge (task C2 of
 * docs/sdd/office-interactions.md):
 *
 *  - bot.officeTask(conv, text) — the real bridge behind POST /api/office/task.
 *    It posts a SILENT redacted echo in the Manager chat first, then hands the
 *    FULL text to Orchestrator.promptManager (the SAME entry a typed message
 *    uses — no logic copied). When the Manager is busy it queues (D5); when
 *    idle it sends. A succeeded turn-end drains the queue and runs the queued
 *    office task as a fresh manager turn.
 *
 * The REAL Bot class with mocked Telegram/OpenCode clients — the same harness
 * as scripts/test-office-answer.ts. No OpenCode service, no Telegram API, no
 * timers (cfg.working stays off so the "⏳ working" line is never posted, keeping
 * the echo the only send).
 *
 * Position convention under test: 1-based (QueueStore.push returns the count
 * including the new item; the first enqueued task is position 1) — the same
 * number the chat busy reply shows as "position #N".
 *
 * Run:  npx tsx scripts/test-office-task.ts
 */
import { Bot } from "../src/bot.js";
import { StateManager } from "../src/state.js";
import { configureAudit } from "../src/audit.js";
import { redactSecrets } from "../src/redact.js";
import { mkdtempSync, readFileSync } from "node:fs";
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

const tmpRoot = mkdtempSync(join(tmpdir(), "ocbot-office-task-"));
let n = 0;
configureAudit({ path: join(tmpRoot, "audit.log") });

const flush = async (): Promise<void> => {
  await new Promise<void>((r) => setImmediate(r));
  await new Promise<void>((r) => setImmediate(r));
  await new Promise<void>((r) => setImmediate(r));
};

// The Manager conv is the office ROOT chat; a second chat proves there is no
// cross-chat leakage.
const CHAT1 = "-1004495820706";
const CHAT2 = "-1009999999999";
// A fake GitHub PAT that redactSecrets strips (ghp_ + 20 alnum).
const SECRET = "ghp_" + "AbCdEfGhIj" + "KlMnOpQrSt";
const PREFIX_EN = "🏢 From the office: ";

interface Send {
  conv: string;
  text: string;
  opts: Record<string, unknown>;
}

/** A real Bot with the Telegram + OpenCode clients mocked. */
function makeBot() {
  n++;
  const auditPath = join(tmpRoot, `audit-${n}.log`);
  configureAudit({ path: auditPath });
  const sent: Send[] = [];
  const prompts: { sessionID: string; text: string }[] = [];
  const tg: any = {
    onThreadNotFound: undefined,
    onMessageReaction: undefined,
    sendMessage: async () => {},
    sendHtml: async () => {},
    sendChatAction: async () => {},
    deleteMessage: async () => {},
    editMessageText: async () => {},
    sendMessageId: async (conv: string, text: string, opts?: Record<string, unknown>) => {
      sent.push({ conv, text, opts: opts ?? {} });
      return 1000 + sent.length;
    },
  };
  const oc: any = {
    listMessages: async () => [],
    sessionState: async () => ({ busy: false }),
    prompt: async (sessionID: string, text: string) => {
      prompts.push({ sessionID, text });
    },
    setInstruction: async () => {},
    removeInstruction: async () => {},
    replyForm: async () => {},
    replyPermission: async () => {},
  };
  const st = new StateManager(join(tmpRoot, `state-${n}.json`));
  const cfg: any = {
    stateFile: join(tmpRoot, `state-${n}.json`),
    maxSchedules: 5,
    working: false, // no "⏳ working" line → the echo is the only send
    watchActive: false,
    watch: false,
    stream: false,
    allowAny: true,
    remind: false,
  };
  const bot = new Bot(tg, oc, st, cfg) as Bot;
  // Deterministic English labels for the manager conv's creator (user 0) and
  // the fallback key (a conv with no createdBy).
  bot.userPrefs.setLang(0, "en");
  bot.userPrefs.setLang("", "en");
  return { bot, sent, prompts, st, auditPath };
}

/** Seed a Manager session on a conv (the office conv IS the Manager conv). */
function seedManager(bot: ReturnType<typeof makeBot>["bot"], conv: string, sessionID: string): void {
  bot.st.set(conv, { sessionID, manager: true, createdBy: 0 });
}

/** Read this bot's audit JSONL and return the parsed lines. */
function auditLines(path: string): any[] {
  try {
    return readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

const rejects = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return e;
  }
};

// ── 1. IDLE: silent redacted echo + FULL text to promptManager → "sent" ─────
{
  const { bot, sent, prompts } = makeBot();
  seedManager(bot, CHAT1, "ses_mgr1");
  const text = `please fix the bug, token is ${SECRET} ok`;
  const res = await bot.officeTask(CHAT1, text);
  check("idle → { result: \"sent\" } (no position)", res.result === "sent" && res.position === undefined, JSON.stringify(res));
  check("…exactly ONE Telegram send (the echo)", sent.length === 1, JSON.stringify(sent.map((s) => s.text.slice(0, 40))));
  const echo = sent[0];
  check("…echo is SILENT (disable_notification: true)", echo.opts.disable_notification === true, JSON.stringify(echo.opts));
  check("…echo is on the Manager conv", echo.conv === CHAT1, echo.conv);
  check("…echo starts with the EN office prefix (conv lang is en)", echo.text.startsWith(PREFIX_EN), JSON.stringify(echo.text.slice(0, 40)));
  check("…echo carries the REDACTED text (the raw secret is ABSENT)",
    !echo.text.includes(SECRET) && echo.text.includes(redactSecrets(SECRET)), JSON.stringify(echo.text));
  check("…oc.prompt got the FULL original text (exact, un-truncated, un-redacted)",
    prompts.length === 1 && prompts[0].text === text && prompts[0].sessionID === "ses_mgr1",
    JSON.stringify(prompts));
  check("…the Manager conv is busy (the turn started)", bot.orch.isManagerBusy(CHAT1) === true);
}
{
  // A >500-char task: the echo is cut to ≤ prefix+500, but oc.prompt still
  // got the FULL text.
  const { bot, sent, prompts } = makeBot();
  seedManager(bot, CHAT1, "ses_mgr2");
  const text = "x".repeat(700); // 700 chars, no secret
  const res = await bot.officeTask(CHAT1, text);
  check("idle >500 chars → still \"sent\"", res.result === "sent", JSON.stringify(res));
  const echo = sent[0];
  check("…echo is CUT (length ≤ prefix + 500)", echo.text.length <= PREFIX_EN.length + 500, `echo len ${echo.text.length}`);
  check("…echo = prefix + first 500 chars", echo.text === PREFIX_EN + "x".repeat(500), `len ${echo.text.length}`);
  check("…oc.prompt still got the FULL 700-char text",
    prompts.length === 1 && prompts[0].text === text && prompts[0].text.length === 700,
    `got ${prompts[0]?.text?.length}`);
}

// ── 2. BUSY: queued (D5), position 1-based, no prompt, queue_add audited ────
{
  const { bot, sent, prompts, auditPath } = makeBot();
  seedManager(bot, CHAT1, "ses_mgr3");
  (bot.orch as any).managerBusy.add(CHAT1); // a turn is already in flight
  const text = `busy task with ${SECRET}`;
  const res = await bot.officeTask(CHAT1, text);
  check("busy → { result: \"queued\", position: 1 } (1-based)", res.result === "queued" && res.position === 1, JSON.stringify(res));
  check("…oc.prompt was NOT called for the office text", prompts.length === 0, JSON.stringify(prompts));
  check("…the echo was still sent (silent, redacted)",
    sent.length === 1 && sent[0].opts.disable_notification === true && !sent[0].text.includes(SECRET),
    JSON.stringify(sent.map((s) => s.text)));
  const qa = auditLines(auditPath).find((l) => l.action === "queue_add");
  check("…a queue_add audit line exists with office: true + manager: true",
    !!qa && qa.meta?.office === true && qa.meta?.manager === true && qa.meta?.queuedCount === 1 && qa.meta?.textLen === text.length,
    JSON.stringify(qa));
}

// ── 3. DRAIN: a succeeded turn-end runs the queued office task ──────────────
{
  const { bot, prompts } = makeBot();
  seedManager(bot, CHAT1, "ses_mgr4");
  (bot.orch as any).managerBusy.add(CHAT1);
  const officeText = "drain-me-office-task";
  const res = await bot.officeTask(CHAT1, officeText);
  check("queued while busy", res.result === "queued" && res.position === 1, JSON.stringify(res));
  await flush();
  // The in-flight turn ends successfully → the queue head (the office task)
  // runs as a fresh manager turn via promptManager → oc.prompt.
  (bot.orch as any).dropManagerTurn(CHAT1, "succeeded");
  await flush();
  check("…the queued office task ran via oc.prompt (fresh manager turn)",
    prompts.length === 1 && prompts[0].text === officeText && prompts[0].sessionID === "ses_mgr4",
    JSON.stringify(prompts));
}

// ── 4. QUEUE FULL: cap reached → throws, echo sent, nothing prompted ────────
{
  const { bot, sent, prompts } = makeBot();
  seedManager(bot, CHAT1, "ses_mgr5");
  (bot.orch as any).managerBusy.add(CHAT1);
  // Fill the queue to the cap (QueueStore default is 3).
  bot.queue.push(CHAT1, { text: "a" });
  bot.queue.push(CHAT1, { text: "b" });
  bot.queue.push(CHAT1, { text: "c" });
  const err = await rejects(bot.officeTask(CHAT1, "overflow task"));
  check("queue full → officeTask rejects", err instanceof Error && /queue full/.test((err as Error).message), String(err));
  check("…the echo was still sent", sent.length === 1 && sent[0].opts.disable_notification === true, JSON.stringify(sent.map((s) => s.text)));
  check("…nothing was prompted", prompts.length === 0, JSON.stringify(prompts));
}

// ── 5. NO CROSS-CHAT: officeTask on conv A never prompts conv B ─────────────
{
  const { bot, prompts } = makeBot();
  seedManager(bot, CHAT1, "ses_A");
  seedManager(bot, CHAT2, "ses_B");
  await bot.officeTask(CHAT1, "task for A only");
  check("conv A's session is prompted", prompts.some((p) => p.sessionID === "ses_A" && p.text === "task for A only"), JSON.stringify(prompts));
  check("conv B's session is NEVER prompted", !prompts.some((p) => p.sessionID === "ses_B"), JSON.stringify(prompts));
}

await flush();
if (failures) {
  console.error(`\n${failures} FAILURE(S)`);
  process.exit(1);
}
console.log("\nAll office-task tests passed.");
