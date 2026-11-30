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

import { SPRINT_DESTRUCTIVE_BLACKLIST } from "./sprint.js";

/** The serial first phase. */
export const RECON = "recon";
/** The four static disciplines — run in parallel after recon. */
export const STATIC_DISCIPLINES = ["sast", "sca", "secrets-config", "authn-authz"] as const;
export type StaticDiscipline = (typeof STATIC_DISCIPLINES)[number];
/** Every discipline the /security command understands (plus the two serial tail phases). */
export type Discipline = "recon" | StaticDiscipline | "dast" | "dast-sprint" | "scoring" | "report";
export const ALL_DISCIPLINES: Discipline[] = ["recon", ...STATIC_DISCIPLINES, "scoring", "report"];
/** The optional dynamic discipline — runs after the static phase, gated by a confirmed RoE. */
export const DAST = "dast" as const;
/** The optional authenticated sprint discipline — runs after dast, before scoring. */
export const DAST_SPRINT = "dast-sprint" as const;
/** The full-run discipline set when a DAST target + RoE were provided. */
export const ALL_DISCIPLINES_WITH_DAST: Discipline[] = ["recon", ...STATIC_DISCIPLINES, DAST, "scoring", "report"];
/** The full-run discipline set when a DAST target + RoE AND a sprint config were provided. */
export const ALL_DISCIPLINES_WITH_DAST_SPRINT: Discipline[] = ["recon", ...STATIC_DISCIPLINES, DAST, DAST_SPRINT, "scoring", "report"];

/** Skill directory name per discipline (under the bot checkout's .opencode/skills). */
export const SKILL_SLUG: Record<Discipline, string> = {
  recon: "security-recon",
  sast: "security-sast",
  sca: "security-sca",
  "secrets-config": "security-secrets-config",
  "authn-authz": "security-authn-authz",
  dast: "security-dast",
  "dast-sprint": "security-dast-sprint",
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
  /** DAST phase only: the validated live target + RoE + effective limits. */
  dast?: {
    targetUrl: string;
    roe: string;
    allowlist: string[];
    resolved: { host: string; addresses: { address: string; kind: string }[] }[];
    loopbackOptIn: boolean;
    privateOptIn: boolean;
    methods: string[];
    limits: { rps: number; requestTimeoutSec: number; runCapMin: number; burstWindow: number; burst5xxStop: number };
  };
  /** dast-sprint phase only: the validated live target + RoE + accounts + checklist + budget. */
  sprint?: {
    targetUrl: string;
    roe: string;
    allowlist: string[];
    resolved: { host: string; addresses: { address: string; kind: string }[] }[];
    loopbackOptIn: boolean;
    privateOptIn: boolean;
    methods: string[];
    limits: { rps: number; requestTimeoutSec: number; runCapMin: number; burstWindow: number; burst5xxStop: number };
    accounts: { id: string; label: string; tenant?: string }[];
    checklist: string[];
    writeWhitelist: string[];
    budgetPerAccount: number;
  };
}

/**
 * Build the self-contained brief handed to a discipline's worker as its spawn
 * task. The skill (SKILL.md) owns the workflow + output format; the brief
 * frames it as one phase of a /security run and adds the run-level rules.
 */
export function buildBrief(p: BriefParams): string {
  if (p.discipline === DAST) return buildDastBrief(p);
  if (p.discipline === DAST_SPRINT) return buildSprintBrief(p);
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

/**
 * The DAST brief — unlike the static phases it targets a LIVE endpoint, so it
 * carries the validated RoE, the name-level allowlist, the opt-ins, the
 * effective limits (S3, RoE-tightened) and the resolved addresses, and states
 * the scope-gate rules that apply to EVERY request the worker makes.
 */
export function buildDastBrief(p: BriefParams): string {
  const d = p.dast;
  const lines: string[] = [
    `Security run phase: dast (dynamic analysis).`,
    ``,
    `Read and follow the skill at ${p.skillDir}/SKILL.md IN ORDER — it defines the complete workflow, the output format and its own hard rules for this phase. Do not skip steps.`,
    ``,
    `LIVE TARGET: ${d?.targetUrl ?? ""} — an HTTP(S) endpoint. This phase is the ONLY phase that makes network requests; it never touches the repository at ${p.target} except to read the probe list from the INPUTS below.`,
    `OUTPUT: write your complete phase output to ${p.runDir}/${disciplineOutputFile(p.discipline)} — the ONLY file you may create or modify.`,
    ``,
  ];
  if (d) {
    lines.push(
      `RULES OF ENGAGEMENT (owner-confirmed verbatim — follow it; it can only tighten, never loosen, the S3 limits):`,
      `--- BEGIN RoE ---`,
      d.roe,
      `--- END RoE ---`,
      ``,
      `SCOPE GATE (enforce on EVERY request, including after redirects — re-resolve and re-check every time):`,
      `- Allowed hosts (name-level allowlist): ${d.allowlist.join(", ") || "(the target host only)"}`,
      `- Opt-ins granted: loopback=${d.loopbackOptIn ? "yes" : "no"} · private=${d.privateOptIn ? "yes" : "no"} — resolved addresses in loopback/private space without the matching opt-in, and every hard-deny range (169.254/16, 0/8, 100.64/10, multicast/reserved, IPv6 link-local), are NEVER probed.`,
      `- The worker-side denylist (OPENCODE_TG_DAST_DENY) beats this allowlist.`,
      `- Redirects: re-check the Location host against the allowlist AND re-classify the resolved address before following; refuse and record any out-of-scope redirect.`,
      ``,
      `LIVE LIMITS (S3 defaults, RoE-tightened):`,
      `- Rate: ≤${d.limits.rps} requests/second — never burst above it.`,
      `- Per-request timeout: ${d.limits.requestTimeoutSec} s.`,
      `- Run cap: stop cleanly at ${d.limits.runCapMin} minutes of probing and finalize the output.`,
      `- Auto-stop: if the last ${d.limits.burstWindow} responses are all 5xx (target unstable) → stop probing, record the failure evidence, finalize.`,
      `- Methods: ${d.methods.join(", ")} only.`,
      ``,
      `Resolved at confirmation (re-verify live; DNS may have changed): ` +
        (d.resolved.length ? d.resolved.map((r) => `${r.host} → ${r.addresses.map((a) => a.address).join(", ")}`).join("; ") : "(none)"),
    );
  }
  lines.push(
    ``,
    `HARD RULES (this run):`,
    `1. READ-ONLY PROBE: never mutate the target. No writes, no uploads, no account creation, no destructive operations — whatever the RoE says, the S3 method set above is the ceiling.`,
    `2. REDACTION: never print a secret value in the output. Redact every credential as <first2>…[len=N] (see the skill's evidence contract).`,
    `3. BUDGET: the probe list comes from the INPUTS below — do not invent endpoints beyond the allowlist. Keep the output focused on findings with evidence.`,
  );
  if (p.inputs?.length) {
    lines.push(``, `INPUTS (the probe list + context, read-only):`);
    for (const f of p.inputs) lines.push(`- ${f}`);
    lines.push(`Derive your candidate endpoint/method list from these (plus the target's own routing, if the skill's workflow calls for enumeration within the allowlist).`);
  }
  return lines.join("\n");
}

/**
 * The dast-sprint brief — like the DAST brief it targets a LIVE endpoint, but
 * it is AUTHENTICATED and sprint-scoped: it carries the validated RoE (with the
 * effective write-whitelist), the name-level allowlist, the opt-ins, the
 * effective limits, the test accounts (by id/label ONLY — the credentials live
 * in the run dir's accounts.json), the sprint checklist, the per-account
 * budget, and the destructive blacklist, and states the credential-hygiene and
 * VPN-teardown rules that apply to the whole phase.
 */
export function buildSprintBrief(p: BriefParams): string {
  const s = p.sprint;
  const lines: string[] = [
    `Security run phase: dast-sprint (authenticated, sprint-scoped dynamic analysis).`,
    ``,
    `Read and follow the skill at ${p.skillDir}/SKILL.md IN ORDER — it defines the complete workflow, the output format and its own hard rules for this phase. Do not skip steps. The T8 (security-dast) safety surface it inherits is the single source of truth for the scope gate, the rate limits and the method discipline.`,
    ``,
    `LIVE TARGET: ${s?.targetUrl ?? ""} — an HTTP(S) endpoint. This phase makes AUTHENTICATED network requests; it never touches the repository at ${p.target} except to read context from the INPUTS below.`,
    `OUTPUT: write your complete phase output to ${p.runDir}/${disciplineOutputFile(p.discipline)} — the ONLY file you may create or modify.`,
    ``,
  ];
  if (s) {
    lines.push(
      `RULES OF ENGAGEMENT (owner-provided verbatim — follow it; it can only tighten, never loosen, the T8/S3 limits):`,
      `--- BEGIN RoE ---`,
      s.roe,
      `--- END RoE ---`,
      ``,
      `SCOPE GATE (enforce on EVERY request, including after redirects — re-resolve and re-check every time):`,
      `- Allowed hosts (name-level allowlist): ${s.allowlist.join(", ") || "(the target host only)"}`,
      `- Opt-ins granted: loopback=${s.loopbackOptIn ? "yes" : "no"} · private=${s.privateOptIn ? "yes" : "no"} — resolved addresses in loopback/private space without the matching opt-in, and every hard-deny range (169.254/16, 0/8, 100.64/10, multicast/reserved, IPv6 link-local), are NEVER probed.`,
      `- Redirects: re-check the Location host against the allowlist AND re-classify the resolved address before following; refuse and record any out-of-scope redirect.`,
      ``,
      `LIVE LIMITS (S3 defaults, RoE-tightened):`,
      `- Rate: ≤${s.limits.rps} requests/second — never burst above it.`,
      `- Per-request timeout: ${s.limits.requestTimeoutSec} s.`,
      `- Run cap: stop cleanly at ${s.limits.runCapMin} minutes of probing and finalize the output.`,
      `- Auto-stop: if the last ${s.limits.burstWindow} responses are all 5xx (target unstable) → stop probing, record the failure evidence, finalize.`,
      `- Methods: ${s.methods.join(", ")} only.`,
      ``,
      `TEST ACCOUNTS (referenced by id/label ONLY — NEVER by credential. The credentials live in ${p.runDir}/accounts.json, mode 0600 — read them from that file at run start and log out / discard every session token at run end):`,
      ...s.accounts.map((a) => `- ${a.id} — ${a.label}${a.tenant ? ` (tenant: ${a.tenant})` : ""}`),
      `- Per-account request budget: ${s.budgetPerAccount} — when an account hits its cap, stop that account's remaining probes and log one UNTESTED-ROE-BOUND record per skipped probe; other accounts continue.`,
      ``,
      `SPRINT CHECKLIST (the features under test + entry points):`,
      ...s.checklist.map((c) => `- ${c}`),
      ``,
      `WRITE WHITELIST (EXACT operations only; the destructive blacklist already refused the entries named at run start):`,
      ...(s.writeWhitelist.length ? s.writeWhitelist.map((w) => `- ${w}`) : [`_(none — P5 state-mutation probes are REFUSED by default)_`]),
      `- Destructive blacklist (name-level — ALWAYS wins over the whitelist): ${[...SPRINT_DESTRUCTIVE_BLACKLIST].join(", ")} and their verb variants. A whitelisted destructive name is REFUSED and logged — never send it.`,
      ``,
      `Resolved at confirmation (re-verify live; DNS may have changed): ` +
        (s.resolved.length ? s.resolved.map((r) => `${r.host} → ${r.addresses.map((a) => a.address).join(", ")}`).join("; ") : "(none)"),
    );
  }
  lines.push(
    ``,
    `HARD RULES (this run):`,
    `1. READ-ONLY PROBE: never mutate the target except through an operation that passes BOTH the write-whitelist AND the destructive-blacklist gates (P5). No writes, no uploads, no account creation, no destructive operations — whatever the RoE says, the method set + whitelist + blacklist are the ceiling.`,
    `2. CREDENTIAL HYGIENE (redaction-class-1): test-account credentials and captured session tokens are redaction-class-1 — the same treatment as secrets. Never in findings, never in evidence, never in progress lines. Accounts are referenced by id/label ONLY. Log every session out (or discard the tokens) at run end; a VPN used for the run is torn down at run end.`,
    `3. DATA MINIMIZATION: evidence carries identifiers + the first 20 rows/fields of any dataset response; full payloads are dropped, always.`,
    `4. BUDGET: stay within the per-account budget and the S3 rate limits; do not invent endpoints beyond the allowlist or the checklist. Keep the output focused on findings with evidence.`,
  );
  if (p.inputs?.length) {
    lines.push(``, `INPUTS (read-only context — threat model + static findings + prior dast findings):`);
    for (const f of p.inputs) lines.push(`- ${f}`);
    lines.push(`Derive your candidate endpoint/operation list from the SPRINT CHECKLIST above (plus these inputs for context).`);
  }
  return lines.join("\n");
}
