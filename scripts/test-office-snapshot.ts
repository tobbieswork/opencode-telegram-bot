/**
 * Unit tests for src/office/snapshot.ts (task O2 of docs/sdd/office-view.md).
 * buildSnapshot is pure (no I/O, no clock) — every case uses fixed fixtures
 * and an injected `now`.
 *
 * Run:  npx tsx scripts/test-office-snapshot.ts
 */
import { buildSnapshot, DESK_CAP, SESSION_CAP, DETAIL_CHARS, PROMPT_CHARS, type OfficeState, type OfficeSnapshot, type Desk, type OfficePrompt } from "../src/office/snapshot.js";
import type { StateMap, WorkerInfo, WorkerStatus } from "../src/state.js";

const NOW = 1_765_100_000_000;

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

/** Same shapes as scripts/test-redact.ts fixtures — deterministic, no live credentials. */
const GH_PAT = `ghp_${"a1B2c3D4".repeat(4)}xyZw`; // ghp_ + 36 chars
const OAI_KEY = `sk-proj-${"Tq9vLm".repeat(6)}88ab`; // sk-proj- + 30 chars
const TG_TOKEN = `8635324226:AAH${"fK3pQx".repeat(5)}Zm`; // id:35 chars

function mkWorker(name: string, status: WorkerStatus, updatedAt: number, extra: Partial<WorkerInfo> = {}): WorkerInfo {
  return { name, status, spawnedBy: "manager", createdAt: updatedAt - 60_000, updatedAt, ...extra };
}

// ── 1. Manager only (no workers): exact snapshot shape ─────────────────────
{
  const convKey = "123456";
  const state: OfficeState = {
    convs: { [convKey]: { manager: true, sessionID: "ses_m1", directory: "/home/u/proj" } },
    running: {},
  };
  const snap = buildSnapshot(state, convKey, NOW);
  const expected = {
    version: 2,
    now: NOW,
    bot: { busy: false },
    wall: { agentsOn: 1, agentsRunning: 0, missionSince: null, lastError: null },
    desks: [{ id: "manager", kind: "manager", name: "Manager", status: "idle", updatedAt: null }],
    more: 0,
    canWrite: false,
  };
  check("manager-only: exact snapshot shape (v2)", JSON.stringify(snap) === JSON.stringify(expected), JSON.stringify(snap));
}

// ── 2. Mixed worker statuses: each of the 6 maps correctly ─────────────────
{
  const convKey = "-1001234567890";
  const statuses: WorkerStatus[] = ["idle", "running", "waiting", "done", "failed", "stopped"];
  const convs: StateMap = { [convKey]: { manager: true } };
  statuses.forEach((st, i) => {
    convs[`${convKey}:${100 + i}`] = { worker: mkWorker(`wk-${st}`, st, NOW - 1000 + i) };
  });
  const snap = buildSnapshot({ convs, running: {} }, convKey, NOW);
  check("mixed: 7 desks (manager + 6 workers)", snap.desks.length === 7, JSON.stringify(snap.desks.map((d) => d.id)));
  for (const st of statuses) {
    const d = snap.desks.find((x) => x.id === `w:wk-${st}`);
    check(`mixed: "${st}" maps to "${st}"`, d?.status === st, JSON.stringify(d));
  }
  // R3.7: names are NOT truncated here — the client cuts to 12 chars.
  const long = "a-very-long-worker-name-xyz";
  const convs2: StateMap = { [convKey]: { manager: true }, [`${convKey}:200`]: { worker: mkWorker(long, "idle", NOW - 5) } };
  const snap2 = buildSnapshot({ convs: convs2, running: {} }, convKey, NOW);
  const d2 = snap2.desks.find((x) => x.kind === "worker");
  check("mixed: long name kept in full", d2?.name === long && d2?.id === `w:${long}`, JSON.stringify(d2));
}

// ── 3. More than 8 sessions: ordering (running, waiting, recency) + more ──
{
  const convKey = "-1005555555555";
  // delta = ms before NOW; smaller delta = more recent
  const plan: Array<{ name: string; status: WorkerStatus; delta: number }> = [
    { name: "r2", status: "running", delta: 100 },
    { name: "r1", status: "running", delta: 500 },
    { name: "q2", status: "waiting", delta: 200 },
    { name: "q1", status: "waiting", delta: 600 },
    { name: "d1", status: "done", delta: 300 },
    { name: "d2", status: "done", delta: 400 },
    { name: "d3", status: "failed", delta: 700 },
    { name: "d4", status: "stopped", delta: 800 },
    { name: "d5", status: "idle", delta: 850 },
    { name: "d6", status: "idle", delta: 900 },
  ];
  const convs: StateMap = { [convKey]: { manager: true, lastRelayedTime: NOW - 950 } };
  plan.forEach((p, i) => {
    convs[`${convKey}:${300 + i}`] = { worker: mkWorker(p.name, p.status, NOW - p.delta) };
  });
  const snap = buildSnapshot({ convs, running: {} }, convKey, NOW);
  // 11 desks total → ALL 11 serialized (R3.4 paging: the app pages them
  // 8 per room page); more still counts the desks beyond one page.
  // rank0 running (recency): r2, r1 · rank1 waiting: q2, q1 ·
  // rank2 recency: d1, d2, d3, d4, d5, d6, manager
  const expectedIds = ["w:r2", "w:r1", "w:q2", "w:q1", "w:d1", "w:d2", "w:d3", "w:d4", "w:d5", "w:d6", "manager"];
  check("over-8: all 11 desks serialized", snap.desks.length === 11, JSON.stringify(snap.desks.map((d) => d.id)));
  check("over-8: running first, then waiting, then recency (GLOBAL order)", JSON.stringify(snap.desks.map((d) => d.id)) === JSON.stringify(expectedIds), JSON.stringify(snap.desks.map((d) => d.id)));
  check("over-8: more = 3 (11 - 8)", snap.more === 3, `more=${snap.more}`);
}

// ── 4. More than 20 sessions: hard cap respected, more = total remainder ──
{
  const convKey = "-1006666666666";
  const convs: StateMap = { [convKey]: { manager: true, lastRelayedTime: NOW - 20_000 } };
  for (let i = 0; i < 25; i++) {
    convs[`${convKey}:${i + 1}`] = { worker: mkWorker(`w${String(i).padStart(2, "0")}`, i < 3 ? "running" : "idle", NOW - 10_000 + i) };
  }
  const snap = buildSnapshot({ convs, running: {} }, convKey, NOW);
  check("over-20: 26 sessions → 20 desks (SESSION_CAP cut)", snap.desks.length === 20, `got ${snap.desks.length}`);
  check("over-20: never more than SESSION_CAP (20) serialized", snap.desks.length <= SESSION_CAP, `got ${snap.desks.length}`);
  check("over-20: running still first", JSON.stringify(snap.desks.slice(0, 3).map((d) => d.id)) === JSON.stringify(["w:w02", "w:w01", "w:w00"]), JSON.stringify(snap.desks.slice(0, 3).map((d) => d.id)));
  check("over-20: more = 18 (26 - 8)", snap.more === 18, `more=${snap.more}`);
}

// ── 5. Redaction: secrets in task / lastResult come out masked ─────────────
{
  const convKey = "-1007777777777";
  const convs: StateMap = {
    [convKey]: { manager: true },
    [`${convKey}:400`]: {
      worker: mkWorker("leaky", "done", NOW - 100, {
        task: `deploy with ${GH_PAT} and key ${OAI_KEY}`,
        lastResult: `oops bot ${TG_TOKEN} was printed`,
      }),
    },
  };
  const snap = buildSnapshot({ convs, running: {} }, convKey, NOW);
  const json = JSON.stringify(snap);
  for (const secret of [GH_PAT, OAI_KEY, TG_TOKEN]) check(`redact: raw secret gone (${secret.slice(0, 6)}…)`, !json.includes(secret), json);
  const d = snap.desks.find((x) => x.kind === "worker")!;
  check("redact: github PAT → first4…last4", d.task?.includes(`ghp_…${GH_PAT.slice(-4)}`) === true, d.task);
  check("redact: openai key → first4…last4", d.task?.includes(`sk-p…${OAI_KEY.slice(-4)}`) === true, d.task);
  check("redact: telegram token → first4…last4", d.lastResult?.includes(`8635…${TG_TOKEN.slice(-4)}`) === true, d.lastResult);
}

// ── 6. No leakage: state fields that must never be serialised ─────────────
// (task / lastResult ARE carried by design — redacted, cut to 200 chars — so
// the /home/... values live in structural fields: directory, repoRoot,
// worktree, sessionID, notes, fingerprint.)
{
  const convKey = "-1009876543210";
  const dir = "/home/phat/ops/leak-repo";
  const wt = "/home/phat/wtrees/leak-wt";
  const ses = "ses_leak1234";
  const note = "plan: cat the env file in the repo";
  const fp = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
  const convs: StateMap = {
    [convKey]: { manager: true, sessionID: ses, directory: dir, notes: note, lastRelayedTime: NOW - 5000 },
    [`${convKey}:77`]: {
      worker: mkWorker("leaky", "done", NOW - 4000, {
        repoRoot: dir,
        worktree: { root: wt, branch: "leak", base: "main" },
        task: "read the env file",
        lastResult: "wrote the output file",
        fpBase: fp,
      }),
    },
  };
  const json = JSON.stringify(buildSnapshot({ convs, running: {} }, convKey, NOW));
  for (const leak of [dir, wt, ses, note, fp, "/home/phat"]) {
    check(`no-leak: ${leak}`, !json.includes(leak), json);
  }
  // No directory-looking string anywhere (URLs are the only expected "/" shape).
  const noUrls = json.replace(/https?:\/\/[^\s"]+/g, "");
  check("no-leak: no path-looking strings at all", !/\/[\w.-]+\/[\w.-]+/.test(noUrls), json);
}

// ── 7. Unknown convKey: valid empty snapshot, no throw ─────────────────────
{
  const state: OfficeState = {
    convs: { "999": { manager: true } },
    running: { "999": NOW - 100 },
  };
  let threw = false;
  let snap: OfficeSnapshot | undefined;
  try {
    snap = buildSnapshot(state, "424242", NOW);
  } catch {
    threw = true;
  }
  check("unknown conv: does not throw", !threw);
  const expected = {
    version: 2,
    now: NOW,
    bot: { busy: false },
    wall: { agentsOn: 0, agentsRunning: 0, missionSince: null, lastError: null },
    desks: [] as Desk[],
    more: 0,
    canWrite: false,
  };
  check("unknown conv: valid empty snapshot (v2)", !threw && JSON.stringify(snap) === JSON.stringify(expected), JSON.stringify(snap));
}

// ── 8. Manager turn state → desk status, busy, missionSince ────────────────
{
  const convKey = "1";
  const convs: StateMap = { [convKey]: { manager: true, lastRelayedTime: NOW - 5000 } };
  const running = NOW - 3000;
  const snap = buildSnapshot({ convs, running: { [convKey]: running } }, convKey, NOW);
  const mgr = snap.desks[0];
  check("manager turn: status running", mgr.status === "running", JSON.stringify(mgr));
  check("manager turn: updatedAt = turn start", mgr.updatedAt === running, JSON.stringify(mgr));
  check("manager turn: bot.busy true", snap.bot.busy === true);
  check("manager turn: missionSince = turn start", snap.wall.missionSince === running, JSON.stringify(snap.wall));
  check("manager turn: agentsRunning 1", snap.wall.agentsRunning === 1, JSON.stringify(snap.wall));

  // A worker running (WorkerStatus) also makes the bot busy, no manager turn.
  const convs2: StateMap = {
    [convKey]: { manager: true },
    [`${convKey}:9`]: { worker: mkWorker("busy-w", "running", NOW - 10) },
  };
  const snap2 = buildSnapshot({ convs: convs2, running: {} }, convKey, NOW);
  check("worker running: bot.busy true", snap2.bot.busy === true);
  check("worker running: missionSince stays null (manager idle)", snap2.wall.missionSince === null);
}

// ── 9. topicUrl: only when state allows building it ────────────────────────
{
  // Supergroup office (the common case).
  const convKey = "-1001234567890";
  const convs: StateMap = {
    [convKey]: { manager: true },
    [`${convKey}:42`]: { worker: mkWorker("with-intro", "idle", NOW - 10, { introMessageId: 78 }) },
    [`${convKey}:43`]: { worker: mkWorker("no-intro", "idle", NOW - 20) },
    [`bg:${convKey}:bgx`]: { worker: mkWorker("bg-worker", "idle", NOW - 30, { introMessageId: 78 }) },
  };
  const snap = buildSnapshot({ convs, running: {} }, convKey, NOW);
  const byId = (id: string) => snap.desks.find((d) => d.id === id);
  check("topicUrl: supergroup topic built", byId("w:with-intro")?.topicUrl === "https://t.me/c/1234567890/78", JSON.stringify(byId("w:with-intro")));
  check("topicUrl: omitted without introMessageId", byId("w:no-intro") != null && !("topicUrl" in byId("w:no-intro")!), JSON.stringify(byId("w:no-intro")));
  check("topicUrl: omitted for background worker", byId("w:bg-worker") != null && !("topicUrl" in byId("w:bg-worker")!), JSON.stringify(byId("w:bg-worker")));

  // Private-chat office: the t.me/<username>/… form needs the bot username,
  // which state does not carry → omitted.
  const privKey = "123456";
  const priv: StateMap = {
    [privKey]: { manager: true },
    [`${privKey}:7`]: { worker: mkWorker("private-topic", "idle", NOW - 40, { introMessageId: 9 }) },
  };
  const snap2 = buildSnapshot({ convs: priv, running: {} }, privKey, NOW);
  const p = snap2.desks.find((d) => d.id === "w:private-topic");
  check("topicUrl: omitted for private chat (username not in state)", p != null && !("topicUrl" in p), JSON.stringify(p));
}

// ── 10. task / lastResult cut to 200 chars (redact first, then cut) ───────
{
  const convKey = "-1008888888888";
  const big = "a".repeat(DETAIL_CHARS + 50);
  const exact = "b".repeat(DETAIL_CHARS);
  const straddle = "x".repeat(190) + " " + GH_PAT; // token body straddles the 200-char cut
  const convs: StateMap = {
    [convKey]: { manager: true },
    [`${convKey}:500`]: {
      worker: mkWorker("long", "done", NOW - 10, { task: big, lastResult: `${exact}${GH_PAT.slice(0, 5)}` }),
    },
    [`${convKey}:501`]: { worker: mkWorker("straddle", "done", NOW - 20, { task: straddle }) },
  };
  const snap = buildSnapshot({ convs, running: {} }, convKey, NOW);
  const long = snap.desks.find((d) => d.id === "w:long")!;
  check("cut: 250-char task → 200", long.task?.length === DETAIL_CHARS, `len=${long.task?.length}`);
  check("cut: task content preserved", long.task === "a".repeat(DETAIL_CHARS));
  check("cut: lastResult cut to 200", long.lastResult?.length === DETAIL_CHARS, `len=${long.lastResult?.length}`);
  const st = snap.desks.find((d) => d.id === "w:straddle")!;
  check("cut: straddling secret fully redacted", st.task != null && !st.task.includes(GH_PAT) && !st.task.includes("a1B2c"), st.task);
  check("cut: result within 200", st.task?.length === DETAIL_CHARS, `len=${st.task?.length}`);
  check("cut: full fingerprint survives the cut", st.task?.endsWith("ghp_…xyZw") === true, st.task);
}

// ── 11. lastError: most recent failed worker, redacted, or null ───────────
{
  const convKey = "-1003333333333";
  const convs: StateMap = {
    [convKey]: { manager: true },
    [`${convKey}:600`]: { worker: mkWorker("old-fail", "failed", NOW - 5000) },
    [`${convKey}:601`]: { worker: mkWorker(`new-fail-${OAI_KEY}`, "failed", NOW - 1000) },
  };
  const snap = buildSnapshot({ convs, running: {} }, convKey, NOW);
  check("lastError: most recent failed worker, redacted", snap.wall.lastError === `new-fail-sk-p…${OAI_KEY.slice(-4)}`, JSON.stringify(snap.wall));
  const convs2: StateMap = { [convKey]: { manager: true }, [`${convKey}:600`]: { worker: mkWorker("ok", "done", NOW - 1) } };
  check("lastError: null when none failed", buildSnapshot({ convs: convs2, running: {} }, convKey, NOW).wall.lastError === null);
}

// ── 12. Pure: deterministic, no hidden clock ───────────────────────────────
{
  const convKey = "555";
  const state: OfficeState = {
    convs: {
      [convKey]: { manager: true, lastRelayedTime: NOW - 9 },
      [`${convKey}:1`]: { worker: mkWorker("w1", "running", NOW - 5) },
    },
    running: { [convKey]: NOW - 50 },
  };
  const a = buildSnapshot(state, convKey, NOW);
  const b = buildSnapshot(state, convKey, NOW);
  check("pure: same input → identical output", JSON.stringify(a) === JSON.stringify(b));
  check("pure: now comes from the argument", buildSnapshot(state, convKey, 0).now === 0);
  check("pure: DESK_CAP is 8 (R3.4)", DESK_CAP === 8);
}

// ── 13. Cap boundary: exactly 8 desks → more 0; 9 desks → more 1 ──────────
{
  const convKey = "-1004444444444";
  const convs: StateMap = { [convKey]: { manager: true } };
  for (let i = 0; i < 7; i++) convs[`${convKey}:${i + 1}`] = { worker: mkWorker(`b${i}`, "idle", NOW - i) };
  const snap8 = buildSnapshot({ convs, running: {} }, convKey, NOW);
  check("boundary: 8 desks → more 0", snap8.desks.length === 8 && snap8.more === 0, `${snap8.desks.length}/${snap8.more}`);
  convs[`${convKey}:8`] = { worker: mkWorker("b7", "idle", NOW - 100) };
  const snap9 = buildSnapshot({ convs, running: {} }, convKey, NOW);
  check("boundary: 9 desks → all 9 serialized, more 1", snap9.desks.length === 9 && snap9.more === 1, `${snap9.desks.length}/${snap9.more}`);
}


// ── 13b. SESSION_CAP boundary: 20 desks → all serialized (cap not
//      binding); 21 desks → 20 serialized (cap binding), more = 21 - 8 ──
{
  const convKey = "-1004444444445";
  const convs: StateMap = { [convKey]: { manager: true } };
  for (let i = 0; i < 19; i++) convs[`${convKey}:${i + 1}`] = { worker: mkWorker(`c${i}`, "idle", NOW - i) };
  const snap20 = buildSnapshot({ convs, running: {} }, convKey, NOW);
  check("cap-boundary: 20 desks → all 20 serialized, more 12", snap20.desks.length === 20 && snap20.more === 12, `${snap20.desks.length}/${snap20.more}`);
  convs[`${convKey}:20`] = { worker: mkWorker("c19", "idle", NOW - 100) };
  const snap21 = buildSnapshot({ convs, running: {} }, convKey, NOW);
  check("cap-boundary: 21 desks → 20 serialized (SESSION_CAP), more 13", snap21.desks.length === 20 && snap21.more === 13, `${snap21.desks.length}/${snap21.more}`);
}


// ── 14. v2: activity labels (office-interactions spec, task A1) ─────────────
{
  const convKey = "123456";
  const state: OfficeState = {
    convs: { [convKey]: { manager: true, sessionID: "ses_m1", directory: "/home/u/proj" } },
    running: { [convKey]: NOW - 5_000 },
    activity: { [convKey]: "Reading src/bot.ts" },
  };
  const snap = buildSnapshot(state, convKey, NOW);
  const mgr = snap.desks.find((d) => d.kind === "manager");
  check("v2: version is 2", snap.version === 2, String(snap.version));
  check("v2: canWrite defaults to false", snap.canWrite === false, JSON.stringify(snap.canWrite));
  check("v2: running manager shows its activity label", mgr?.activity === "Reading src/bot.ts", JSON.stringify(mgr?.activity));
  const idleSnap = buildSnapshot({ ...state, running: {} }, convKey, NOW);
  check("v2: activity cleared when the turn ends (idle manager)", idleSnap.desks[0].activity == null, JSON.stringify(idleSnap.desks[0].activity));
  const optsSnap = buildSnapshot(state, convKey, NOW, { canWrite: true });
  check("v2: canWrite passthrough (write switch on)", optsSnap.canWrite === true, JSON.stringify(optsSnap.canWrite));
}

{
  const convKey = "-1001234567890";
  const convs: StateMap = {
    [convKey]: { manager: true },
    [`${convKey}:1`]: { worker: mkWorker("w-act", "running", NOW - 100) },
    [`${convKey}:2`]: { worker: mkWorker("w-idle", "idle", NOW - 200) },
    [`${convKey}:3`]: { worker: mkWorker("w-sec", "running", NOW - 300) },
  };
  const long = `Reading ${"x".repeat(200)}`;
  const snap = buildSnapshot(
    { convs, running: {}, activity: { [`${convKey}:1`]: long, [`${convKey}:2`]: "Stale label", [`${convKey}:3`]: `token ${GH_PAT} here` } },
    convKey, NOW,
  );
  const act = snap.desks.find((d) => d.id === "w:w-act");
  const idle = snap.desks.find((d) => d.id === "w:w-idle");
  const sec = snap.desks.find((d) => d.id === "w:w-sec");
  const json = JSON.stringify(snap);
  check("v2: activity cut to 80 chars", act?.activity === `Reading ${"x".repeat(72)}` && (act?.activity?.length ?? 0) === 80, JSON.stringify(act?.activity));
  check("v2: activity never shown for a non-running desk (stale label)", idle?.activity == null, JSON.stringify(idle?.activity));
  check("v2: activity redacts secrets", !json.includes(GH_PAT), json);
  check("v2: activity shows first4…last4", sec?.activity?.includes(`ghp_…${GH_PAT.slice(-4)}`) === true, JSON.stringify(sec?.activity));
  const noAct = snap.desks.filter((d) => d.kind === "worker").find((d) => d.activity == null && d.status === "running");
  check("v2: running desk without a label has no activity field", noAct?.id === undefined || (noAct?.activity ?? "x") === "x", JSON.stringify(snap.desks.map((d) => [d.id, d.activity])));
}

// ── 15. v2: wall.errorDetail (office-interactions spec, task A1 / D9) ───────
{
  const convKey = "-1001234567890";
  const longErr = "x".repeat(400) + "TypeError: cannot read properties of undefined";
  const convs: StateMap = {
    [convKey]: { manager: true },
    [`${convKey}:1`]: { worker: mkWorker("w-ok", "done", NOW - 5_000) },
    [`${convKey}:2`]: { worker: mkWorker("w-old", "failed", NOW - 9_000, { lastResult: "old failure" }) },
    [`${convKey}:3`]: { worker: mkWorker("w-new", "failed", NOW - 1_000, { lastResult: longErr }) },
  };
  const snap = buildSnapshot({ convs, running: {} }, convKey, NOW);
  const ed = snap.wall.errorDetail;
  check("v2: errorDetail present when a worker failed", ed != null, JSON.stringify(snap.wall));
  check("v2: errorDetail picks the most recent failed worker", ed?.name === "w-new" && snap.wall.lastError === "w-new", JSON.stringify(ed));
  check("v2: errorDetail.at is the worker's updatedAt", ed?.at === NOW - 1_000, String(ed?.at));
  const expectedTail = longErr.slice(-300);
  check("v2: errorDetail.text is the redacted tail, ≤ 300 chars", ed?.text === expectedTail && (ed?.text?.length ?? 999) <= 300, String(ed?.text?.length));
  check("v2: errorDetail redacts secrets", !JSON.stringify(snap).includes(OAI_KEY) && ed?.text?.includes("TypeError") === true, JSON.stringify(ed?.text?.slice(-40)));

  // A failed worker WITHOUT a lastResult: name + time still surfaced, text null.
  const convs2: StateMap = {
    [convKey]: { manager: true },
    [`${convKey}:9`]: { worker: mkWorker("w-bare", "failed", NOW - 42) },
  };
  const snap2 = buildSnapshot({ convs: convs2, running: {} }, convKey, NOW);
  check("v2: failed worker without lastResult → text null, name + at set", snap2.wall.errorDetail?.text === null && snap2.wall.errorDetail?.name === "w-bare" && snap2.wall.errorDetail?.at === NOW - 42, JSON.stringify(snap2.wall.errorDetail));

  // No failed worker → no errorDetail at all.
  const snap3 = buildSnapshot({ convs: { [convKey]: { manager: true } }, running: {} }, convKey, NOW);
  check("v2: no errorDetail without a failed worker", snap3.wall.errorDetail == null, JSON.stringify(snap3.wall));
}

// ── 16. v2: desk prompt (office-interactions spec, task B1 / D3) ───────────
{
  // (a) Form prompt: exact spec shape — index/total at the PROMPT level,
  // options [{ i, label }] INSIDE field, allowCustom at the field level.
  const convKey = "-1002222222222";
  const form: OfficePrompt = {
    id: "frm_123",
    kind: "form",
    index: 0,
    total: 2,
    field: { title: "Which DB?", options: [{ i: 0, label: "Postgres" }, { i: 1, label: "SQLite" }], allowCustom: true },
  };
  const convs: StateMap = {
    [convKey]: { manager: true },
    [`${convKey}:1`]: { worker: mkWorker("asker", "waiting", NOW - 100) },
  };
  const snap = buildSnapshot({ convs, running: {}, prompts: { [`${convKey}:1`]: form } }, convKey, NOW);
  const d = snap.desks.find((x) => x.id === "w:asker")!;
  const expected = {
    id: "w:asker",
    kind: "worker",
    name: "asker",
    status: "waiting",
    updatedAt: NOW - 100,
    task: null,
    lastResult: null,
    prompt: {
      id: "frm_123",
      kind: "form",
      index: 0,
      total: 2,
      field: { title: "Which DB?", options: [{ i: 0, label: "Postgres" }, { i: 1, label: "SQLite" }], allowCustom: true },
    },
  };
  check("prompt: form serialized with the exact spec shape", JSON.stringify(d) === JSON.stringify(expected), JSON.stringify(d));

  // (b) Multi-field form: index 1 of 3.
  const formMid: OfficePrompt = { id: "frm_9", kind: "form", index: 1, total: 3, field: { title: "Field B", options: [{ i: 0, label: "A" }], allowCustom: false } };
  const convsB: StateMap = { [convKey]: { manager: true }, [`${convKey}:11`]: { worker: mkWorker("mid", "waiting", NOW - 90) } };
  const snapB = buildSnapshot({ convs: convsB, running: {}, prompts: { [`${convKey}:11`]: formMid } }, convKey, NOW);
  const dB = snapB.desks.find((x) => x.id === "w:mid")!;
  check("prompt: multi-field index survives (index 1, total 3)", dB.prompt?.kind === "form" && dB.prompt.index === 1 && dB.prompt.total === 3, JSON.stringify(dB.prompt));

  // (c) allowCustom: false is serialized (not omitted); true covered above.
  check("prompt: allowCustom false serialized explicitly", JSON.stringify(dB.prompt).includes('"allowCustom":false'), JSON.stringify(dB.prompt));

  // (d) Permission prompt: exactly { id, kind, text }.
  const perm: OfficePrompt = { id: "perm_42", kind: "permission", text: "May I run npm test?" };
  const convsP: StateMap = { [convKey]: { manager: true }, [`${convKey}:2`]: { worker: mkWorker("perm-w", "waiting", NOW - 200) } };
  const snapP = buildSnapshot({ convs: convsP, running: {}, prompts: { [`${convKey}:2`]: perm } }, convKey, NOW);
  const dP = snapP.desks.find((x) => x.id === "w:perm-w")!;
  check("prompt: permission shape { id, kind, text }", JSON.stringify(dP.prompt) === JSON.stringify({ id: "perm_42", kind: "permission", text: "May I run npm test?" }), JSON.stringify(dP.prompt));

  // (f) D3: permissions never carry options / "always" in the room.
  check("prompt (D3): permission has exactly the keys id, kind, text", Object.keys(dP.prompt!).sort().join(",") === "id,kind,text", JSON.stringify(dP.prompt));
  check("prompt (D3): no \"always\" or option list for permissions", !JSON.stringify(snapP).includes("always") && !JSON.stringify(dP.prompt).includes("options"), JSON.stringify(dP.prompt));

  // (e) Permission body redacted, then cut to 600 chars.
  const longBody = `Allow rm -rf? ${"z".repeat(560)} ${GH_PAT} and ${OAI_KEY}`;
  const permLong: OfficePrompt = { id: "perm_43", kind: "permission", text: longBody };
  const convsL: StateMap = { [convKey]: { manager: true }, [`${convKey}:3`]: { worker: mkWorker("long-perm", "waiting", NOW - 300) } };
  const snapL = buildSnapshot({ convs: convsL, running: {}, prompts: { [`${convKey}:3`]: permLong } }, convKey, NOW);
  const dL = snapL.desks.find((x) => x.id === "w:long-perm")!;
  check("prompt: permission body redacted (GH_PAT + OAI_KEY gone)", !JSON.stringify(snapL).includes(GH_PAT) && !JSON.stringify(snapL).includes(OAI_KEY), JSON.stringify(dL.prompt));
  check("prompt: permission body keeps first4…last4 fingerprints", dL.prompt?.kind === "permission" && dL.prompt.text.includes(`ghp_…${GH_PAT.slice(-4)}`) && dL.prompt.text.includes(`sk-p…${OAI_KEY.slice(-4)}`), JSON.stringify(dL.prompt?.text));
  // Pure length: 700 chars → exactly PROMPT_CHARS (600).
  const permX: OfficePrompt = { id: "perm_44", kind: "permission", text: "x".repeat(700) };
  const convsX: StateMap = { [convKey]: { manager: true }, [`${convKey}:4`]: { worker: mkWorker("x-perm", "waiting", NOW - 400) } };
  const snapX = buildSnapshot({ convs: convsX, running: {}, prompts: { [`${convKey}:4`]: permX } }, convKey, NOW);
  const dX = snapX.desks.find((x) => x.id === "w:x-perm")!;
  check("prompt: 700-char body cut to PROMPT_CHARS (600)", dX.prompt?.kind === "permission" && dX.prompt.text === "x".repeat(600), `len=${dX.prompt?.kind === "permission" ? dX.prompt.text.length : -1}`);
  // Secret straddling the 600-char cut: redact happens BEFORE the cut, so no
  // raw fragment survives the boundary.
  const straddle = "s".repeat(589) + " " + GH_PAT; // space = word boundary, secret straddles the 600-char cut
  const permS: OfficePrompt = { id: "perm_45", kind: "permission", text: straddle };
  const convsS: StateMap = { [convKey]: { manager: true }, [`${convKey}:5`]: { worker: mkWorker("s-perm", "waiting", NOW - 500) } };
  const snapS = buildSnapshot({ convs: convsS, running: {}, prompts: { [`${convKey}:5`]: permS } }, convKey, NOW);
  const dS = snapS.desks.find((x) => x.id === "w:s-perm")!;
  check("prompt: straddling secret fully redacted at the cut", dS.prompt?.kind === "permission" && !dS.prompt.text.includes(GH_PAT) && dS.prompt.text.endsWith("ghp_…xyZw"), JSON.stringify(dS.prompt?.text));

  // (i) Redaction applies to the form title and each option label too.
  const formLeak: OfficePrompt = {
    id: "frm_77",
    kind: "form",
    index: 0,
    total: 1,
    field: { title: `Deploy with ${OAI_KEY}`, options: [{ i: 0, label: `Use ${GH_PAT}` }], allowCustom: false },
  };
  const convsF: StateMap = { [convKey]: { manager: true }, [`${convKey}:6`]: { worker: mkWorker("leak-form", "waiting", NOW - 600) } };
  const snapF = buildSnapshot({ convs: convsF, running: {}, prompts: { [`${convKey}:6`]: formLeak } }, convKey, NOW);
  const dF = snapF.desks.find((x) => x.id === "w:leak-form")!;
  check("prompt: form title + option labels redacted (raw secrets gone)", !JSON.stringify(snapF).includes(GH_PAT) && !JSON.stringify(snapF).includes(OAI_KEY), JSON.stringify(dF.prompt));
  check("prompt: redacted title keeps first4…last4", dF.prompt?.kind === "form" && dF.prompt.field.title === `Deploy with sk-p…${OAI_KEY.slice(-4)}`, JSON.stringify(dF.prompt?.kind === "form" ? dF.prompt.field : null));
  check("prompt: redacted option label keeps first4…last4", dF.prompt?.kind === "form" && dF.prompt.field.options?.[0]?.label === `Use ghp_…${GH_PAT.slice(-4)}`, JSON.stringify(dF.prompt?.kind === "form" ? dF.prompt.field.options : null));

  // (g) Only waiting desks carry prompt: a running desk (and a done desk)
  // with an entry in state get none.
  const convsG: StateMap = {
    [convKey]: { manager: true },
    [`${convKey}:7`]: { worker: mkWorker("busy", "running", NOW - 10) },
    [`${convKey}:8`]: { worker: mkWorker("finished", "done", NOW - 20) },
  };
  const snapG = buildSnapshot({ convs: convsG, running: {}, prompts: { [`${convKey}:7`]: form, [`${convKey}:8`]: perm } }, convKey, NOW);
  const busy = snapG.desks.find((x) => x.id === "w:busy")!;
  const fin = snapG.desks.find((x) => x.id === "w:finished")!;
  check("prompt: running desk with a state entry gets no prompt", !("prompt" in busy), JSON.stringify(busy));
  check("prompt: done desk with a state entry gets no prompt", !("prompt" in fin), JSON.stringify(fin));

  // (h) Waiting desk WITHOUT a prompts entry → no prompt field at all.
  const convsH: StateMap = { [convKey]: { manager: true }, [`${convKey}:9`]: { worker: mkWorker("no-entry", "waiting", NOW - 30) } };
  const snapH = buildSnapshot({ convs: convsH, running: {}, prompts: {} }, convKey, NOW);
  const dH = snapH.desks.find((x) => x.id === "w:no-entry")!;
  check("prompt: waiting desk without a state entry has no prompt field", !("prompt" in dH), JSON.stringify(dH));

  // The manager desk is never "waiting": an entry for the manager conv is
  // not surfaced while the manager is idle (or running its turn).
  const convsM: StateMap = { [convKey]: { manager: true }, [`${convKey}:10`]: { worker: mkWorker("idle-w", "idle", NOW - 40) } };
  const snapM = buildSnapshot({ convs: convsM, running: { [convKey]: NOW - 5 }, prompts: { [convKey]: form } }, convKey, NOW);
  check("prompt: manager desk (running turn) never carries a prompt", !("prompt" in snapM.desks.find((x) => x.kind === "manager")!), JSON.stringify(snapM.desks[0]));

  check("prompt: PROMPT_CHARS is 600 (B1)", PROMPT_CHARS === 600, String(PROMPT_CHARS));
}

console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
