/**
 * Unit tests for the office answer bridge (task B3 of
 * docs/sdd/office-interactions.md):
 *
 *  - bot.officePendingPrompts() — the snapshot's `prompts` source (B1 wiring):
 *    derived from the LIVE in-memory maps only (questionForms /
 *    permissionPrompts). A prompt that exists only in the persisted
 *    pendingPrompts (survived a restart, no live entry) is ABSENT — that is
 *    what makes B8's "answer in chat" semantics work: the room only offers
 *    answers for prompts the bot can actually apply (spec 7.4).
 *  - bot.officePromptState(conv) — the bridge's stale-check source (B4). The
 *    app only knows the OFFICE conv, so the lookup resolves at the chat level.
 *  - bot.officeAnswer(conv, promptId, index, choice) — applies the answer
 *    through the EXACT path a Telegram card tap uses (B5/5.4: no logic
 *    copied): option tap → the `fq:<id>:o<i>` handler, custom text → the
 *    waitingCustom continuation, permission → the `perm:` handler. The
 *    Telegram card is edited the same way a tap edits it.
 *
 * The REAL Bot class with mocked Telegram/OpenCode clients — the same harness
 * as scripts/test-office-activity.ts. No OpenCode service, no Telegram API,
 * no timers (cfg.remind stays off; the reminder plumbing is the tap path's
 * own, already covered by test-reminders).
 *
 * Run:  npx tsx scripts/test-office-answer.ts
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

const tmpRoot = mkdtempSync(join(tmpdir(), "ocbot-office-answer-"));
let n = 0;
configureAudit({ path: join(tmpRoot, "audit.log") });

const flush = async (): Promise<void> => {
  await new Promise<void>((r) => setImmediate(r));
  await new Promise<void>((r) => setImmediate(r));
};

/** The office chat + two worker topic convs of the SAME chat, plus a second
 * chat to prove there is no cross-chat leakage. */
const CHAT1 = "-1004495820706";
const W1 = `${CHAT1}:7`; // a worker topic of chat 1
const W2 = `${CHAT1}:9`; // second worker topic of chat 1
const CHAT2 = "-1009999999999"; // a DIFFERENT chat entirely
const W3 = `${CHAT2}:5`;

/** The two fields of the standard 2-field test form. Field 0 allows a custom
 * answer (custom: true); field 1 does not (options only, non-string type). */
const F_DB = {
  key: "db",
  title: "Which DB?",
  type: "select",
  options: [
    { value: "pg", label: "Postgres" },
    { value: "sqlite", label: "SQLite" },
  ],
  custom: true,
};
const F_REPLICA = {
  key: "replicas",
  title: "How many replicas?",
  type: "select",
  options: [
    { value: "1", label: "One" },
    { value: "3", label: "Three" },
  ],
};
const F_TEXT = { key: "desc", title: "Describe the bug", type: "string" }; // custom-only field

interface Edit {
  conv: string;
  msgId: number;
  text: string;
  kb?: { inline_keyboard: { callback_data: string }[][] };
}
const cbs = (e: Edit | undefined): string[] => (e ? (e.kb?.inline_keyboard ?? []).flat().map((b) => b.callback_data) : []);

/** A real Bot with the Telegram + OpenCode clients mocked. */
function makeBot() {
  n++;
  configureAudit({ path: join(tmpRoot, `audit-${n}.log` )});
  const sent: { conv: string; text: string }[] = [];
  const edits: Edit[] = [];
  const formReplies: { sessionID: string; formId: string; answers: Record<string, unknown> }[] = [];
  const permReplies: { sessionID: string; requestID: string; decision: string }[] = [];
  const tg: any = {
    onThreadNotFound: undefined,
    onMessageReaction: undefined,
    sendMessage: async () => {},
    sendHtml: async () => {},
    sendChatAction: async () => {},
    deleteMessage: async () => {},
    editMessageText: async (conv: string, msgId: number, text: string, opts?: { reply_markup?: Edit["kb"] }) => {
      edits.push({ conv, msgId, text, kb: opts?.reply_markup });
    },
    sendMessageId: async (conv: string, text: string) => {
      sent.push({ conv, text });
      return 1000 + sent.length;
    },
  };
  const oc: any = {
    listMessages: async () => [],
    sessionState: async () => ({ busy: false }),
    replyForm: async (sessionID: string, formId: string, answers: Record<string, unknown>) => {
      formReplies.push({ sessionID, formId, answers });
    },
    replyPermission: async (sessionID: string, requestID: string, decision: string) => {
      permReplies.push({ sessionID, requestID, decision });
    },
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
    // reminders OFF: the reminder plumbing belongs to the tap path and is
    // covered by test-reminders — here we assert the tap-identical sends/edits.
    remind: false,
  };
  const bot = new Bot(tg, oc, st, cfg) as Bot & {
    questionForms: Map<string, any>;
    permissionPrompts: Map<string, any>;
  };
  // Deterministic English labels (the office user is the tap-equivalent "0";
  // the worker conv has no createdBy, so the fallback key "" must match too).
  bot.userPrefs.setLang(0, "en");
  bot.userPrefs.setLang("", "en");
  return { bot, sent, edits, formReplies, permReplies, st };
}

/** Seed a live form (the same shape onFormCreated builds). */
function seedForm(
  bot: ReturnType<typeof makeBot>["bot"],
  formId = "frm_1",
  conv: string = W1,
  relayConv: string = CHAT1,
  messageId = 777,
  fields: unknown[] = [F_DB, F_REPLICA],
) {
  const qf = { formId, sessionID: "ses_w1", conv, relayConv, messageId, fields, index: 0, answers: {} };
  bot.questionForms.set(formId, qf);
  return qf;
}

/** Seed a live permission prompt + its persisted card text (as
 * onPermissionAsked arms it). */
function seedPermission(
  bot: ReturnType<typeof makeBot>["bot"],
  requestID = "perm_9",
  conv: string = W1,
  relayConv: string = CHAT1,
  messageId = 888,
  text = "May I run npm test?",
) {
  bot.permissionPrompts.set(requestID, { requestID, sessionID: "ses_w1", conv, relayConv, messageId });
  bot.st.set(conv, {
    pendingPrompts: {
      [requestID]: { kind: "permission", text, firstShownAt: Date.now(), remindersSent: 0, nextReminderAt: Date.now() + 3_600_000 },
    },
  });
}

const rejects = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return e;
  }
};

// ── 1. officePendingPrompts: the snapshot's `prompts` source ───────────────
{
  const { bot } = makeBot();
  seedForm(bot);
  const map = bot.officePendingPrompts() as Record<string, unknown>;
  check("form: exact B1 snapshot shape (id/kind/index/total/field{title,options[{i,label}],allowCustom})",
    JSON.stringify(map[W1]) ===
      JSON.stringify({ id: "frm_1", kind: "form", index: 0, total: 2, field: { title: "Which DB?", options: [{ i: 0, label: "Postgres" }, { i: 1, label: "SQLite" }], allowCustom: true } }),
    JSON.stringify(map[W1]));
  check("…and nothing else in the record (one key per owning conv)",
    Object.keys(map).length === 1, JSON.stringify(Object.keys(map)));
}
{
  // A form and a permission in DIFFERENT worker topics of the same office:
  // each sits under its OWN owning conv — the snapshot keys prompts by the
  // desk's conv, so both desks surface their question.
  const { bot } = makeBot();
  seedForm(bot, "frm_1", W1, CHAT1, 777);
  seedPermission(bot, "perm_9", W2, CHAT1, 888); // different worker topic
  const map = bot.officePendingPrompts() as Record<string, any>;
  check("permission under ITS OWN conv: exact { id, kind, text } (card text from the persisted prompt)",
    JSON.stringify(map[W2]) === JSON.stringify({ id: "perm_9", kind: "permission", text: "May I run npm test?" }),
    JSON.stringify(map[W2]));
  check("form still under its own conv", map[W1]?.id === "frm_1" && map[W1]?.kind === "form", JSON.stringify(map[W1]));
}
{
  // Multi-field: the record reflects the form's CURRENT field, not field 0.
  const { bot } = makeBot();
  const qf = seedForm(bot);
  qf.index = 1;
  const map = bot.officePendingPrompts() as Record<string, any>;
  check("multi-field: index/total + the CURRENT field's options (allowCustom false)",
    JSON.stringify(map[W1]) ===
      JSON.stringify({ id: "frm_1", kind: "form", index: 1, total: 2, field: { title: "How many replicas?", options: [{ i: 0, label: "One" }, { i: 1, label: "Three" }], allowCustom: false } }),
    JSON.stringify(map[W1]));
}
{
  // A custom-only field (no options): `options` is ABSENT, allowCustom true
  // (the same condition that shows the "Type freely…" button in renderQuestion).
  const { bot } = makeBot();
  seedForm(bot, "frm_c", W2, CHAT1, 778, [F_TEXT]);
  const map = bot.officePendingPrompts() as Record<string, any>;
  const f = map[W2]?.field;
  check("custom-only field: no options key + allowCustom true",
    !!f && !("options" in f) && f.allowCustom === true && f.title === "Describe the bug", JSON.stringify(map[W2]));
}
{
  // A prompt that exists ONLY in the persisted pendingPrompts (survived a
  // restart, no live map entry) MUST be absent — spec 7.4 "answer in chat".
  const { bot, st } = makeBot();
  st.set(W1, {
    pendingPrompts: {
      ghost: { kind: "form", text: "a question from before the restart", firstShownAt: Date.now(), remindersSent: 0, nextReminderAt: Date.now() + 3_600_000 },
    },
  });
  const map = bot.officePendingPrompts() as Record<string, any>;
  check("pendingPrompts-only prompt (no live entry) is ABSENT (B8: answer in chat)",
    Object.keys(map).length === 0 && !("ghost" in map), JSON.stringify(map));
  // And once the live entry disappears, the record entry disappears too.
  seedForm(bot);
  bot.questionForms.delete("frm_1");
  check("…and a live form that was deleted is absent again", !("frm_1" in bot.officePendingPrompts() as object), JSON.stringify(Object.keys(bot.officePendingPrompts())));
}
{
  // No cross-chat leakage: a form of chat 1's worker never appears under a
  // different chat's convs (nor under the other chat's worker topics).
  const { bot } = makeBot();
  seedForm(bot); // W1 of chat 1
  const map = bot.officePendingPrompts() as Record<string, any>;
  check("form of chat 1 does not leak under chat 2's convs",
    map[CHAT2] === undefined && map[W3] === undefined && map[W1]?.id === "frm_1", JSON.stringify(Object.keys(map)));
}

// ── 2. officePromptState: the bridge's stale-check source (B4) ─────────────
{
  const { bot } = makeBot();
  seedForm(bot);
  const direct = bot.officePromptState(W1);
  check("direct owning conv → { promptId, kind, index }",
    JSON.stringify(direct) === JSON.stringify({ promptId: "frm_1", kind: "form", index: 0 }), JSON.stringify(direct));
  // THE production path: the app only knows the OFFICE (root) conv — a worker
  // prompt in that chat must resolve from it.
  const office = bot.officePromptState(CHAT1);
  check("office ROOT conv resolves the worker's prompt in that chat",
    JSON.stringify(office) === JSON.stringify({ promptId: "frm_1", kind: "form", index: 0 }), JSON.stringify(office));
}
{
  const { bot } = makeBot();
  check("no pending prompt → null", bot.officePromptState(CHAT1) === null, JSON.stringify(bot.officePromptState(CHAT1)));
  seedForm(bot);
  check("…and a DIFFERENT chat's office conv → null (no cross-chat leak)",
    bot.officePromptState(CHAT2) === null, JSON.stringify(bot.officePromptState(CHAT2)));
}
{
  // Permission state carries NO index (the decision is atomic — spec 7.2).
  const { bot } = makeBot();
  seedPermission(bot);
  const ps = bot.officePromptState(CHAT1) as any;
  check("permission state: { promptId, kind } with NO index key",
    ps?.promptId === "perm_9" && ps?.kind === "permission" && !("index" in ps), JSON.stringify(ps));
}

// ── 3. officeAnswer: forms through the tap path (B5) ───────────────────────
{
  // 3.1 option tap → the form advances; the card is edited EXACTLY as the tap
  // handler edits it (same conv, same card id, same rendered text + keyboard).
  const { bot, edits, formReplies } = makeBot();
  const qf = seedForm(bot);
  const res = await bot.officeAnswer(CHAT1, "frm_1", 0, { option: 1 });
  check("option tap → result \"next_field\"", res.result === "next_field", JSON.stringify(res));
  check("…the answer was recorded on the CURRENT field", qf.index === 1 && qf.answers.db === "sqlite", JSON.stringify(qf.answers));
  check("…exactly ONE downstream Telegram call (the card edit, as a tap makes)",
    edits.length === 1, JSON.stringify(edits.map((e) => e.conv + ":" + e.msgId)));
  const e = edits[0];
  check("…on the RELAY conv (main channel), on the card's message id",
    e.conv === CHAT1 && e.msgId === 777, JSON.stringify(e && { conv: e.conv, msgId: e.msgId }));
  check("…with the EXACT text + keyboard the tap's advanceOrSubmit renders",
    e.text === (bot as any).renderQuestion(qf).text && cbs(e).includes("fq:frm_1:o0") && cbs(e).includes("fq:frm_1:o1"),
    e.text?.slice(0, 120));
  check("…and nothing was submitted to OpenCode yet", formReplies.length === 0, JSON.stringify(formReplies));
}
{
  // 3.2 the last field → submitted: all answers go to OpenCode in one
  // replyForm (exactly what the tap's advanceOrSubmit does), the map entry is
  // gone, and the NEXT poll drops the prompt (B8: panel closes).
  const { bot, edits, formReplies } = makeBot();
  const qf = seedForm(bot);
  await bot.officeAnswer(CHAT1, "frm_1", 0, { option: 1 });
  const res = await bot.officeAnswer(CHAT1, "frm_1", 1, { option: 0 });
  check("last field → result \"submitted\"", res.result === "submitted", JSON.stringify(res));
  check("…one replyForm with ALL the answers (tap-identical submit)",
    formReplies.length === 1 && formReplies[0].sessionID === "ses_w1" && formReplies[0].formId === "frm_1" &&
      formReplies[0].answers.db === "sqlite" && formReplies[0].answers.replicas === "1",
    JSON.stringify(formReplies));
  check("…the live form entry is deleted (like the tap path)", !bot.questionForms.has("frm_1"));
  check("…B8: the next poll drops the prompt (panel closes with \"Answered in chat\")",
    !("W1" in (bot.officePendingPrompts() as object)),
    JSON.stringify(Object.keys(bot.officePendingPrompts())));
  const e = edits[edits.length - 1];
  check("…the card is edited to the tap path's submitted line (answers incl. option label)",
    e.text.includes("Answer sent to OpenCode.") && e.text.includes("Which DB?") && e.text.includes("→ SQLite"),
    e.text);
}
{
  // 3.3 custom (free-text) answer → the waitingCustom continuation: arm the
  // custom sub-state (the "c" tap) and feed the text exactly as a typed answer
  // in the worker's topic does (handleFormText).
  const { bot, edits } = makeBot();
  const qf = seedForm(bot);
  const res = await bot.officeAnswer(CHAT1, "frm_1", 0, { text: "my own answer" });
  check("custom text → result \"next_field\"", res.result === "next_field", JSON.stringify(res));
  check("…the raw text was recorded as the field's answer", qf.index === 1 && qf.answers.db === "my own answer", JSON.stringify(qf.answers));
  check("…two card edits, exactly the tap path's (custom-waiting, then the next field)",
    edits.length === 2 && edits[0].msgId === 777 && edits[1].msgId === 777 &&
      edits[0].text.includes("Type your answer in the next message") &&
      edits[1].text === (bot as any).renderQuestion(qf).text,
    JSON.stringify(edits.map((e) => e.text.slice(0, 80))));
}
{
  // 3.4 custom text on the LAST field → submitted with the RAW text.
  const { bot, formReplies } = makeBot();
  seedForm(bot, "frm_1", W1, CHAT1, 777, [F_DB]); // 1-field form
  const res = await bot.officeAnswer(CHAT1, "frm_1", 0, { text: "postgres (own)" });
  check("custom text on the last field → \"submitted\"", res.result === "submitted", JSON.stringify(res));
  check("…replyForm carries the raw text answer",
    formReplies.length === 1 && formReplies[0].answers.db === "postgres (own)", JSON.stringify(formReplies));
}
{
  // 3.5 unknown / vanished promptId → throws (the race between the server's
  // stale check and the apply; the server turns it into a 500, the app
  // re-polls and settles per B8). Nothing must change.
  const { bot, edits, formReplies } = makeBot();
  const qf = seedForm(bot);
  const err = await rejects(bot.officeAnswer(CHAT1, "frm_gone", 0, { option: 0 }));
  check("unknown promptId → throws", err instanceof Error, String(err));
  check("…and nothing changed (no answer, no edit, no submit)",
    qf.index === 0 && Object.keys(qf.answers).length === 0 && edits.length === 0 && formReplies.length === 0,
    JSON.stringify({ answers: qf.answers, edits: edits.length }));
}
{
  // 3.6 conv mismatch: an office conv of ANOTHER chat must not apply the
  // prompt (cross-chat guard).
  const { bot, edits } = makeBot();
  const qf = seedForm(bot); // W1 of chat 1
  const err = await rejects(bot.officeAnswer(CHAT2, "frm_1", 0, { option: 0 }));
  check("office conv of another chat → throws (cross-chat guard)", err instanceof Error, String(err));
  check("…and nothing changed", qf.index === 0 && Object.keys(qf.answers).length === 0 && edits.length === 0, JSON.stringify(qf.answers));
}
{
  // 3.7 a STALE index (the form advanced in chat between the app's snapshot
  // and its answer) → throws instead of applying a field-0 choice to field 1.
  const { bot, edits, formReplies } = makeBot();
  const qf = seedForm(bot);
  qf.index = 1; // the user answered field 0 in chat meanwhile
  const err = await rejects(bot.officeAnswer(CHAT1, "frm_1", 0, { option: 0 }));
  check("stale field index → throws (no wrong-field apply)", err instanceof Error, String(err));
  check("…the form is untouched", qf.index === 1 && Object.keys(qf.answers).length === 0 && edits.length === 0 && formReplies.length === 0, JSON.stringify(qf.answers));
}

// ── 4. officeAnswer: permissions through the `perm:` path (B5) ─────────────
{
  // 4.1 "once" → the SAME downstream calls a card tap makes: replyPermission,
  // map entry deleted, reminder schedule dropped, the card edited in place.
  const { bot, edits, permReplies, st } = makeBot();
  seedPermission(bot);
  const res = await bot.officeAnswer(CHAT1, "perm_9", 0, { decision: "once" });
  check("permission \"once\" → result \"answered\"", res.result === "answered", JSON.stringify(res));
  check("…replyPermission(sessionID, requestID, \"once\") via the real path",
    permReplies.length === 1 && permReplies[0].sessionID === "ses_w1" && permReplies[0].requestID === "perm_9" && permReplies[0].decision === "once",
    JSON.stringify(permReplies));
  check("…the live entry is deleted and the persisted schedule dropped",
    !bot.permissionPrompts.has("perm_9") && !("perm_9" in (st.peek(W1)?.pendingPrompts ?? {})),
    JSON.stringify(st.peek(W1)?.pendingPrompts));
  check("…exactly ONE Telegram call: the card edited to the tap's \"Allowed (once)\" line",
    edits.length === 1 && edits[0].conv === CHAT1 && edits[0].msgId === 888 && edits[0].text === "✅ Allowed (once).",
    JSON.stringify(edits));
}
{
  // 4.2 "reject" → same path, "Denied" line.
  const { bot, edits, permReplies } = makeBot();
  seedPermission(bot);
  const res = await bot.officeAnswer(CHAT1, "perm_9", 0, { decision: "reject" });
  check("permission \"reject\" → \"answered\" + replyPermission(reject) + \"Denied\" card line",
    res.result === "answered" && permReplies.length === 1 && permReplies[0].decision === "reject" &&
      edits.length === 1 && edits[0].text === "❌ Denied.",
    JSON.stringify({ res: res.result, permReplies, edits: edits.map((e) => e.text) }));
}
// 4.3 "always" is impossible by TYPE here (OfficeAnswerChoice.decision:
//     "once" | "reject" — D3: the room never offers "always"), and the server
//     rejects it at the door too (B2 test 12.4) — so there is no runtime path
//     to test; the type IS the test.
{
  // 4.4 a vanished permission (answered in chat / TUI meanwhile) → throws.
  const { bot, edits } = makeBot();
  seedPermission(bot);
  bot.permissionPrompts.delete("perm_9"); // the race: the tap/TUI won
  const err = await rejects(bot.officeAnswer(CHAT1, "perm_9", 0, { decision: "once" }));
  check("vanished permission → throws (nothing applied)", err instanceof Error && edits.length === 0, String(err));
}
{
  // 4.5 a permission of another chat's office → throws (cross-chat guard).
  const { bot, edits } = makeBot();
  seedPermission(bot); // W1 of chat 1
  const err = await rejects(bot.officeAnswer(CHAT2, "perm_9", 0, { decision: "once" }));
  check("permission of another chat's office → throws", err instanceof Error && edits.length === 0, String(err));
}
{
  // 4.6 choice/kind mismatch: a form prompt answered with a permission
  // decision (or vice versa) → throws, never cross-applied.
  const { bot, edits, formReplies, permReplies } = makeBot();
  seedForm(bot);
  seedPermission(bot, "perm_9", W2, CHAT1, 888);
  const e1 = await rejects(bot.officeAnswer(CHAT1, "frm_1", 0, { decision: "once" }));
  const e2 = await rejects(bot.officeAnswer(CHAT1, "perm_9", 0, { option: 0 }));
  check("form id + permission decision → throws; permission id + option → throws",
    e1 instanceof Error && e2 instanceof Error && edits.length === 0 && formReplies.length === 0 && permReplies.length === 0,
    JSON.stringify({ e1: String(e1), e2: String(e2), edits: edits.length }));
}

await flush();
if (failures) {
  console.error(`\n${failures} FAILURE(S)`);
  process.exit(1);
}
console.log("\nAll office-answer tests passed.");
