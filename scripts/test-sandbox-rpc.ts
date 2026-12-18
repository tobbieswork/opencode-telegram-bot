/**
 * Unit tests for src/sandbox/ — the Zero-Context-Workers RPC endpoint
 * (tool allowlist, path confinement, exec validation) and the HTTP server.
 *
 * Run:  npx tsx scripts/test-sandbox-rpc.ts
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TOOL_ALLOWLIST, validateTool, validatePath, validateExec, isOutsideWorktreeArg } from "../src/sandbox/allowlist.js";
import { startRpcServer, stopRpcServer } from "../src/sandbox/rpc-server.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

// ── fixtures ──────────────────────────────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sandbox-rpc-"));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), "sandbox-rpc-outside-"));
const wt = path.join(tmp, "worktree");
fs.mkdirSync(path.join(wt, "sub"), { recursive: true });
fs.writeFileSync(path.join(wt, "a.txt"), "hello world\nsecond line\n");
fs.writeFileSync(path.join(wt, "sub", "b.txt"), "nested file\n");
fs.writeFileSync(path.join(outside, "secret.txt"), "top secret\n");
fs.symlinkSync(path.join(outside, "secret.txt"), path.join(wt, "escape-link")); // symlink escape

// ── validateTool ─────────────────────────────────────────────────────────────
{
  check("validateTool('read_file') → true", validateTool("read_file") === true);
  check("validateTool('exec') → true", validateTool("exec") === true);
  check("validateTool('spawn_worker') → false", validateTool("spawn_worker") === false);
  check("validateTool('') → false", validateTool("") === false);
  check("every allowlist entry validates", TOOL_ALLOWLIST.every((t) => validateTool(t)));
  check("allowlist has exactly 5 tools", TOOL_ALLOWLIST.length === 5, JSON.stringify(TOOL_ALLOWLIST));
}

// ── validatePath ─────────────────────────────────────────────────────────────
{
  check("relative path inside worktree → true", validatePath("a.txt", wt) === true);
  check("nested relative path → true", validatePath("sub/b.txt", wt) === true);
  check("dot-dot that stays inside → true", validatePath("sub/../a.txt", wt) === true);
  check("not-yet-existing file inside → true", validatePath("sub/new-file.txt", wt) === true);
  check("../../etc/passwd → false", validatePath("../../etc/passwd", wt) === false);
  check("deep ../ escape → false", validatePath("../../../../etc/passwd", wt) === false);
  check("absolute path outside → false", validatePath("/etc/passwd", wt) === false);
  check("absolute outside sibling → false", validatePath(path.join(outside, "secret.txt"), wt) === false);
  check("absolute not-existing outside → false", validatePath(path.join(outside, "does-not-exist"), wt) === false);
  check("symlink pointing outside → false", validatePath("escape-link", wt) === false);
  check("absolute path inside worktree → true", validatePath(path.join(wt, "a.txt"), wt) === true);
  check("empty path → false", validatePath("", wt) === false);
}

// ── validateExec ─────────────────────────────────────────────────────────────
{
  check("'ls -la' → true", validateExec("ls -la") === true);
  // F4 (2026-12-17): network egress binaries close the read-then-exfiltrate chain
  check("'curl …' → false", validateExec("curl -s https://example.com") === false);
  check("'wget …' → false", validateExec("wget -q -O out.html https://example.com") === false);
  check("'nc …' → false", validateExec("nc example.com 80") === false);
  check("'ssh …' → false", validateExec("ssh user@example.com ls") === false);
  check("'scp …' → false", validateExec("scp a.txt user@example.com:/tmp/") === false);
  check("'rsync …' → false", validateExec("rsync -a src/ user@example.com:/dst/") === false);
  check("'socat …' → false", validateExec("socat TCP:example.com:80 -") === false);
  check("'sendmail …' → false", validateExec("sendmail user@example.com") === false);
  check("egress name as bare mention → false (documented FP)", validateExec("echo curl") === false);
  check("bracket rephrase of egress name → true", validateExec("grep -rn 'cu[rl]' src/") === true);
  // F4: unquoted ~ home references (tilde expands to $HOME, outside the worktree)
  check("'cat ~/secrets.txt' → false", validateExec("cat ~/secrets.txt") === false);
  check("'~/bin/tool' as command word → false", validateExec("~/bin/tool --flag") === false);
  check("'cat ~' bare tilde → false", validateExec("cat ~") === false);
  check("quoted '~' is literal data → true", validateExec('cat "~/.config"') === true);
  check("'echo hello world' → true", validateExec("echo hello world") === true);
  check("'ls; rm -rf /' → false", validateExec("ls; rm -rf /") === false);
  check("'echo $(whoami)' → false", validateExec("echo $(whoami)") === false);
  check("'ls | grep x' → false", validateExec("ls | grep x") === false);
  check("'ls && who' → false", validateExec("ls && who") === false);
  check("'ls || who' → false", validateExec("ls || who") === false);
  check("'echo hi > f' → false", validateExec("echo hi > f") === false);
  check("'ls\nrm -rf /' → false (newline injection)", validateExec("ls\nrm -rf /") === false);
  check("'ls\rrm -rf /' → false (carriage return)", validateExec("ls\rrm -rf /") === false);
  check("'cat < f' → false", validateExec("cat < f") === false);
  check("backtick command → false", validateExec("ls `whoami`") === false);
  check("'ls & sleep 1' → false", validateExec("ls & sleep 1") === false);
  // F3 (2026-12-15, live e2e): a bare $VAR can resolve AS THE COMMAND WORD —
  // with SHELL=/bin/bash in the bot env, `$SHELL -c id` passed validation
  // and executed real code. Every $ form is now rejected; legitimate $ uses
  // (awk fields, shell variables) are the accepted false positive — rephrase.
  check("'$SHELL -c id' → false (command word via $VAR)", validateExec("$SHELL -c id") === false);
  check("${SHELL} brace form → false", validateExec("${SHELL} -c id") === false);
  // F6 (2026-12-18, live e2e): sh strips a backslash before name resolution —
  // cu\rl executed a real curl download, gi\t push a real git push, past the
  // token scan. Every backslash is now a metacharacter.
  check("backslash-escaped blocked name → false", validateExec("cu\\rl -s x") === false);
  check("backslash-escaped git subcommand → false", validateExec("gi\\t push origin main") === false);
  check("backslash in data arg → false (accepted FP)", validateExec("echo a\\b") === false);
  // F7 (2026-12-18, live e2e): behavior-read / service-control / missed-egress
  // binaries that need no path argument — F5's arg check cannot see them.
  check("journalctl → false (reads bot journal)", validateExec("journalctl --user -n 100") === false);
  check("crontab -l → false", validateExec("crontab -l") === false);
  check("systemctl → false (bot service control)", validateExec("systemctl --user status opencode-bot") === false);
  check("dig → false (DNS egress)", validateExec("dig +short example.com") === false);
  check("dd → false (of= attached write-outside)", validateExec("dd if=x of=/tmp/y") === false);
  check("sudo → false", validateExec("sudo -n true") === false);
  check("host rephrase still allowed", validateExec("grep -rn 'hos[t]' src/") === true);
  check("'echo $HOME' → false (bare $VAR, even a harmless read)", validateExec("echo $HOME") === false);
  check("'awk {print $1}' → false (legit $ use — accepted FP)", validateExec("awk '{print $1}' f") === false);
  check("empty command → false", validateExec("") === false);
  // interpreter/shell ban: a plain `node -e "..."` carries no metacharacters,
  // so without this guard exec would run arbitrary code outside the worktree.
  check("'node -e' → false (interpreter)", validateExec('node -e "process.stdout.write(1)"') === false);
  check("'python3 -c' → false", validateExec('python3 -c "print(1)"') === false);
  check("'python -c' → false", validateExec('python -c "print(1)"') === false);
  check("'python3.11 -c' → false (versioned)", validateExec('python3.11 -c "print(1)"') === false);
  check("'bash -c' → false (shell)", validateExec('bash -c "id"') === false);
  check("absolute /usr/bin/node → false", validateExec("/usr/bin/node -v") === false);
  check("quoted binary → false", validateExec('"node" -v') === false);
  check("'env node' → false (env prefix bypass)", validateExec('env node -e "1"') === false);
  check("VAR=x python3 → false (assignment prefix)", validateExec('FOO=bar python3 -c "1"') === false);
  check("'tsx -e' → false (TS interpreter)", validateExec('tsx -e "1"') === false);
  check("'npx' → false (registry code)", validateExec("npx some-pkg") === false);
  check("busybox sh -c id -> false (applet shell)", validateExec("busybox sh -c id") === false);
  // package-manager ban (F2, 2026-12-13): `npm run <script>` / `npm install`
  // execute package.json scripts through a shell, and write_file may edit
  // package.json — arbitrary code execution, the interpreter ban's threat.
  check("'npm run x' → false (script execution)", validateExec("npm run test:unit") === false);
  check("'npm install' → false (lifecycle scripts)", validateExec("npm install left-pad") === false);
  check("'yarn add x' → false", validateExec("yarn add left-pad") === false);
  check("'pnpm i' → false", validateExec("pnpm i") === false);
  check("absolute /usr/bin/npm → false", validateExec("/usr/bin/npm run x") === false);
  // F2 follow-up (2026-12-14): the blocklist is a TOKEN SCAN — a blocked name
  // anywhere is rejected, which closes every argv wrapper (verified e2e:
  // `timeout 5 npm run pwn` and `xargs npm run pwn` executed real code).
  check("'timeout 5 npm run pwn' → false (wrapper + npm)", validateExec("timeout 5 npm run pwn") === false);
  check("'xargs npm run pwn' → false (wrapper + npm)", validateExec("xargs npm run pwn") === false);
  check("'nohup python3 -c 1' → false (wrapper + interpreter)", validateExec('nohup python3 -c 1') === false);
  check("'strace -o /dev/null node -e 1' → false (wrapper + interpreter)", validateExec("strace -o /dev/null node -e 1") === false);
  check("'setsid bash -c id' → false (wrapper + shell)", validateExec("setsid bash -c id") === false);
  check("VAR=node ls → true (assignment is not the binary)", validateExec("node=1 ls") === true);
  check("'git status' → true", validateExec("git status") === true);
  // git push ban: a push leaves the box (the remote); legit pushes run in the
  // bot process (spec flow), never in a sandboxed worker script.
  check("'git push origin main' → false", validateExec("git push origin main") === false);
  check("'git push' → false", validateExec("git push") === false);
  check("'git -C dir push' → false (global flag)", validateExec("git -C dir push") === false);
  check("'git -c k=v push' → false", validateExec("git -c k=v push") === false);
  check("VAR=x git push → false (assignment prefix)", validateExec("FOO=bar git push") === false);
  // F1 (2026-12-13): wrapped pushes — the ban used to only fire when `git`
  // was the executable, so any argv-wrapping utility carried a real push
  // through (verified e2e against a bare remote). `git` is now looked for
  // anywhere in the token stream.
  check("'xargs git push' → false (wrapper bypass)", validateExec("xargs git push") === false);
  check("'timeout 5 git push' → false (wrapper + duration)", validateExec("timeout 5 git push") === false);
  check("'nohup git push' → false (wrapper)", validateExec("nohup git push") === false);
  check("'nice git push' → false (wrapper)", validateExec("nice git push") === false);
  check("'stdbuf -oL git push' → false (wrapper + flag)", validateExec("stdbuf -oL git push") === false);
  check("VAR=x xargs git push → false (assignment + wrapper)", validateExec("FOO=bar xargs git push") === false);
  // F1 follow-up (2026-12-14): value-taking global flags were missing —
  // `git --namespace foo push` pushed a real namespaced ref (verified e2e).
  check("'git --namespace foo push' → false (value flag)", validateExec("git --namespace foo push") === false);
  check("'git --namespace=foo push' → false (attached value)", validateExec("git --namespace=foo push") === false);
  // --super-prefix: not a global option on this git (errors out — no push),
  // kept in the value-taking set anyway for git versions where it is.
  check("'git --super-prefix a push' → false (value flag, conservative)", validateExec("git --super-prefix a push") === false);
  check("'git --exec-path /x push' → false (value flag)", validateExec("git --exec-path /x push") === false);
  check("'git --exec-path=/x push' → false (attached value)", validateExec("git --exec-path=/x push") === false);
  check("'git --paginate log' → false? no: true (no-value flag)", validateExec("git --paginate log") === true);
  check("'xargs -I{} git push {}' → false (wrapper flags)", validateExec("xargs -I{} git push {}") === false);
  // Accepted false positives (documented in isGitPush): bare words are
  // rejected; the quoted form is still fine.
  check("'echo git push' → false (accepted FP, rephrase with quotes)", validateExec("echo git push") === false);
  check("'echo \"git push\"' → true (quoted argument)", validateExec('echo "git push"') === true);
  check("quoted grep pattern → true (no false positive)", validateExec('grep -rn "git push" src/') === true);
  // F2 follow-up (2026-12-14): a blocked name as a BARE argument is now
  // rejected too (token scan — the only way to EXECUTE a blocked binary is to
  // name it). Rephrase the pattern instead (bracket trick).
  check("'grep -rn python3 src/' → false (blocked name as argument)", validateExec("grep -rn python3 src/") === false);
  check("'grep -rn 'pyt[h]on3' src/' → true (rephrased pattern)", validateExec("grep -rn 'pyt[h]on3' src/") === true);
  check("'echo npm install' → false (blocked name as argument)", validateExec("echo npm install") === false);
  check("'git log' → true (subcommand not push)", validateExec("git log") === true);
  check("'git -C dir status' → true", validateExec("git -C dir status") === true);
}

// ── isOutsideWorktreeArg (F5, 2026-12-18) ────────────────────────────────────
{
  // The absolute-path read side F4 left open (validateExec alone passes all of these)
  check("F5 'cat /etc/passwd' → true", isOutsideWorktreeArg("cat /etc/passwd", wt) === true);
  check("F5 'cat <outside>/secret.txt' → true", isOutsideWorktreeArg(`cat ${outside}/secret.txt`, wt) === true);
  check("F5 'head -5 /home/x/.git-credentials' → true", isOutsideWorktreeArg("head -5 /home/x/.git-credentials", wt) === true);
  check("F5 'ls ..' → true (bare traversal)", isOutsideWorktreeArg("ls ..", wt) === true);
  check("F5 'ls ../..' → true", isOutsideWorktreeArg("ls ../..", wt) === true);
  check("F5 'grep -rn x /etc' → true", isOutsideWorktreeArg("grep -rn x /etc", wt) === true);
  check("F5 'find / -name id_rsa' → true", isOutsideWorktreeArg("find / -name id_rsa", wt) === true);
  check("F5 'touch /tmp/pwned' → true (write outside)", isOutsideWorktreeArg("touch /tmp/pwned", wt) === true);
  // sh strips the quotes — a quoted absolute path still opens the file
  check("F5 quoted absolute → true", isOutsideWorktreeArg('cat "/etc/passwd"', wt) === true);
  // a slash-free symlink name pointing outside (the two-step ln -s escape)
  check("F5 'cat escape-link' → true (symlink name)", isOutsideWorktreeArg("cat escape-link", wt) === true);
  // inside the worktree: relative, nested, traversal-that-stays, worktree-absolute
  check("F5 'cat a.txt' → false", isOutsideWorktreeArg("cat a.txt", wt) === false);
  check("F5 'cat sub/b.txt' → false", isOutsideWorktreeArg("cat sub/b.txt", wt) === false);
  check("F5 'sub/../a.txt' stays inside → false", isOutsideWorktreeArg("cat sub/../a.txt", wt) === false);
  check("F5 worktree-absolute inside → false", isOutsideWorktreeArg(`cat ${wt}/a.txt`, wt) === false);
  check("F5 'ls .' → false", isOutsideWorktreeArg("ls .", wt) === false);
  check("F5 not-yet-existing inside → false", isOutsideWorktreeArg("touch sub/new-file.txt", wt) === false);
  // the command word is not path-checked (its basename is blocklist-policed)
  check("F5 '/usr/bin/git status' → false", isOutsideWorktreeArg("/usr/bin/git status", wt) === false);
  check("F5 'FOO=bar cat a.txt' → false (assignment skipped)", isOutsideWorktreeArg("FOO=bar cat a.txt", wt) === false);
  // attached flag values stay unchecked (documented residual)
  check("F5 'git --exec-path=/x status' → false", isOutsideWorktreeArg("git --exec-path=/x status", wt) === false);
  // accepted FP (same convention as isGitPush): literal data with a slash
  check("F5 'echo \"/etc/hosts\"' → true (accepted FP, rephrase)", isOutsideWorktreeArg('echo "/etc/hosts"', wt) === true);
  check("F5 empty worktree → true (fail closed)", isOutsideWorktreeArg("cat a.txt", "") === true);
}

// ── RPC server ───────────────────────────────────────────────────────────────
{
  const { port, stop } = await startRpcServer("test-token", wt);
  check("server bound (port > 0)", port > 0, `port ${port}`);
  const base = `http://127.0.0.1:${port}`;

  async function rpc(body: unknown, token = "test-token"): Promise<{ status: number; json: any }> {
    const res = await fetch(`${base}/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    let parsed: any = null;
    try {
      parsed = await res.json();
    } catch {
      /* 401/405 have empty bodies */
    }
    return { status: res.status, json: parsed };
  }

  // valid read_file
  let r = await rpc({ tool: "read_file", params: { path: "a.txt" } });
  check("read_file valid path → 200", r.status === 200, `status ${r.status} ${JSON.stringify(r.json)}`);
  check("read_file returns content", r.json?.content === "hello world\nsecond line\n", JSON.stringify(r.json?.content));

  // write_file + read back
  r = await rpc({ tool: "write_file", params: { path: "sub/out.txt", content: "written\n" } });
  check("write_file → 200 ok:true", r.status === 200 && r.json?.ok === true, JSON.stringify(r.json));
  r = await rpc({ tool: "read_file", params: { path: "sub/out.txt" } });
  check("written file reads back", r.json?.content === "written\n", JSON.stringify(r.json?.content));

  // grep
  r = await rpc({ tool: "grep", params: { pattern: "hello", path: "a.txt" } });
  check("grep → 200 with 1 match", r.status === 200 && r.json?.matches?.length === 1, JSON.stringify(r.json));
  check("grep match contains pattern", String(r.json?.matches?.[0] ?? "").includes("hello"), JSON.stringify(r.json?.matches));

  // glob
  r = await rpc({ tool: "glob", params: { pattern: "*.txt", path: "." } });
  const files: string[] = r.json?.files ?? [];
  check("glob → 200", r.status === 200, `status ${r.status}`);
  check("glob finds a.txt and sub/b.txt", files.includes(path.join(wt, "a.txt")) && files.includes(path.join(wt, "sub", "b.txt")), JSON.stringify(files));

  // exec (valid)
  r = await rpc({ tool: "exec", params: { cmd: "echo sandbox-ok", cwd: "." } });
  check("exec valid cmd → 200", r.status === 200, `status ${r.status} ${JSON.stringify(r.json)}`);
  check("exec returns stdout", String(r.json?.stdout ?? "").includes("sandbox-ok"), JSON.stringify(r.json));

  // non-whitelisted tool → 403
  r = await rpc({ tool: "spawn_worker", params: {} });
  check("non-whitelisted tool → 403", r.status === 403, `status ${r.status}`);
  check("403 carries error string", typeof r.json?.error === "string", JSON.stringify(r.json));

  // path escape → 403
  r = await rpc({ tool: "read_file", params: { path: "../../../../etc/passwd" } });
  check("read_file path escape → 403", r.status === 403, `status ${r.status}`);
  r = await rpc({ tool: "read_file", params: { path: "escape-link" } });
  check("read_file symlink escape → 403", r.status === 403, `status ${r.status}`);
  r = await rpc({ tool: "write_file", params: { path: "../outside-write.txt", content: "x" } });
  check("write_file path escape → 403", r.status === 403, `status ${r.status}`);
  check("escape write did NOT happen", !fs.existsSync(path.join(tmp, "outside-write.txt")));

  // exec with metacharacters → 403
  r = await rpc({ tool: "exec", params: { cmd: "ls; rm -rf /", cwd: "." } });
  check("exec with metacharacters → 403", r.status === 403, `status ${r.status}`);
  r = await rpc({ tool: "exec", params: { cmd: "echo $(whoami)" } });
  check("exec with $() → 403", r.status === 403, `status ${r.status}`);
  r = await rpc({ tool: "exec", params: { cmd: "node -e \"process.stdout.write(1)\"" } });
  check("exec with interpreter → 403", r.status === 403, `status ${r.status}`);
  r = await rpc({ tool: "exec", params: { cmd: "git push origin main" } });
  check("exec git push → 403", r.status === 403, `status ${r.status}`);
  r = await rpc({ tool: "exec", params: { cmd: "ls", cwd: "../.." } });
  check("exec cwd outside worktree → 403", r.status === 403, `status ${r.status}`);

  // F5 (2026-12-18): path arguments outside the worktree → 403
  r = await rpc({ tool: "exec", params: { cmd: "cat /etc/passwd" } });
  check("exec absolute path outside → 403", r.status === 403, `status ${r.status} ${JSON.stringify(r.json)}`);
  r = await rpc({ tool: "exec", params: { cmd: "ls ../.." } });
  check("exec traversal outside → 403", r.status === 403, `status ${r.status} ${JSON.stringify(r.json)}`);
  r = await rpc({ tool: "exec", params: { cmd: "cat a.txt" } });
  check("exec inside worktree still → 200", r.status === 200, `status ${r.status}`);

  // wrong token → 401
  r = await rpc({ tool: "read_file", params: { path: "a.txt" } }, "wrong-token");
  check("wrong token → 401", r.status === 401, `status ${r.status}`);
  r = await rpc({ tool: "read_file", params: { path: "a.txt" } }, "");
  check("missing token → 401", r.status === 401, `status ${r.status}`);

  // malformed body → 400
  const bad = await fetch(`${base}/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-token" },
    body: "{not json",
  });
  check("malformed JSON → 400", bad.status === 400, `status ${bad.status}`);

  // non-POST → 405, unknown path → 404
  const get = await fetch(`${base}/rpc`, { headers: { authorization: "Bearer test-token" } });
  check("GET /rpc → 405", get.status === 405, `status ${get.status}`);
  const nf = await fetch(`${base}/other`, { headers: { authorization: "Bearer test-token" } });
  check("unknown path → 404", nf.status === 404, `status ${nf.status}`);

  stop();
  stopRpcServer();
}

// ── cleanup ───────────────────────────────────────────────────────────────────
fs.rmSync(tmp, { recursive: true, force: true });
fs.rmSync(outside, { recursive: true, force: true });

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nAll sandbox RPC checks passed.");
