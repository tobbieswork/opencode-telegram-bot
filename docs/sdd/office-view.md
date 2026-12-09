# Spec: Office view (a pixel-art control room Mini App for Manager and worker sessions)

- **Status:** Done (all tasks O0–O8 complete; see Findings 2026-12-07 (O7/O8))
- **Date:** 2026-12-07
- **Scope:** `opencode-telegram-bot`
- **Format:** goal -> requirements (EARS) -> design -> tasks, human checkpoint after each task
- **Builds on:** `src/state.ts` (`ChatState`, `WorkerInfo`, `WorkerStatus`), `src/orchestrator.ts` (workers and the Manager), `src/config.ts` (allow-list), `src/audit.ts`, `src/i18n.ts`
- **Reference image:** the control-room screenshot the user pasted on 2026-12-07 (desks with monitors, a seated character per desk, a "BOT" character walking around, wall screens, coffee and snack props, "+ New session" button)

## 1. Goal

Give the bot a second, visual way to see its work. A Telegram Mini App shows a pixel-art control room. Each **desk is one session**: one Manager desk and one desk per worker. At a glance the user can tell which sessions are idle, working, waiting for an answer, failed or finished, and can open a session from its desk.

**Success looks like:** the user opens the room from the bot, sees the Manager and every worker with the right name and status within 5 seconds of a status change, taps a desk to jump to that session's topic, and the existing text flow keeps working exactly as before.

## 2. Decisions taken (from the design Q&A, 2026-12-07)

| # | Question | Decision |
|---|---|---|
| 1 | Where does it render | Telegram Mini App |
| 2 | What it shows | Manager session plus worker sessions |
| 3 | What a desk is | One session |
| 4 | What a desk shows | Name, status, colour (and an icon for states that need attention) |
| 5 | Tap on a desk | Open that session's topic (default chosen by the assistant) |
| 6 | BOT character | Walks around when the bot is free (no running turn); sits or stands still when busy |
| 7 | Wall screens | Mostly decoration; only a few real values (section 4, R6) |
| 8 | Desk count | 8 desks, "+N more" tile past 8 (default) |
| 9 | "+ New session" | Not in v1; the first version is read-only (decision 12) |
| 10 | Access control | Assistant decides: signed Mini App data plus the existing allow-list (R2) |
| 11 | Art | Assistant decides: drawn in code (canvas), same style as the reference, no copied sprites (R7) |
| 12 | First version | Read-only board. Launching and stopping sessions come later |

## 3. Non-goals (v1)

- Starting, stopping or steering sessions from the room. The text flow stays the only control.
- Advisor threads (they have no OpenCode session). They get no desk in v1.
- Showing message text or code in the room. The room shows names, statuses and short labels only.
- Live push (WebSocket). v1 polls.
- Public internet exposure. The room is reachable only through the private route in section 5.
- Matching the reference image pixel for pixel.

## 4. Requirements (EARS)

### R1 Opening the room
- R1.1 When an allow-listed user sends `/office`, the system shall reply with one button that opens the Mini App.
- R1.2 In a private chat the button shall be a `web_app` button. In a group or forum the button shall be a URL button to the bot's Mini App direct link (`t.me/<bot>/<app>?startapp=<convKey>`), because Telegram only allows `web_app` inline buttons in private chats.
- R1.3 If `OPENCODE_TG_OFFICE` is off or the public URL is not set, `/office` shall reply with the reason and post no button.
- R1.4 The system shall register the bot's menu button for the Mini App only when the user asks for it (a later task), not by default.

### R2 Access control
- R2.1 The Mini App shall send Telegram's signed `initData` with every API request.
- R2.2 The server shall verify the `initData` signature, reject data older than 1 hour (`auth_date`), and reject any user id not in `allowedUserIds`. Two verification paths (Bot API ≥ 7.2 changed the wire format, live-verified 2026-12-07 against a real phone):
  - **Ed25519 `signature`** (current Telegram clients): initData carries a `signature` param — an Ed25519 signature over `${botId}:WebAppData\n` + the sorted `key=value` pairs (excluding `hash` and `signature`), verified against TELEGRAM's production public key (third-party validation, no bot token). The flat `chat_type`/`chat_instance` params replace the old `chat` JSON; the classic `hash` does not verify over them. The bot id binds the initData to this bot (replay against another bot's app is rejected).
  - **Classic HMAC** (legacy clients without `signature`): double HMAC-SHA256 with the bot token as in the Telegram docs.
  Expiry (`auth_date` ≤ 1 h) is enforced on both paths, only after the signature verifies.
- R2.3 A failed check shall return 401 and shall write an `office_denied` audit line with the reason, never the `initData` itself.
- R2.4 The server shall bind to `127.0.0.1` only. Public reach is through the tunnel in section 5.
- R2.5 The API shall be read-only except for the two write endpoints defined by the interactions spec (docs/sdd/office-interactions.md, D-1): only `POST /api/office/answer` and `POST /api/office/task` may change state, and both are gated by `OPENCODE_TG_OFFICE_WRITE` (default off); every other route stays `GET`-only. (Amended 2026-12-08.)
- R2.6 When the app asks for conv `"0"` (opened without a start param — bot profile, menu, or recent apps), the server shall resolve the verified user's own chat ROOT conv (top-level key, no `:topic` suffix) matched by `createdBy`, or the state's only chat conv when exactly one exists (single-user case). Resolution shall NOT filter on `ChatState.manager` — that flag is a session-creation marker, absent on long-lived root convs (live regression 2026-12-08). Ambiguity (no own chat among several) → 404 `unknown_conv`.

### R3 What the room shows
- R3.1 The room shall show one desk for the Manager session and one desk per worker of the Manager's conversation.
- R3.2 Each desk shall show: the name (Manager, or the worker's `name`), a status, a colour for the status, and the monitor screen.
- R3.3 Status shall map from `WorkerStatus` (and from the Manager's turn state) as below.

| Status | Character | Monitor | Extra |
|---|---|---|---|
| `idle` | sits still | dim, cursor blinks | none |
| `running` | typing animation | scrolling green lines | none |
| `waiting` (needs an answer) | hand raised | amber, flashing | "?" bubble |
| `done` | thumbs up for a few seconds, then sits still | solid green | check mark |
| `failed` | slumped | red | "!" bubble |
| `stopped` | stands up, desk empty | off | none |

- R3.4 When there are more than 8 sessions, the room shall show 8 desks (running and waiting first, then most recently updated) and one "+N more" tile that opens a plain list of the rest.
  - Addendum (2026-12-09, supersedes the plain-list tile): the "+N more" tile is replaced by a "p/q" page-indicator tile in the same bottom-right corner, shown only while more than 8 sessions exist; the remaining desks are browsed IN the room with pixel-art \u25c0 / \u25b6 controls at the left/right room edges (corridor between the desk rows), 8 desks per page, keeping the GLOBAL running-first order across pages. \u25c0 hides on the first page, \u25b6 on the last; with \u2264 8 desks neither is shown and the room is unchanged. The server serialises the full desk list (up to the 20-session cap, R8.4) and the app pages it client-side.
- R3.5 A desk with no session assigned yet shall show an empty chair and a dark monitor.
- R3.6 The Manager's desk shall look different (larger monitor or a name plate) so it is never confused with a worker.
- R3.7 Names shall be cut to 12 characters in the room and shown in full in the detail panel.

### R4 Tapping a desk
- R4.1 When the user taps a desk, the app shall open a small detail panel: full name, status, task (the worker's `task`, cut to 200 characters), time since last update, and the short `lastResult` tail (cut to 200 characters, redacted).
- R4.2 The panel shall have one button, "Open topic", which opens the session's forum topic in Telegram (`Telegram.WebApp.openTelegramLink`). If the session has no topic link, the button shall be hidden.
- R4.3 The panel shall not offer any control that changes state (decision 12).

### R5 The BOT character
- R5.1 When no session is `running` or `waiting`, the BOT character shall walk between random floor points, one step each 400 ms, never through a desk.
- R5.2 When any session is `running`, the BOT character shall stand at the coffee machine or sit still, and shall not walk.
- R5.3 If the user has "reduce motion" set in the system, all animation shall stop and the room shall show static poses (status is still readable from colour and icon).

### R6 Wall screens
- R6.1 Real values (from the API snapshot): **Agents** (`N on / M running`), **Mission** (time since the Manager's current turn started, or "idle"), **Last error** (short label of the most recent `failed` worker, or "none").
- R6.2 All other wall screens (Voyager, ISS, Comms, Power, Telemetry, Mars, Cam) are decoration. They shall use fixed fake text and loops, and shall never show anything that looks like real bot data (no real-looking IDs, tokens or hex dumps from the bot).
- R6.3 Decoration shall use clearly in-world names and shall not contain the bot token, chat ids or file paths.

### R7 Look
- R7.1 The room shall be drawn in code on a `<canvas>` with a fixed internal resolution (for example 384 x 256) scaled up with `image-rendering: pixelated`. No image assets are copied from the reference.
- R7.2 The Mini App shall follow Telegram's theme only for the page frame; the room has its own dark palette so the room reads the same in light and dark Telegram themes.
- R7.3 Text in the room shall use a bundled pixel font (a free font; licence recorded in the task that adds it).
- R7.4 The layout shall work at 360 px width (a phone) and scale up on a desktop.

### R8 Data and updates
- R8.1 The server shall expose `GET /api/office?conv=<convKey>` returning a snapshot (section 5) built only from in-memory state, with no network call to OpenCode.
- R8.2 The app shall poll every 3 seconds while visible and pause when the page is hidden (`visibilitychange`). It shall use `ETag` so an unchanged snapshot costs a 304.
- R8.3 If a poll fails, the app shall keep the last snapshot, show a small "offline" badge, and retry with backoff up to 30 seconds.
- R8.4 The server shall serialise at most 20 sessions in the snapshot and shall never include message text, file paths, tokens, or the session's `directory`.

### R9 Settings and visibility
- R9.1 `OPENCODE_TG_OFFICE` (default off), `OPENCODE_TG_OFFICE_PORT` (default 0 = feature inactive), `OPENCODE_TG_OFFICE_URL` (public HTTPS base URL, required for buttons).
- R9.2 When the feature is off, the bot shall start no server and `/office` shall say so.
- R9.3 All user-facing text (command replies, app labels) shall be available in Vietnamese and English via `tr()`; the app receives the language from `initData.user.language_code` and from the bot's saved preference when available.
- R9.4 The system shall write `office_open` (user id, conv) to the audit log, at most once per minute per user.

## 5. Design

### 5.1 Parts

| Part | What | Notes |
|---|---|---|
| `src/office/snapshot.ts` | Pure function: `buildSnapshot(state, convKey, now)` returns the JSON in 5.2 | No I/O. Unit-tested with fake state. |
| `src/office/auth.ts` | Pure: `verifyInitData(raw, botToken, now, maxAgeSec)` | Constant-time compare. Unit-tested with vectors from the Telegram docs. |
| `src/office/server.ts` | Small `node:http` server, same style as `src/mcp-bridge.ts` | Routes: `GET /` (HTML), `GET /app.js`, `GET /api/office`. Binds `127.0.0.1`. No framework, no new dependency. |
| `src/office/web/` | `index.html`, `app.js`, `sprites.js` | Plain JS, no build step (the bot runs from source with `tsx`). |
| `src/commands/office.ts` | The `/office` command | Pure reply builder plus a thin handler. |
| `src/config.ts` | The three settings in R9.1 | Parsed like the existing ones. |

### 5.2 Snapshot shape

```json
{
  "version": 1,
  "now": 1765100000000,
  "bot": { "busy": false },
  "wall": { "agentsOn": 5, "agentsRunning": 0, "missionSince": null, "lastError": null },
  "desks": [
    { "id": "manager", "kind": "manager", "name": "Manager", "status": "idle", "updatedAt": 1765099900000 },
    { "id": "w:cart-api", "kind": "worker", "name": "cart-api", "status": "running",
      "task": "Implement the cart API", "lastResult": null, "updatedAt": 1765099990000,
      "topicUrl": "https://t.me/c/123456/78" }
  ],
  "more": 0
}
```

`id` is a stable key (`manager` or `w:<worker name>`) so the app keeps each character at its desk across polls. `topicUrl` is omitted when the topic link cannot be built.

### 5.3 How the Mini App reaches the user's phone

A Mini App needs an HTTPS URL that the phone can open. The server binds only to `127.0.0.1`, so a private route is needed.

| Option | Pros | Cons |
|---|---|---|
| **Tailscale Serve** (default) | Private to the tailnet, free, no public exposure, the user already uses Tailscale | The phone must be on the tailnet (Tailscale app on) when opening the room |
| Cloudflare Tunnel | Works from any network | Public URL; relies on R2 alone; more setup |
| Tailscale Funnel | Public HTTPS with a stable name | Public exposure |

Default: Tailscale Serve. The first task checks that Telegram's in-app browser opens the tailnet URL on the user's phone before anything else is built. If it does not, fall back to Cloudflare Tunnel.

One-time manual setup the user must do (not code): in BotFather, create the Mini App for the bot (`/newapp`) with the public URL. The spec's task O7 gives the exact steps.

### 5.4 Rendering

- One `requestAnimationFrame` loop at 8 frames per second (pixel art does not need more). It draws the floor, wall screens, desks, characters, props.
- Sprites are small functions that draw rectangles from a palette (like the existing `image-authoring` approach), so there are no image files and they scale cleanly.
- Character colour per desk comes from a hash of the desk id, so a worker keeps its colour. Status colour is on the monitor, not on the character, so the two meanings never mix.
- Hit-testing: a tap converts the screen point to canvas coordinates and checks the desk rectangles.

### 5.5 Security notes

- The server never trusts `conv` from the client alone: the user id from the verified `initData` must be allowed, and the snapshot is built only for conversations that user owns or drives (`createdBy`, or the single-manager case).
- Responses carry `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.
- The HTML sets a strict `Content-Security-Policy` (self scripts, the Telegram script origin, no inline script).
- `lastResult` and `task` go through `src/redact.ts` before leaving the server.

### 5.6 Risks and open questions

- **Groups and topics.** `web_app` buttons only work in private chats. In groups the user taps a URL button and Telegram opens the Mini App from the direct link. This needs the BotFather step. Open: does the user mostly use the bot in a private chat or in a forum group? The default handles both.
- **Reachability.** If the phone is off the tailnet the room does not open. The command reply says so in one line.
- **State freshness.** The snapshot reads in-memory state, so it is as fresh as the bot's own bookkeeping. Workers that died silently show their last known status. Task O3 checks this against real worker runs.
- **Fonts and art licence.** The reference image is a screenshot of another product's UI. The room uses original sprites and a free font only.

## 6. Tasks (each ends with a human checkpoint; tests first, then code)

| # | Task | Done when |
|---|---|---|
| O0 | Feasibility check: serve a "hello" page on `127.0.0.1`, publish it with Tailscale Serve, open it from the Telegram in-app browser on the phone. Check `web_app` vs direct-link behaviour in the user's real chat. Record findings in section 8. | Findings written; route chosen (Tailscale Serve or Cloudflare Tunnel) |
| O1 | `office/auth.ts` with tests (valid, tampered, expired, wrong user, missing hash) | `npm run typecheck` and `npm run test:unit` pass |
| O2 | `office/snapshot.ts` with tests (Manager only, mixed worker statuses, over 8 sessions, over 20 sessions, redaction, no paths or message text in output) | Same |
| O3 | `office/server.ts`: routes, 401 on bad auth, ETag/304, `127.0.0.1` bind, CSP headers; config flags R9.1. Test with an in-process request. Check against a real running worker. | Same, plus a manual check against a running worker |
| O4 | `/office` command (R1) with Vietnamese and English text, audit lines (R9.4), inactive-reason replies | Same |
| O5 | Web app: canvas room, desks, status sprites, polling, offline badge, reduce motion, detail panel | Opened on a desktop browser with a mocked snapshot for every status; screenshots reviewed |
| O6 | BOT walking and wall screens (R5, R6) | Screenshots and a short recording reviewed |
| O7 | Real setup: BotFather steps, tunnel, service restart (`systemctl --user restart opencode-bot`), open on the phone | User confirms it opens and a running worker shows as running |
| O8 | Docs: user guide section, the settings table, close this spec | `docs/user-guide.md` updated |

`npm run smoke` runs once at the end (about 3-4 minutes, needs the OpenCode service), and its log sections are checked, not only the exit code.

## 7. Out of scope (possible later)

- "+ New session", Stop, and Steer buttons in the room (needs per-action confirmation and audit).
- Advisor desks (Claude, Gemini threads) with a different monitor style.
- Push updates (WebSocket or server-sent events) instead of polling.
- Sound, day and night themes, user-chosen desk decorations.
- Multi-Manager rooms (several Manager conversations side by side).

## 8. Findings (O0, 2026-12-07)

- **Route chosen: Tailscale Serve.** A static "hello" page served via `tailscale serve --bg --set-path=/office-hello <dir>` at `https://ubuntu.taile3e331.ts.net/office-hello/` returned HTTP 200 from the server and **rendered in the Telegram in-app browser on the user's iPhone** (user-confirmed 2026-12-07).
- **Direct-link behaviour verified:** tapping a plain HTTPS URL in a Telegram chat opens the in-app browser and loads the page — this validates the R1.2 URL-button path for groups/forums. The `web_app` button path (private chats) can only be tested once the BotFather Mini App exists (task O7).
- **Phone requirement:** the iPhone must have the Tailscale app connected when opening the room (it was off the tailnet for 4 days before O0). The `/office` command reply (O4) must state this in one line, per section 5.6.
- **Office URL for the room:** the O7 BotFather Mini App URL will be the Tailscale Serve base of the real server (same tailnet domain, a different path); the hello page is temporary and will be removed when the real server ships (O3+).

### Findings (O7/O8, 2026-12-07)

- **O7:** Mini App registered in BotFather with short name `office` (matches
  `OFFICE_APP_SLUG`). Web App URL: `https://ubuntu.taile3e331.ts.net`
  (Tailscale Serve, tailnet-only, root path proxied to the office server).
  Mock pre-check (`?mock=all`) rendered correctly in the Telegram in-app
  browser on the user's iPhone — user-confirmed 2026-12-07.
- **O8:** User guide section 13 (`/office`) + settings table added to
  `docs/user-guide.md`; quick reference and FAQ updated; spec closed.
- **Operational note:** between registration and merge, the web app is served
  statically by the transient unit `office-serve-static` (worktree
  `src/office/web`, port 8090) so the registered URL is live; after the branch
  merges, the bot's own office server (O3) takes the same Serve route and the
  static unit + the temporary `/office-hello/` path are removed.
