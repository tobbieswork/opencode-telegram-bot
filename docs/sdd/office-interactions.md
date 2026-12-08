# Spec: Office interactions (activity bubbles, answer from the desk, give the Manager a task)

- **Status:** Draft, awaiting review (no code written)
- **Date:** 2026-12-08
- **Scope:** `opencode-telegram-bot`, the `/office` Mini App
- **Format:** goal -> decisions -> requirements (EARS) -> design -> tasks, human checkpoint after each task
- **Builds on:** `docs/sdd/office-view.md` (the read-only room), `src/office/*`, the question relay in `src/bot.ts` (`questionForms`, `advanceOrSubmit`, the `perm:` callback), `src/activity.ts` (`toolActivityLabel`), `docs/sdd/queue-and-steer.md` (busy handling)
- **Depends on:** branch `feat/office-spacious-decor` (taller 384x448 room). Bubble and panel positions below assume that layout.

## 1. Goal

Make the room useful beyond looking. Three features, shipped in this order:

| Phase | Feature | Changes state? |
|---|---|---|
| A | **Live activity bubbles**: a running desk shows what it is doing ("Reading bot.ts"); tapping LAST ERROR shows the error | No (read-only) |
| B | **Answer a waiting question from its desk**: a "?" desk opens the question with its option buttons; the answer goes through the existing relay | Yes |
| C | **Give the Manager a task from the room**: type a short task; the Manager receives it like a typed message | Yes |

**Success looks like:** the user can watch progress, answer a worker's question and hand the Manager new work without leaving the room, and every action taken in the room is also visible in the Telegram chat.

## 2. Decisions (defaults; change any of them at review)

| # | Question | Default |
|---|---|---|
| D1 | Where do write actions show up in Telegram? | Always. The Telegram card or chat gets the same result, so the chat stays the record. |
| D2 | Confirm before a write? | Phase B: no extra confirm (tapping an option is the confirm, as in chat). Phase C: Telegram's native `showConfirm` before sending. |
| D3 | Permission prompts (`perm:` once / always / reject) | In scope for phase B, but **"always" is not offered in the room** (too easy to tap by accident). Once and reject only. |
| D4 | Free-text ("custom") answers | In scope: a text box in the panel. |
| D5 | Manager busy when a task is sent | Queue it (same as busy mode `queue`). The app says "Queued". |
| D6 | Task length | 1 to 2,000 characters. |
| D7 | Freshness of the login data for writes | Same 1-hour `auth_date` limit as reads, plus a per-request id so a replayed request does nothing. |
| D8 | Activity bubble length | 18 characters in the room, full label (max 80) in the panel. |
| D9 | Which errors LAST ERROR shows | The most recent failed worker's `lastResult` tail, redacted, max 300 characters. |

## 3. Non-goals

- Stop, steer or delete a worker from the room (possible later, needs its own confirm design).
- Creating a session that is not the Manager's (the room only talks to the Manager).
- Multi-field forms answered all at once: the room walks fields one at a time, like the chat card.
- Push updates. Polling stays (3 s); after a write the app polls once immediately.
- Exposing the server publicly. Route stays Tailscale Serve, bind stays `127.0.0.1`.

## 4. Requirements (EARS)

### A. Activity bubbles and LAST ERROR (read-only)
- A1 When a worker or the Manager is `running` and the bot has shown an activity line for it (`showActivity`), the snapshot shall carry that label as `activity` on the desk.
- A2 The label shall be redacted, cut to 80 characters, and cleared when the turn ends (status leaves `running`).
- A3 The room shall draw a small speech bubble above a running desk with the first 18 characters of `activity`. Under reduce motion the bubble is static; otherwise it fades in on change.
- A4 The detail panel shall show the full `activity` line under the status.
- A5 When the user taps the LAST ERROR wall screen and `wall.lastError` is set, the app shall open a panel with the failed worker's name, time, and `errorDetail` (D9). The panel's "Open topic" button opens that worker's topic.
- A6 Activity labels shall never include file contents or command output: only the label `toolActivityLabel` already produces (tool name plus a short target).

### B. Answer a waiting question from its desk
- B1 When a desk is `waiting` and its conversation has a pending form or permission, the snapshot shall carry `prompt` on that desk: `{ id, kind: "form" | "permission", field: { title, options: [{ i, label }], allowCustom }, index, total }` for forms, or `{ id, kind: "permission", text }` for permissions. The body text is redacted and cut to 600 characters.
- B2 Tapping a waiting desk shall open the panel with the question and one button per option (and a text box when `allowCustom`). Permission prompts show "Allow once" and "Reject" (D3).
- B3 When the user picks an answer, the app shall send `POST /api/office/answer` with `{ conv, promptId, index, option | text | decision, requestId }` and the initData.
- B4 The server shall verify initData (R2.2 of the base spec), the allow-list and ownership exactly as for reads, then check that the prompt id is still pending **and** that `index` equals the form's current field index. Otherwise it answers 409 `stale` and the app refreshes.
- B5 The answer shall be applied through the same code path as a tap on the Telegram card (`advanceOrSubmit` for forms, the `perm:` handler for permissions), so the Telegram card is edited to the same result and reminders stop or move on exactly as today.
- B6 A repeated `requestId` within 10 minutes shall return the first result and do nothing else.
- B7 The server shall write `office_answer` to the audit log (user id, conv, prompt id, kind, option index or decision; never the free-text answer).
- B8 If the form was answered in Telegram meanwhile, the next poll shall drop `prompt` and the panel shall close with "Answered in chat".

### C. Give the Manager a task
- C1 The room shall show a "+ New task" whiteboard on the wall area next to the Manager desk, and the Manager's panel shall have a "Give a task" button. Both open the same task box.
- C2 The task box shall accept 1 to 2,000 characters (D6) and show the Telegram confirm (D2) before sending.
- C3 The app shall send `POST /api/office/task` with `{ conv, text, requestId }` and the initData; the server checks auth, allow-list and ownership as for reads, and only accepts a conv that is (or resolves to) a **Manager** conversation.
- C4 The bot shall first post a visible line in the Manager chat, "🏢 From the office: <text>" (redacted, cut to 500 characters for the echo), then hand the full text to the same entry point a typed message uses, so guidance preambles, language rules and the Manager's tools behave the same.
- C5 When the Manager is busy, the task shall be queued (D5) and the app shows "Queued, position N". When idle, the app shows "Sent".
- C6 Rate limit: at most 5 tasks per user per 10 minutes; beyond that 429 with a retry time.
- C7 A repeated `requestId` within 10 minutes shall not send the task twice (B6 rule).
- C8 The server shall write `office_task` to the audit log (user id, conv, length, queued or sent; never the text).

### D. Shared rules for write endpoints
- D-1 Only `POST /api/office/answer` and `POST /api/office/task` change state. Every other route stays GET-only (base spec R2.5 is amended to say so).
- D-2 Write requests carry initData in the `X-Telegram-Init-Data` header, not the URL, so it does not end up in proxy logs.
- D-3 Request bodies are JSON, max 8 KB, `Content-Type: application/json` required (blocks plain HTML form posts).
- D-4 The CSP gains nothing new: requests stay same-origin (`connect-src 'self'`).
- D-5 All user-facing text in Vietnamese and English via the existing label tables (`tr()` on the server, `LABELS` in the app).
- D-6 Feature switch: `OPENCODE_TG_OFFICE_WRITE` (default off). When off, the write routes return 403 `writes_disabled` and the app hides answer buttons and the task box (phase A still works).

## 5. Design

### 5.1 Where things live

| Part | Change |
|---|---|
| `src/bot.ts` | Keep the last activity label per conv in a small in-memory map, set in `showActivity`, cleared on turn end. Expose two narrow methods for the office: `officeAnswer(conv, promptId, index, choice)` and `officeTask(conv, text)`. Both call the existing handlers; no logic is copied. |
| `src/office/snapshot.ts` | Add `activity`, `prompt`, `wall.errorDetail` (pure, redacted, capped). |
| `src/office/server.ts` | Add the two POST routes, the body reader (8 KB cap), the request-id cache (10 min, max 500 entries) and the task rate limit. Reuse the existing auth and ownership chain as one shared function. |
| `src/office/web/app.js` | Bubbles, LAST ERROR tap target, panel sections for question and task, POST helper, immediate re-poll after a write, Telegram `showConfirm` and `HapticFeedback`. |
| `src/office/web/sprites.js` | Bubble sprite, "+ New task" whiteboard, LAST ERROR hit rect. |
| `src/config.ts` | `OPENCODE_TG_OFFICE_WRITE`. |

### 5.2 Snapshot additions (version 2)

```json
{
  "version": 2,
  "wall": { "lastError": "data-pipe", "errorDetail": { "name": "data-pipe", "at": 1765100000000, "text": "TypeError: ..." } },
  "desks": [
    { "id": "w:cart-api", "status": "running", "activity": "Reading src/bot.ts" },
    { "id": "w:qa-worker", "status": "waiting",
      "prompt": { "id": "frm_123", "kind": "form", "index": 0, "total": 2,
                  "field": { "title": "Which DB?", "options": [{ "i": 0, "label": "Postgres" }, { "i": 1, "label": "SQLite" }], "allowCustom": true } } }
  ],
  "canWrite": true
}
```

The app treats a missing field as "not available", so an old app keeps working against a new server and the other way round.

### 5.3 Write request flow

1. App builds the body with a random `requestId` and sends it with the `X-Telegram-Init-Data` header.
2. Server: body size and type, then initData, allow-list, ownership (shared with reads), then the request-id cache.
3. Server calls `bot.officeAnswer` or `bot.officeTask`, which run the same handler a Telegram tap or message would.
4. Server answers `{ ok, result }` (`answered`, `next_field`, `submitted`, `sent`, `queued`, with queue position), and writes the audit line.
5. App shows the result, closes or advances the panel, and polls immediately.

### 5.4 Why reuse the chat handlers

The relay already handles reminders, multi-field forms, custom answers, card edits and the main-channel relay. A second copy for the room would drift. The cost is that `bot.ts` grows two thin entry points; they only translate arguments and call what exists.

### 5.5 Risks and open questions

- **Prompt state is in memory** (`questionForms`). After a bot restart a pending form may only exist in `pendingPrompts` (reminders). The room then shows the question but cannot answer it; it shows "Answer in chat" instead. Task B0 checks how often this happens.
- **Echo in a busy group.** The "From the office" echo is a new bot message in the Manager chat. If that feels noisy, it can become a reaction or a silent message (`disable_notification`). Default: silent message.
- **Phone keyboard.** The task box needs a keyboard inside the Telegram in-app browser; iOS sometimes scrolls the canvas. The panel is a fixed overlay to avoid that; checked in task C3 on the real phone.
- **Accidental taps.** Options are large buttons with a 300 ms disabled state after the panel opens.

## 6. Tasks (each ends with a human checkpoint; tests first, then code)

| # | Task | Done when |
|---|---|---|
| A1 | Snapshot: `activity`, `errorDetail` (tests: redaction, caps, cleared on idle) | `npm run typecheck` + `npm run test:unit` pass |
| A2 | Bot: per-conv activity map set in `showActivity`, cleared on turn end (tests) | Same |
| A3 | App: bubbles, LAST ERROR tap and panel; mock mode covers both | Screenshots of mock mode reviewed |
| B0 | Findings: how pending forms and permissions look in memory vs `pendingPrompts`, after a restart. Record in section 7. | Findings written |
| B1 | Snapshot `prompt` (tests: form, permission, multi-field index, custom, no "always") | Unit tests pass |
| B2 | `POST /api/office/answer`: auth chain, 409 stale, request-id cache, audit, write switch (tests with an in-process server and a fake bot) | Unit tests pass |
| B3 | `bot.officeAnswer` calling the existing handlers; the Telegram card is edited the same way (tests with the fake Telegram client) | Unit tests pass |
| B4 | App: question panel, option buttons, custom text, stale and answered-in-chat cases | Mock screenshots + a real question answered on the phone |
| C1 | `POST /api/office/task`: Manager-only, size limits, rate limit, request id, audit (tests) | Unit tests pass |
| C2 | `bot.officeTask`: silent echo, same entry as a typed message, queue when busy (tests) | Unit tests pass |
| C3 | App: whiteboard, task box, confirm, results; real phone check | User sends a real task from the phone and the Manager starts it |
| Z | Docs (user guide section 13, settings table), amend base spec R2.5, restart the service, `npm run smoke` and check its log sections | Docs merged, smoke log reviewed |


## 7. Findings (filled in by task B0)

Investigated on `main @ 746c588`, read-only.

### 7.0 Where prompt state lives (three places)

| Place | Holds | Lifecycle |
|---|---|---|
| OpenCode daemon (source of truth) | Pending forms (`session.form.list`, `src/opencode.ts:662`) and permission requests (`permission.list`, `src/opencode.ts:623`) with full content; a pending form keeps the session busy — `session.wait` blocks (`src/opencode.ts:655-658`) | Survives a **bot** restart; gone only if the daemon loses the session |
| Bot memory: `questionForms` / `permissionPrompts` (`src/bot.ts:457-458`) | Form: `QuestionFormState` (`src/bot.ts:310-326`) — fields (`QField`, `src/bot.ts:296-304`), **current field `index`**, collected `answers`, `waitingCustom`, card `messageId`. Permission: `PermissionPrompt` (`src/commands/ctx.ts:27-33`) — ids + card `messageId` **only**; the card body (action/resource/message) is rendered from the daemon payload at relay time (`src/commands/permission.ts:42-46`) | Lost on every bot restart; **rebuilt by `reconcile()`** (`src/bot.ts:1056-1075`) from the daemon on every event-stream connect (at start: `src/bot.ts:707-716`) |
| `data/state.json` → `ChatState.pendingPrompts` (`src/state.ts:236`) | `PendingPrompt` (`src/state.ts:167-193`): `kind` ("form" / "permission"), last-rendered card `text` + `keyboard`, card `messageId`, reminder schedule (`firstShownAt`, `remindersSent`, `nextReminderAt`), `relayConv`. **No** fields/index/answers, **no** permission content. Worker status incl. `"waiting"` is also persisted (`src/state.ts:41-44`, set by `onWaiting` `src/orchestrator.ts:1539-1541`) | Survives a bot restart; reminder timers re-armed at startup (`src/bot.ts:2186-2192`), schedule kept across re-registration (`src/reminders.ts:31-44`) |

The office snapshot is built purely from the StateManager convs map plus in-memory `running` / `activity` (`src/office/snapshot.ts:133-141`); a desk is `waiting` from the persisted `WorkerStatus` (`src/office/snapshot.ts:176`, `243-261`). `pendingPrompts` is therefore already inside the snapshot's input; the live maps are **not** part of `OfficeState`.

### 7.1 Forms (single-question card and multi-field form are the same mechanism)

Every question card is a form walked one field at a time; a single question is a 1-field form.

- **Creation:** `form.created` event → `onFormCreated` (`src/bot.ts:3871-3915`); entry made with `index: 0, answers: {}` (`src/bot.ts:3902`); card buttons `fq:<formID>:<op>` (`src/bot.ts:251`, registered `src/bot.ts:4136`).
- **Answer matching:** tap → `handleFormCallback` (`src/bot.ts:3980-4020`) looks up `questionForms.get(formID)`; an option tap stores `answers[field.key]` and calls `advanceOrSubmit` (`src/bot.ts:4022-4064`): the next field re-renders the same card and re-persists the reminder text for the new field (`src/bot.ts:4028-4034`); the last field submits all answers in one `replyForm` (`src/bot.ts:4042`), then the map entry is deleted (`src/bot.ts:4043-4044`). A free-text answer is the next chat message, consumed by `handleFormText` (`src/bot.ts:4068-4082`) while `waitingCustom` is set — that sub-state is in memory only.
- **After a bot restart, daemon still holding the form:** `reconcile()` re-registers (`src/bot.ts:1063-1064`) and refreshes the original card in place via the persisted `messageId` (`src/bot.ts:3908-3910`). The prompt is **answerable in chat again**; the reminder backoff is not reset. **Lost: field progress** — `index` / `answers` are rebuilt empty (`src/bot.ts:3902`), so a partially answered multi-field form restarts at field 1.
- **Daemon no longer lists the form** (answered/cancelled elsewhere while the bot was down, or the session is gone): `stalePromptIds` prunes the `pendingPrompts` entry and cancels the reminder (`src/bot.ts:1067-1068`, `src/reminders.ts:54-64`). The chat keeps a **stale card with dead buttons** (tap → "question session has ended" toast, `src/bot.ts:3984-3987`). The desk settles to done/failed only if the daemon still lists the session as idle (`healWorkers`, `src/orchestrator.ts:442-451`); if the daemon's session itself is gone, `sessionState` reports busy (`src/opencode.ts:616-620`), so the desk **stays `waiting` with no prompt anywhere** — the only trace is the stale Telegram card.

### 7.2 Permission prompts

- **Creation:** `permission.asked` event (`src/bot.ts:3806-3808`) → `onPermissionAsked` (`src/commands/permission.ts:20-77`): card with `perm:<requestID>:once|always|reject` (`src/bot.ts:221-222`, registered `src/bot.ts:4130`, buttons `src/commands/permission.ts:48-56`); the map entry is ids + card location only (`src/commands/ctx.ts:27-33`, set at `src/commands/permission.ts:69`); reminder persisted (`src/commands/permission.ts:76`).
- **Answer:** tap → `handlePermissionCallback` (`src/commands/permission.ts:117-163`) looks up `permissionPrompts.get(requestID)` and sends `replyPermission` to the daemon (`src/opencode.ts:689-700`). The decision is atomic — there is no per-field state to lose.
- **After a bot restart, daemon still holding the request:** `reconcile()` re-reads `listPermissions` (`src/bot.ts:1065`) and `onPermissionAsked` rebuilds the card from the daemon payload and refreshes it in place (`src/commands/permission.ts:60-61`). **Fully recoverable** — the content lives in the daemon, so nothing is lost and the prompt is answerable in chat again.
- **Daemon no longer lists the request:** pruned as in 7.1; the stale card's buttons are dead (tap → "request has expired" toast, `src/commands/permission.ts:122-124`); desk settlement as in 7.1.

### 7.3 What the office can identify from state alone

- That a desk is waiting: yes — `desk.status` from the persisted `WorkerStatus` (7.0).
- **Which kind:** yes — `pendingPrompts[<id>].kind` is persisted (`src/state.ts:168`) and already inside the snapshot's `convs` input. The prompt **id** is the `pendingPrompts` key (form id / permission request id) — the same id the card's callback data carries.
- **Body text to render:** `pendingPrompts.text` holds the last-rendered card (updated on every field advance, `src/bot.ts:4034`) — displayable without the live map. The full field list, **current `index`** and collected `answers` exist only in `questionForms` (`src/bot.ts:310-326`); permission content only in the daemon (or the stale card).
- **Whether it can be answered right now:** not from persisted state — that is `questionForms.has(id)` / `permissionPrompts.has(id)`, in memory only (`src/bot.ts:457-458`), and the live maps are not part of `OfficeState` (`src/office/snapshot.ts:133-141`).

### 7.4 Condition for "Answer in chat"

The room must show "Answer in chat" (no answer UI) exactly when the prompt's id is **not present in the bot's live maps** (`questionForms` for a form, `permissionPrompts` for a permission). That happens when:

1. **Startup window:** before `reconcile()` has re-registered from the daemon — from process start until the first event-stream connect (`src/bot.ts:707-716`). Chat card buttons are dead in this window too; reminders are suppressed by the same live-map check (`src/bot.ts:2204-2208`).
2. **Daemon no longer lists the prompt** (answered/cancelled while the bot was down, or the session was pruned): reconcile prunes even the `pendingPrompts` entry (`src/bot.ts:1067-1068`), so a `waiting` desk may have **no kind at all** — only the stale card in the chat. A failed daemon listing is not treated as "gone" (`src/reminders.ts:56-62`), so a `pendingPrompts` entry can also persist with no live prompt behind it.
3. **Never, for a bot-only restart while the OpenCode daemon is up:** reconcile rebuilds both maps, so an answer path keyed on the live maps works again — with the form-specific caveat that multi-field progress restarts at field 1 (`src/bot.ts:3902`).
