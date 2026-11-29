/**
 * T7 (security-team-agent) — 30-day retention for security artifacts.
 *
 * The bot's security data lives in two gitignored dirs under the data dir:
 *   data/security-reports/*.md   — final reports (mode 0600)
 *   data/security-runs/<runId>/  — per-run state + worker outputs (dir mode 0700)
 * Everything older than 30 days is purged — on every /security command and at
 * bot startup. (Spec: "30-day retention unless the owner keeps it" — v1 has
 * no keep marker; age is the only criterion.)
 */
import { lstatSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

/** 30 days — the spec's retention window. */
export const SECURITY_RETENTION_MS = 30 * 24 * 3600 * 1000;

export function securityReportsDir(dataDir: string): string {
  return join(dataDir, "security-reports");
}
export function securityRunsDir(dataDir: string): string {
  return join(dataDir, "security-runs");
}

export interface PurgeResult {
  /** Final report files deleted. */
  reports: number;
  /** Run directories deleted. */
  runs: number;
}

/** Entries of a dir, or [] when it does not exist / is unreadable. */
function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * Delete security artifacts older than the retention window. Never throws —
 * an unreadable or half-written entry is skipped, not fatal.
 */
export function purgeSecurityData(dataDir: string, now: number = Date.now()): PurgeResult {
  const res: PurgeResult = { reports: 0, runs: 0 };
  const reports = securityReportsDir(dataDir);
  for (const f of safeReaddir(reports)) {
    const p = join(reports, f);
    try {
      const st = statSync(p);
      if (st.isFile() && now - st.mtimeMs > SECURITY_RETENTION_MS) {
        rmSync(p, { force: true });
        res.reports++;
      }
    } catch {
      // skip unreadable entry
    }
  }
  const runs = securityRunsDir(dataDir);
  for (const d of safeReaddir(runs)) {
    const p = join(runs, d);
    try {
      const st = lstatSync(p);
      if (st.isDirectory() && now - st.mtimeMs > SECURITY_RETENTION_MS) {
        rmSync(p, { recursive: true, force: true });
        res.runs++;
      }
    } catch {
      // skip unreadable entry
    }
  }
  return res;
}
