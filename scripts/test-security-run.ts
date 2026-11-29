/**
 * Unit test: T7 /security orchestration — the run state machine
 * (src/security/run.ts), target validation + confirm flow
 * (src/commands/security.ts), 30-day retention, and the orchestrator
 * marker carry-through (src/orchestrator.ts).
 *
 *  A1  parseSecurityArgs — full / single / unknown / too many
 *  A2  checkTarget — not found, not a dir, not git, self-scan, outside roots, ok
 *  A3  full-mode flow — recon → 4 static (parallel) → scoring → report → delivered
 *  A4  failures — recon fail aborts; one static fail tolerated; all static fail aborts
 *  A5  S5 queue — maxWorkers=1: disciplines queue until slots free
 *  A6  wall clock — an over-budget run is aborted on the next completion
 *  A7  single discipline — runs alone and delivers its output file
 *  A8  delivery — report copied to data/security-reports (0600), sent to owner uid
 *  A9  retention — >30-day artifacts purged, recent kept
 *  A10 recovery — lost worker aborts; undelivered "delivered" run re-delivers
 *  B1  orchestrator spawn carries securityRun onto the worker
 *  B2  terminal status fires onSecurityWorkerFinished → manager advances
 *  B3  stopSecurityWorker stops the worker (no topic close)
 *  C1  /security unknown discipline → error line
 *  C2  /security non-owner → owner-only gate
 *  C3  /security valid → confirm card (no run started)
 *  C4  confirm with wrong uid → rejected
 *  C5  confirm with owner uid → run started; token single-use
 *  C6  single scoring without inputs → "run full first"
 *  C7  cancel → markup removed, no run
 *  D1  parseSecurityArgs --dast/--roe — free-text RoE, single dast, errors
 *  D2  checkDastTarget — host gate (public/loopback/private/metadata),
 *      denylist > allowlist > opt-in, RoE tighten-only, resolver failures
 *  D3  full run + dast — second-step RoE card, owner confirm, dast brief
 *      (target + RoE + scope gate + S3 limits + probe list), delivery
 *  D4  dast skip — owner skip + window-expiry reason; skip after confirm is
 *      a no-op
 *  D5  dast failure tolerated — the statics + scoring still stand
 *  D6  single dast — starts at the dast phase; confirm spawns it; skip fails
 *  D8  RoE card command handlers — owner gate, confirm/skip routed
 *
 * Run:  npx tsx scripts/test-security-run.ts
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, existsSync, lstatSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SecurityRunManager } from "../src/security/run.js";
import { purgeSecurityData } from "../src/security/retention.js";
import { ALL_DISCIPLINES, DAST } from "../src/security/briefs.js";
import {
  checkDastTarget,
  checkTarget,
  handleRoeConfirm,
  handleRoeSkip,
  handleSecurityCancel,
  handleSecurityConfirm,
  parseSecurityArgs,
  secCb,
  secCancelCb,
  securityCmd,
  _clearPendingSecsForTest,
  _setDastResolverForTest,
} from "../src/commands/security.js";
import type { DastRunConfig } from "../src/security/dast.js";
import { Bot } from "../src/bot.js";
import { StateManager } from "../src/state.js";
import { BusyNoteStore } from "../src/notes.js";
import { QueueStore } from "../src/queue.js";
import { Orchestrator, type Host } from "../src/orchestrator.js";
import type { Config } from "../src/config.js";
import type { Discipline } from "../src/security/briefs.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

const tmp = mkdtempSync(join(tmpdir(), "ocbot-secrun-"));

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

// ── fake manager env ────────────────────────────────────────────────────────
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

/** Simulate a worker finishing: write its output file (on done), mark the
 *  worker settled, and fire the manager hook. */
async function finish(mgr: SecurityRunManager, env: MgrEnv, runId: string, disc: string, status: "done" | "failed" = "done"): Promise<void> {
  const sp = env.spawned.find((s) => s.name.startsWith(disc + "-"));
  const w = sp ? env.workers.get(sp.conv) : undefined;
  if (status === "done") writeFileSync(mgr.outputFile(runId, disc as Discipline), `output of ${disc}\n`);
  if (w) w.status = status === "done" ? "done" : "stopped";
  await mgr.onWorkerFinished(runId, disc as Discipline, status);
}

/** A real Bot with fakes — for the command layer (Part C) and checkTarget (A2). */
function makeBot(base: string, checkout: string, browseRoots: string[], allowed: number[] = [42], dast?: { hosts?: string[]; deny?: string[]; rps?: number }) {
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
    dastHosts: dast?.hosts ?? [],
    dastDeny: dast?.deny ?? [],
    dastDefaultRps: dast?.rps ?? 5,
    managerDir: join(base, "mgr"),
    rebootDelayMs: 15000,
  } as unknown as Config;
  const bot = new Bot(tg, oc, st, cfg);
  return { bot, sent, markupRemoved, answers };
}

function secToken(kb: unknown): string {
  const k = JSON.parse(JSON.stringify(kb)) as { inline_keyboard: { callback_data: string }[][] };
  return k.inline_keyboard.flat().find((b) => b.callback_data.startsWith("sec:"))?.callback_data?.slice("sec:".length) ?? "";
}

async function main(): Promise<void> {
  // ── A1: parseSecurityArgs ────────────────────────────────────────────────
  {
    const a = parseSecurityArgs("");
    check("A1: empty → full run, empty target", a.ok === true && !a.discipline && a.targetArg === "");
    const b = parseSecurityArgs("/some/repo");
    check("A1: path → full run on path", b.ok === true && !b.discipline && b.targetArg === "/some/repo");
    const c = parseSecurityArgs("sca /some/repo");
    check("A1: disc+path → single sca", c.ok === true && c.discipline === "sca" && c.targetArg === "/some/repo");
    const d = parseSecurityArgs("frobnicate /x");
    check("A1: unknown discipline → error", d.ok === false && d.reason.startsWith("unknown discipline"));
    const e = parseSecurityArgs("a b c");
    check("A1: too many args → error", e.ok === false && e.reason === "too many args");
  }

  // Fixtures: bot checkout + a target repo under the browse roots.
  const checkout = join(tmp, "checkout");
  const repos = join(tmp, "repos");
  const target = join(repos, "victimbff");
  makeRepo(checkout);
  makeRepo(target);

  // ── A2: checkTarget ──────────────────────────────────────────────────────
  {
    const { bot } = makeBot(join(tmp, "botA2"), checkout, [repos]);
    const r1 = await checkTarget(bot, "/no/such/path-here", "/x", "en");
    check("A2: not found", r1.ok === false && r1.error.includes("not found"));
    const r2 = await checkTarget(bot, repos, "/x", "en"); // dir but not a git repo
    check("A2: not a git repo", r2.ok === false && r2.error.includes("git repo"));
    const r3 = await checkTarget(bot, checkout, "/x", "en"); // the bot's own checkout
    check("A2: self-scan refused", r3.ok === false && r3.error.includes("Self-scan"));
    const { bot: bot2 } = makeBot(join(tmp, "botA2b"), checkout, [join(tmp, "elsewhere")]);
    const r4 = await checkTarget(bot2, target, "/x", "en");
    check("A2: outside browse roots refused", r4.ok === false && r4.error.includes("browse roots"));
    const r5 = await checkTarget(bot, join(target, "pkg"), "/x", [repos]); // subpath → repo root
    check("A2: subpath resolves to repo root", r5.ok === true && r5.target === target);
  }

  // ── A3: full-mode flow ───────────────────────────────────────────────────
  {
    const dataDir = join(tmp, "dataA3");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", lang: "en" });
    check("A3: started in recon", res.ok === true && res.run.phase === "recon" && env.spawned.length === 1);
    const runId = res.ok ? res.run.runId : "";
    check("A3: start line posted", env.sent.length === 2 && env.sent[0].html.includes("Security run") && env.sent[0].html.includes("read-only"));
    check("A3: dast skip line posted (no target)", env.sent[1].html.includes("dast skipped") && env.sent[1].html.includes("no target URL + RoE provided"));
    check("A3: recon brief names the skill + target + output", env.spawned[0].spec.task.includes(".opencode/skills/security-recon") && env.spawned[0].spec.task.includes(target) && env.spawned[0].spec.task.includes("recon.md"));
    check("A3: spawn spec is read-only + background + marked", env.spawned[0].spec.writes === false && env.spawned[0].spec.background === true && env.spawned[0].spec.securityRun.runId === runId);

    await finish(mgr, env, runId, "recon");
    let run = mgr.load(runId)!;
    check("A3: recon done → static, 4 in parallel", run.phase === "static" && env.spawned.length === 5);
    check("A3: fanout line posted", env.sent.some((s) => s.html.includes("running in parallel")));

    for (const d of ["sast", "sca", "secrets-config", "authn-authz"]) await finish(mgr, env, runId, d);
    run = mgr.load(runId)!;
    check("A3: statics done → scoring (1 dispatch)", run.phase === "scoring" && env.spawned.length === 6);
    check("A3: scoring brief lists the 4 static outputs", ["sast.md", "sca.md", "secrets-config.md", "authn-authz.md"].every((f) => env.spawned[5].spec.task.includes(f)));

    await finish(mgr, env, runId, "scoring");
    run = mgr.load(runId)!;
    check("A3: scoring done → report", run.phase === "report" && env.spawned.length === 7);
    check("A3: report brief lists recon+scoring+metadata", ["recon.md", "scoring.md", "run-metadata.md"].every((f) => env.spawned[6].spec.task.includes(f)));

    await finish(mgr, env, runId, "report");
    run = mgr.load(runId)!;
    check("A3: report done → delivered", run.phase === "delivered" && run.finalized === true);
    check("A3: report sent to owner uid", env.docs.length === 1 && env.docs[0].uid === 42);
    check("A3: report stored under data/security-reports", !!run.reportPath && run.reportPath.startsWith(join(dataDir, "security-reports")));
    const destMode = run.reportPath ? lstatSync(run.reportPath).mode & 0o777 : 0;
    check("A3: report file mode 0600", destMode === 0o600, `mode=${destMode.toString(8)}`);
    check("A3: delivery line posted", env.sent.some((s) => s.html.includes("Report ready") && s.html.includes("private chat")));
    check("A3: dispatch budget exactly 7", run.dispatches === 7);
  }

  // ── A4: failures ─────────────────────────────────────────────────────────
  {
    const dataDir = join(tmp, "dataA4");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", lang: "en" });
    const runId = res.ok ? res.run.runId : "";
    await finish(mgr, env, runId, "recon", "failed");
    let run = mgr.load(runId)!;
    check("A4: recon fail → run failed", run.phase === "failed" && (run.error ?? "").includes("recon"));
    check("A4: no static dispatched", env.spawned.length === 1);

    const { mgr: m2, env: e2 } = makeMgr({ dataDir: join(tmp, "dataA4b"), root: checkout });
    const r2 = await m2.startRun({ target, ownerUid: 42, conv: "42", lang: "en" });
    const id2 = r2.ok ? r2.run.runId : "";
    await finish(m2, e2, id2, "recon");
    await finish(m2, e2, id2, "sast");
    await finish(m2, e2, id2, "sca");
    await finish(m2, e2, id2, "secrets-config");
    await finish(m2, e2, id2, "authn-authz", "failed"); // one fail, three ok
    let run2 = m2.load(id2)!;
    check("A4: one static fail tolerated → scoring", run2.phase === "scoring");
    check("A4: failed static recorded", run2.disciplines["authn-authz"].status === "failed");

    const { mgr: m3, env: e3 } = makeMgr({ dataDir: join(tmp, "dataA4c"), root: checkout });
    const r3 = await m3.startRun({ target, ownerUid: 42, conv: "42", lang: "en" });
    const id3 = r3.ok ? r3.run.runId : "";
    await finish(m3, e3, id3, "recon");
    for (const d of ["sast", "sca", "secrets-config", "authn-authz"]) await finish(m3, e3, id3, d, "failed");
    run = m3.load(id3)!;
    check("A4: all static fail → run failed", run.phase === "failed" && (run.error ?? "").includes("no static"));
  }

  // ── A5: S5 queue (maxWorkers=1) ──────────────────────────────────────────
  {
    const dataDir = join(tmp, "dataA5");
    const { mgr, env } = makeMgr({ dataDir, root: checkout, maxWorkers: 1 });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", lang: "en" });
    const runId = res.ok ? res.run.runId : "";
    await finish(mgr, env, runId, "recon");
    let run = mgr.load(runId)!;
    check("A5: capacity 1 → only first static spawned", env.spawned.length === 2 && run.disciplines["sast"].status === "running");
    const queued = ["sca", "secrets-config", "authn-authz"].every((d) => run.disciplines[d].status === "queued");
    check("A5: the other 3 statics queued", queued);
    check("A5: queue lines posted (3)", env.sent.filter((s) => s.html.includes("queued")).length === 3);
    // Backdate sca's queue start so its done line's wait note is measurable.
    {
      const r = mgr.load(runId)!;
      r.disciplines["sca"].queuedAt = Date.now() - 90_000;
      mgr.save(r);
    }
    for (const d of ["sast", "sca", "secrets-config", "authn-authz"]) {
      await finish(mgr, env, runId, d);
      run = mgr.load(runId)!;
    }
    check("A5: done line reports the queue wait", env.sent.some((s) => s.html.includes("sca done") && s.html.includes("90s queued")));
    // After the last static settles, the machine has already dispatched scoring.
    check("A5: all statics ran + scoring dispatched", env.spawned.length === 6 && run.phase === "scoring");
    await finish(mgr, env, runId, "scoring");
    await finish(mgr, env, runId, "report");
    run = mgr.load(runId)!;
    check("A5: run still delivers after queuing", run.phase === "delivered");
  }

  // ── A5b: a normal (non-security) worker freeing a slot re-pumps the queue ──
  {
    const dataDir = join(tmp, "dataA5b");
    const { mgr, env } = makeMgr({ dataDir, root: checkout, maxWorkers: 1 });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", lang: "en" });
    const runId = res.ok ? res.run.runId : "";
    // A normal worker holds the single slot while recon finishes.
    env.workers.set("bg:42:normal", { conv: "bg:42:normal", status: "running" });
    await finish(mgr, env, runId, "recon"); // busy is 1 again (the normal worker)
    let run = mgr.load(runId)!;
    check("A5b: statics queued behind a normal worker", run.phase === "static" && env.spawned.length === 1);
    // The normal worker settles → the orchestrator fires onAnyWorkerFinished.
    env.workers.get("bg:42:normal")!.status = "done";
    await mgr.pumpChat("bg:42:normal");
    run = mgr.load(runId)!;
    check("A5b: queued discipline dispatched on pumpChat", run.disciplines["sast"].status === "running" && env.spawned.length === 2);
    // Drain the rest so the run can deliver.
    for (const d of ["sast", "sca", "secrets-config", "authn-authz", "scoring", "report"]) await finish(mgr, env, runId, d);
    run = mgr.load(runId)!;
    check("A5b: run still delivers", run.phase === "delivered");
  }

  // ── A6: wall-clock re-check ──────────────────────────────────────────────
  {
    const dataDir = join(tmp, "dataA6");
    const { mgr, env } = makeMgr({ dataDir, root: checkout, maxMinutes: 60 });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", lang: "en" });
    const runId = res.ok ? res.run.runId : "";
    const run = mgr.load(runId)!;
    run.startedAt = Date.now() - 70 * 60_000; // over budget
    mgr.save(run);
    await mgr.onWorkerFinished(runId, "recon", "done");
    const after = mgr.load(runId)!;
    check("A6: over-budget run aborted on completion", after.phase === "failed" && (after.error ?? "").includes("wall-clock"));
    check("A6: in-flight worker stopped", env.stopped.length === 1);
    check("A6: failure line posted", env.sent.some((s) => s.html.includes("stopped")));
  }

  // ── A7: single discipline ────────────────────────────────────────────────
  {
    const dataDir = join(tmp, "dataA7");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", discipline: "sca", lang: "en" });
    const runId = res.ok ? res.run.runId : "";
    check("A7: single starts in its phase only", res.ok === true && res.run.phase === "static" && env.spawned.length === 1 && env.spawned[0].name.startsWith("sca-"));
    check("A7: budget is 1", res.ok === true && res.run.budget === 1);
    await finish(mgr, env, runId, "sca");
    const run = mgr.load(runId)!;
    check("A7: single done → delivered", run.phase === "delivered" && run.finalized === true);
    check("A7: output file sent to owner uid", env.docs.length === 1 && env.docs[0].uid === 42 && env.docs[0].path === mgr.outputFile(runId, "sca"));
  }

  // ── A11: single scoring consumes a previous run's static outputs ─────────
  {
    const dataDir = join(tmp, "dataA11");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    // Seed a previous run with two static outputs.
    const prevRunId = "sec-prev1";
    const prevDir = join(dataDir, "security-runs", prevRunId);
    mkdirSync(prevDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(prevDir, "run.json"),
      JSON.stringify({ runId: prevRunId, target, startedAt: Date.now() - 3600_000, phase: "delivered", disciplines: {} }),
    );
    writeFileSync(join(prevDir, "sast.md"), "sast findings\n");
    writeFileSync(join(prevDir, "sca.md"), "sca findings\n");
    const prev = mgr.previousRunInputs(target, "scoring");
    check("A11: previous run inputs resolved (2 static outputs)", !!prev && prev.inputs.length === 2);
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", discipline: "scoring", lang: "en", extraInputs: prev!.inputs });
    const runId = res.ok ? res.run.runId : "";
    check("A11: single scoring brief lists the previous static outputs", env.spawned[0].spec.task.includes("sast.md") && env.spawned[0].spec.task.includes("sca.md"));
    await finish(mgr, env, runId, "scoring");
    const run = mgr.load(runId)!;
    check("A11: single scoring delivers its output", run.phase === "delivered" && env.docs.length === 1 && env.docs[0].uid === 42);
  }

  // ── A9: retention ────────────────────────────────────────────────────────
  {
    const dataDir = join(tmp, "dataA9");
    const reports = join(dataDir, "security-reports");
    const runs = join(dataDir, "security-runs");
    mkdirSync(reports, { recursive: true });
    const oldRep = join(reports, "sec-old-victim.md");
    const newRep = join(reports, "sec-new-victim.md");
    writeFileSync(oldRep, "old");
    writeFileSync(newRep, "new");
    const oldRun = join(runs, "sec-oldrun");
    const newRun = join(runs, "sec-newrun");
    mkdirSync(oldRun, { recursive: true, mode: 0o700 });
    mkdirSync(newRun, { recursive: true, mode: 0o700 });
    writeFileSync(join(oldRun, "run.json"), "{}");
    writeFileSync(join(newRun, "run.json"), "{}");
    const past = new Date(Date.now() - 40 * 24 * 3600 * 1000);
    for (const p of [oldRep, oldRun]) utimesSync(p, past, past);
    const res = purgeSecurityData(dataDir);
    check("A9: 40-day-old report purged", !existsSync(oldRep) && res.reports === 1);
    check("A9: 40-day-old run purged", !existsSync(oldRun) && res.runs === 1);
    check("A9: recent artifacts kept", existsSync(newRep) && existsSync(newRun));
  }

  // ── A10: recovery ────────────────────────────────────────────────────────
  {
    const dataDir = join(tmp, "dataA10");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    // Run A: mid-run, worker gone (busy false) → aborted.
    const dirA = join(dataDir, "security-runs", "sec-lost");
    mkdirSync(dirA, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(dirA, "run.json"),
      JSON.stringify({
        runId: "sec-lost", target, targetSlug: "victimbff", ownerUid: 42, conv: "42", mode: "full",
        phase: "static", maxMinutes: 60, startedAt: Date.now(), updatedAt: Date.now(),
        budget: 7, dispatches: 2, lang: "en",
        disciplines: {
          recon: { status: "done", worker: "recon-aaaa", workerConv: "bg_recon-aaaa", startedAt: 1, finishedAt: 2 },
          sast: { status: "running", worker: "sast-aaaa", workerConv: "bg_sast-aaaa", startedAt: 1 },
          sca: { status: "pending" },
          "secrets-config": { status: "pending" },
          "authn-authz": { status: "pending" },
          scoring: { status: "pending" },
          report: { status: "pending" },
        },
      }),
    );
    // Run B: delivered but never finalized (crash between copy and flag).
    const dirB = join(dataDir, "security-runs", "sec-undelivered");
    mkdirSync(dirB, { recursive: true, mode: 0o700 });
    writeFileSync(join(dirB, "report.md"), "the report\n");
    writeFileSync(
      join(dirB, "run.json"),
      JSON.stringify({
        runId: "sec-undelivered", target, targetSlug: "victimbff", ownerUid: 42, conv: "42", mode: "full",
        phase: "delivered", maxMinutes: 60, startedAt: Date.now(), updatedAt: Date.now(),
        budget: 7, dispatches: 7, lang: "en", finalized: false,
        disciplines: Object.fromEntries(ALL_DISCIPLINES.map((d) => [d, { status: "done" }])),
      }),
    );
    await mgr.recover();
    const runA = mgr.load("sec-lost")!;
    check("A10: lost-worker run aborted", runA.phase === "failed" && (runA.error ?? "").includes("worker lost"));
    check("A10: its queued disciplines marked failed", runA.disciplines["sca"].status === "failed");
    const runB = mgr.load("sec-undelivered")!;
    check("A10: undelivered report re-delivered", runB.finalized === true && env.docs.length === 1 && env.docs[0].uid === 42);
    check("A10: re-delivery went to data/security-reports", env.docs[0].path.startsWith(join(dataDir, "security-reports")));
  }

  // ── A11b: lost-update race — the last two statics finish concurrently ────
  {
    const dataDir = join(tmp, "dataA11b");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", lang: "en" });
    const runId = res.ok ? res.run.runId : "";
    await finish(mgr, env, runId, "recon");
    await finish(mgr, env, runId, "secrets-config");
    await finish(mgr, env, runId, "authn-authz");
    // The last two statics reach a terminal status in the same tick — the
    // production race: without per-run serialization both load the same
    // snapshot, and each save clobbers the other's "done" mark.
    const fire = (disc: string) => {
      const sp = env.spawned.find((s) => s.name.startsWith(disc + "-"));
      const w = sp ? env.workers.get(sp.conv) : undefined;
      writeFileSync(mgr.outputFile(runId, disc as Discipline), `output of ${disc}\n`);
      if (w) w.status = "done";
      return mgr.onWorkerFinished(runId, disc as Discipline, "done");
    };
    const a = fire("sast");
    const b = fire("sca");
    await Promise.all([a, b]);
    let run = mgr.load(runId)!;
    check(
      "A11b: both concurrent statics settled on disk",
      run.disciplines["sast"].status === "done" && run.disciplines["sca"].status === "done",
      JSON.stringify(run.disciplines),
    );
    check("A11b: run advanced to scoring (not stuck in static)", run.phase === "scoring" && env.spawned.length === 6, `phase=${run.phase} spawned=${env.spawned.length}`);
    await finish(mgr, env, runId, "scoring");
    await finish(mgr, env, runId, "report");
    run = mgr.load(runId)!;
    check("A11b: run delivers", run.phase === "delivered" && run.finalized === true, `phase=${run.phase}`);
    check("A11b: no run-failure line posted", !env.sent.some((s) => s.html.includes("⛔")));
  }

  // ── B: orchestrator integration ──────────────────────────────────────────
  {
    const base = join(tmp, "partB");
    const root = join(base, "work");
    mkdirSync(root, { recursive: true });
    const repo = join(base, "repo");
    makeRepo(repo);
    const sent: { conv: string; text: string }[] = [];
    const closeTopics: string[] = [];
    let topicCreations = 0;
    let sessions = 0;
    const prompts: { sid: string; text: string }[] = [];
    const tg: any = {
      botUsername: async () => "mock_bot",
      createForumTopic: async () => (topicCreations++, 100 + topicCreations),
      editForumTopic: async () => undefined,
      closeForumTopic: async (conv: string) => (closeTopics.push(conv), undefined),
      openForumTopic: async () => {},
      deleteForumTopic: async () => {},
      answerCallbackQuery: async () => {},
      deleteMessage: async () => {},
      editMessageText: async () => {},
      sendChatAction: async () => undefined,
      sendMessageId: async (conv: string, text: string) => (sent.push({ conv, text }), 9000),
    };
    const oc: any = {
      createSession: async () => `ses_${++sessions}`,
      setInstruction: async () => {},
      removeInstruction: async () => {},
      prompt: async (sid: string, text: string) => (prompts.push({ sid, text }), "msg_x"),
      interrupt: async () => {},
      removeSession: async () => {},
      latestReply: async () => undefined,
      sessionState: async () => ({ busy: false }),
    };
    const st = new StateManager(join(base, "state.json"));
    const cfg = {
      opencodeDirectory: root,
      browseRoots: [root, repo],
      managerDir: join(base, "mgr"),
      maxWorkers: 4,
      worktreeMode: "off",
      bridgePort: 0,
      autoClose: true,
    } as unknown as Config;
    const hookFired: { conv: string; status: string }[] = [];
    const host: Host = {
      tg,
      oc,
      st,
      cfg,
      busyNotes: new BusyNoteStore(),
      queue: new QueueStore(),
      sendHtml: async (conv, html) => sent.push({ conv, text: html }),
      applyModelAndVariant: async () => {},
      startTyping: () => {},
      startWorking: () => {},
      stopWorking: () => {},
      onSecurityWorkerFinished: (conv, status) => hookFired.push({ conv, status: status as string }),
    };
    const orch = new Orchestrator(host);

    const r = await orch.spawn("42", {
      name: "sast-1a2b",
      directory: repo,
      task: "security run phase: sast.",
      writes: false,
      spawnedBy: "user",
      background: true,
      securityRun: { runId: "sec-b1", discipline: "sast", conv: "42", uid: 42 },
    });
    const w = st.peek(r.conv)?.worker;
    check("B1: worker.securityRun persisted on spawn", !!w?.securityRun && w.securityRun.runId === "sec-b1" && w.securityRun.discipline === "sast" && w.securityRun.uid === 42);
    check("B1: background worker has no topic name claim", w?.name === "sast-1a2b");

    (orch as any).setStatus(r.conv, "done");
    check("B2: terminal status fires onSecurityWorkerFinished", hookFired.length === 1 && hookFired[0].conv === r.conv && hookFired[0].status === "done");

    const before = closeTopics.length;
    await orch.stopSecurityWorker(r.conv);
    const w2 = st.peek(r.conv)?.worker;
    check("B3: stopSecurityWorker marks stopped", w2?.status === "stopped");
    check("B3: no topic closed (background worker)", closeTopics.length === before);
  }

  // ── C: command layer (real Bot, fake manager) ────────────────────────────
  {
    _clearPendingSecsForTest();
    const base = join(tmp, "partC");
    const { bot, sent, markupRemoved, answers } = makeBot(base, checkout, [repos]);
    const fakeMgr = {
      started: [] as { target: string; discipline?: Discipline }[],
      startRun: async (p: { target: string; discipline?: Discipline }) => {
        fakeMgr.started.push({ target: p.target, discipline: p.discipline });
        return { ok: true as const, run: { runId: "sec-fake", phase: "recon" } };
      },
      previousRunInputs: () => null,
    };
    (bot as any).security = fakeMgr;
    bot.userPrefs.setLang(42, "en");

    await securityCmd(bot, "42", "frobnicate /x", 42);
    check("C1: unknown discipline → error line", sent.length === 1 && sent[0].text.includes("Unknown discipline") && sent[0].text.includes("frobnicate"));

    sent.length = 0;
    await securityCmd(bot, "42", "", 999);
    check("C2: non-owner → owner-only gate", sent.length === 1 && sent[0].text.includes("Chỉ owner"));

    sent.length = 0;
    await securityCmd(bot, "42", target, 42);
    check("C3: valid target → confirm card, no run started", sent.length === 1 && secToken(sent[0].kb) !== "" && fakeMgr.started.length === 0);
    const token = secToken(sent[0].kb);
    check("C3: card shows target read-only", sent[0].text.includes(target) && sent[0].text.includes("read-only"));

    // C4: wrong uid
    await handleSecurityConfirm(bot, { id: "c1", from: { id: 999 } } as any, "42", (t) => answers.push({ id: "c1", text: t }), token, 111);
    check("C4: wrong uid → rejected, no run", fakeMgr.started.length === 0 && answers.some((a) => a.text === "Not your confirmation." || a.text === "Không có quyền."));
    check("C4: token kept pending after wrong uid", sent.length === 1);

    // C5: right uid starts the run; token single-use
    sent.length = 0;
    await securityCmd(bot, "42", target, 42);
    const tok2 = secToken(sent[0].kb);
    await handleSecurityConfirm(bot, { id: "c2", from: { id: 42 } } as any, "42", () => {}, tok2, 222);
    check("C5: owner uid → run started with target", fakeMgr.started.length === 1 && fakeMgr.started[0].target === target && fakeMgr.started[0].discipline === undefined);
    check("C5: card markup removed", markupRemoved.includes(222));
    sent.length = 0;
    const answers2 = answers.length;
    await handleSecurityConfirm(bot, { id: "c3", from: { id: 42 } } as any, "42", (t) => answers.push({ id: "c3", text: t }), tok2, 222);
    check("C5: 2nd tap → expired, no 2nd run", fakeMgr.started.length === 1 && answers.slice(answers2).some((a) => a.text === "Expired"));

    // C6: single scoring without previous run
    sent.length = 0;
    answers.length = 0;
    _clearPendingSecsForTest();
    await securityCmd(bot, "42", `scoring ${target}`, 42);
    const tok3 = secToken(sent[0].kb);
    await handleSecurityConfirm(bot, { id: "c4", from: { id: 42 } } as any, "42", () => {}, tok3, 333);
    check("C6: scoring without inputs → run-full-first hint", fakeMgr.started.length === 1 && sent.some((s) => s.text.includes("Run a full run first")));

    // C7: cancel
    _clearPendingSecsForTest();
    sent.length = 0;
    answers.length = 0;
    await securityCmd(bot, "42", target, 42);
    await handleSecurityCancel(bot, { id: "c5", from: { id: 42 } } as any, "42", (t) => answers.push({ id: "c5", text: t }), 444);
    check("C7: cancel → markup removed + toast, no run", markupRemoved.includes(444) && answers.some((a) => a.text === "Cancelled.") && fakeMgr.started.length === 1);
  }

  // ── D: DAST (T8) ─────────────────────────────────────────────────────────
  /** A validated, owner-UNconfirmed DAST config (as checkDastTarget builds it). */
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

  // ── D1: parseSecurityArgs --dast/--roe ───────────────────────────────────
  {
    const p1 = parseSecurityArgs("/repo --dast https://api.example.com --roe read only, 2 rps");
    check("D1: full run + dast flags (free-text RoE)", p1.ok === true && !p1.discipline && p1.targetArg === "/repo" && p1.dastUrl === "https://api.example.com" && p1.dastRoe === "read only, 2 rps");
    const p2 = parseSecurityArgs("sast /repo --dast https://a.b --roe allow OPTIONS");
    check("D1: single disc + dast flags", p2.ok === true && p2.discipline === "sast" && p2.dastUrl === "https://a.b" && p2.dastRoe === "allow OPTIONS");
    const p3 = parseSecurityArgs("/repo --dast https://a.b");
    check("D1: --dast without --roe → error", p3.ok === false && p3.reason === "dast: missing URL or RoE");
    const p4 = parseSecurityArgs("/repo --roe only text");
    check("D1: --roe without --dast → error", p4.ok === false && p4.reason === "dast: missing URL or RoE");
    const p5 = parseSecurityArgs("/repo --dast --roe x");
    check("D1: --dast with missing URL → error", p5.ok === false);
    const p6 = parseSecurityArgs("/repo --dast https://a.b --roe");
    check("D1: --roe with empty text → error", p6.ok === false);
    const p7 = parseSecurityArgs("dast /repo");
    check("D1: single dast without flags → error", p7.ok === false);
    const p8 = parseSecurityArgs("dast /repo --dast https://a.b --roe x");
    check("D1: single dast with flags → ok", p8.ok === true && p8.discipline === "dast" && p8.dastUrl === "https://a.b");
    const p9 = parseSecurityArgs("/repo --dast https://a.b --roe text with --dast inside");
    check("D1: --roe consumes the rest of the line", p9.ok === true && p9.dastRoe === "text with --dast inside");
  }

  // ── D2: checkDastTarget (host gate + RoE checks) ─────────────────────────
  {
    const { bot } = makeBot(join(tmp, "botD2"), checkout, [repos]);
    _setDastResolverForTest(async () => ["93.184.216.34"]);
    const t1 = await checkDastTarget(bot, "https://api.example.com/", "read only", "en");
    check("D2: public host ok", t1.ok === true);
    if (t1.ok) {
      check("D2: config fields (allowlist/methods/rps/unconfirmed/resolved)", t1.dast.targetUrl.startsWith("https://api.example.com") && t1.dast.allowlist.join(",") === "api.example.com" && t1.dast.methods.join(",") === "GET,HEAD" && t1.dast.rps === 5 && t1.dast.roeConfirmed === false && t1.dast.resolved[0].addresses[0].address === "93.184.216.34");
    }
    const t2 = await checkDastTarget(bot, "http://localhost:3000/", "read only", "en");
    check("D2: loopback URL ok via target-name opt-in", t2.ok === true && (t2 as { dast: DastRunConfig }).dast.loopbackOptIn === true);
    _setDastResolverForTest(async () => ["10.1.2.3"]);
    const t3 = await checkDastTarget(bot, "http://internal.corp/", "read only", "en");
    check("D2: private without opt-in refused", t3.ok === false);
    const t4 = await checkDastTarget(bot, "http://internal.corp/", "test 10.1.2.3 read only", "en");
    check("D2: private with RoE opt-in ok", t4.ok === true && (t4 as { dast: DastRunConfig }).dast.privateOptIn === true);
    _setDastResolverForTest(async () => ["169.254.169.254"]);
    const t5 = await checkDastTarget(bot, "http://meta.internal/", "allow 169.254.169.254", "en");
    check("D2: metadata hard-deny beats opt-in", t5.ok === false);
    _setDastResolverForTest(async () => ["93.184.216.34"]);
    const t6 = await checkDastTarget(bot, "https://api.example.com/", "allow POST", "en");
    check("D2: write method in RoE refused", t6.ok === false);
    const t7 = await checkDastTarget(bot, "https://api.example.com/", "max 10 rps", "en");
    check("D2: RoE rps above the S3 ceiling refused", t7.ok === false);
    const t8 = await checkDastTarget(bot, "https://api.example.com/", "max 2 rps", "en");
    check("D2: RoE rps tightening ok (rps=2)", t8.ok === true && (t8 as { dast: DastRunConfig }).dast.rps === 2);
    _setDastResolverForTest(async () => {
      throw new Error("NXDOMAIN");
    });
    const t9 = await checkDastTarget(bot, "https://gone.example.com/", "read only", "en");
    check("D2: unresolvable host refused", t9.ok === false);
    const t10 = await checkDastTarget(bot, "ftp://api.example.com/", "read only", "en");
    check("D2: non-http(s) protocol refused", t10.ok === false);
    const { bot: b2 } = makeBot(join(tmp, "botD2b"), checkout, [repos], [42], { deny: ["10.0.0.0/8"], hosts: ["api.example.com"] });
    _setDastResolverForTest(async () => ["10.1.2.3"]);
    const t11 = await checkDastTarget(b2, "http://internal.corp/", "test 10.1.2.3 read only", "en");
    check("D2: denylist beats RoE opt-in", t11.ok === false);
    _setDastResolverForTest(async () => ["93.184.216.34"]);
    const t12 = await checkDastTarget(b2, "http://other.example.com/", "read only", "en");
    check("D2: host outside the name allowlist refused", t12.ok === false);
    _setDastResolverForTest(null);
  }

  // ── D3: full run + dast (second-step confirm → worker → delivery) ────────
  {
    const dataDir = join(tmp, "dataD3");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", lang: "en", dast: mkDast() });
    check("D3: started in recon, budget 8", res.ok === true && res.run.phase === "recon" && res.run.budget === 8);
    const runId = res.ok ? res.run.runId : "";
    check("D3: no dast-skip line when dast is provided", !env.sent.some((x) => x.html.includes("dast skipped")));
    await finish(mgr, env, runId, "recon");
    let run = mgr.load(runId)!;
    check("D3: recon done → statics", run.phase === "static" && env.spawned.length === 5);
    for (const d of ["sast", "sca", "secrets-config", "authn-authz"]) await finish(mgr, env, runId, d);
    run = mgr.load(runId)!;
    check("D3: statics done → dast phase, worker NOT spawned yet", run.phase === "dast" && env.spawned.length === 5 && run.disciplines[DAST].status === "pending");
    check("D3: RoE confirm card posted (target + verbatim RoE)", env.cards.length === 1 && env.cards[0].html.includes("Awaiting RoE confirmation") && env.cards[0].html.includes("api.example.com") && env.cards[0].html.includes("read only"));
    const kb = JSON.stringify(env.cards[0].keyboard);
    check("D3: card has confirm + skip buttons", kb.includes(`secr:${runId}`) && kb.includes(`secdx:${runId}`));
    await mgr.confirmRoe(runId, 999); // wrong uid
    run = mgr.load(runId)!;
    check("D3: wrong-uid confirm is a no-op", !run.dast!.roeConfirmed && env.spawned.length === 5);
    await mgr.confirmRoe(runId, 42);
    run = mgr.load(runId)!;
    check("D3: owner confirm → dast spawned", run.disciplines[DAST].status === "running" && env.spawned.length === 6 && run.dast!.roeConfirmed === true && run.dast!.roeConfirmedBy === 42);
    const brief = env.spawned[5].spec.task;
    check("D3: dast brief carries target + verbatim RoE + scope gate", brief.includes("https://api.example.com") && brief.includes("read only") && brief.includes("SCOPE GATE"));
    check("D3: dast brief carries the S3 limits (no NaN)", brief.includes("≤5 requests/second") && brief.includes("10 s") && brief.includes("30 minutes") && brief.includes("last 10 responses") && !brief.includes("NaN"));
    check("D3: dast brief carries the probe list (recon + 4 statics)", ["recon.md", "sast.md", "sca.md", "secrets-config.md", "authn-authz.md"].every((f) => brief.includes(f)));
    check("D3: confirmed line posted", env.sent.some((x) => x.html.includes("RoE confirmed")));
    await finish(mgr, env, runId, DAST);
    run = mgr.load(runId)!;
    check("D3: dast done → scoring", run.phase === "scoring" && env.spawned.length === 7);
    check("D3: scoring brief lists the dast output", env.spawned[6].spec.task.includes("dast.md"));
    await finish(mgr, env, runId, "scoring");
    await finish(mgr, env, runId, "report");
    run = mgr.load(runId)!;
    check("D3: run delivers", run.phase === "delivered" && run.finalized === true && run.dispatches === 8);
    const meta = readFileSync(join(dataDir, "security-runs", runId, "run-metadata.md"), "utf8");
    check("D3: metadata records the DAST RoE + confirmation (no NaN)", meta.includes("## DAST rules of engagement") && meta.includes("api.example.com") && meta.includes("RoE confirmed:") && meta.includes("uid 42") && !meta.includes("NaN"));
  }

  // ── D4: dast skip ─────────────────────────────────────────────────────────
  {
    const dataDir = join(tmp, "dataD4");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", lang: "en", dast: mkDast() });
    const runId = res.ok ? res.run.runId : "";
    await finish(mgr, env, runId, "recon");
    for (const d of ["sast", "sca", "secrets-config", "authn-authz"]) await finish(mgr, env, runId, d);
    let run = mgr.load(runId)!;
    check("D4: in dast phase awaiting confirm", run.phase === "dast");
    await mgr.skipDast(runId, "owner skipped");
    run = mgr.load(runId)!;
    check("D4: skip → dast marked skipped, run continues to scoring", run.disciplines[DAST].status === "skipped" && run.phase === "scoring" && run.dast!.skippedReason === "owner skipped");
    check("D4: skip line posted", env.sent.some((x) => x.html.includes("dast skipped") && x.html.includes("owner skipped")));
    await finish(mgr, env, runId, "scoring");
    await finish(mgr, env, runId, "report");
    run = mgr.load(runId)!;
    check("D4: skipped run still delivers the static-based report", run.phase === "delivered");

    // Window-expiry reason (the timer's skipDast call, which only fires in
    // the dast phase) — same path, different reason.
    const { mgr: m2, env: e2 } = makeMgr({ dataDir: join(tmp, "dataD4b"), root: checkout });
    const r2 = await m2.startRun({ target, ownerUid: 42, conv: "42", lang: "en", dast: mkDast() });
    const id2 = r2.ok ? r2.run.runId : "";
    await m2.skipDast(id2, "RoE confirmation window expired"); // wrong phase — must be a no-op
    let run2 = m2.load(id2)!;
    check("D4b: skip outside the dast phase is a no-op", run2.dast!.skippedReason === undefined && run2.disciplines[DAST].status === "pending");
    await finish(m2, e2, id2, "recon");
    for (const d of ["sast", "sca", "secrets-config", "authn-authz"]) await finish(m2, e2, id2, d);
    await m2.skipDast(id2, "RoE confirmation window expired");
    run2 = m2.load(id2)!;
    check("D4b: window-expiry skip in the dast phase — run continues", run2.dast!.skippedReason === "RoE confirmation window expired" && run2.disciplines[DAST].status === "skipped" && run2.phase === "scoring");
    check("D4b: skip line names the expiry", e2.sent.some((x) => x.html.includes("dast skipped") && x.html.includes("window expired")));

    // Skip AFTER confirm is a no-op.
    const { mgr: m3, env: e3 } = makeMgr({ dataDir: join(tmp, "dataD4c"), root: checkout });
    const r3 = await m3.startRun({ target, ownerUid: 42, conv: "42", lang: "en", dast: mkDast() });
    const id3 = r3.ok ? r3.run.runId : "";
    await finish(m3, e3, id3, "recon");
    for (const d of ["sast", "sca", "secrets-config", "authn-authz"]) await finish(m3, e3, id3, d);
    await m3.confirmRoe(id3, 42);
    await m3.skipDast(id3, "owner skipped");
    run2 = m3.load(id3)!;
    check("D4c: skip after confirm is a no-op", run2.dast!.roeConfirmed === true && run2.dast!.skippedReason === undefined && run2.disciplines[DAST].status === "running");
  }

  // ── D5: dast failure tolerated ────────────────────────────────────────────
  {
    const dataDir = join(tmp, "dataD5");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", lang: "en", dast: mkDast() });
    const runId = res.ok ? res.run.runId : "";
    await finish(mgr, env, runId, "recon");
    for (const d of ["sast", "sca", "secrets-config", "authn-authz"]) await finish(mgr, env, runId, d);
    await mgr.confirmRoe(runId, 42);
    await finish(mgr, env, runId, DAST, "failed");
    let run = mgr.load(runId)!;
    check("D5: dast failure → run continues to scoring", run.phase === "scoring" && run.disciplines[DAST].status === "failed");
    await finish(mgr, env, runId, "scoring");
    await finish(mgr, env, runId, "report");
    run = mgr.load(runId)!;
    check("D5: failed dast still delivers", run.phase === "delivered");
  }

  // ── D6: single dast ───────────────────────────────────────────────────────
  {
    const dataDir = join(tmp, "dataD6");
    const { mgr, env } = makeMgr({ dataDir, root: checkout });
    const res = await mgr.startRun({ target, ownerUid: 42, conv: "42", discipline: "dast", lang: "en", dast: mkDast() });
    const runId = res.ok ? res.run.runId : "";
    check("D6: single dast starts AT the dast phase, card posted, nothing spawned", res.ok === true && res.run.phase === "dast" && env.cards.length === 1 && env.spawned.length === 0 && res.run.budget === 1);
    await mgr.confirmRoe(runId, 42);
    let run = mgr.load(runId)!;
    check("D6: confirm → dast spawned alone", run.disciplines[DAST].status === "running" && env.spawned.length === 1);
    await finish(mgr, env, runId, DAST);
    run = mgr.load(runId)!;
    check("D6: single dast delivers its output", run.phase === "delivered" && env.docs.length === 1 && env.docs[0].uid === 42);

    const { mgr: m2 } = makeMgr({ dataDir: join(tmp, "dataD6b"), root: checkout });
    const r2 = await m2.startRun({ target, ownerUid: 42, conv: "42", discipline: "dast", lang: "en", dast: mkDast() });
    const id2 = r2.ok ? r2.run.runId : "";
    await m2.skipDast(id2, "owner skipped");
    run = m2.load(id2)!;
    check("D6b: skipped single dast → run failed", run.phase === "failed" && (run.error ?? "").includes("dast skipped"));
  }

  // ── D8: RoE card command handlers (owner gate + routing) ──────────────────
  {
    const base = join(tmp, "botD8");
    const { bot, markupRemoved, answers } = makeBot(base, checkout, [repos]);
    const calls: { fn: string; runId: string; uid: number; reason?: string }[] = [];
    const fakeMgr = {
      load: (runId: string) => ({ runId, ownerUid: 42, phase: "dast", dast: { roeConfirmed: false, skippedReason: undefined } }),
      confirmRoe: async (runId: string, uid: number) => {
        calls.push({ fn: "confirm", runId, uid });
      },
      skipDast: async (runId: string, reason: string) => {
        calls.push({ fn: "skip", runId, uid: 0, reason });
      },
    };
    (bot as any).security = fakeMgr;
    bot.userPrefs.setLang(42, "en");
    await handleRoeConfirm(bot, { id: "d1", from: { id: 999 } } as any, "42", (t) => answers.push({ id: "d1", text: t }), "sec-d8", 777);
    check("D8: wrong uid confirm → rejected, not routed", calls.length === 0 && answers.some((a) => a.text === "Not your confirmation." || a.text === "Không có quyền."));
    answers.length = 0;
    await handleRoeConfirm(bot, { id: "d2", from: { id: 42 } } as any, "42", (t) => answers.push({ id: "d2", text: t }), "sec-d8", 888);
    check("D8: owner confirm → confirmRoe(uid) routed, card removed", calls.length === 1 && calls[0].fn === "confirm" && calls[0].uid === 42 && markupRemoved.includes(888));
    await handleRoeSkip(bot, { id: "d3", from: { id: 42 } } as any, "42", (t) => answers.push({ id: "d3", text: t }), "sec-d8", 999);
    check("D8: owner skip → skipDast routed", calls.length === 2 && calls[1].fn === "skip" && calls[1].reason === "owner skipped");
  }

  if (failures) {
    console.error(`\n${failures} FAILURE(S) in test-security-run`);
    process.exit(1);
  }
  console.log("\nALL PASSED — test-security-run");
}
main();
