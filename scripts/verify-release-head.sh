#!/usr/bin/env bash
# verify-release-head.sh — content gate for the unattended release auto-merge.
#
# The auto-merge workflow (.github/workflows/auto-merge-release.yml) is gated
# on PR METADATA only (actor = github-actions[bot], head ref =
# release-please--*). If the release-please branch were ever force-pushed
# with foreign commits, the metadata gate would still pass and the chain
# would squash-merge the foreign content to main with the owner's admin
# token. This mirrors the 2027-01-01 ProjectDiscovery/nuclei incident,
# where an out-of-scope AI agent pushed credential-stealing code into a
# signed release pipeline and users pulled it in via updates.
#
# This script verifies the CONTENT of the PR head before the merge:
#   1. the head commit is the known no-op pushed by release-please.yml's
#      trigger-auto-merge job (message "chore: fire release auto-merge
#      (synchronize)" — keep in sync with that job);
#   2. the head is a true no-op: its tree is identical to its parent's tree
#      (it adds no file content);
#   3. the parent is a release-please version-bump commit ("chore(main):
#      release opencode-telegram-bot <semver>").
# Together these prove that the only content a squash merge can ship is
# release-please's version bump + changelog diff.
#
# On any mismatch the script exits non-zero: the merge step does not run
# and the release PR stays OPEN for human review (safe failure — nothing
# untrusted can ship).
#
# Usage:  scripts/verify-release-head.sh <pr-number>
# Env:    GITHUB_REPOSITORY (set by GitHub Actions), gh on PATH.
# Read-only: only GETs via `gh api`.
set -euo pipefail

repo="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY must be set (e.g. tobbieswork/opencode-telegram-bot)}"
pr="${1:?usage: verify-release-head.sh <pr-number>}"

fail() { echo "verify-release-head: FAIL: $1" >&2; exit 1; }

api() { gh api "repos/$repo/$1" -q "$2"; }

head_sha=$(api "pulls/$pr" .head.sha)
head_msg=$(api "commits/$head_sha" .commit.message)
head_tree=$(api "commits/$head_sha" .commit.tree.sha)
parent_sha=$(api "commits/$head_sha" '.parents[0].sha')
parent_tree=$(api "commits/$parent_sha" .commit.tree.sha)
parent_msg=$(api "commits/$parent_sha" .commit.message)

# Kept in sync with the no-op commit message in release-please.yml
# (trigger-auto-merge job).
NOOP_MSG="chore: fire release auto-merge (synchronize)"
case "$head_msg" in
  "$NOOP_MSG"*) ;;
  *) fail "head commit $head_sha is not the auto-merge no-op (message: $head_msg)" ;;
esac

[ "$head_tree" = "$parent_tree" ] || \
  fail "head commit $head_sha changed file content (tree $head_tree != parent tree $parent_tree)"

case "$parent_msg" in
  "chore(main): release opencode-telegram-bot "*) ;;
  *) fail "parent commit $parent_sha is not a release-please version bump (message: $parent_msg)" ;;
esac
[[ "$parent_msg" =~ ^chore\(main\):[[:space:]]+release[[:space:]]+opencode-telegram-bot[[:space:]]+[0-9]+\.[0-9]+\.[0-9]+$ ]] || \
  fail "parent commit is not a version bump (message: $parent_msg)"

echo "verify-release-head: OK — no-op head $head_sha over release-please commit $parent_sha ($parent_msg)"
