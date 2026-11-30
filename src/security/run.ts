/**
 * T7 (security-team-agent) — the /security run state machine.
 *
 * Full mode phases:  recon → static (sast + sca + secrets-config +
 * authn-authz, in parallel) → [dast — only when a target URL + RoE were
 * provided; otherwise the phase is skipped with one progress line] → scoring
 * → report → delivered.
 * Single mode: just one discipline (scoring/report may consume the outputs of
 * a previous run on the same target — resolved up front by the command layer).
 *
 * DAST (T8): the run's RoE needs a SECOND confirmation (T0.2) — the owner
 * confirms the verbatim RoE + scope before the DAST worker spawns. An
 * unconfirmed RoE after the window (DAST_ROE_CONFIRM_TTL_MS) skips dast and
 * the run continues to scoring. confirmRoe/skipDast are called by the
 * command layer from the owner's callback.
 *
 * Workers are BACKGROUND (topic-less) read-only OpenCode sessions in the
 * TARGET directory, spawned through the Orchestrator — so the shared
 * busy-worker cap applies (spawn's assertCapacity) and disciplines that do
 * not fit the free slots are queued and run as slots free (S5). Each worker
 * writes its phase output to <runDir>/<discipline>.md; the run's progress is
 * persisted to <runDir>/run.json (dir mode 0700) so a restart can recover it.
 *
 * S5 budget mapping: a run is triggered by ONE owner message and may dispatch
 * at most `budget` workers in total (7 = 1+4+1+1 full / 1 single) — the same
 * "bounded dispatches per triggering message" guarantee the manager's 12-per-
 * message budget provides — under the shared busy-worker cap and the run's
 * wall-clock limit (OPENCODE_TG_SECURITY_RUN_MAX_MINUTES).
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, join } from "node:path";
import { esc } from "../format.js";
import { errorLine, okLine, raw } from "../ui/text.js";
import { tr } from "../i18n.js";
import { runGit } from "../worktree.js";
import { defineCallback } from "../callbacks.js";
import { chatOf, type ConvKey } from "../conv.js";
import type { Lang, WorkerStatus } from "../state.js";
import { ALL_DISCIPLINES, ALL_DISCIPLINES_WITH_DAST, ALL_DISCIPLINES_WITH_DAST_SPRINT, DAST, DAST_SPRINT, STATIC_DISCIPLINES, SKILL_SLUG, buildBrief, disciplineOutputFile, type Discipline } from "./briefs.js";
import { DAST_DEFAULTS, DAST_ROE_CONFIRM_TTL_MS, effectiveLimits, type DastLimits, type DastRunConfig } from "./dast.js";
import { type SprintAccount, type SprintRunConfig } from "./sprint.js";
import { purgeSecurityData, securityReportsDir, securityRunsDir } from "./retention.js";

/** A run's current phase — also the single-discipline phase of a single run. */
export type SecurityPhase = "recon" | "static" | "dast" | "dast-sprint" | "scoring" | "report" | "delivered" | "failed";

export interface DiscState {
  status: "pending" | "queued" | "running" | "done" | "failed" | "skipped";
  /** The worker's name, once spawned. */
  worker?: string;
  /** The worker's conv (for stop + recovery), once spawned. */
  workerConv?: string;
  /** When the discipline started waiting for a free worker slot (S5 queue). */
  queuedAt?: number;
  startedAt?: number;
  finishedAt?: number;
  /** Short error, when status is "failed". */
  error?: string;
}

export interface SecurityRun {
  runId: string;
  /** Absolute, validated target repo path. */
  target: string;
  /** Filesystem-safe slug of the target basename (report file name). */
  targetSlug: string;
  /** The owner's Telegram uid (private-chat delivery + confirm gate). */
  ownerUid: number;
  /** The originating chat conv — progress lines land here. */
  conv: ConvKey;
  mode: "full" | "single";
  /** The single discipline, when mode is "single". */
  discipline?: Discipline;
  phase: SecurityPhase;
  /** Wall-clock budget for the run (minutes). */
  maxMinutes: number;
  startedAt: number;
  updatedAt: number;
  /** The run's dispatch budget (7 full / 1 single) and how many used. */
  budget: number;
  dispatches: number;
  /** Per-discipline state, keyed by discipline name. */
  disciplines: Record<string, DiscState>;
  /** Final report path (data/security-reports/…), set when finalized. */
  reportPath?: string;
  /** Set after the delivery step completed (restart-safe finalization). */
  finalized?: boolean;
  /** The run's failure reason, when phase is "failed". */
  error?: string;
  /** The owner's language for progress lines (persisted for restarts). */
  lang: Lang;
  /**
   * Single scoring/report runs only: the previous run's input files
   * (absolute paths), resolved up front by the command layer.
   */
  extraInputs?: string[];
  /**
   * DAST (T8) only: the validated target + RoE + limits, present when a
   * target URL + RoE were provided. When absent, the full run's dast phase
   * is skipped with one progress line (zero behavioral change otherwise).
   */
  dast?: DastRunConfig;
  /**
   * DAST sprint (T3) only: the validated live target + RoE + test accounts +
   * sprint checklist + per-account budget, present when a dast-sprint phase
   * runs. Test-account CREDENTIALS live only in <run-dir>/accounts.json
   * (mode 0600) — never on run.json.
   */
  sprint?: SprintRunConfig;
}

/** Full run dispatches: recon + 4 static + scoring + report. */
export const MAX_FULL_DISPATCHES = 7;
/** Full run dispatches WITH a DAST target + RoE: +1. */
export const MAX_FULL_DISPATCHES_WITH_DAST = 8;
/** Full run with DAST + dast-sprint: recon + 4 statics + dast + dast-sprint + scoring + report. */
export const MAX_FULL_DISPATCHES_WITH_DAST_SPRINT = 9;
/** Standalone /sprint run: dast-sprint + scoring + report. */
export const MAX_SPRINT_DISPATCHES = 3;

// ── T8: the second-step RoE confirm card buttons ───────────────────────────
/** "secr:<runId>" — the owner confirms the RoE from the run's waiting card. */
export const secRoeCb = defineCallback<{ runId: string }>({
  prefix: "secr",
  encode: (a) => `secr:${a.runId}`,
  decode: (rest) => (rest ? { runId: rest } : null),
});
/** "secdx:<runId>" — the owner skips the DAST phase. */
export const secRoeCancelCb = defineCallback<{ runId: string }>({
  prefix: "secdx",
  encode: (a) => `secdx:${a.runId}`,
  decode: (rest) => (rest ? { runId: rest } : null),
});
/** Single run dispatches: the one discipline. */
export const MAX_SINGLE_DISPATCHES = 1;

/** `sec-<base36 ts>-<4 hex>` — filesystem-safe, unique per run. */
export function makeRunId(now: number = Date.now()): string {
  return `sec-${now.toString(36)}-${randomBytes(2).toString("hex")}`;
}

/** Filesystem-safe slug of the target's basename. */
export function targetSlug(target: string): string {
  const b = basename(target.replace(/\/+$/, "")) || "repo";
  const slug = b.replace(/[^a-zA-Z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "repo";
}

export interface SecuritySpawnSpec {
  name: string;
  directory: string;
  task: string;
  writes: false;
  spawnedBy: "user";
  background: true;
  securityRun: { runId: string; discipline: string; conv: ConvKey; uid: number };
}

/** The injectable seams — Bot wires the real ones; tests pass stubs. */
export interface SecurityRunDeps {
  /** The bot's data dir (dirname of stateFile) — runs live under data/security-runs. */
  dataDir: string;
  /** The bot checkout root — skills live at <root>/.opencode/skills/<slug>. */
  root: string;
  /** Shared busy-worker cap per chat (cfg.maxWorkers). */
  maxWorkers: number;
  /** Wall-clock budget per run (minutes, cfg.securityRunMaxMinutes). */
  maxMinutes: number;
  /** Busy (running/waiting) worker count in a chat — the queue gate. */
  busy: (chat: ConvKey) => number;
  /** Whether a worker conv's worker is busy (recovery). */
  workerBusy: (conv: ConvKey) => boolean;
  /** Spawn a background read-only run worker; returns its conv. */
  spawn: (chat: ConvKey, spec: SecuritySpawnSpec) => Promise<ConvKey>;
  /** Stop a run worker (timeout / abandonment / failure). */
  stop: (workerConv: ConvKey) => Promise<void>;
  /** Post a progress/status line (HTML) to the originating chat. */
  send: (conv: ConvKey, html: string) => Promise<void>;
  /** Post an HTML card with an inline keyboard (the DAST RoE confirm card). */
  sendCard: (conv: ConvKey, html: string, keyboard: object) => Promise<void>;
  /** Send a file to a private chat (the owner's uid). */
  sendDoc: (toUid: number, filePath: string, caption: string) => Promise<void>;
}

export interface StartRunParams {
  target: string;
  ownerUid: number;
  conv: ConvKey;
  /** Undefined = full run; otherwise the single discipline. */
  discipline?: Discipline;
  /** Previous-run input files for a single scoring/report run. */
  extraInputs?: string[];
  /** DAST (T8): validated target + RoE + limits (full runs; required for single dast). */
  dast?: DastRunConfig;
  /** DAST sprint (T3): validated sprint config (target URL, RoE, account refs, checklist, budget). */
  sprint?: SprintRunConfig;
  /** DAST sprint (T3): the full test accounts (with credentials) — written to <run-dir>/accounts.json, never persisted on run.json. */
  sprintCredentials?: SprintAccount[];
  lang: Lang;
}

export type StartRunResult = { ok: true; run: SecurityRun } | { ok: false; error: string };

/** The phase name a single discipline runs under. */
function phaseForDiscipline(d: Discipline): SecurityPhase {
  if (d === "recon") return "recon";
  if (d === "sast" || d === "sca" || d === "secrets-config" || d === "authn-authz") return "static";
  if (d === DAST) return "dast";
  if (d === DAST_SPRINT) return "dast-sprint";
  return d; // "scoring" | "report"
}

/** Human duration: "45s", "2m 14s", "1h 02m". */
function fmtMs(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

function phasesLabel(run: SecurityRun): string {
  if (run.mode === "single") return run.discipline ?? "";
  if (run.sprint) return "dast-sprint → scoring → report";
  return run.dast
    ? "recon → 4 static → dast → dast-sprint → scoring → report"
    : "recon → 4 static → scoring → report";
}

export class SecurityRunManager {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Per-run transition chain: one run's state changes never interleave. */
  private runChains = new Map<string, Promise<void>>();

  constructor(private d: SecurityRunDeps) {}

  runsDir(): string {
    return securityRunsDir(this.d.dataDir);
  }
  runDir(runId: string): string {
    return join(this.runsDir(), runId);
  }
  /** Absolute output file a discipline writes (inside the run dir). */
  outputFile(runId: string, disc: Discipline): string {
    return join(this.runDir(runId), disciplineOutputFile(disc));
  }

  load(runId: string): SecurityRun | null {
    try {
      return JSON.parse(readFileSync(join(this.runDir(runId), "run.json"), "utf8")) as SecurityRun;
    } catch {
      return null;
    }
  }

  /** Every readable run (for recovery and previous-run input lookups). */
  listRuns(): SecurityRun[] {
    const out: SecurityRun[] = [];
    let names: string[];
    try {
      names = readdirSync(this.runsDir());
    } catch {
      return out;
    }
    for (const n of names) {
      const r = this.load(n);
      if (r) out.push(r);
    }
    return out;
  }

  /**
   * The most recent run (by startedAt) for this exact target that has the
   * input files a single-mode scoring/report run needs: ≥1 static output for
   * scoring; recon + scoring outputs for the report. Returns the run plus the
   * absolute input paths.
   */
  previousRunInputs(target: string, discipline: Discipline): { run: SecurityRun; inputs: string[] } | null {
    const candidates = this.listRuns()
      .filter((r) => r.target === target)
      .sort((a, b) => b.startedAt - a.startedAt);
    for (const r of candidates) {
      if (discipline === "scoring") {
        const inputs = STATIC_DISCIPLINES.map((d) => this.outputFile(r.runId, d)).filter((p) => existsSync(p));
        if (inputs.length) return { run: r, inputs };
      } else if (discipline === "report") {
        const recon = this.outputFile(r.runId, "recon");
        const scoring = this.outputFile(r.runId, "scoring");
        if (existsSync(recon) && existsSync(scoring)) return { run: r, inputs: [recon, scoring] };
      }
    }
    return null;
  }

  /** Persist run state + refresh the run-metadata.md the report phase reads. */
  save(run: SecurityRun): void {
    run.updatedAt = Date.now();
    const dir = this.runDir(run.runId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, "run.json"), JSON.stringify(run, null, 2));
    const statuses = Object.entries(run.disciplines)
      .map(([k, v]) => `- ${k}: ${v.status}${v.error ? ` (${v.error})` : ""}`)
      .join("\n");
    const lines: string[] = [
      `# Security run metadata`,
      ``,
      `- run id: ${run.runId}`,
      `- date: ${new Date(run.startedAt).toISOString()}`,
      `- owner: uid ${run.ownerUid}`,
      `- target: ${run.target}`,
      `- mode: ${run.mode}${run.discipline ? ` (${run.discipline})` : ""}`,
      run.dast ? `- scope: static analysis + DAST (live, RoE-gated)` : `- scope: static analysis only — read-only, no DAST target provided`,
      `- wall clock budget: ${run.maxMinutes} min`,
      `- dispatch budget: ${run.budget}`,
      ``,
    ];
    if (run.dast) lines.push(...this.dastMetaLines(run), ``);
    if (run.sprint) lines.push(...this.sprintMetaLines(run), ``);
    lines.push(`## Discipline status`, statuses, ``, ``, "## Discipline output files");
    for (const [k] of Object.entries(run.disciplines)) {
      lines.push(`- ${k}: ${this.outputFile(run.runId, k as Discipline)}`);
    }
    lines.push(``);
    writeFileSync(join(dir, "run-metadata.md"), lines.join("\n"));
  }

  /** The run-metadata dast-sprint block (T3): a summary — accounts by id/label, never credentials. */
  private sprintMetaLines(run: SecurityRun): string[] {
    const sp = run.sprint!;
    const limits = effectiveLimits(sp.rps);
    const accounts = sp.accounts.map((a) => `${a.id} (${a.label})`).join(", ") || "(none)";
    return [
      `## DAST sprint (T3)`,
      `- target: ${sp.targetUrl}`,
      `- allowlist: ${sp.allowlist.join(", ") || "(none)"}`,
      `- methods: ${sp.methods.join(", ")}`,
      `- limits: ≤${limits.rps} rps · ${limits.requestTimeoutSec} s/request · ${limits.runCapMin} min cap · auto-stop on ${limits.burstWindow} consecutive 5xx`,
      `- test accounts: ${accounts}`,
      `- per-account budget: ${sp.budgetPerAccount}`,
      `- checklist: ${sp.checklist.length} item(s)`,
      `- write whitelist: ${sp.writeWhitelist.join(", ") || "(none)"}`,
      `- refused writes (destructive): ${sp.refusedWrites.join(", ") || "(none)"}`,
    ];
  }

  /** The run-metadata DAST block (T0.3): a summary, never the verbatim RoE. */
  private dastMetaLines(run: SecurityRun): string[] {
    const d = run.dast!;
    const limits = effectiveLimits(d.rps);
    const confirmed = d.roeConfirmed
      ? `${new Date(d.roeConfirmedAt ?? run.startedAt).toISOString()} by uid ${d.roeConfirmedBy ?? run.ownerUid}`
      : d.skippedReason
        ? `not confirmed — ${d.skippedReason}`
        : "pending";
    return [
      `## DAST rules of engagement (T0.2)`,
      `- target: ${d.targetUrl}`,
      `- allowlist: ${d.allowlist.join(", ") || "(none)"}`,
      `- methods: ${d.methods.join(", ")}`,
      `- limits: ≤${limits.rps} rps · ${limits.requestTimeoutSec} s/request · ${limits.runCapMin} min cap · auto-stop on ${limits.burstWindow} consecutive 5xx`,
      `- resolved at confirmation: ${d.resolved.map((r) => `${r.host} → ${r.addresses.map((a) => `${a.address} (${a.kind})`).join(", ")}`).join("; ") || "(none)"}`,
      `- opt-ins: loopback=${d.loopbackOptIn ? "yes" : "no"} · private=${d.privateOptIn ? "yes" : "no"}`,
      `- RoE confirmed: ${confirmed}`,
    ];
  }

  // ── wall clock ────────────────────────────────────────────────────────────
  /** Arm (or re-arm) the run's wall-clock timer. Unref'd — never holds the process open. */
  armTimer(run: SecurityRun): void {
    const existing = this.timers.get(run.runId);
    if (existing) clearTimeout(existing);
    // The budget is counted from startedAt (persisted), not from arm time —
    // a re-arm after a restart must not silently extend the real budget.
    const remaining = Math.max(1000, Math.max(1, run.maxMinutes) * 60_000 - (Date.now() - run.startedAt));
    const t = setTimeout(() => {
      this.timers.delete(run.runId);
      const r = this.load(run.runId);
      if (!r || r.phase === "delivered" || r.phase === "failed") return;
      void this.abort(r, `wall-clock budget exceeded (${r.maxMinutes} min)`).catch(() => {});
    }, remaining);
    t.unref?.();
    this.timers.set(run.runId, t);
  }

  // ── start ─────────────────────────────────────────────────────────────────
  async startRun(p: StartRunParams): Promise<StartRunResult> {
    const hasSprint = !!p.sprint;
    const hasDast = !!p.dast;
    const single = !hasSprint && !!p.discipline;
    // A sprint-only run (/sprint, or a sprint with no dast phase) has just its
    // own tail; a full run gains dast-sprint only when a sprint config is set.
    const sprintOnly = hasSprint && !hasDast;
    const which: Discipline[] =
      sprintOnly
        ? [DAST_SPRINT, "scoring", "report"]
        : single
          ? [p.discipline!]
          : hasDast
            ? (hasSprint ? ALL_DISCIPLINES_WITH_DAST_SPRINT : ALL_DISCIPLINES_WITH_DAST)
            : ALL_DISCIPLINES;
    const run: SecurityRun = {
      runId: makeRunId(),
      target: p.target,
      targetSlug: targetSlug(p.target),
      ownerUid: p.ownerUid,
      conv: p.conv,
      mode: single ? "single" : "full",
      discipline: p.discipline,
      // sprint: dast-sprint first; single: the one discipline's phase; full: recon.
      phase: sprintOnly ? "dast-sprint" : single ? phaseForDiscipline(p.discipline!) : "recon",
      maxMinutes: this.d.maxMinutes,
      startedAt: Date.now(),
      updatedAt: 0,
      // One dispatch per discipline in the run — the list IS the budget.
      budget: which.length,
      dispatches: 0,
      disciplines: {},
      lang: p.lang,
      extraInputs: p.extraInputs,
      dast: p.dast,
      sprint: p.sprint,
    };
    for (const w of which) run.disciplines[w] = { status: "pending" };
    try {
      this.save(run);
      // DAST sprint (T3): the test accounts (credentials) live ONLY in the run
      // dir at 0600 — written now, while they are in hand; never on run.json.
      if (p.sprintCredentials?.length) {
        const accountsFile = join(this.runDir(run.runId), "accounts.json");
        writeFileSync(accountsFile, JSON.stringify(p.sprintCredentials, null, 2), { mode: 0o600 });
      }
    } catch (e) {
      return { ok: false, error: `could not initialize the run: ${(e as Error).message}` };
    }
    this.armTimer(run);
    await this.d.send(run.conv, this.startLine(run)).catch(() => {});
    // No DAST target + RoE: skip the phase cleanly with one progress line —
    // the rest of the run is byte-identical to a T7 static-only run.
    if (!sprintOnly && !single && !hasDast) await this.d.send(run.conv, this.dastSkipLine(run, "no target URL + RoE provided")).catch(() => {});
    // Single dast starts AT the dast phase: post the RoE confirm card now.
    await this.enterDastWait(run);
    await this.pump(run);
    return { ok: true, run };
  }

  // ── dispatch ──────────────────────────────────────────────────────────────
  /** The disciplines that should be running right now (pending or queued). */
  private desiredPending(run: SecurityRun): Discipline[] {
    const eligible = (d: Discipline): boolean => {
      const st = run.disciplines[d]?.status;
      return st === "pending" || st === "queued";
    };
    if (run.phase === "delivered" || run.phase === "failed") return [];
    if (run.mode === "single" && run.discipline) {
      // Single dast obeys the same RoE gate as the full run.
      if (run.discipline === DAST && (!run.dast || run.dast.skippedReason || !run.dast.roeConfirmed)) return [];
      return eligible(run.discipline) ? [run.discipline] : [];
    }
    if (run.phase === "recon" && eligible("recon")) return ["recon"];
    if (run.phase === "static") return STATIC_DISCIPLINES.filter(eligible);
    if (run.phase === "dast") {
      // The DAST worker only spawns after the owner confirms the RoE (T0.2).
      if (!run.dast) return []; // already skipped
      if (run.dast.skippedReason) return [];
      if (!run.dast.roeConfirmed) return [];
      return eligible(DAST) ? [DAST] : [];
    }
    if (run.phase === "dast-sprint") {
      // Always dispatch — spawnDiscipline skips the phase (one progress line,
      // not a failure) when there is no sprint config, else spawns the worker.
      return eligible(DAST_SPRINT) ? [DAST_SPRINT] : [];
    }
    if (run.phase === "scoring" && eligible("scoring")) return ["scoring"];
    if (run.phase === "report" && eligible("report")) return ["report"];
    return [];
  }

  /**
   * Spawn whatever should be running now. Disciplines that do not fit the
   * shared busy-worker cap are marked "queued" — pump() is re-entered on
   * every worker finish, so they run as soon as a slot frees (S5).
   */
  private async pump(run: SecurityRun): Promise<void> {
    for (const disc of this.desiredPending(run)) {
      if (run.dispatches >= run.budget) {
        // The run's dispatch budget is the /security analogue of the manager's
        // 12-per-message dispatch budget: exceeding it is a state-machine bug.
        // In-chain (settle / pumpChat): the locked form, not the chained wrapper.
        await this.abortLocked(run, "dispatch budget exceeded (internal error)").catch(() => {});
        return;
      }
      if (this.d.busy(run.conv) >= this.d.maxWorkers) {
        if (run.disciplines[disc].status !== "queued") {
          run.disciplines[disc].status = "queued";
          run.disciplines[disc].queuedAt = Date.now();
          this.save(run);
          await this.d.send(run.conv, this.queuedLine(run, disc)).catch(() => {});
        }
        continue;
      }
      await this.spawnDiscipline(run, disc);
    }
    this.save(run);
  }

  /** Absolute input files a phase consumes (scoring: the static outputs that exist). */
  private inputFilesFor(run: SecurityRun, disc: Discipline): string[] | undefined {
    // Single scoring/report runs consume a PREVIOUS run's outputs (resolved by
    // the command layer); full runs consume their own phase outputs.
    const extra = run.extraInputs ?? [];
    if (disc === DAST) {
      // The probe list: recon's threat model + every static output that
      // exists (full runs); extraInputs lets a single dast run take them
      // from a previous run.
      const probeDiscs: Discipline[] = ["recon", ...STATIC_DISCIPLINES];
      const inputs = [
        ...probeDiscs.map((d) => this.outputFile(run.runId, d)).filter((p) => existsSync(p)),
        ...extra,
      ];
      return inputs.length ? inputs : undefined;
    }
    if (disc === "scoring") {
      const dastFile = this.outputFile(run.runId, DAST);
      const sprintFile = this.outputFile(run.runId, DAST_SPRINT);
      const inputs = [
        ...STATIC_DISCIPLINES.map((d) => this.outputFile(run.runId, d)).filter((p) => existsSync(p)),
        ...(run.dast && existsSync(dastFile) ? [dastFile] : []),
        ...(run.sprint && existsSync(sprintFile) ? [sprintFile] : []),
        ...extra,
      ];
      return inputs.length ? inputs : undefined;
    }
    if (disc === "report") {
      const recon = this.outputFile(run.runId, "recon");
      const scoring = this.outputFile(run.runId, "scoring");
      const meta = join(this.runDir(run.runId), "run-metadata.md");
      const files = [...[recon, scoring, meta].filter((p) => existsSync(p)), ...extra];
      return files.length ? files : undefined;
    }
    return undefined;
  }

  private async spawnDiscipline(run: SecurityRun, disc: Discipline): Promise<void> {
    // dast-sprint (T3): no sprint config, or one without accounts + checklist
    // → skip the phase with one progress line (NOT a failure); the run
    // continues to scoring.
    if (disc === DAST_SPRINT && (!run.sprint || run.sprint.accounts.length === 0 || run.sprint.checklist.length === 0)) {
      const st = run.disciplines[disc];
      if (st && (st.status === "pending" || st.status === "queued")) {
        st.status = "skipped";
        st.finishedAt = Date.now();
        st.error = "no test accounts / sprint checklist provided";
      }
      await this.d.send(run.conv, this.sprintSkipLine(run)).catch(() => {});
      await this.settle(run);
      return;
    }
    const state = run.disciplines[disc];
    const name = `${disc}-${run.runId.slice(-4)}`;
    const brief = buildBrief({
      discipline: disc,
      target: run.target,
      runDir: this.runDir(run.runId),
      skillDir: join(this.d.root, ".opencode", "skills", SKILL_SLUG[disc]),
      inputs: this.inputFilesFor(run, disc),
      ...(disc === DAST && run.dast
        ? { dast: { ...run.dast, limits: effectiveLimits(run.dast.rps) } }
        : {}),
      ...(disc === DAST_SPRINT && run.sprint
        ? { sprint: { ...run.sprint, limits: effectiveLimits(run.sprint.rps) } }
        : {}),
    });
    try {
      const conv = await this.d.spawn(run.conv, {
        name,
        directory: run.target,
        task: brief,
        writes: false,
        spawnedBy: "user",
        background: true,
        securityRun: { runId: run.runId, discipline: disc, conv: run.conv, uid: run.ownerUid },
      });
      state.status = "running";
      state.worker = name;
      state.workerConv = conv;
      state.startedAt = Date.now();
      // Keep queuedAt — the done line reports startedAt - queuedAt (the time
      // this discipline waited for a free worker slot, S5).
      run.dispatches++;
      this.save(run);
    } catch (e) {
      state.status = "failed";
      state.error = `spawn: ${(e as Error).message}`;
      state.finishedAt = Date.now();
      this.save(run);
      await this.d.send(run.conv, this.discFailedLine(run, disc, state.error)).catch(() => {});
      await this.settle(run).catch(() => {});
    }
  }

  // ── completion / progression ─────────────────────────────────────────────
  /**
   * Re-pump every non-terminal run in this chat. Called by the orchestrator
   * when ANY worker settles (not just security workers) — the run's queue
   * competes for the same per-chat slots, so a normal worker finishing must
   * also free a queued discipline. Idempotent: a run with nothing eligible
   * just re-saves (no messages).
   */
  async pumpChat(conv: ConvKey): Promise<void> {
    const chat = chatOf(conv);
    for (const r of this.listRuns()) {
      if (chatOf(r.conv) !== chat) continue;
      if (r.phase === "delivered" || r.phase === "failed") continue;
      // Same per-run chain as onWorkerFinished: pump()'s load/mutate/save
      // must not interleave with the run's worker-finish transitions.
      const prev = this.runChains.get(r.runId) ?? Promise.resolve();
      const next = prev.then(async () => {
        const cur = this.load(r.runId);
        if (!cur || cur.phase === "delivered" || cur.phase === "failed") return;
        await this.pump(cur);
      });
      this.runChains.set(r.runId, next.catch(() => {}));
      await next.catch(() => {});
    }
  }

  /**
   * A run worker reached a terminal status (the bot fires this from setStatus
   * when the run worker settles). Enqueued on the run's chain so two
   * disciplines finishing close together cannot interleave their
   * load/mutate/save — a lost update would strand the run in its phase until
   * the wall-clock timer aborts it. The locked body advances the phase,
   * persists, posts progress, and dispatches the next wave — or finalizes /
   * fails the run.
   */
  async onWorkerFinished(runId: string, disc: Discipline, status: WorkerStatus): Promise<void> {
    const prev = this.runChains.get(runId) ?? Promise.resolve();
    const next = prev.then(() => this.onWorkerFinishedLocked(runId, disc, status));
    this.runChains.set(runId, next.catch(() => {}));
    return next;
  }

  private async onWorkerFinishedLocked(runId: string, disc: Discipline, status: WorkerStatus): Promise<void> {
    const run = this.load(runId);
    if (!run || run.phase === "delivered" || run.phase === "failed") return;
    const now = Date.now();
    // Wall-clock re-check — covers a timer lost across a restart.
    if (now - run.startedAt > run.maxMinutes * 60_000) {
      await this.abortLocked(run, `wall-clock budget exceeded (${run.maxMinutes} min)`);
      return;
    }
    const st = run.disciplines[disc];
    if (!st || st.status !== "running") return; // already settled (e.g. aborted)
    st.status = status === "done" ? "done" : "failed";
    st.finishedAt = now;
    if (status !== "done") st.error = status === "stopped" ? "stopped" : "worker failed";
    // S5: report how long the discipline waited for a free worker slot.
    const queuedMs = st.startedAt && st.queuedAt ? Math.max(0, st.startedAt - st.queuedAt) : 0;
    const line =
      status === "done"
        ? this.discDoneLine(run, disc, st.startedAt ? now - st.startedAt : 0, queuedMs)
        : this.discFailedLine(run, disc, st.error);
    // Settle (advance + save) FIRST: the disk write must not be bracketed by
    // a Telegram RTT, and the line is already computed from the in-memory
    // state, so the send order does not change what is posted.
    await this.settle(run);
    await this.d.send(run.conv, line).catch(() => {});
    // Drop the chain entry once the run is terminal on disk — settle() has
    // saved, so the disk state is the authoritative one here.
    const cur = this.load(runId);
    if (cur && (cur.phase === "delivered" || cur.phase === "failed")) this.runChains.delete(runId);
  }

  /** Advance the phase (pure), then act on the new phase. */
  private async settle(run: SecurityRun): Promise<void> {
    this.advance(run);
    this.save(run);
    if (run.phase === "failed") {
      // Stop whatever is still in flight, then announce.
      for (const d of Object.values(run.disciplines)) {
        if (d.status === "running" && d.workerConv) {
          await this.d.stop(d.workerConv).catch(() => {});
          d.status = "failed";
          d.error = d.error ?? "run failed";
          d.finishedAt = d.finishedAt ?? Date.now();
        } else if (d.status === "queued" || d.status === "pending") {
          d.status = "failed";
          d.error = d.error ?? "run failed";
        }
      }
      this.save(run);
      await this.d.send(run.conv, this.runFailedLine(run)).catch(() => {});
      return;
    }
    if (run.phase === "static") {
      await this.d.send(run.conv, this.staticFanoutLine(run)).catch(() => {});
    }
    if (run.phase === "dast") {
      await this.enterDastWait(run);
    }
    if (run.phase === "delivered") {
      await this.finalize(run);
      return;
    }
    await this.pump(run);
  }

  /** Pure phase transition on the latest discipline state. */
  private advance(run: SecurityRun): void {
    if (run.phase === "delivered" || run.phase === "failed") return;
    const D = run.disciplines;
    const settled = (d: Discipline): boolean => D[d]?.status === "done" || D[d]?.status === "failed";
    if (run.mode === "single" && run.discipline) {
      const st = D[run.discipline];
      if (st?.status === "done") run.phase = "delivered";
      else if (st?.status === "failed") {
        run.phase = "failed";
        run.error = `${run.discipline} failed`;
      }
      return;
    }
    switch (run.phase) {
      case "recon":
        if (D.recon?.status === "done") run.phase = "static";
        else if (D.recon?.status === "failed") {
          run.phase = "failed";
          run.error = "recon failed — the run cannot continue";
        }
        break;
      case "static": {
        // Wait until every static discipline is settled; a failure must not
        // block the others, but an empty input set fails the run.
        if (STATIC_DISCIPLINES.every(settled)) {
          if (!STATIC_DISCIPLINES.some((d) => D[d]?.status === "done")) {
            run.phase = "failed";
            run.error = "no static discipline produced output";
            break;
          }
          if (run.dast && !run.dast.skippedReason) {
            // DAST was requested: wait for the RoE confirmation (T0.2). If
            // it never comes, armRoeWait's timer skips the phase.
            run.phase = "dast";
          } else if (run.dast) {
            D[DAST] = { status: "skipped", finishedAt: Date.now(), error: run.dast.skippedReason };
            run.phase = D[DAST_SPRINT] ? "dast-sprint" : "scoring";
          } else {
            run.phase = "scoring"; // no DAST requested — the static-only path
          }
        }
        break;
      }
      case "dast": {
        // dast-sprint (T3) sits between dast and scoring when it is in the run.
        const afterDast: SecurityPhase = D[DAST_SPRINT] ? "dast-sprint" : "scoring";
        if (D[DAST]?.status === "done") run.phase = afterDast;
        else if (D[DAST]?.status === "failed") {
          // DAST failure never fails the run: the statics + scoring still stand.
          run.phase = afterDast;
        }
        break;
      }
      case "dast-sprint":
        // Optional phase: done, skipped, or failed all continue to scoring.
        if (D[DAST_SPRINT]?.status === "done" || D[DAST_SPRINT]?.status === "skipped" || D[DAST_SPRINT]?.status === "failed") {
          run.phase = "scoring";
        }
        break;
      case "scoring":
        if (D.scoring?.status === "done") run.phase = "report";
        else if (D.scoring?.status === "failed") {
          run.phase = "failed";
          run.error = "scoring failed";
        }
        break;
      case "report":
        if (D.report?.status === "done") run.phase = "delivered";
        else if (D.report?.status === "failed") {
          run.phase = "failed";
          run.error = "report assembly failed";
        }
        break;
    }
  }

  // ── finalization / delivery ───────────────────────────────────────────────
  /**
   * The "delivered" step. Full runs (and single report runs): the assembled
   * report is copied to data/security-reports/<runId>-<slug>.md (mode 0600)
   * and sent to the owner's PRIVATE chat. A single non-report discipline: its
   * output file is sent to the owner's private chat. Idempotent across a
   * restart (guarded by `finalized`).
   */
  private async finalize(run: SecurityRun): Promise<void> {
    if (run.finalized) return;
    const singleDisc = run.mode === "single" ? run.discipline : undefined;
    if (singleDisc && singleDisc !== "report") {
      const file = this.outputFile(run.runId, singleDisc);
      if (!existsSync(file)) {
        run.finalized = true;
        run.error = `${singleDisc} finished but its output file is missing`;
        this.save(run);
        await this.d.send(run.conv, this.runFailedLine(run)).catch(() => {});
        return;
      }
      await this.d.sendDoc(run.ownerUid, file, `security run ${run.runId} — ${singleDisc}`).catch(() => {});
      run.finalized = true;
      this.save(run);
      await this.d.send(run.conv, this.singleDeliveredLine(run, file)).catch(() => {});
      return;
    }
    // Full run, or single report run.
    const src = this.outputFile(run.runId, "report");
    if (!existsSync(src)) {
      run.finalized = true;
      run.error = "report worker finished but report.md is missing";
      this.save(run);
      await this.d.send(run.conv, this.runFailedLine(run)).catch(() => {});
      return;
    }
    const destDir = securityReportsDir(this.d.dataDir);
    mkdirSync(destDir, { recursive: true, mode: 0o700 });
    const dest = join(destDir, `${run.runId}-${run.targetSlug}.md`);
    copyFileSync(src, dest);
    chmodSync(dest, 0o600);
    run.reportPath = dest;
    await this.d.sendDoc(run.ownerUid, dest, `security report ${run.runId} — ${run.targetSlug}`).catch(() => {});
    run.finalized = true;
    this.save(run);
    await this.d.send(run.conv, this.deliveredLine(run, dest)).catch(() => {});
  }

  // ── DAST RoE confirmation (T0.2 two-step) ─────────────────────────────────
  /**
   * The owner confirmed the RoE (from the run's second confirm card,
   * owner-gated by the command layer). Spawns the DAST worker. No-op once
   * the phase has moved on (window expired, run settled).
   */
  async confirmRoe(runId: string, uid: number): Promise<void> {
    const run = this.load(runId);
    if (!run || !run.dast || run.phase !== "dast" || run.dast.roeConfirmed || run.dast.skippedReason) return;
    if (uid !== run.ownerUid) return;
    const st = run.disciplines[DAST];
    if (!st || (st.status !== "pending" && st.status !== "queued")) return;
    run.dast.roeConfirmed = true;
    run.dast.roeConfirmedBy = uid;
    run.dast.roeConfirmedAt = Date.now();
    this.clearRoeWait(run.runId);
    await this.d.send(run.conv, this.roeConfirmedLine(run)).catch(() => {});
    this.save(run);
    await this.pump(run);
  }

  /**
   * Skip the DAST phase (owner cancel, or the RoE window expired). The run
   * continues to scoring with the static outputs; a single dast run fails.
   * Idempotent.
   */
  async skipDast(runId: string, reason: string): Promise<void> {
    const run = this.load(runId);
    if (!run || !run.dast || run.dast.roeConfirmed || run.dast.skippedReason) return;
    if (run.mode === "full" && run.phase !== "dast") return;
    if (run.mode === "single" && run.discipline !== DAST) return;
    this.clearRoeWait(run.runId);
    run.dast.skippedReason = reason;
    const st = run.disciplines[DAST];
    if (st && (st.status === "pending" || st.status === "queued")) {
      st.status = "skipped";
      st.finishedAt = Date.now();
      st.error = reason;
    }
    if (run.mode === "single") {
      run.phase = "failed";
      run.error = `dast skipped (${reason})`;
      this.save(run);
      await this.d.send(run.conv, this.runFailedLine(run)).catch(() => {});
      return;
    }
    if (run.phase === "dast") run.phase = run.disciplines[DAST_SPRINT] ? "dast-sprint" : "scoring";
    this.save(run);
    await this.d.send(run.conv, this.dastSkipLine(run, reason)).catch(() => {});
    await this.pump(run);
  }

  /** Arm the RoE confirmation window — unconfirmed after the TTL, dast is skipped. */
  private armRoeWait(run: SecurityRun): void {
    this.clearRoeWait(run.runId);
    const t = setTimeout(() => {
      this.clearRoeWait(run.runId);
      const r = this.load(run.runId);
      if (!r || r.phase !== "dast" || !r.dast || r.dast.roeConfirmed || r.dast.skippedReason) return;
      void this.skipDast(run.runId, "RoE confirmation window expired").catch(() => {});
    }, DAST_ROE_CONFIRM_TTL_MS);
    t.unref?.();
    this.timers.set(`roe:${run.runId}`, t);
  }

  private clearRoeWait(runId: string): void {
    const t = this.timers.get(`roe:${runId}`);
    if (t) clearTimeout(t);
    this.timers.delete(`roe:${runId}`);
  }


  // ── abort (wall clock / budget / lost workers) ───────────────────────────
  /** Chained per run — safe from any call site (timer, startup recovery). */
  private abort(run: SecurityRun, reason: string): Promise<void> {
    const prev = this.runChains.get(run.runId) ?? Promise.resolve();
    const next = prev.then(() => this.abortLocked(run, reason));
    this.runChains.set(run.runId, next.catch(() => {}));
    return next;
  }

  /** In-chain abort — the caller already holds this run's chain slot. */
  private async abortLocked(run: SecurityRun, reason: string): Promise<void> {
    // Re-load: the caller's snapshot may predate a transition that has
    // already saved (chain tasks run strictly after the earlier one settles).
    const cur = this.load(run.runId) ?? run;
    if (cur.phase === "delivered" || cur.phase === "failed") return;
    cur.phase = "failed";
    cur.error = reason;
    for (const d of Object.values(cur.disciplines)) {
      if (d.status === "running" && d.workerConv) {
        await this.d.stop(d.workerConv).catch(() => {});
      }
      if (d.status === "running" || d.status === "queued" || d.status === "pending") {
        d.status = "failed";
        d.error = `run aborted: ${reason}`;
        d.finishedAt = d.finishedAt ?? Date.now();
      }
    }
    this.clearRoeWait(cur.runId);
    this.save(cur);
    await this.d.send(cur.conv, this.runFailedLine(cur)).catch(() => {});
    this.runChains.delete(run.runId);
  }

  // ── recovery (bot startup) ────────────────────────────────────────────────
  /**
   * Startup sweep: purge 30-day-old artifacts, then resume wall clocks for
   * runs that are still not terminal. A run whose workers are all gone (bot
   * restarted mid-run, workers never observed again) is failed — the same
   * accepted risk the spec runs live with. A delivered run that lost its
   * finalization step (crash between the copy and the flag) is re-delivered.
   */
  async recover(): Promise<void> {
    purgeSecurityData(this.d.dataDir);
    for (const run of this.listRuns()) {
      if (run.phase === "delivered") {
        if (!run.finalized) await this.finalize(run).catch(() => {});
        continue;
      }
      if (run.phase === "failed") continue;
      const alive = Object.values(run.disciplines).some((d) => d.status === "running" && d.workerConv && this.d.workerBusy(d.workerConv));
      if (!alive) {
        await this.abort(run, "worker lost (bot restarted mid-run)").catch(() => {});
        continue;
      }
      this.armTimer(run);
    }
  }


  // ── progress lines (bilingual, HTML) ─────────────────────────────────────
  private startLine(run: SecurityRun): string {
    const t = esc(run.target);
    const p = esc(phasesLabel(run));
    return tr(
      run.lang,
      `🏃 Chạy bảo mật <code>${run.runId}</code> — ${p} trên <code>${t}</code> (chỉ đọc).\nNgân sách: ${run.maxMinutes} phút.`,
      `🏃 Security run <code>${run.runId}</code> — ${p} on <code>${t}</code> (read-only).\nBudget: ${run.maxMinutes} minutes.`,
    );
  }

  private staticFanoutLine(run: SecurityRun): string {
    const list = STATIC_DISCIPLINES.join(", ");
    return tr(run.lang, `→ chạy song song: ${list}`, `→ running in parallel: ${list}`);
  }

  private dastSkipLine(run: SecurityRun, reason: string): string {
    const r = esc(reason);
    return tr(
      run.lang,
      `↻ dast bị bỏ qua: ${r} — tiếp tục sang scoring với kết quả tĩnh.`,
      `↻ dast skipped: ${r} — continuing to scoring with the static results.`,
    );
  }

  private sprintSkipLine(run: SecurityRun): string {
    return tr(
      run.lang,
      `↻ dast-sprint bị bỏ qua: không có tài khoản test + sprint checklist — tiếp tục sang scoring.`,
      `↻ dast-sprint skipped: no test accounts + sprint checklist provided — continuing to scoring.`,
    );
  }

  private roeWaitingLine(run: SecurityRun): string {
    const d = run.dast!;
    const mins = Math.round(DAST_ROE_CONFIRM_TTL_MS / 60_000);
    const t = esc(d.targetUrl);
    const roe = esc(d.roe);
    return tr(
      run.lang,
      `📛 DAST đang chờ xác nhận RoE: <code>${t}</code>\nRoE: <code>${roe}</code>\nPhương pháp: ${d.methods.join(", ")} · giới hạn: ≤${d.rps} rps · ${DAST_DEFAULTS.requestTimeoutSec}s/req · cho phép: ${d.allowlist.join(", ") || t}\nNhấn “Xác nhận RoE” để bắt đầu — nếu quá ${mins} phút, dast sẽ bị bỏ qua (chạy tiếp với kết quả tĩnh).`,
      `📛 Awaiting RoE confirmation: <code>${t}</code>\nRoE: <code>${roe}</code>\nMethods: ${d.methods.join(", ")} · limits: ≤${d.rps} rps · ${DAST_DEFAULTS.requestTimeoutSec}s/req · allowlist: ${d.allowlist.join(", ") || t}\nTap “Confirm RoE” to start — if not confirmed within ${mins} minutes, dast is skipped (the run continues with the static results).`,
    );
  }

  /**
   * Enter (or re-enter) the DAST RoE-wait state: post the second-step confirm
   * card and arm the skip window. Called from settle() (full run) and
   * startRun (single dast run) — single mode starts AT the dast phase, so
   * without this the card would never appear.
   */
  private async enterDastWait(run: SecurityRun): Promise<void> {
    if (run.phase !== "dast" || !run.dast || run.dast.roeConfirmed || run.dast.skippedReason) return;
    await this.d.sendCard(run.conv, this.roeWaitingLine(run), this.roeKeyboard(run)).catch(() => {});
    this.armRoeWait(run);
  }

  private roeConfirmedLine(run: SecurityRun): string {
    const d = run.dast!;
    return tr(
      run.lang,
      `✅ Đã xác nhận RoE cho <code>${esc(d.targetUrl)}</code> — bắt đầu dast.`,
      `✅ RoE confirmed for <code>${esc(d.targetUrl)}</code> — starting dast.`,
    );
  }

  /** The second-step card's keyboard: confirm the RoE, or skip dast. */
  private roeKeyboard(run: SecurityRun): object {
    const lang = run.lang;
    return {
      inline_keyboard: [
        [
          { text: tr(lang, "✅ Xác nhận RoE", "✅ Confirm RoE"), callback_data: secRoeCb.encode({ runId: run.runId }) },
          { text: tr(lang, "⏭ Bỏ qua dast", "⏭ Skip dast"), callback_data: secRoeCancelCb.encode({ runId: run.runId }) },
        ],
      ],
    };
  }

  private queuedLine(run: SecurityRun, disc: Discipline): string {
    return tr(
      run.lang,
      `⏸ ${disc} đang chờ slot worker (đã đạt mức công suất) — sẽ chạy khi có worker nhàn.`,
      `⏸ ${disc} queued — waiting for a free worker slot (capacity reached).`,
    );
  }

  private discDoneLine(run: SecurityRun, disc: Discipline, durMs: number, queuedMs: number): string {
    const extra = queuedMs > 0 ? ` · ${Math.round(queuedMs / 1000)}s queued` : "";
    return okLine(run.lang, tr(run.lang, `${disc} xong (${fmtMs(durMs)}${extra})`, `${disc} done (${fmtMs(durMs)}${extra})`));
  }

  private discFailedLine(run: SecurityRun, disc: Discipline, error?: string): string {
    const e = error ? esc(error) : "";
    return errorLine(run.lang, raw(tr(run.lang, `${disc} lỗi${e ? `: ${e}` : ""}`, `${disc} failed${e ? `: ${e}` : ""}`)));
  }

  private runFailedLine(run: SecurityRun): string {
    const e = run.error ? esc(run.error) : "";
    return tr(
      run.lang,
      `⛔ Chạy bảo mật <code>${run.runId}</code> dừng${e ? `: ${e}` : ""}.\nKết quả từng phần (nếu có): <code>${esc(this.runDir(run.runId))}</code>`,
      `⛔ Security run <code>${run.runId}</code> stopped${e ? `: ${e}` : ""}.\nPartial outputs (if any): <code>${esc(this.runDir(run.runId))}</code>`,
    );
  }

  private deliveredLine(run: SecurityRun, path: string): string {
    return tr(
      run.lang,
      `📄 Báo cáo đã sẵn sàng — đã gửi riêng cho bạn (chỉ chat riêng).\n<code>${esc(path)}</code>\nGiữ 30 ngày.`,
      `📄 Report ready — sent to your private chat only.\n<code>${esc(path)}</code>\nRetained 30 days.`,
    );
  }

  private singleDeliveredLine(run: SecurityRun, path: string): string {
    return tr(
      run.lang,
      `📄 Kết quả <b>${run.discipline}</b> đã gửi riêng cho bạn (chỉ chat riêng).\n<code>${esc(path)}</code>`,
      `📄 <b>${run.discipline}</b> output sent to your private chat only.\n<code>${esc(path)}</code>`,
    );
  }
}
