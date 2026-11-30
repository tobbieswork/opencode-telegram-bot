/**
 * Unit test: T3 dast-sprint (docs/sdd/security-dast-sprint.md) — the
 * authenticated, sprint-scoped, cross-tenant (IDOR/BOLA) dynamic phase.
 *
 *  S0  pure logic (src/security/sprint.ts) — accounts, checklist,
 *      destructive blacklist, write-whitelist extraction, account refs
 *  S1  parseSprintArgs — /sprint <url> <json> parsing
 *  S2  clampBudget — per-account budget clamping (1..500, tighten-only)
 *  S3  checkSprintTarget — the T8 gate reuse + sprint validation
 *  S4  sprintCardHtml — the confirm card NEVER leaks credentials
 *  S5  state machine — a stub-spawned full dast+sprint run with fake accounts
 *      transitions recon → statics → dast → dast-sprint → scoring → report
 *      and delivers; accounts.json 0600 lifecycle + brief content
 *  S6  skip path — a sprint config without accounts/checklist skips the
 *      phase with a progress line (NOT a failure) and the run continues
 *  S7  destructive blacklist — refused at the name level, logged REFUSED
 *      (confirm card + run metadata)
 *  S8  /sprint confirm gate — owner gate, two-step confirm, wrong-uid
 *      reject, single-use token
 *
 * Run:  npx tsx scripts/test-security-sprint.ts
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SPRINT_DESTRUCTIVE_BLACKLIST,
  SPRINT_DEFAULT_BUDGET,
  accountRefs,
  applyDestructiveBlacklist,
  extractWriteWhitelist,
  isDestructiveOperation,
  validateSprintAccounts,
  validateSprintChecklist,
  type SprintAccount,
  type SprintRunConfig,
} from "../src/security/sprint.js";
import {
  clampBudget,
  checkSprintTarget,
  handleSprintCancel,
  handleSprintConfirm,
  parseSprintArgs,
  sprintCardHtml,
  sprintCmd,
  sprintCb,
  sprintCancelCb,
  _clearPendingSprintsForTest,
} from "../src/commands/sprint.js";
import { _setDastResolverForTest } from "../src/commands/security.js";
import { SecurityRunManager } from "../src/security/run.js";
import { DAST, DAST_SPRINT, STATIC_DISCIPLINES } from "../src/security/briefs.js";
import type { DastRunConfig } from "../src/security/dast.js";
import { Bot } from "../src/bot.js";
import { StateManager } from "../src/state.js";
import type { Config } from "../src/config.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

const tmp = mkdtempSync(join(tmpdir(), "ocbot-sprint-"));

function makeRepo(dir: string): void {
  mkdirSync(join(dir, "pkg"), { recursive: true });
  const g = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "t");
  writeFileSync(join(dir, "pkg", "a.txt"), "one\n");
  g("add", "-A");
  g("commit", "-qm", "init");
}

// ── fake manager env (mirrors test-security-run) ────────────────────────────
interface MgrEnv {
  spawned: { name: string; conv: string; spec: any }[];
  stopped: string[];
  sent: { conv: string; html: string }[];
  cards: { conv: string; html: string; keyboard: object }[];
  docs: { uid: number; path: string; caption: string }[];
  workers: Map<string, { conv: string; status: string }>;
}
function makeMgr(opts: { dataDir: string; root: string; maxWorkers?: number; maxMinutes?: number }) {
  const env: MgrEnv = { spawned: [], stopped: [], sent: [], cards: [], docs: [], workers: new Map() };
  const mgr = new SecurityRunManager({
    dataDir: opts.dataDir,
    root: opts.root,
    maxWorkers: opts.maxWorkers ?? 5,
    maxMinutes: opts.maxMinutes ?? 60,
    busy: () => [...env.workers.values()].filter((w) => w.status === "running" || w.status === "waiting").length,
    workerBusy: (wc) => env.workers.get(wc)?.status === "running",
    spawn: async (_chat, spec) => {
      const conv = `bg_${spec.name}`;
      env.workers.set(conv, { conv, status: "running" });
      env.spawned.push({ name: spec.name, conv, spec });
      return conv;
    },
    stop: async (wc) => {
      env.stopped.push(wc);
      const w = env.workers.get(wc);
      if (w) w.status = "stopped";
    },
    send: async (conv, html) => env.sent.push({ conv, html }),
    sendCard: async (conv, html, keyboard) => env.cards.push({ conv, html, keyboard }),
    sendDoc: async (uid, path, caption) => env.docs.push({ uid, path, caption }),
  });
  return { mgr, env };
}
async function finish(mgr: SecurityRunManager, env: MgrEnv, runId: string, disc: string, status: "done" | "failed" = "done"): Promise<void> {
  const sp = env.spawned.find((s) => s.name === `${disc}-${runId.slice(-4)}`);
  const w = sp ? env.workers.get(sp.conv) : undefined;
  if (status === "done") writeFileSync(mgr.outputFile(runId, disc as any), `output of ${disc}\n`);
  if (w) w.status = status === "done" ? "done" : "stopped";
  await mgr.onWorkerFinished(runId, disc as any, status);
}

// A real Bot with fakes — for the command layer (S3/S4/S8).
function makeBot(base: string, checkout: string, browseRoots: string[], allowed: number[] = [42]) {
  const sent: { conv: string; text: string; kb?: any }[] = [];
  const markupRemoved: number[] = [];
  const answers: { id: string; text?: string }[] = [];
  const tg: any = {
    sendMessage: async (conv: string, text: string, opts?: { reply_markup?: unknown }) => {
      sent.push({ conv, text, kb: opts?.reply_markup });
      return sent.length;
    },
    editMessageReplyMarkup: async (_c: string, msgId: number) => {
      markupRemoved.push(msgId);
    },
    answerCallbackQuery: async (id: string, text?: string) => {
      answers.push({ id, text });
    },
  };
  const oc: any = {
    getSession: async () => ({ tokens: { input: 1, output: 1 }, time: { updated: Date.now() } }),
    latestAssistantInfo: async () => ({}),
    listModels: async () => [],
    serverInfo: async () => ({ version: "1.2.3", urls: [] }),
    getSessionModel: async () => ({}),
    getSessionReport: async () => null,
  };
  const st = new StateManager(join(base, "state.json"));
  const cfg = {
    stateFile: join(base, "state.json"),
    opencodeDirectory: checkout,
    browseRoots,
    allowedUserIds: allowed,
    maxWorkers: 5,
    securityRunMaxMinutes: 60,
    dastHosts: [],
    dastDeny: [],
    dastDefaultRps: 5,
    sprintBudgetDefault: 200,
    managerDir: join(base, "mgr"),
    rebootDelayMs: 15000,
  } as unknown as Config;
  const bot = new Bot(tg, oc, st, cfg);
  return { bot, sent, markupRemoved, answers };
}

/** A validated DAST config (as checkDastTarget builds it). */
function mkDast(over: Partial<DastRunConfig> = {}): DastRunConfig {
  return {
    targetUrl: "https://api.example.com",
    roe: "read only",
    allowlist: ["api.example.com"],
    resolved: [{ host: "api.example.com", addresses: [{ address: "93.184.216.34", kind: "public" }] }],
    loopbackOptIn: false,
    privateOptIn: false,
    methods: ["GET", "HEAD"],
    rps: 5,
    roeConfirmed: false,
    ...over,
  };
}
/** A validated sprint config (account refs only — no credentials). */
function mkSprint(over: Partial<SprintRunConfig> = {}): SprintRunConfig {
  return {
    targetUrl: "https://app.example.com",
    roe: "read only, 2 rps",
    allowlist: ["app.example.com"],
    resolved: [{ host: "app.example.com", addresses: [{ address: "93.184.216.34", kind: "public" }] }],
    loopbackOptIn: false,
    privateOptIn: false,
    methods: ["GET", "HEAD"],
    rps: 2,
    accounts: [
      { id: "acc-a", label: "Tenant A admin" },
      { id: "acc-b", label: "Tenant B admin" },
    ],
    checklist: ["Share Link", "Metadata tags"],
    writeWhitelist: ["createShare"],
    refusedWrites: ["deleteProject"],
    budgetPerAccount: 200,
    ...over,
  };
}
const ACCTS: SprintAccount[] = [
  { id: "acc-a", label: "Tenant A admin", username: "user-a", password: "pass-a", tenant: "tenant-a" },
  { id: "acc-b", label: "Tenant B admin", username: "user-b", password: "pass-b", tenant: "tenant-b" },
];

function cbToken(kb: unknown, prefix: string): string {
  const k = JSON.parse(JSON.stringify(kb)) as { inline_keyboard: { callback_data: string }[][] };
  return k.inline_keyboard.flat().find((b) => b.callback_data.startsWith(prefix + ":"))?.callback_data?.slice(prefix.length + 1) ?? "";
}

async function main(): Promise<void> {
  // ── S0: pure logic ───────────────────────────────────────────────────────
  {
    const ok = validateSprintAccounts(ACCTS);
    check("S0: 2 distinct-tenant accounts ok", ok.ok === true && ok.accounts.length === 2 && ok.accounts[0].id === "acc-a" && ok.accounts[0].tenant === "tenant-a");
    check("S0: <2 accounts refused", validateSprintAccounts([ACCTS[0]]).ok === false);
    check("S0: non-array refused", validateSprintAccounts("nope").ok === false);
    check("S0: missing password refused", validateSprintAccounts([{ id: "a", label: "L", username: "u" }, ACCTS[1]]).ok === false);
    check("S0: non-string id refused", validateSprintAccounts([{ id: 1, label: "L", username: "u", password: "p" }, ACCTS[1]]).ok === false);
    check("S0: duplicate id refused", validateSprintAccounts([ACCTS[0], { ...ACCTS[0] }]).ok === false);
    check("S0: same tenant on both refused", validateSprintAccounts([{ ...ACCTS[0], tenant: "t1" }, { ...ACCTS[1], tenant: "t1" }]).ok === false);
    // distinct-tenancy only enforced when >=2 tenants are supplied
    check("S0: one tenant + one blank → ok", validateSprintAccounts([{ ...ACCTS[0] }, { ...ACCTS[1], tenant: undefined }]).ok === true);

    const c1 = validateSprintChecklist("Share Link\n\nMetadata tags\n   \n");
    check("S0: checklist trimmed + blanks dropped", c1.ok === true && (c1 as any).checklist.join("|") === "Share Link|Metadata tags");
    check("S0: empty checklist refused", validateSprintChecklist("  \n  ").ok === false);

    check("S0: isDestructive delete*", isDestructiveOperation("deleteProject") === true);
    check("S0: isDestructive DELETE (case)", isDestructiveOperation("DELETE") === true);
    check("S0: isDestructive archive*", isDestructiveOperation("archiveDoc") === true);
    check("S0: isDestructive unshare*", isDestructiveOperation("unshareDoc") === true);
    check("S0: isDestructive safe create", isDestructiveOperation("createShare") === false);
    check("S0: isDestructive safe update", isDestructiveOperation("updateTags") === false);
    check("S0: isDestructive empty", isDestructiveOperation("") === false);

    const bl = applyDestructiveBlacklist(["createShare", "deleteProject", "updateTags", "archiveDoc"]);
    check("S0: blacklist splits effective/refused", bl.effective.join("|") === "createShare|updateTags" && bl.refused.join("|") === "deleteProject|archiveDoc");
    check("S0: blacklist empty in → empty out", applyDestructiveBlacklist([]).effective.length === 0 && applyDestructiveBlacklist([]).refused.length === 0);

    const roe = "read only\nwrite whitelist:\n- createShare\n- updateTags\n\nother line";
    check("S0: extractWriteWhitelist bullets", extractWriteWhitelist(roe).join("|") === "createShare|updateTags");
    check("S0: extractWriteWhitelist none", extractWriteWhitelist("read only, no writes").length === 0);
    const roe2 = "write-whitelist:\ncopyItem\nmoveItem\n";
    check("S0: extractWriteWhitelist bare tokens (hyphen form)", extractWriteWhitelist(roe2).join("|") === "copyItem|moveItem");

    const refs = accountRefs(ACCTS);
    check("S0: accountRefs strips credentials", refs[0].id === "acc-a" && refs[0].label === "Tenant A admin" && refs[0].tenant === "tenant-a" && !("username" in refs[0]) && !("password" in refs[0]));
    check("S0: default budget is 200", SPRINT_DEFAULT_BUDGET === 200);
    check("S0: blacklist is non-empty", (SPRINT_DESTRUCTIVE_BLACKLIST as readonly string[]).includes("delete"));
  }

  // ── S1: parseSprintArgs ──────────────────────────────────────────────────
  {
    const payload = JSON.stringify({ roe: "read only", accounts: [ACCTS[0], ACCTS[1]], checklist: "Share Link", budget: 100 });
    const p = parseSprintArgs(`https://app.example.com/ ${payload}`);
    check("S1: valid url + json", p.ok === true && (p as any).url === "https://app.example.com/" && (p as any).roe === "read only" && (p as any).budget === 100);
    check("S1: missing json → error", parseSprintArgs("https://a.b").ok === false);
    check("S1: malformed json → error", parseSprintArgs(`https://a.b {nope`).ok === false);
    check("S1: non-http url → error", parseSprintArgs(`ftp://a.b ${"{}"}`).ok === false);
    check("S1: missing roe → error", parseSprintArgs(`https://a.b ${JSON.stringify({ accounts: [], checklist: "x" })}`).ok === false);
    check("S1: accounts not array → error", parseSprintArgs(`https://a.b ${JSON.stringify({ roe: "r", accounts: "x", checklist: "c" })}`).ok === false);
    check("S1: missing checklist → error", parseSprintArgs(`https://a.b ${JSON.stringify({ roe: "r", accounts: [] })}`).ok === false);
    check("S1: no budget → undefined", (() => { const q = parseSprintArgs(`https://a.b ${JSON.stringify({ roe: "r", accounts: [], checklist: "c" })}`); return q.ok === true && (q as any).budget === undefined; })());
  }

  // ── S2: clampBudget ──────────────────────────────────────────────────────
  {
    check("S2: undefined → default", clampBudget(undefined, 200) === 200);
    check("S2: in range → as-is", clampBudget(150, 200) === 150);
    check("S2: below floor → 1", clampBudget(0, 200) === 1 && clampBudget(-5, 200) === 1);
    check("S2: above ceiling → 500", clampBudget(9999, 200) === 500);
    check("S2: rounds non-integer", clampBudget(12.6, 200) === 13);
    check("S2: NaN → default", clampBudget(Number.NaN, 200) === 200);
  }

  // Fixtures: bot checkout + a target repo under the browse roots.
  const checkout = join(tmp, "checkout");
  const repos = join(tmp, "repos");
  const target = join(repos, "victimbff");
  makeRepo(checkout);
  makeRepo(target);

  // ── S3: checkSprintTarget ────────────────────────────────────────────────
  {
    const { bot } = makeBot(join(tmp, "botS3"), checkout, [repos]);
    _setDastResolverForTest(async () => ["93.184.216.34"]);
    const roe = "read only, 2 rps\nwrite whitelist:\n- createShare\n- deleteProject";
    const r1 = await checkSprintTarget(bot, "https://app.example.com/", roe, ACCTS, "Share Link\nMetadata tags", 150, "en");
    check("S3: ok path builds the sprint config", r1.ok === true && (r1 as any).sprint.budgetPerAccount === 150 && (r1 as any).sprint.targetUrl.startsWith("https://app.example.com"));
    if (r1.ok) {
      const s = (r1 as any).sprint;
      check("S3: accounts are refs (no credentials)", s.accounts.length === 2 && s.accounts[0].id === "acc-a" && !("password" in s.accounts[0]));
      check("S3: write whitelist keeps only effective (destructive stripped)", s.writeWhitelist.join("|") === "createShare" && s.refusedWrites.join("|") === "deleteProject");
      check("S3: checklist parsed", s.checklist.join("|") === "Share Link|Metadata tags");
    }
    // Reuses the T8 gate: unresolvable host refused.
    _setDastResolverForTest(async () => {
      throw new Error("NXDOMAIN");
    });
    const r2 = await checkSprintTarget(bot, "https://gone.example.com/", "read only", ACCTS, "x", undefined, "en");
    check("S3: unresolvable host refused (T8 gate)", r2.ok === false);
    _setDastResolverForTest(async () => ["93.184.216.34"]);
    // <2 tenants refused at the sprint layer.
    const r3 = await checkSprintTarget(bot, "https://app.example.com/", "read only", [ACCTS[0]], "x", undefined, "en");
    check("S3: <2 accounts refused", r3.ok === false);
    // empty checklist refused.
    const r4 = await checkSprintTarget(bot, "https://app.example.com/", "read only", ACCTS, "   ", undefined, "en");
    check("S3: empty checklist refused", r4.ok === false);
    _setDastResolverForTest(null);
  }

  // ── S4: confirm card never leaks credentials ─────────────────────────────
  {
    const html = sprintCardHtml(mkSprint(), "en");
    check("S4: card shows account ids + labels", html.includes("acc-a") && html.includes("Tenant A admin"));
    check("S4: card shows budget", html.includes("budget/account: 200"));
    check("S4: card shows the refused destructive op", html.includes("Refused (destructive): deleteProject"));
    check("S4: card NEVER shows credentials", !html.includes("user-a") && !html.includes("pass-a") && !html.includes("user-b") && !html.includes("pass-b"));
  }

  // ── S5: state machine — full dast+sprint run delivers ────────────────────
  {
    const dataDir = join(tmp, "dataS5");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", lang: "en", dast: mkDast(), sprint: mkSprint(), sprintCredentials: ACCTS });
    check("S5: started in recon, budget 9", res.ok === true && res.run.phase === "recon" && res.run.budget === 9);
    const runId = res.ok ? res.run.runId : "";
    const accFile = join(dataDir, "security-runs", runId, "accounts.json");
    check("S5: accounts.json written at 0600", existsSync(accFile) && (lstatSync(accFile).mode & 0o777) === 0o600, `exists=${existsSync(accFile)}`);
    if (existsSync(accFile)) {
      const accJson = readFileSync(accFile, "utf8");
      check("S5: accounts.json holds the credentials", accJson.includes("pass-a") && accJson.includes("pass-b"));
      const runJson = readFileSync(join(dataDir, "security-runs", runId, "run.json"), "utf8");
      check("S5: run.json has NO credentials", !runJson.includes("pass-a") && !runJson.includes("user-a") && !runJson.includes("pass-b"));
    }

    await finish(mgr, env, runId, "recon");
    for (const d of STATIC_DISCIPLINES) await finish(mgr, env, runId, d);
    let run = mgr.load(runId)!;
    check("S5: statics done → dast phase (awaiting RoE confirm)", run.phase === "dast" && run.disciplines[DAST].status === "pending");
    await mgr.confirmRoe(runId, 42);
    run = mgr.load(runId)!;
    check("S5: confirm → dast spawned", run.disciplines[DAST].status === "running");
    await finish(mgr, env, runId, DAST);
    run = mgr.load(runId)!;
    check("S5: dast done → dast-sprint phase, worker spawned", run.phase === "dast-sprint" && run.disciplines[DAST_SPRINT].status === "running");
    const sprintSp = env.spawned.find((s) => s.name.startsWith("dast-sprint-"));
    check("S5: dast-sprint worker spawned", !!sprintSp);
    if (sprintSp) {
      const brief = sprintSp.spec.task;
      check("S5: brief names the skill + live target + verbatim RoE", brief.includes(".opencode/skills/security-dast-sprint") && brief.includes("https://app.example.com") && brief.includes("read only, 2 rps"));
      check("S5: brief carries the per-account budget + S3 rate", brief.includes("Per-account request budget: 200") && brief.includes("≤2 requests/second"));
      check("S5: brief lists accounts by id/label only (no creds)", brief.includes("acc-a") && brief.includes("Tenant A admin") && !brief.includes("user-a") && !brief.includes("pass-a"));
      check("S5: brief carries the effective whitelist + checklist", brief.includes("createShare") && brief.includes("Share Link"));
      check("S5: brief is read-only + background + marked", sprintSp.spec.writes === false && sprintSp.spec.background === true && sprintSp.spec.securityRun.runId === runId);
    }
    await finish(mgr, env, runId, DAST_SPRINT);
    run = mgr.load(runId)!;
    check("S5: dast-sprint done → scoring", run.phase === "scoring" && run.disciplines[DAST_SPRINT].status === "done");
    await finish(mgr, env, runId, "scoring");
    await finish(mgr, env, runId, "report");
    run = mgr.load(runId)!;
    check("S5: delivered, 9 dispatches", run.phase === "delivered" && run.finalized === true && run.dispatches === 9, `dispatches=${run.dispatches}`);
    check("S5: report sent to owner uid", env.docs.length === 1 && env.docs[0].uid === 42);
    const meta = readFileSync(join(dataDir, "security-runs", runId, "run-metadata.md"), "utf8");
    check("S5: metadata records the sprint block + refused writes", meta.includes("## DAST sprint (T3)") && meta.includes("acc-a (Tenant A admin)") && meta.includes("refused writes (destructive): deleteProject"));
    check("S5: metadata has NO credentials", !meta.includes("pass-a") && !meta.includes("user-a"));
  }

  // ── S6: skip path (sprint config without accounts) ───────────────────────
  {
    const dataDir = join(tmp, "dataS6");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", lang: "en", dast: mkDast(), sprint: mkSprint({ accounts: [], checklist: [] }), sprintCredentials: [] });
    const runId = res.ok ? res.run.runId : "";
    check("S6: started in recon, budget still 9 (slot reserved)", res.ok === true && res.run.budget === 9);
    await finish(mgr, env, runId, "recon");
    for (const d of STATIC_DISCIPLINES) await finish(mgr, env, runId, d);
    await mgr.confirmRoe(runId, 42);
    await finish(mgr, env, runId, DAST);
    let run = mgr.load(runId)!;
    check("S6: dast-sprint skipped (not failed) → run continues to scoring", run.disciplines[DAST_SPRINT].status === "skipped" && run.phase === "scoring");
    check("S6: skip progress line posted", env.sent.some((x) => x.html.includes("dast-sprint") && x.html.toLowerCase().includes("skip")));
    check("S6: no dast-sprint worker spawned", !env.spawned.some((s) => s.name.startsWith("dast-sprint-")));
    await finish(mgr, env, runId, "scoring");
    await finish(mgr, env, runId, "report");
    run = mgr.load(runId)!;
    check("S6: skipped sprint still delivers", run.phase === "delivered" && run.finalized === true);
  }

  // ── S7: destructive blacklist refusal (confirm card + metadata) ──────────
  {
    const { bot } = makeBot(join(tmp, "botS7"), checkout, [repos]);
    _setDastResolverForTest(async () => ["93.184.216.34"]);
    const roe = "read only\nwrite whitelist:\n- createShare\n- deleteProject\n- revokeToken";
    const r = await checkSprintTarget(bot, "https://app.example.com/", roe, ACCTS, "Share Link", undefined, "en");
    check("S7: ok with mixed whitelist", r.ok === true);
    if (r.ok) {
      const s = (r as any).sprint;
      check("S7: effective keeps only non-destructive", s.writeWhitelist.join("|") === "createShare", JSON.stringify(s.writeWhitelist));
      check("S7: destructive entries refused", s.refusedWrites.join("|") === "deleteProject|revokeToken", JSON.stringify(s.refusedWrites));
      const card = sprintCardHtml(s, "en");
      check("S7: confirm card logs REFUSED ops", card.includes("Refused (destructive): deleteProject, revokeToken"));
      check("S7: confirm card keeps the effective op", card.includes("createShare"));
    }
    _setDastResolverForTest(null);
  }

  // ── S8: /sprint confirm gate ─────────────────────────────────────────────
  {
    const base = join(tmp, "botS8");
    const { bot, sent, markupRemoved, answers } = makeBot(base, checkout, [repos]);
    const started: any[] = [];
    (bot as any).security = {
      startRun: async (p: any) => {
        started.push(p);
        return { ok: true, run: { runId: "sec-s8", phase: "dast-sprint" } };
      },
    };
    bot.userPrefs.setLang(42, "en");
    _setDastResolverForTest(async () => ["93.184.216.34"]);
    _clearPendingSprintsForTest();

    const payload = JSON.stringify({ roe: "read only", accounts: [ACCTS[0], ACCTS[1]], checklist: "Share Link", budget: 120 });
    const arg = `https://app.example.com/ ${payload}`;

    // non-owner rejected
    await sprintCmd(bot, "42", arg, 999);
    check("S8: non-owner → refused, no card", sent.length === 1 && sent[0].text.toLowerCase().includes("owner") && sent[0].kb === undefined);

    // owner → confirm card (no run started yet)
    sent.length = 0;
    await sprintCmd(bot, "42", arg, 42);
    check("S8: owner → confirm card posted, no run yet", sent.length === 1 && sent[0].kb !== undefined && started.length === 0);
    const card = sent[0];
    check("S8: card shows no credentials", !card.text.includes("user-a") && !card.text.includes("pass-a"));
    const token = cbToken(card.kb, sprintCb.prefix ?? "sprint");
    check("S8: card carries a sprint confirm callback", !!token);

    // wrong-uid confirm rejected
    answers.length = 0;
    await handleSprintConfirm(bot, { id: "w1", from: { id: 999 } } as any, "42", (t) => answers.push({ id: "w1", text: t }), token, 111);
    check("S8: wrong-uid confirm rejected, no run", started.length === 0 && answers.some((a) => (a.text ?? "").toLowerCase().includes("not your")));

    // owner confirm → run started with sprint + credentials
    await handleSprintConfirm(bot, { id: "w2", from: { id: 42 } } as any, "42", (t) => answers.push({ id: "w2", text: t }), token, 222);
    check("S8: owner confirm → startRun(sprint+credentials)", started.length === 1 && started[0].sprint.budgetPerAccount === 120 && Array.isArray(started[0].sprintCredentials) && started[0].sprintCredentials.length === 2);
    check("S8: confirm toast + card markup removed", answers.some((a) => (a.text ?? "").toLowerCase().includes("started")) && markupRemoved.includes(222));

    // token single-use → second confirm is a no-op
    started.length = 0;
    await handleSprintConfirm(bot, { id: "w3", from: { id: 42 } } as any, "42", (t) => answers.push({ id: "w3", text: t }), token, 333);
    check("S8: token single-use (2nd confirm is a no-op)", started.length === 0);

    // cancel path
    sent.length = 0;
    await sprintCmd(bot, "42", arg, 42);
    const cancelCb = sent.find((s) => s.kb !== undefined);
    check("S8: cancel removes markup + no run", (await (async () => { const tk = cbToken(cancelCb!.kb, sprintCancelCb.prefix ?? "sprintx"); await handleSprintCancel(bot, { id: "c1", from: { id: 42 } } as any, "42", (t) => answers.push({ id: "c1", text: t }), 444); return started.length === 0 && markupRemoved.includes(444); })()), `started=${started.length}`);
    _setDastResolverForTest(null);
  }

  if (failures) {
    console.error(`\n${failures} FAILURE(S) in test-security-sprint`);
    process.exit(1);
  }
  console.log("\nALL PASSED — test-security-sprint");
}
main();
