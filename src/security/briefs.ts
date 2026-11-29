/**
 * T7 (security-team-agent) — per-discipline worker briefs.
 *
 * A security worker is a FRESH OpenCode session in the TARGET directory, with
 * no run context of its own — so every brief is self-contained: it names the
 * skill file to follow, the target, the exact output file, the hard rules
 * (read-only, redaction, context budget) and — for scoring/report — the input
 * files its phase may consume.
 *
 * The briefs never invent analysis rules: the workflow and output format are
 * owned by each skill (T3–T6), the brief only frames it as a run phase.
 */

/** The serial first phase. */
export const RECON = "recon";
/** The four static disciplines — run in parallel after recon. */
export const STATIC_DISCIPLINES = ["sast", "sca", "secrets-config", "authn-authz"] as const;
export type StaticDiscipline = (typeof STATIC_DISCIPLINES)[number];
/** Every discipline the /security command understands (plus the two serial tail phases). */
export type Discipline = "recon" | StaticDiscipline | "scoring" | "report";
export const ALL_DISCIPLINES: Discipline[] = ["recon", ...STATIC_DISCIPLINES, "scoring", "report"];

/** Skill directory name per discipline (under the bot checkout's .opencode/skills). */
export const SKILL_SLUG: Record<Discipline, string> = {
  recon: "security-recon",
  sast: "security-sast",
  sca: "security-sca",
  "secrets-config": "security-secrets-config",
  "authn-authz": "security-authn-authz",
  scoring: "security-scoring",
  report: "security-report",
};

/** The output file a discipline's worker writes (inside the run dir). */
export function disciplineOutputFile(discipline: Discipline): string {
  return `${discipline}.md`;
}

export interface BriefParams {
  discipline: Discipline;
  /** Absolute path of the target repo (validated read-only). */
  target: string;
  /** Absolute run output dir (0700) the worker writes into. */
  runDir: string;
  /** Absolute path of the discipline's skill directory (contains SKILL.md). */
  skillDir: string;
  /**
   * Absolute paths of the input files this phase consumes — the successful
   * static outputs for scoring; recon + scoring outputs + run metadata for
   * the report. Omitted for phases that take no inputs.
   */
  inputs?: string[];
}

/**
 * Build the self-contained brief handed to a discipline's worker as its spawn
 * task. The skill (SKILL.md) owns the workflow + output format; the brief
 * frames it as one phase of a /security run and adds the run-level rules.
 */
export function buildBrief(p: BriefParams): string {
  const lines: string[] = [
    `Security run phase: ${p.discipline}.`,
    ``,
    `Read and follow the skill at ${p.skillDir}/SKILL.md IN ORDER — it defines the complete workflow, the output format and its own hard rules for this phase. Do not skip steps.`,
    ``,
    `TARGET: ${p.target} — a git repository, analyzed READ-ONLY.`,
    `OUTPUT: write your complete phase output to ${p.runDir}/${disciplineOutputFile(p.discipline)} — the ONLY file you may create or modify.`,
    ``,
    `HARD RULES (this run):`,
    `1. READ-ONLY: never write, modify or delete anything inside the target. No git mutations of any kind (no add/commit/push/checkout/stash/fetch), no dependency or config changes, no installs.`,
    `2. REDACTION: never print a secret value in the output. Redact every credential as <first2>…[len=N] or a short hash prefix.`,
    `3. BUDGET: work with targeted greps and small file reads; do not dump whole files, docs or lockfiles into your context.`,
  ];
  if (p.inputs?.length) {
    lines.push(``, `INPUTS (read-only; derive this phase ONLY from these files — no re-investigation of the target beyond what they record):`);
    for (const f of p.inputs) lines.push(`- ${f}`);
  }
  if (p.discipline === "scoring") {
    lines.push(
      ``,
      `Score every finding present in the INPUTS above; findings a discipline did not emit simply do not exist for this phase.`,
    );
  }
  if (p.discipline === "report") {
    lines.push(
      ``,
      `Assemble the final report strictly from the INPUTS above (recon threat model, scored findings, run metadata). Add no new analysis.`,
    );
  }
  return lines.join("\n");
}
