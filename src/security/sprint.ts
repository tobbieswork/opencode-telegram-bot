/**
 * DAST sprint scope (T3, docs/sdd/security-dast-sprint.md) — the pure logic
 * for the authenticated, sprint-scoped, cross-tenant (IDOR/BOLA) dynamic
 * phase. Companion to dast.ts (T8, unauthenticated DAST).
 *
 * dast-sprint ADDS to the T8 safety surface:
 *  - owner-provided test accounts (>=2, distinct tenants) that live ONLY in
 *    <run-dir>/accounts.json (mode 0600) — never in run.json or the brief;
 *  - a sprint feature checklist (the features under test + entry points);
 *  - an RoE write-whitelist (EXACT operation names, one per line) that is
 *    checked against the name-level destructive blacklist at run start;
 *  - a per-account request budget (default 200; the owner may only tighten).
 *
 * The command layer (src/commands/sprint.ts) calls these before showing the
 * confirm card; the security-dast-sprint skill re-enforces the SAME rules on
 * every request (defense in depth — the worker re-checks at dispatch time).
 *
 * This module is pure: no I/O, no network. It only validates and shapes the
 * run config.
 */

import { type DastResolvedHost } from "./dast.js";

// ── constants ──────────────────────────────────────────────────────────────

/** Default per-account request budget. The owner may only tighten (lower). */
export const SPRINT_DEFAULT_BUDGET = 200;

/**
 * Name-level destructive blacklist (skill hard rule 2). An operation whose
 * name falls in this category is refused at the NAME level — even when an
 * RoE write-whitelist entry matches. Matching is fail-safe: a blacklist term
 * appearing anywhere in the (normalized) operation name refuses it.
 */
export const SPRINT_DESTRUCTIVE_BLACKLIST = [
  "delete",
  "archive",
  "unshare",
  "revoke",
  "transfer-ownership",
  "drop",
  "purge",
  "destroy",
  "remove",
  "expire",
  "expel",
] as const;

// ── account shapes ─────────────────────────────────────────────────────────

/** A full test account (the owner-provided shape, incl. credentials). */
export interface SprintAccount {
  /** Stable id the worker references (e.g. "acc-a") — never the credential. */
  id: string;
  /** Human-readable label (e.g. "Tenant A admin"). */
  label: string;
  username: string;
  password: string;
  /** Optional tenant/org id or name (used to validate distinct-tenancy). */
  tenant?: string;
}

/**
 * The account REFERENCE carried on the run config — id/label/tenant only.
 * Credentials live exclusively in <run-dir>/accounts.json (mode 0600) and are
 * never persisted on run.json or echoed in the brief.
 */
export interface SprintAccountRef {
  id: string;
  label: string;
  tenant?: string;
}

// ── run config ─────────────────────────────────────────────────────────────

/**
 * The run's dast-sprint config — validated once at the command layer,
 * re-checked by the worker on every request. Persisted on the run (run.json,
 * dir 0700). Mirrors DastRunConfig (T8) plus the sprint additions.
 */
export interface SprintRunConfig {
  /** The live target URL (http/https, validated by the same T8 gate). */
  targetUrl: string;
  /** The RoE text, verbatim (owner-provided; may carry the write-whitelist). */
  roe: string;
  /** Name-level allowlist (target host + RoE-named hosts). */
  allowlist: string[];
  /** The target host's resolved addresses at validation time. */
  resolved: DastResolvedHost[];
  /** Explicit opt-ins (target URL naming them, or RoE naming them). */
  loopbackOptIn: boolean;
  privateOptIn: boolean;
  /** Methods (GET/HEAD + RoE-added safe methods). */
  methods: string[];
  /** Effective rate limit (RoE may only lower the S3 ceiling). */
  rps: number;
  /** Account references (id/label/tenant only — no credentials). */
  accounts: SprintAccountRef[];
  /** The sprint checklist (features under test + entry points), one per line. */
  checklist: string[];
  /** The EFFECTIVE write whitelist — destructive entries already stripped. */
  writeWhitelist: string[];
  /** Whitelist entries refused at run start (destructive blacklist match). */
  refusedWrites: string[];
  /** Per-account request budget (default 200; owner may only tighten). */
  budgetPerAccount: number;
  /** Set when dast-sprint is skipped (no accounts/checklist, etc.). */
  skippedReason?: string;
}

// ── validation ─────────────────────────────────────────────────────────────

export type SprintAccountsCheck =
  | { ok: true; accounts: SprintAccount[] }
  | { ok: false; error: string };

/**
 * Validate the owner-provided test accounts: >=2 objects, each with a
 * non-empty id/label/username/password, unique ids, and — when a tenant value
 * is supplied on two or more accounts — those tenants must be distinct.
 * (Full cross-tenant verification happens at runtime, after login.)
 */
export function validateSprintAccounts(accounts: unknown): SprintAccountsCheck {
  if (!Array.isArray(accounts)) return { ok: false, error: "accounts must be a JSON array" };
  if (accounts.length < 2) return { ok: false, error: "need at least 2 test accounts (from distinct tenants)" };
  const seen = new Set<string>();
  const out: SprintAccount[] = [];
  for (const a of accounts) {
    if (typeof a !== "object" || a === null || Array.isArray(a)) return { ok: false, error: "each account must be an object" };
    const rec = a as Record<string, unknown>;
    const { id, label, username, password, tenant } = rec;
    if (typeof id !== "string" || !id.trim()) return { ok: false, error: "account.id must be a non-empty string" };
    if (typeof label !== "string" || !label.trim()) return { ok: false, error: "account.label must be a non-empty string" };
    if (typeof username !== "string" || !username.trim()) return { ok: false, error: "account.username must be a non-empty string" };
    if (typeof password !== "string" || !password.trim()) return { ok: false, error: "account.password must be a non-empty string" };
    if (seen.has(id.trim())) return { ok: false, error: `duplicate account id: ${id}` };
    seen.add(id.trim());
    const t = typeof tenant === "string" && tenant.trim() ? tenant.trim() : undefined;
    out.push({ id: id.trim(), label: label.trim(), username, password, ...(t ? { tenant: t } : {}) });
  }
  const tenants = out.map((a) => a.tenant).filter((t): t is string => !!t);
  if (tenants.length >= 2 && new Set(tenants).size === 1) {
    return { ok: false, error: "test accounts must be from distinct tenants" };
  }
  return { ok: true, accounts: out };
}

export type SprintChecklistCheck = { ok: true; checklist: string[] } | { ok: false; error: string };

/** Validate the sprint checklist: non-empty, one feature per non-blank line. */
export function validateSprintChecklist(checklist: string): SprintChecklistCheck {
  const lines = checklist.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return { ok: false, error: "sprint checklist is empty" };
  return { ok: true, checklist: lines };
}

// ── write-whitelist + destructive blacklist ────────────────────────────────

/**
 * True when an operation NAME falls in the destructive category (skill hard
 * rule 2). Fail-safe: a blacklist term appearing anywhere in the normalized
 * name refuses it (over-refusal is safe; a false positive just means the
 * owner's whitelist entry is dropped + logged REFUSED).
 */
export function isDestructiveOperation(op: string): boolean {
  const norm = op.trim().toLowerCase();
  if (!norm) return false;
  return (SPRINT_DESTRUCTIVE_BLACKLIST as readonly string[]).some((b) => norm === b || norm.includes(b));
}

export interface BlacklistResult {
  /** Whitelist entries that survive (safe to run, subject to the worker gates). */
  effective: string[];
  /** Whitelist entries refused at run start (destructive name match). */
  refused: string[];
}

/**
 * Check the RoE write-whitelist against the destructive blacklist. Refused
 * entries are removed from the effective whitelist and returned separately
 * (the run logs one REFUSED line per refused entry).
 */
export function applyDestructiveBlacklist(writeWhitelist: string[]): BlacklistResult {
  const effective: string[] = [];
  const refused: string[] = [];
  for (const op of writeWhitelist) {
    if (isDestructiveOperation(op)) refused.push(op);
    else effective.push(op);
  }
  return { effective, refused };
}

/**
 * Extract the write-whitelist from the RoE text. Convention: a line matching
 * `write[- ]?whitelist:` (case-insensitive) opens the section; each following
 * line that starts with a bullet (- / * / •) or is a bare operation token is
 * an entry, until a blank line or a non-entry line.
 */
export function extractWriteWhitelist(roe: string): string[] {
  const out: string[] = [];
  let inWl = false;
  for (const raw of roe.split("\n")) {
    const line = raw.trim();
    if (!inWl) {
      if (/^write[- ]?whitelist\s*:/i.test(line)) inWl = true;
      continue;
    }
    if (line === "") break; // blank line ends the section
    const bullet = line.match(/^[-*•]\s+(.+)$/);
    if (bullet) {
      out.push(bullet[1].trim());
      continue;
    }
    if (/^[a-z0-9][a-z0-9._-]*$/i.test(line)) {
      out.push(line);
      continue;
    }
    break; // a non-entry line ends the section
  }
  return out;
}

/** Derive the account references (id/label/tenant only) for the run config. */
export function accountRefs(accounts: SprintAccount[]): SprintAccountRef[] {
  return accounts.map(({ id, label, tenant }) => ({ id, label, ...(tenant ? { tenant } : {}) }));
}
