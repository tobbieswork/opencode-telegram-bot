import fs from "node:fs";
import path from "node:path";

/** Tools the sandboxed RPC endpoint may execute (a safe subset of the worker toolset). */
export const TOOL_ALLOWLIST = ["read_file", "write_file", "grep", "glob", "exec"] as const;

/** True only for tool names in TOOL_ALLOWLIST. */
export function validateTool(tool: string): boolean {
  return typeof tool === "string" && (TOOL_ALLOWLIST as readonly string[]).includes(tool);
}

/**
 * True only when `p` resolves to a location inside `worktree`.
 * Rejects `../` escapes, absolute paths outside the worktree, and symlinks
 * that resolve outside. Relative paths are resolved against the worktree root.
 * For not-yet-existing files (write_file), the deepest existing ancestor is
 * realpath'd instead, so a symlinked parent directory is still caught.
 */
export function validatePath(p: string, worktree: string): boolean {
  if (typeof p !== "string" || p.length === 0 || typeof worktree !== "string" || worktree.length === 0) return false;
  const root = path.resolve(worktree);
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    return false; // worktree itself does not exist
  }
  const abs = path.isAbsolute(p) ? path.resolve(p) : path.resolve(root, p);
  // Lexical containment (catches ../ escapes and absolute paths outside).
  if (abs !== root && !abs.startsWith(root + path.sep)) return false;
  // Walk up to the deepest existing component (lstat: a dangling symlink counts as existing).
  let probe = abs;
  for (;;) {
    try {
      fs.lstatSync(probe);
      break;
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return false;
      probe = parent;
    }
  }
  let real: string;
  try {
    real = fs.realpathSync(probe);
  } catch {
    return false;
  }
  return real === realRoot || real.startsWith(realRoot + path.sep);
}

/**
 * Binaries that must never be the command of a sandbox `exec`:
 * - script interpreters (node, python, ...) accept full programs as arguments,
 *   so `exec("node -e \"...\"\")` would run arbitrary code outside the worktree
 *   (file reads, network exfiltration, child processes) and bypass every other
 *   guard in this module;
 * - shells (sh, bash, ...) via `-c` do the same;
 * - `env` could prefix any of the above (`env node -e ...`);
 * - `npx`/`pnpx` fetch and run arbitrary registry code.
 * Plain project tooling (git, grep, ...) is still allowed.
 */
const BLOCKED_EXECUTABLES: ReadonlySet<string> = new Set([
  "node",
  "nodejs",
  "deno",
  "bun",
  // package managers: `npm run <script>` / `npm install` execute package.json
  // lifecycle scripts through a shell, and `write_file` may edit package.json —
  // the same arbitrary-code-execution hole the interpreter ban above targets.
  "npm",
  "yarn",
  "pnpm",
  "tsx",
  "python",
  "ruby",
  "perl",
  "php",
  "lua",
  "luajit",
  // busybox exposes every applet (incl. sh) through one binary; installed on this box.
  "busybox",
  "sh",
  "bash",
  "zsh",
  "dash",
  "ksh",
  "env",
  "npx",
  "pnpx",
  // network egress (F4, 2026-12-17): these can read-then-exfiltrate any file
  // the bot user can read (verified e2e: `curl` passed and reached the
  // network from a scratch worktree). Legit HTTP from workers goes through
  // the webfetch tool, which is not sandbox-exec. `git` stays allowed: push
  // is banned below, and clone/fetch only ever pulls IN.
  "curl",
  "wget",
  "nc",
  "ncat",
  "ssh",
  "scp",
  "sftp",
  "rsync",
  "telnet",
  "ftp",
  // behavior-read + service-control + missed egress (F7, 2026-12-18, review of
  // PR #437, verified live e2e): binaries that read or control OUTSIDE the
  // worktree WITHOUT taking a path argument F5 could check — journalctl
  // (the bot's own journal = user conversations), crontab, systemctl /
  // systemd-run (the bot's own service!), dbus-send / busctl (system D-Bus),
  // dig / nslookup / whois / host / mtr / traceroute (DNS egress F4 missed),
  // sudo (privilege escalation), dd (of=/outside is an ATTACHED value F5
  // does not path-check). Legit workers need none of these.
  "journalctl",
  "crontab",
  "systemctl",
  "systemd-run",
  "dbus-send",
  "busctl",
  "dig",
  "nslookup",
  "whois",
  "host",
  "mtr",
  "traceroute",
  "sudo",
  "dd",
  "lftp",
  "socat",
  "msmtp",
  "sendmail",
  "swaks",
]);
/** Versioned interpreters: python3, python3.11, ... ("python" itself is in the set above). */
const VERSIONED_BLOCKED_EXECUTABLES = /^python\d/;

/** Strip one layer of surrounding single/double quotes from a token. */
function unquote(t: string): string {
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    return t.slice(1, -1);
  }
  return t;
}

/**
 * The basename of the executable a plain command would run. Skips leading
 * `VAR=value` environment assignments and a single layer of surrounding
 * quotes; returns "" when the command has no command token.
 */
export function commandExecutable(cmd: string): string {
  for (const token of cmd.trim().split(/\s+/)) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) continue;
    return unquote(token).split("/").pop() ?? "";
  }
  return "";
}

/**
 * True when `cmd` would run a script interpreter or shell — i.e. arbitrary
 * code execution that bypasses the worktree confinement (see BLOCKED_EXECUTABLES).
 */
/**
 * True when a blocked binary (interpreter, shell, env, npx, package manager)
 * appears ANYWHERE in the command — not only as the leading executable.
 * Rationale (F2 follow-up, 2026-12-14, review of PR #431): to EXECUTE a
 * blocked binary, its name must appear as a token in the command string —
 * `sh -c` resolves the command (and any argv-wrapping utility's payload:
 * `timeout 5 npm run x`, `xargs npm run x`, `nohup node -e 1`,
 * `strace -o /dev/null bash -c id`, ...) from tokens; aliases are not
 * expanded non-interactively, and `$(...)`/backticks — and, since F3
 * (2026-12-15), every other `$` form, since a bare `$VAR` can resolve as
 * the COMMAND WORD itself (`$SHELL -c id`, verified live e2e) — are
 * rejected by the metacharacter check — as is a backslash (F6: `cu\\rl`\n * would execute `curl`). A token scan therefore catches every
 * wrapper of a LITERALLY spelled blocked name, known or unknown.
 *
 * Accepted false positives (same documented trade-off as isGitPush):
 * harmless commands that MENTION a blocked name as a bare argument —
 * `echo npm install`, `grep -rn python3 src/` — are rejected too; rephrase
 * the pattern (e.g. `grep -rn 'np[m]' src/`) and the rejection message says
 * so.
 */
export function isBlockedExecutable(cmd: string): boolean {
  for (const token of cmd.trim().split(/\s+/)) {
    const base = unquote(token).split("/").pop() ?? "";
    if (base !== "" && (BLOCKED_EXECUTABLES.has(base) || VERSIONED_BLOCKED_EXECUTABLES.test(base))) return true;
  }
  return false;
}

/**
 * True when the command would run `git push` — directly (`git push`,
 * `git -C dir push`, `git -c key=val push`, `git --namespace foo push`,
 * `git --exec-path /x push`) or through a pass-through wrapper
 * (`xargs git push`, `timeout 5 git push`, `nohup git push`, ...): any
 * argv-wrapping utility can carry `git push` as its payload, so the `git`
 * token is looked for ANYWHERE in the command, not just as the executable.
 * (2026-12-14 follow-up: --namespace/--super-prefix/--exec-path were missing
 * from the value-taking flag set, so `git --namespace foo push` slipped
 * through — verified e2e: it pushed a namespaced ref to a real remote.) A push is the one git operation that leaves
 * the box (it reaches the remote); legit pushes run in the bot process (the
 * spec flow), never in a sandboxed worker script.
 *
 * Accepted false positives (deliberate trade-off, 2026-12-13): harmless
 * commands that mention the words as bare arguments — `echo git push`,
 * `grep git push file` — are now rejected too; the quoted form
 * (`echo "git push"`, `grep "git push" file`) is still allowed, and the
 * rejection message tells the caller to rephrase.
 */
export function isGitPush(cmd: string): boolean {
  const tokens = cmd.trim().split(/\s+/);
  for (let k = 0; k < tokens.length; k++) {
    const base = (unquote(tokens[k]).split("/").pop() ?? "");
    if (base !== "git") continue;
    // From the `git` token: skip global flags, then the subcommand must be `push`.
    let i = k + 1;
    while (i < tokens.length && tokens[i].startsWith("-")) {
      const flag = unquote(tokens[i]);
      // Global flags that take a value argument (separate token): -C <path>,
      // -c <key=value>, --git-dir/--work-tree/--namespace/--super-prefix <v>,
      // --exec-path <v> (optional value — consuming it is the conservative
      // reading: `git --exec-path push` then has no subcommand at all).
      // The attached `--flag=value` form carries its value and skips one.
      const valueTaking = ["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--exec-path"];
      if (valueTaking.includes(flag) && !tokens[i].includes("=")) i += 2;
      else i++;
    }
    if (unquote(tokens[i] ?? "") === "push") return true;
  }
  return false;
}

/**
 * True only when the command contains no shell metacharacters, i.e. it must be
 * a single plain command: no `;`, `|`, `&`, `>`, `<`, backticks, ANY `$`
 * (`$(...)`, `$VAR`, `${VAR}` — `&&`/`||` contain `&`/`|` and are covered),
 * no script interpreter, shell or package manager anywhere in the token
 * stream, and no `git push` — directly or wrapped (`xargs git push`, ...;
 * the one git operation that reaches the remote).
 *
 * F3 (2026-12-15, live e2e): only `$(` was blocked, so a bare `$VAR` could
 * resolve AS THE COMMAND WORD — with the bot env's `SHELL=/bin/bash`,
 * `$SHELL -c id` passed validation and executed arbitrary code. Every `$`
 * form is now rejected; accepted trade-off: legitimate `$` uses
 * (`awk '{print $1}'`, shell variables) are rejected too — rephrase.
 *
 * F4 (2026-12-17): network egress binaries (curl, ssh, nc, ...) joined the
 * blocklist and unquoted `~` home references are rejected — together they
 * close the read-then-exfiltrate chain (see isHomeRef, BLOCKED_EXECUTABLES).
 *
 * F6 (2026-12-18, live e2e): a BACKSLASH escapes the next character in sh,
 * so a blocked NAME can be spelled without ever appearing literally —
 * `cu\rl` executed a real network download and `gi\t push` ran a real
 * git push, both past the token scan. Every `\` is now rejected; accepted
 * trade-off: backslash in literal data (rare on Linux) is rejected too —
 * rephrase.
 */
/**
 * True when the command carries an UNQUOTED home reference: a token that
 * starts with `~` (`~`, `~/bin/tool`, `~user/.ssh`). `/bin/sh -c` expands
 * those to $HOME paths, so a sandboxed worker could read files outside the
 * worktree (verified e2e 2026-12-17: `cat ~/.git-credentials`). A quoted
 * `~` is literal data and stays allowed. Accepted residual (documented):
 * a `~` inside an assignment VALUE (`FOO=~/x cmd`) is not caught, because
 * the token starts with the variable name, not `~`.
 */
export function isHomeRef(cmd: string): boolean {
  return cmd.trim().split(/\s+/).some((t) => t.startsWith("~"));
}

/**
 * True when the command has a non-flag ARGUMENT that does not resolve
 * INSIDE `worktree` — an absolute path (`cat /etc/passwd`,
 * `cat /home/<user>/.git-credentials`), parent traversal (`ls ..`,
 * `head ../../etc/hosts`), or an in-worktree name that realpaths outside
 * through a symlink (`cat escape-link`).
 *
 * F5 (2026-12-18): F4 closed the read-then-exfiltrate chain's egress side
 * (network binaries) and its `~` read side (isHomeRef), but the absolute-path
 * read side stayed open — verified: validateExec alone passes
 * `cat /home/<user>/.config/gh/hosts.yml`, which carries no metacharacters,
 * names no blocked binary, and no `~` token, yet reads any file the bot user
 * can read into the worker's context. The worker's report is the remaining
 * egress (it reaches the higher-privilege manager agent — cf. the IPI
 * demarcation in src/reactions.ts). /bin/sh neither expands nor re-resolves
 * argument tokens, so containment is checked with the same lexical + realpath
 * logic validatePath applies to read_file/write_file/grep/glob — which also
 * catches symlink escapes. The two-step `ln -s /outside link` + `cat link`
 * escape is closed too, because `ln`'s own target argument is checked.
 *
 * Skipped: leading `VAR=value` assignments and the command word itself (its
 * basename is what isBlockedExecutable polices — `/usr/bin/git status` stays
 * legal); flag tokens (an attached `--flag=/path` value is not path-checked —
 * accepted residual, the same flags isGitPush walks); empty tokens. Quoted
 * tokens are UNQUOTED before the check: sh strips the quotes, so
 * `cat "/etc/passwd"` opens the file — the quotes are no protection.
 * Accepted false positives (same documented trade-off as isGitPush): a
 * quoted absolute path used as literal DATA (`echo "/etc/hosts"`) is
 * rejected — rephrase; and a relative argument is checked against the
 * worktree ROOT even when a sub-directory cwd is passed (rephrase with a
 * deeper relative or the worktree-absolute path).
 */
export function isOutsideWorktreeArg(cmd: string, worktree: string): boolean {
  if (typeof cmd !== "string" || cmd.length === 0) return false;
  if (typeof worktree !== "string" || worktree.length === 0) return true; // fail closed
  const tokens = cmd.trim().split(/\s+/);
  // Skip leading VAR=value assignments, then the command word (the executable).
  let k = 0;
  while (k < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[k])) k++;
  k++;
  for (; k < tokens.length; k++) {
    const raw = tokens[k];
    if (raw.startsWith("-")) continue; // flag / attached --flag=value (documented)
    const t = unquote(raw);
    if (t === "") continue;
    if (!validatePath(t, worktree)) return true;
  }
  return false;
}

export function validateExec(cmd: string): boolean {
  if (typeof cmd !== "string" || cmd.length === 0) return false;
  if (/[;|&<>`$\n\r\\]/.test(cmd)) return false;
  if (isBlockedExecutable(cmd)) return false;
  if (isGitPush(cmd)) return false;
  if (isHomeRef(cmd)) return false;
  return true;
}
