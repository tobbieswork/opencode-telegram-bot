/**
 * Tests for scripts/verify-release-head.sh — the content gate that keeps the
 * unattended release auto-merge from shipping anything but release-please's
 * version-bump diff (added after the 2027-01-01 ProjectDiscovery/nuclei
 * supply-chain incident).
 *
 * Runs the real bash script against a stubbed `gh` binary that serves
 * canned commit data — no network, no real API calls.
 *
 * Run:  npx tsx scripts/test-verify-release-head.ts
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(root, "scripts", "verify-release-head.sh");

const NOOP = "chore: fire release auto-merge (synchronize)";
const BUMP = "chore(main): release opencode-telegram-bot 1.64.0";
const TREE = "tree11111111111111111111111111111111111111";

type Chain = {
  headMsg: string;
  headTree: string;
  parentMsg: string;
  parentTree: string;
};

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

/** Write a stub `gh` into <tmp>/bin that serves the given chain for PR 42. */
function makeStub(tmp: string, chain: Chain): string {
  const bin = join(tmp, "bin");
  mkdirSync(bin, { recursive: true });
  const gh = join(bin, "gh");
  writeFileSync(
    gh,
    `#!/usr/bin/env bash
# stub gh — canned data for verify-release-head.sh (PR 42 only)
path="$2"; query="$4"
case "$path" in
  repos/acme/demo/pulls/42) echo "deadbeefhead00000000000000000000000000" ;;
  repos/acme/demo/commits/deadbeefhead00000000000000000000000000)
    case "$query" in
      .commit.message) echo "${chain.headMsg}" ;;
      .commit.tree.sha) echo "${chain.headTree}" ;;
      ".parents[0].sha") echo "deadbeefparent0000000000000000000000000" ;;
      *) echo "stub-gh: unexpected query: $query" >&2; exit 3 ;;
    esac ;;
  repos/acme/demo/commits/deadbeefparent0000000000000000000000000)
    case "$query" in
      .commit.message) echo "${chain.parentMsg}" ;;
      .commit.tree.sha) echo "${chain.parentTree}" ;;
      *) echo "stub-gh: unexpected query: $query" >&2; exit 3 ;;
    esac ;;
  *) echo "stub-gh: unexpected path: $path" >&2; exit 3 ;;
esac
`,
    "utf8",
  );
  chmodSync(gh, 0o755);
  return bin;
}

function run(chain: Chain): { code: number; out: string; err: string } {
  const tmp = mkdtempSync(join(tmpdir(), "verify-release-head-"));
  try {
    const bin = makeStub(tmp, chain);
    try {
      const out = execFileSync("bash", [SCRIPT, "42"], {
        env: { ...process.env, GITHUB_REPOSITORY: "acme/demo", PATH: `${bin}:${process.env.PATH ?? ""}` },
        encoding: "utf8",
      });
      return { code: 0, out, err: "" };
    } catch (e) {
      const err = e as { status?: number; stdout?: Buffer | string; stderr?: Buffer | string };
      return {
        code: typeof err.status === "number" ? err.status : 1,
        out: err.stdout?.toString() ?? "",
        err: err.stderr?.toString() ?? "",
      };
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// R1: the real chain shape (mirrors the v1.63.0 release PR: no-op head over
// a release-please version-bump commit, identical trees) must pass.
{
  const r = run({ headMsg: NOOP, headTree: TREE, parentMsg: BUMP, parentTree: TREE });
  check("valid release chain -> exit 0", r.code === 0, `code=${r.code} err=${r.err}`);
  check("valid release chain -> OK line names the parent commit", /OK — no-op head .* over release-please commit .* \(chore\(main\): release opencode-telegram-bot 1\.64\.0\)/.test(r.out), r.out);
}

// R2: a head that is not the known no-op (e.g. a force-pushed foreign
// commit) must be rejected.
{
  const r = run({ headMsg: "feat: new shiny thing", headTree: TREE, parentMsg: BUMP, parentTree: TREE });
  check("foreign head commit -> exit 1", r.code === 1, `code=${r.code}`);
  check("foreign head commit -> named as not the no-op", /not the auto-merge no-op/.test(r.err), r.err);
}

// R3: a head whose tree differs from its parent (it changed file content —
// the nuclei-style "signed pipeline" attack shape) must be rejected.
{
  const r = run({ headMsg: NOOP, headTree: "tree22222222222222222222222222222222222222", parentMsg: BUMP, parentTree: TREE });
  check("head that changes content -> exit 1", r.code === 1, `code=${r.code}`);
  check("head that changes content -> named as content change", /changed file content/.test(r.err), r.err);
}

// R4: a parent that is not a release-please version-bump commit must be
// rejected, even when the head is a clean no-op over it.
{
  const r = run({ headMsg: NOOP, headTree: TREE, parentMsg: "chore: update dependencies", parentTree: TREE });
  check("non-bump parent -> exit 1", r.code === 1, `code=${r.code}`);
  check("non-bump parent -> named as not a version bump", /not a release-please version bump/.test(r.err), r.err);
}

// R5: a version-bump-shaped message without a semver tail must be rejected.
{
  const r = run({ headMsg: NOOP, headTree: TREE, parentMsg: "chore(main): release opencode-telegram-bot latest", parentTree: TREE });
  check("bump message without semver -> exit 1", r.code === 1, `code=${r.code}`);
  check("bump message without semver -> named as not a version bump", /not a version bump/.test(r.err), r.err);
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall verify-release-head checks passed");
