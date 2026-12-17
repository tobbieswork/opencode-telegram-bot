# opencode-telegram-bot

Remotely drive a running **OpenCode** service from **Telegram**. Text the bot a
message, it runs it through OpenCode and sends the result back. Manage sessions,
directories, models, agents, and interrupt work — all from your phone.

```
Telegram  ←── long polling ──  this bot  ── @opencode/client ──  OpenCode service
   you                                (Node 20+)                  (the agent you already have)
```

No database, no framework — just `@opencode/client` + Node's built-in `fetch`.
The whole Telegram transport is ~130 lines you can read in one sitting.

## How it works

- The bot **discovers your running OpenCode background service** (or one you
  point it at) and talks to its HTTP API.
- Each Telegram chat is bound to its own **session + directory + model + agent**,
  persisted to `data/state.json` so a restart reattaches to the same session.
- Sending a plain message = send a prompt to that session. The bot waits until the
  session goes idle, then sends back the assistant's text (with OpenCode's internal
  `§N§` tags stripped) and a small `outcome · time` footer.
- Long-running work is **non-blocking**: the polling loop keeps reading Telegram
  updates while a prompt runs, so `/stop` always works.
- When the agent needs input, its **`question` tool** is relayed to you as
  **inline buttons**, one question at a time — tap an option or type your own
  answer. Answering the form on the OpenCode side is what un-blocks the session
  (a question that was never answered used to hang the whole task).
- When a tool needs a **permission** the agent doesn't already have, the bot
  relays the request as a card with buttons (`Duyệt 1 lần` / `Duyệt luôn` /
  `Từ chối`) — tap one to answer from Telegram, or answer in the terminal TUI;
  whichever comes first settles the other side.
- **Plan → build handoff**: after any successful turn that ends in `plan` mode,
  the bot offers a one-tap button that switches the session to `build` and
  executes the plan that is already in context.
- **Many sessions at once**: each Telegram **forum topic** is its own
  conversation with its own session, so several agents can work in parallel —
  and an optional **Manager agent** in the main chat splits your requests into
  tasks and hands them to worker sessions (see below).
- **Live activity line**: while a turn runs, one self-editing message shows
  what the agent is doing right now (`📖 Đang đọc src/bot.ts…`,
  `▶ Đang chạy npm test…`, then `✅` with elapsed time). Hidden with
  `OPENCODE_TG_ACTIVITY=0`.
- **Stickers & media**: you can send stickers, photos, voice notes and files —
  the caption is used as the prompt text. Media without a caption gets a short
  acknowledgement (the bot reads text, not pixels).
- **Command menu**: the bot registers its `/` commands with Telegram, so typing
  `/` in the chat autocompletes them.

## Prerequisites

- Node.js **20+** (built-in `fetch`).
- An **OpenCode** service running (`opencode service status` should show a URL).
- A **Telegram bot token** from [@BotFather](https://t.me/BotFather).

## Setup

```sh
cd opencode-telegram-bot
npm install
cp .env.example .env
```

Fill in `.env`:

1. **`TELEGRAM_BOT_TOKEN`** — from @BotFather (`/newbot`).
2. **`TELEGRAM_ALLOWED_USER_IDS`** — your numeric Telegram ID. Find it by
   messaging [@userinfobot](https://t.me/userinfobot). You can list several,
   comma-separated.
3. *(optional)* **`OPENCODE_DIRECTORY`** — working directory for new sessions
   (defaults to where you run the bot).

Then run:

```sh
npm start
```

On first run it prints the connected OpenCode URL/version and your bot's
`@handle`. Open that bot in Telegram and send `/help`.

> ⚠️ **Security.** This bot can run code on your machine. Always set
> `TELEGRAM_ALLOWED_USER_IDS` to yourself. Do **not** set
> `OPENCODE_TG_ALLOW_ANY=1` on an exposed network.

## Running as a systemd service (optional)

To keep the bot alive across restarts/logouts and auto-restart it on crash,
install the bundled user-level unit (it pins an absolute Node path, because
systemd's default PATH won't see nvm):

```sh
cp deploy/opencode-bot.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now opencode-bot
```

- Status/logs: `systemctl --user status opencode-bot`, `journalctl --user -u opencode-bot -f`
- Keep it running after you log out (needs sudo, once): `sudo loginctl enable-linger $USER`
- Before enabling, stop any manual `npm start`/`nohup` instance first, or two
  processes will fight over Telegram polling (409 conflicts in the log).
- After changing the Node version in nvm, update the pinned paths in the
  unit and `systemctl --user restart opencode-bot`.

### Keeping the bot token out of `.env`

The bot can run code on your machine, so its token is worth protecting. A
`TELEGRAM_BOT_TOKEN` in `.env` is plaintext and is inherited by every process
the bot starts, including the OpenCode service and the agents it runs. The bot
looks for the token in this order and uses the first it finds:

1. a **systemd credential** named `telegram-bot-token` (recommended)
2. a file named by **`TELEGRAM_BOT_TOKEN_FILE`**
3. **`TELEGRAM_BOT_TOKEN`** (the original behaviour, still works)

On start-up the log says which one was used (`Telegram token source: …`). It
also removes `TELEGRAM_BOT_TOKEN` from its own environment, so child processes
no longer inherit it even if you stay on `.env`.

Set up the systemd credential (user-level service; `systemctl --version` must
show 256 or newer for the encrypted form, otherwise use the plain-file form):

```sh
mkdir -p -m 700 ~/.config/opencode-bot

# Encrypted at rest (systemd >= 256). Paste the token when prompted:
read -rs TOKEN; printf %s "$TOKEN" | systemd-creds --user encrypt \
  --name=telegram-bot-token - ~/.config/opencode-bot/telegram-bot-token.cred; unset TOKEN

# …or a plain 0600 file (any systemd):
# read -rs TOKEN; (umask 077; printf %s "$TOKEN" > ~/.config/opencode-bot/telegram-bot-token); unset TOKEN

mkdir -p ~/.config/systemd/user/opencode-bot.service.d
cp deploy/opencode-bot.credential.conf ~/.config/systemd/user/opencode-bot.service.d/credential.conf
# edit credential.conf if you used the plain file (switch to the LoadCredential= line)
systemctl --user daemon-reload && systemctl --user restart opencode-bot
journalctl --user -u opencode-bot -n 20 --no-pager | grep "token source"   # expect: systemd-credential
```

Then delete the `TELEGRAM_BOT_TOKEN=` line from `.env` and restart once more
(the log warns while a plaintext copy is still there). If the `.env` file was
ever copied, backed up or committed, rotate the token with @BotFather
(`/revoke`). To go back, delete `credential.conf`, `daemon-reload`, restart.

## Usage

> 🇻🇳 Vietnamese user guide: [docs/user-guide.md](docs/user-guide.md)

Send any message to run it. Example:

```
you:   review the last commit and suggest fixes
bot:   …(typing)…
bot:   The last commit adds retry logic but…
       succeeded · 42.3s
```

### Commands

| Command | Description |
| --- | --- |
| `/help` | Show help + a tappable command menu |
| `/new` | Start a fresh session in the current directory |
| `/ls` | List recent sessions |
| `/use <id>` | Switch this chat to an existing session |
| `/dir [path]` | Show or set the working directory |
| `/browse [path]` | Browse folders with buttons and open a session there |
| `/models` | List available models |
| `/model <id>` | Set the model (also accepts `provider/id`) |
| `/variants [id]` | List/set the model's reasoning variant (default `xhigh`) |
| `/variant <name>` | Set the reasoning variant directly |
| `/agents` | List user-facing agents |
| `/agent <id>` | Set the agent (`build`, `general`, `explore`, `plan`) |
| `/mode` | Pick an operating mode via buttons — `build` / `plan` / `general` / `explore` |
| `/stop` | Interrupt the running task |
| `/history` | Show the last few messages of the current session |
| `/watch` | Open a self-updating card that follows the session while it works (alias `/live`) |
| `/context` | Photo of the current session — usage, files touched, last prompt |
| `/status` | Show what the bot is connected to |
| `/clear` | Reset this chat's session/dir/model/agent |
| `/queue [clear]` | List queued messages (with age) · `/queue clear` empties the queue |
| `/spawn <name> [dir]` | Create a worker: a new topic with its own session |
| `/board` | Status of every worker in this chat |
| `/kill [name]` | Stop a worker (in its topic: no name needed) · `/stopall` stops all |
| `/manager on\|off` | Turn the Manager agent on/off in the main chat |
| `/auto on\|off` | Manager dispatches on its own, or waits for your ✅ |
| `/wt` | In a worker topic: diff / merge / remove its git worktree |
| `/ask [claude\|gemini] <question>` | Second opinion from another model, in its own topic (see below) |
| `/note [text]` | Jot a note while the agent is busy (empty = view notes) |
| `/btw <question>` | Quick question on a temporary session, without touching the Manager's context |
| `/review [PR\|branch\|commit]` | Read-only code review using the `review-code` skill |
| `/prune [days]` | Clean up finished worker topics (default: older than 7 days) |
| `/usage` | Context usage per session, with a near-overflow warning |
| `/rotation` | Manager session rotation health (context floor + history) |
| `/health` | One line per background subsystem (OpenCode, bridge, scheduler, PR-watch, advisor, uptime, DNS heal): OK / warn / fail / off, with time of last success |
| `/vpn [up\|down]` | CADS VPN (openvpn3): no arg = status (+ intranet probe), `up` = connect, `down` = disconnect + stale-DNS fix. Owner only |
| `/schedule <spec> <prompt>` | Schedule a prompt to run automatically |
| `/spec` | List the `docs/sdd/` specs of the current git repo with progress; tap one to see its tasks (running comes later) |
| `/lang vi\|en` | Set the language: `vi` (Tiếng Việt) or `en` (English) |
| `/style [name]` | Set the reply style: `default` / `concise` / `explanatory` / `learning` / `proactive` (empty = view the list) |
| `/reboot` | Reboot the machine (2-step confirmation) |
| `/cmd <command>` | Run a shell command on the host (60s timeout); allow-list only |
| `/security [path]` | Security scan of a repo (read-only) — recon → 4 static disciplines → scoring → report; the report is sent to your private chat. `/<disc> [path]` runs one discipline. `[path] --dast <url> --roe <text>` adds live read-only DAST on the URL (second-step RoE confirmation; the RoE can only tighten the 5 rps / 10 s / 30 min / 5xx-burst limits) |
| `/sprint <url> <json>` | Authenticated, sprint-scoped DAST (IDOR/BOLA cross-tenant) on a live URL — needs ≥2 multi-tenant test accounts + a sprint checklist (two-step confirm; reuses the `/security` DAST gates; per-account request budget) |

### When OpenCode asks a question

If the agent hits a decision that needs your input, it uses its `question` tool.
The bot surfaces that as an inline keyboard, one question at a time:

```
bot:   ❓ Câu 1/1 · Pick
       Which number do you prefer?
       [One]  [Two]  [Three]  [✍️ Gõ tự do…]  [❌ Huỷ]
you:   (tap One)
bot:   ✅ Đã gửi câu trả lời cho OpenCode.
```

Multiple-choice answers are button taps; free-text answers are typed (tap
"Gõ tự do…" first). On the first prompt of each session the bot prepends a short
note telling the agent it's headless and should ask decisions via the `question`
tool (disable with `OPENCODE_TG_GUIDE=0`).

## Many sessions in parallel (topics + Manager)

Telegram **forum topics** turn one chat into many conversations. The bot treats
every topic as its own conversation — its own session, directory, model, agent,
`/stop`, and history — so you can keep several agents busy at the same time.

Topics work in a **private chat with the bot** when the bot has topic mode
(Bot API 9.3+; the bot logs `topics in private chats: on/off` at startup), or in a
**supergroup with Topics enabled**, where the bot must be an admin with the
*Manage topics* right.

```
📁 Chat with the bot
├─ General          ← you ⇄ Manager agent (or a normal session)
├─ 🟢 api-auth       ← worker: own session + directory (or git worktree)
├─ 🟡 fix-login      ← waiting for you (permission / question)
└─ ✅ write-tests    ← done
```

**By hand**: `/spawn api-auth ~/Code/app` creates a topic + session; just talk
in that topic. `/board` shows all of them; topic titles show live status
(🟢 running · 🟡 waiting for you · ✅ done · ❌ failed · ⏹ stopped).

**With the Manager**: `/manager on` in the main chat starts a Manager agent (an
OpenCode session with its own agent prompt). Tell it what you want; it picks
directories, splits the work, and dispatches it to workers through a small tool
bridge (a local MCP server inside the bot, bound to `127.0.0.1`, token-guarded,
registered only for the Manager's own folder). When workers finish, their
results are fed back to the Manager, which summarises them for you.

- **Approval**: by default (`/auto off`) every dispatch the Manager wants —
  a new worker or a follow-up — appears as a card: `✅ Giao` / `❌ Huỷ` /
  `⚡ Giao + bật auto`. With `/auto on` it dispatches on its own.
- **Permissions and questions** of a worker always go to *you*, in that
  worker's topic. The Manager never answers them.
- **Guard rails**: at most `OPENCODE_TG_MAX_WORKERS` busy workers per chat; a
  dispatch budget per user message stops Manager ↔ worker loops; workers may
  only run under `OPENCODE_TG_BROWSE_ROOTS` (symlinks resolved first).
- **Parallel edits in one repo**: a writing worker that would share a git
  checkout with another busy writer gets its **own worktree + branch**
  (`<repo>.worktrees/<name>`, branch `tg/<name>`). When it's done, the topic
  offers **Diff / Merge / Remove**. Merge only runs on a clean main checkout on
  the base branch and aborts cleanly on conflict; remove keeps unmerged branches.

## Second opinion: `/ask` (Claude / Gemini advisor)

`/ask <question>` sends a question to a **different model** — Claude Code
(`claude`) or Gemini (the Antigravity CLI, `agy`) — running on another machine
you own, and posts the answer in a new forum topic. Keep typing in that topic
to follow up; the agent resumes its own session. `/ask gemini <question>` picks
the agent; the Manager can do the same with its `consult` tool.

It is **advice only**: the agent runs read-only (plan mode, no commands, no
file edits) and answers from the context it is given.

```
bot (hub) ── HTTP over Tailscale ──▶ advisor daemon ──▶ claude -p / agy -p
          ◀──────────── {answer, sessionId} ──────────────────
```

Setup, once, on the machine that has `claude` and/or `agy` logged in
(macOS or Linux, Tailscale running on both machines):

```bash
cd advisor-daemon && ./install.sh     # prints ADVISOR_URL + ADVISOR_TOKEN
```

Put those two lines in the bot's `.env`, restart the bot, then check the link
from the bot machine with `npm run advisor:doctor` (`--live` asks each agent one
question). Details, options and security notes: [`advisor-daemon/README.md`](advisor-daemon/README.md).

## Configuration

All settings are environment variables (see `.env.example`).

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | ✅\* | — | Bot token from @BotFather. Plaintext in `.env`; see [Keeping the bot token out of `.env`](#keeping-the-bot-token-out-of-env) for safer options |
| `TELEGRAM_BOT_TOKEN_FILE` | | — | Path to a file holding the token (chmod 600). Wins over `TELEGRAM_BOT_TOKEN`; a systemd credential wins over both |
| `TELEGRAM_ALLOWED_USER_IDS` | ✅\* | — | Comma-separated numeric user IDs |
| `OPENCODE_TG_ALLOW_ANY` | | off | `1` = allow any user (**not recommended**) |
| `OPENCODE_DIRECTORY` | | `process.cwd()` | Working dir for new sessions |
| `OPENCODE_SERVICE_URL` | | auto-discover | Explicit OpenCode service URL |
| `OPENCODE_SERVICE_USER` / `OPENCODE_SERVICE_PASSWORD` | | — | Basic-auth creds for an explicit service |
| `OPENCODE_DEFAULT_AGENT` | | — | Agent for new sessions |
| `OPENCODE_DEFAULT_MODEL_ID` + `OPENCODE_DEFAULT_MODEL_PROVIDER` | | — | Model for new sessions |
| `STATE_FILE` | | `./data/state.json` | Where per-chat state is stored |
| `TELEGRAM_REPLY_MAX_LEN` | | `4000` | Max chars per outgoing message |
| `OPENCODE_TG_GUIDE` | | on | `0` = don't prepend the "ask via question tool" note to new sessions |
| `OPENCODE_TG_LANGUAGE` | | on | `0` = don't set the per-session "reply in the user's language" instruction (and remove it from sessions that have it) |
| `OPENCODE_TG_REMIND` | | on | `0` = don't re-send unanswered questions/permissions |
| `OPENCODE_TG_REMIND_BASE_MS` | | `300000` | Delay before the first reminder (ms, min 1000) |
| `OPENCODE_TG_REMIND_FACTOR` | | `2` | Backoff multiplier between reminders (min 1) |
| `OPENCODE_TG_REMIND_MAX` | | `4` | Reminders per prompt before the bot stops nudging (the prompt stays pending) |
| `OPENCODE_TG_BROWSE_ROOTS` | | home dir | Comma-separated dirs the `/browse` browser may walk — and where workers may run |
| `OPENCODE_TG_MAX_WORKERS` | | `5` | Max busy (running/waiting) workers per chat |
| `OPENCODE_TG_SECURITY_RUN_MAX_MINUTES` | | `60` | Wall-clock budget for a single `/security` run (minutes, min 1) |
| `OPENCODE_TG_DAST_HOSTS` | | — | DAST host allowlist (comma-separated hostnames); empty = no name-level gate (the resolved-address gate + denylist still apply) |
| `OPENCODE_TG_DAST_DENY` | | — | DAST denylist (comma-separated hostnames or IPv4 CIDRs); beats the allowlist and any RoE opt-in |
| `OPENCODE_TG_DAST_DEFAULT_RPS` | | `5` | DAST default rate (rps) when the RoE states none — capped at the S3 ceiling of 5 |
| `OPENCODE_TG_SPRINT_BUDGET_DEFAULT` | | `200` | DAST sprint (T3): default per-account request budget when the owner states none (clamped 1..500) |
| `OPENCODE_TG_WORKTREE` | | `auto` | Worktree isolation for writing workers: `auto` / `always` / `off` |
| `OPENCODE_TG_MANAGER_DIR` | | `./data/manager` | Where each chat's Manager session and agent file live |
| `OPENCODE_TG_BRIDGE_PORT` | | random | Port of the Manager's local MCP bridge |
| `OPENCODE_TG_DASHBOARD_PORT` | | `0` (off) | Port of the read-only web dashboard (Login with Telegram, OIDC); `0` = disabled. Binds `127.0.0.1`; reach it via `tailscale serve` |
| `OPENCODE_TG_DASHBOARD_PUBLIC_URL` | | — | Public base URL of the dashboard (no trailing slash) — the OIDC `redirect_uri` origin, e.g. `https://ubuntu.taile3e331.ts.net` |
| `OPENCODE_TG_DASHBOARD_CLIENT_ID` | | bot id | OIDC client id override; defaults to the bot own numeric Telegram id |
| `OPENCODE_TG_DASHBOARD_CLIENT_SECRET` | | — | OIDC client secret from BotFather (Login Widget); login fails until set |
| `OPENCODE_TG_OFFICE` | | off | `1` = enable the office view (pixel-art control room Mini App). The server only starts when this is on AND a port is set |
| `OPENCODE_TG_OFFICE_PORT` | | `0` (inactive) | Port of the read-only office HTTP server (binds `127.0.0.1`; reach it via Tailscale Serve). `0` = no server even when `OPENCODE_TG_OFFICE=1` |
| `OPENCODE_TG_OFFICE_URL` | | — | Public HTTPS base URL of the office server (no trailing slash) — used by the `/office` command's button; the server itself does not need it |
| `OPENCODE_TG_OFFICE_WRITE` | | off | `1` = enable the office write endpoints (answer a waiting question from the room). When off they answer 403 `writes_disabled` and the app hides the write UI |
| `OPENCODE_TG_WORKING` | | on | `0` = hide the "working…" line shown in the main chat while the Manager works |
| `OPENCODE_TG_AUTO_CLOSE` | | on | `0` = keep a worker's topic open when the worker finishes |
| `OPENCODE_TG_AUTO_PURGE_DAYS` | | `14` | At startup, fully retire (delete topic + worktree + session + state) finished workers untouched for more than N days — the /prune policy applied automatically. `0` = disable (finished topics are only closed and cleaned up via /prune) |
| `OPENCODE_TG_RECOVER_OVERFLOW` | | off | `1` = respawn a worker once (same directory, with the original task and git evidence) when it overflows. Spends tokens and runs a write agent unattended |
| `OPENCODE_TG_DELETE_TOPICS` | | off | One-shot maintenance hook: comma-separated `chatId:threadId` topics to delete at startup — for orphaned topics the bot lost track of (Bot API cannot list topics). Topics still in state are skipped; idempotent. Remove the var when done |
| `OPENCODE_TG_RICH` | | off | `1` = send rich (server-side GFM) replies |
| `OPENCODE_TG_STREAM` | | off | `1` = stream live drafts while the agent answers |
| `OPENCODE_TG_WATCH` | | on | `0` = turn off the `/watch` live card. **No effect while `OPENCODE_TG_STREAM` is on** (the two live views are mutually exclusive) |
| `OPENCODE_TG_WATCH_INTERVAL_MS` | | `3000` | How often the `/watch` card may be edited, ms (accepted 2000–5000; group chats are floored at 5000) |
| `OPENCODE_TG_WATCH_MAX_MIN` | | `10` | How long a `/watch` card may run before it freezes, minutes |
| `OPENCODE_TG_SPEC` | | on | `0` = turn off the `/spec` command (list + detail of `docs/sdd/` specs) |
| `OPENCODE_TG_REACT` | | off | `1` = reaction UX: react to a worker's report to act on it, and the bot reacts to prompts and results (needs `message_reaction` updates) |
| `OPENCODE_TG_BUSY_MODE` | | `ask` | Message sent while a turn runs: `ask` = busy reply with Queue/Steer/note buttons, `queue` = auto-enqueue (no tap), `off` = today's behaviour |
| `OPENCODE_TG_UPLOADS` | | off | `1` = accept document/photo uploads and attach their path to the prompt |
| `OPENCODE_TG_UPLOAD_MAX_MB` | | `20` | Per-file upload cap in MB (Telegram Bot API ceiling is 20) |
| `OPENCODE_TG_UPLOAD_TTL_DAYS` | | `7` | Days before saved uploads are cleaned up |
| `OPENCODE_TG_ASR` | | off | Sidecar base URL (e.g. `http://127.0.0.1:43101`); set to enable voice → transcript (Qwen3-ASR), off = text-only decline |
| `OPENCODE_TG_ASR_TOKEN` | | empty | `X-ASR-Token` for the sidecar (leave empty in dev mode) |
| `OPENCODE_TG_ASR_MAX_S` | | `120` | Voice duration cap in seconds (D7: RTF 0.66 on this CPU) |
| `OPENCODE_TG_ASR_MAX_B` | | `5242880` | Voice byte cap (matches the sidecar 413 threshold) |
| `OPENCODE_TG_USAGE_WARN_PCT` | | `80` | `/usage` warns when a session's context passes this percent |
| `OPENCODE_TG_USAGE_MAX_ROWS` | | `10` | Max sessions listed by `/usage` |
| `OPENCODE_TG_USAGE_ACTIVE_HOURS` | | `24` | Only sessions active within this many hours appear in `/usage` |
| `OPENCODE_TG_SCHEDULE` | | on | `0` = turn `/schedule` off |
| `OPENCODE_TG_TIMEZONE` | | system | IANA timezone used to read schedule times (invalid values fall back to the default with a warning) |
| `OPENCODE_TG_MAX_SCHEDULES` | | `10` | Max schedules per chat |
| `OPENCODE_TG_SCHEDULE_GRACE_MIN` | | `60` | Minutes after a missed run during which it may still fire |
| `OPENCODE_TG_SCHEDULE_TIMEOUT_MIN` | | `30` | Minutes before a scheduled run is treated as timed out |
| `OPENCODE_TG_ROTATION_AUTO_FLOOR_K` | | `110` | Auto-rotate the Manager's session when its context floor passes this many thousand tokens |
| `OPENCODE_TG_ROTATION_CONFIRM_FLOOR_K` | | `90` | Between this and the auto threshold, offer a confirm button when the Manager is idle |
| `OPENCODE_TG_ROTATION_MIN_INTERVAL_H` | | `24` | Minimum hours between two rotations |
| `OPENCODE_TG_ROTATION_CONFIRM_REPROMPT_H` | | `12` | Minimum hours before the rotation confirm is offered again |
| `OPENCODE_TG_PR_WATCH` | | off | `1` = poll GitHub for pull-request changes |
| `OPENCODE_TG_PR_WATCH_REPO` | | — | Repository to watch, `owner/repo` (empty keeps the watcher off even when enabled) |
| `OPENCODE_TG_PR_WATCH_INTERVAL_MS` | | `300000` | Poll interval in ms (min 60000) |
| `OPENCODE_TG_UPTIME_MONITOR` | | on | `0` = don't nudge about rebooting after long uptime |
| `OPENCODE_TG_UPTIME_THRESHOLD_DAYS` | | `30` | Uptime in days before the reboot nudge |
| `OPENCODE_TG_UPTIME_REMIND_INTERVAL_DAYS` | | `3` | Days before the nudge repeats after a snooze |
| `OPENCODE_TG_REBOOT_DELAY_MS` | | `15000` | Delay between confirming `/reboot` and the reboot, so the reply gets delivered (min 1000) |
| `OPENCODE_TG_DISK_WARN_FREE_GB` | | `10` | `/health` disk line: warn when the filesystem free space drops below this many GiB |
| `OPENCODE_TG_DNS_HEAL` | | on | `0` = turn off the stale-VPN-DNS self-heal (restarts `systemd-resolved` after repeated fetch failures) |
| `OPENCODE_TG_DNS_STALE_IP` | | — | The VPN DNS server IP that lingers after an unclean VPN stop (empty keeps the heal off) |
| `OPENCODE_TG_DNS_HEAL_MIN_FAILURES` | | `3` | Consecutive network failures before a heal may run |
| `OPENCODE_TG_DNS_HEAL_COOLDOWN_MS` | | `600000` | Minimum gap between two heals, in ms |
| `OPENCODE_TG_DNS_FALLBACK` | | `1.1.1.1,8.8.8.8` | Comma-separated public DNS servers for the in-process fallback resolver (used when system DNS is broken but the internet is up); empty string disables the fallback |
| `OPENCODE_TG_VPN_PROFILE` | | `/home/phatnd12/vpn-profiles/phatnd12-CADS.ovpn` | openvpn3 profile used by `/vpn up` |
| `OPENCODE_TG_NEXT_STEPS` | | on | Rule-based next-step buttons when a turn ends (Review / Board / New session, keep context); `0` disables (behaves exactly as before) |
| `OPENCODE_TG_SUGGEST` | | off | Quick replies: ask the model to end a reply with `[OPTIONS: …]` buttons; `1`/`true`/`on` enables (off = identical to before) |
| `OPENCODE_TG_NEXT_MIN_SECS` | | `90` | Min turn length (s) for the Review button on a plain session |
| `ADVISOR_URL` + `ADVISOR_TOKEN` | | off | Advisor daemon URL + shared token — both set turns `/ask` on (old names `MAC_ADVISOR_*` still work) |
| `ADVISOR_DEFAULT_AGENT` | | `claude` | Agent for `/ask` / `consult` when none is named: `claude` or `gemini` |

\* required unless `OPENCODE_TG_ALLOW_ANY=1`.

## Running it in the background

It's a single long-running Node process. Pick whatever you like:

```sh
# tmux / screen
tmux new -s ocbot 'npm start'

# nohup
nohup npm start > bot.log 2>&1 &

# systemd (user unit) — create ~/.config/systemd/user/opencode-tg.service
#   [Service] WorkingDirectory=/path/to/opencode-telegram-bot
#   [Service] ExecStart=/usr/bin/npm start
```

Then `systemctl --user enable --now opencode-tg`.

## Development

```sh
npm run typecheck   # strict tsc, no emit
npm run test:unit   # fast checks, no service needed (incl. topics, bridge, worktrees, orchestrator)
npm run smoke       # drive the bot through a mock Telegram + real OpenCode
npm run smoke:multi # parallel topics + Manager + approval against real OpenCode (a few minutes)
npm run dev         # same as start
```

`npm run smoke` needs no bot token: it connects to your real OpenCode service,
sends a canned prompt, and prints every message it *would* send to Telegram —
a quick way to verify the whole loop.

## Troubleshooting

- **`TELEGRAM_BOT_TOKEN ... 401`** — wrong token; check `.env`.
- **Bot never replies to me** — is your numeric ID in `TELEGRAM_ALLOWED_USER_IDS`?
- **`Directory does not exist`** — fix `OPENCODE_DIRECTORY` or send `/dir <path>`.
- **Can't find the OpenCode service** — check `opencode service status`, or set
  `OPENCODE_SERVICE_URL` (and user/password) explicitly.
- **`429` warnings in the log** — you're hitting Telegram's rate limit; the bot
  backs off automatically.
- **`⚠️ Cannot connect to OpenCode` / "Transport: fetch failed"** — the bot could
  not reach the OpenCode service. It now **retries transient blips** and
  **re-discovers the service automatically** (the service restarts on a new
  port). If it still fails, start the service (`opencode service`) and check
  `opencode service status`.

## Contributing

Contributions are welcome — see **[CONTRIBUTING.md](./CONTRIBUTING.md)** for the
workflow (fork → branch → PR) and the project conventions. In short:

- Fork, branch, make a focused change.
- `npm run typecheck` must pass — it's enforced by **CI** on every push and PR.
- Keep it **dependency-free and small** (just `@opencode/client` + Node `fetch`).
- Open a PR and describe *why*.

We follow a [Code of Conduct](./.github/CODE_OF_CONDUCT.md); new code is released
under the [MIT license](./LICENSE).

## Project layout

```
src/
  index.ts      entrypoint: config → connect → poll
  config.ts     env loading + validation
  opencode.ts   OpenCode control wrapper (sessions, prompts, models, agents)
  fsbrowser.ts  directory listing for the /browse picker
  telegram.ts   Telegram Bot API client (long polling, forum topics)
  bot.ts        update polling + routing; inflight/queue guards; wiring to feature modules
  commands/     feature modules — one file per command family (commands, callbacks, keyboards)
  conv.ts       conversation keys: a chat, or one forum topic in it
  orchestrator.ts  worker topics, the Manager agent, approvals, worktree actions
  mcp-bridge.ts tiny MCP server the Manager calls to steer workers
  ask.ts        /ask — the user's side of the advisor
  advisor/      advisor threads (topic ↔ agent session), HTTP client, agent catalog
  worktree.ts   git worktree isolation for parallel writers
  state.ts      JSON persistence of per-conversation state (+ event→conversation routing)
  format.ts     escaping / tag-stripping / chunking
  logger.ts     tiny timestamped logger
advisor-daemon/  the advisor daemon (runs on the agent machine) + install/uninstall
  agents/       one adapter per agent CLI (claude, agy)
scripts/
  advisor-doctor.ts  checks the bot → advisor link (npm run advisor:doctor)
  smoke.ts      token-free end-to-end smoke test
  smoke-multi.ts  end-to-end test of topics + Manager
  test-*.ts     unit checks (npm run test:unit)
```

## License

[MIT](./LICENSE) © Tobbies Nguyen
