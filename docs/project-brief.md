# Báo cáo giới thiệu dự án: `opencode-telegram-bot`

> **Phiên bản hiện tại:** 1.47.2 (commit HEAD `chore(main): release opencode-telegram-bot 1.47.2 (#312)`; tag `v1.47.2` do pipeline tạo trên GitHub — `git describe --tags` cục bộ cho `opencode-telegram-bot-v1.47.1-3-g3a0ac76` vì tag mới chưa fetch về máy).
> **Báo cáo này được viết bằng cách đọc code thật** (mỗi claim có `file:line`). Chỗ chưa xác định được ghi rõ “cần xác minh”.
> Ngày: 2026-11-19.

---

## 1. Tổng quan

`opencode-telegram-bot` là một **bot Telegram bằng Node.js/TypeScript** cho phép bạn **điều khiển một service OpenCode đang chạy từ xa qua điện thoại** — gửi một tin nhắn, bot chạy nó qua OpenCode và gửi kết quả về. Toàn bộ việc quản lý session, thư mục, model, agent và cả việc cắt ngang công việc đều làm được trên Telegram, cả ở **1-1 DM lẫn forum topic trong group**.

- **Vấn đề nó giải quyết:** OpenCode là một coding agent mạnh nhưng chạy đầu cuối trên terminal. Dự án này biến điện thoại thành “đầu vào” cho agent: bạn đi đâu cũng ra lệnh, nhận kết quả, duyệt quyền, trả lời câu hỏi của agent, và chạy song song nhiều worker — mà không cần mở terminal.
- **Công nghệ:** Node.js 24 (qua nvm, pin trong unit systemd), TypeScript strict, **không framework, không database** — chỉ có `@opencode/client` + `fetch` có sẵn của Node. Lớp transport Telegram “ngắn đến mức đọc hết trong một lần ngồi” (README).
- **Chạy như thế nào:** một tiến trình Node dài, chạy dưới **systemd user service `opencode-bot`** (`tsx src/index.ts`, không build step), có **watchdog** tự revive và **DNS self-heal** cho VPN.
- **Độ trưởng thành:** đã tích luỹ **~100+ tính năng**, **88 script test với 3.622 checks**, và một **release pipeline tự động hoàn toàn** (release-please → auto-merge → normalize tag) vận hành không can thiệp.

Lớp transport + routing cốt lõi: `Telegram ←── long polling ── bot ── @opencode/client ── OpenCode service` (README).

---

## 2. Tính năng chính (nhóm theo module)

Nguồn danh mục lệnh chính thức: `src/commands.ts:52` (mảng `COMMANDS`) — **40 lệnh**, mỗi lệnh có alias, mô tả vi/en, nhóm, và nút bấm tuỳ chọn. Ba bề mặt render từ cùng một catalog để không bao giờ lệch nhau: menu autocomplete của Telegram, thẻ `/help`, và lưới nút bấm (`src/commands.ts:1-12`).

### 2.1 Điều khiển session
- `/new` — phiên mới; `/ls` (alias `/sessions`) — liệt kê; `/use <id>` — chuyển phiên; `/clear` — xoá state chat.
- `/dir [path]` — xem/đặt thư mục làm việc; `/browse` (alias `/b`) — duyệt thư mục bằng nút bấm rồi mở session tại đó (`src/commands/browse.ts`).
- `/models` — liệt kê model; `/model <id>` (chấp nhận cả `provider/id`) — đặt model.
- `/variants [tên]` / `/variant <tên>` — xem/đặt reasoning variant (vd `xhigh`).
- `/agents` — liệt kê agent; `/agent <id>` — đặt agent (`build`, `general`, `explore`, `plan`).
- `/mode` — chọn chế độ hoạt động qua nút bấm: `build`/`plan`/`general`/`explore`.
- `/stop` — cắt ngang task đang chạy (polling loop vẫn đọc update nên `/stop` luôn hoạt động, kể cả khi turn đang chạy).
- `/history` — mấy tin gần nhất; `/context` (alias `/ctx`) — “chụp ảnh” session: usage + files đã đụng + prompt cuối.
- `/status` — bot đang nối vào đâu; `/health` — sức khoẻ từng subsystem nền (OpenCode, bridge, scheduler, PR-watch, advisor, uptime, DNS heal): OK/warn/fail/off.

### 2.2 Worker & worktree (nhiều phiên song song)
- **Forum topic = một conversation** có session + thư mục + model + agent riêng → nhiều agent chạy song song (`src/orchestrator.ts`).
- `/spawn <tên> [dir]` — tạo worker: một topic + session riêng; `/board` (alias `/workers`) — trạng thái mọi worker (🟢 chạy · 🟡 chờ · ✅ xong · ❌ lỗi · ⏹ dừng); `/kill [tên]` / `/stopall` — dừng.
- **Manager agent** (`/manager on|off`): một OpenCode session ở top-level chat, nhận việc từ user rồi **giao cho worker** qua một **MCP tool bridge** (server HTTP local bind `127.0.0.1`, guard bằng token — `src/mcp-bridge.ts`). Manager không bao giờ tự trả lời permission/question của worker — những thứ đó luôn về *bạn*, trong topic của worker.
- `/auto on|off` — Manager tự dispatch hay chờ card duyệt (`✅ Giao`/`❌ Huỷ`/`⚡ Giao + bật auto`).
- **Worktree cách ly writer song song** (`src/worktree.ts`): worker ghi file mà chia sẻ git checkout với một writer bận khác sẽ được cấp **worktree + branch riêng** (`<repo>.worktrees/<name>`, branch `tg/<name>`). `/wt` trong topic worker: **Diff / Merge / Remove**. Merge chỉ chạy khi main checkout sạch trên base branch, conflict thì abort sạch. Chế độ `auto`/`always`/`off` (`OPENCODE_TG_WORKTREE`).
- **Guard rails:** tối đa `OPENCODE_TG_MAX_WORKERS` worker bận/chat; dispatch budget chặn vòng lặp Manager↔worker; worker chỉ chạy dưới `OPENCODE_TG_BROWSE_ROOTS` (giải symlink trước).
- `/prune [days]` — dọn topic worker đã xong (mặc định >7 ngày).
- **Overflow recovery** (`src/recovery.ts`): nếu session worker chết do context overflow, bot có thể respawn một lần (cùng thư mục, kèm git evidence) — tắt mặc định.

### 2.3 Spec pipeline (`/spec`)
Luồng **spec → worker → checkpoint → accept → merge** cho các spec trong `docs/sdd/`:
- `/spec` liệt kê mọi `docs/sdd/*.md` có section “Tasks” của repo hiện tại, kèm tiến độ `done/total`; tap một spec xem danh sách task: done ✅ (kèm commit hash), next ▶️, todo ○, blocked ⛔ (dòng `Needs:`), mỗi task có dòng checkpoint. Task chạy được kế tiếp có nút **`Run <ID>`** (`src/commands/spec.ts:1-16`).
- Task list được **parse bằng parser thuần** (`src/spec.ts:1-20`), state **đọc lại từ đĩa mỗi lần dùng** — không persist (`src/commands/spec.ts`).
- **Run** sinh một worker trong **worktree + branch riêng**, chạy task; khi xong hiển thị **checkpoint card** (`src/spec-checkpoint.ts`) — trạng thái “ran/not run” lấy từ **kết quả lệnh thật của worker** (3 trạng thái: errored / failed / passed), retry-aware (lần chạy cuối cùng thắng). Card có nút **Accept / Redo with note / Stop**.
- **Accept** → merge flow (worktree merge + PR qua `src/github.ts` — `gh api` dạng argument-array, timeout 20s). Có **auto run-next** (`S6`): task xong + bật auto thì accept + sinh task kế tiếp.

### 2.4 Notification / digest (relay từ OpenCode)
- **Question relay:** tool `question` của agent → inline buttons, một câu một lúc, tap hoặc tự gõ. Trả lời form phía OpenCode mới un-block session.
- **Permission relay:** tool cần quyền chưa có → card `Duyệt 1 lần`/`Duyệt luôn`/`Từ chối`; ai trả lời trước (Telegram hay TUI) sẽ settle bên kia (`src/commands/permission.ts`).
- **Reminders:** câu hỏi/quyền chưa được trả lời được **gửi lại theo exponential backoff** (base 300s × factor 2, tối đa 4 lần) — prompt vẫn giữ pending (`OPENCODE_TG_REMIND*`).
- **Live activity line:** một tin tự sửa hiển thị agent đang làm gì (`📖 Đang đọc…`, `▶ Đang chạy npm test…`, `✅` + thời gian); tắt bằng `OPENCODE_TG_ACTIVITY=0`.
- **Out-of-band sweep:** tin reply sinh ra ngoài lượt (background wake) vẫn được relay về Telegram.

### 2.5 Queue & Steer (tin gửi khi agent đang bận)
- Tin tới trong khi turn đang chạy → busy reply tuỳ `OPENCODE_TG_BUSY_MODE`: `ask` (mặc định, nút Queue/Steer/note), `queue` (auto-enqueue, không cần tap), `off` (như trước). (`src/busy.ts`)
- Hàng đợi **in-memory**, cap 3/conv, hết hạn 30 phút; `/queue [clear]` xem/xoá. Tin được chạy sau khi turn kết thúc (`src/queue.ts`).

### 2.6 Watch (live view)
- `/watch` (alias `/live`) — mở một **thẻ tự cập nhật** bám theo session khi nó làm việc, có nút **Close** và **Stop task**. Chỉnh sửa theo nhịp `OPENCODE_TG_WATCH_INTERVAL_MS` (2000–5000ms, group được floor ở 5000), tự đóng băng sau `OPENCODE_TG_WATCH_MAX_MIN` (10 phút). Tắt bằng `OPENCODE_TG_WATCH=0`. **Không hiệu lực khi streaming preview đang bật** (hai live view loại trừ nhau) (`src/watch.ts`).

### 2.7 Next-step review (nút bước kế tiếp)
- Khi một turn kết thúc, bot đề xuất **tối đa 3 nút rule-based** (Review thay đổi / Board / Session mới giữ context) do engine thuần `decide()` quyết (`src/nextsteps.ts:1-15`). Bảng rule một mảng theo thứ tự ưu tiên (review → board → new-keep). Có ngưỡng thời lượng turn tối thiểu cho nút Review trên session thường (`OPENCODE_TG_NEXT_MIN_SECS=90`). Tắt bằng `OPENCODE_TG_NEXT_STEPS=0`.

### 2.8 Quick replies (nút do model viết)
- **Pattern B — deterministic, model-agnostic:** model cứ kết thúc reply bằng danh sách lựa chọn đánh số/chữ cái như bình thường; bot **tự phát hiện** danh sách cuối và render thành inline keyboard, relay lựa chọn đã click “như thể được gõ”. Model không bao giờ biết đến nút bấm → đổi model không làm hỏng gì. Chỉ một failure mode duy nhất: “không có nút” (gửi như plain text). (`src/choices.ts:1-15`; bật bằng `OPENCODE_TG_SUGGEST`).

### 2.9 Notes
- `/note [ghi chú]` — ghi chú khi agent bận (trống = xem notes). Nút “📝 Thêm vào note” trên busy reply; tin nhắn khi agent bận có thể được giữ làm note.

### 2.10 Schedule
- `/schedule <spec> <prompt>` — đặt lịch chạy prompt tự động (cron/spec + timezone IANA). **File-backed store** + tick loop; **crash-safe**: persist bước advance next-fire *trước* khi dispatch → crash không bao giờ chạy lại turn; **không chồng turn** (worker còn bận thì skip, `lastStatus="skipped-busy"`); một schedule lỗi không giết loop. (`src/scheduler.ts:1-16`). Cap `OPENCODE_TG_MAX_SCHEDULES` (10), có grace window cho run trễ.

### 2.11 PR-watch
- Poll GitHub theo định kỳ, xây **snapshot** repo được theo dõi (PR mở + mới đóng, kèm comment/review/CI), **diff với snapshot trước** và thông báo đúng **một lần mỗi thay đổi**. Dedup key: merged→`merged_at`, comments/reviews→max `id` (tăng toàn cục), CI→`(head sha, conclusion)`, opened→PR number mới. (`src/pr-watch.ts:1-16`). Bật bằng `OPENCODE_TG_PR_WATCH=1` + `OPENCODE_TG_PR_WATCH_REPO`.

### 2.12 Admin / reboot / uptime / DNS
- `/reboot` — reboot máy với **xác nhận 2 bước** và **token dùng một lần** (xem §4.3).
- **Uptime monitor** (`src/uptime.ts`): máy chạy 24/7, kernel update chỉ hiệu lực sau reboot → nhắc reboot ~mỗi 30 ngày, có nút reboot đã xác nhận.
- **DNS self-heal** (`src/dns-heal.ts` + `telegram.ts`): khi VPN chết không sạch, `systemd-resolved` giữ DNS nội bộ của VPN → mọi lookup timeout ~15s, `fetch failed` dồn dập. Bot đếm số lỗi liên tiếp và **restart `systemd-resolved`** (chỉ khi `resolvectl` vẫn liệt DNS VPN cũ) — cần NOPASSWD sudoers cho đúng lệnh đó. (`OPENCODE_TG_DNS_HEAL`, `OPENCODE_TG_DNS_STALE_IP`).

### 2.13 Usage / rotation
- `/usage` — mức dùng context theo phiên + cảnh báo gần tràn (so **input+cache-read của bước assistant mới nhất** với context limit của model — đây mới là con số quyết định overflow, không phải tổng token tiêu thụ). (`src/usage.ts:1-10`).
- `/rotation` — sức khoẻ xoay phiên Manager (context floor + lịch sử); tự rotate khi floor vượt ngưỡng, có nút confirm ở giữa ngưỡng. (`OPENCODE_TG_ROTATION_*`).

### 2.14 i18n vi/en + style
- `/lang vi|en` — đặt ngôn ngữ; mọi chuỗi UI có bản vi/en, chọn bằng `tr()` thuần (`src/i18n.ts`). Mặc định **vi**.
- `/style [default|concise|explanatory|learning|proactive]` — đặt style trả lời (per-user, không có env var).
- Cơ chế “trả lời bằng ngôn ngữ người dùng” là **hành vi** (không dựa vào instruction inject — `OPENCODE_TG_LANGUAGE=0`).

### 2.15 Advisor (`/ask`)
- `/ask [claude|gemini] <câu hỏi>` — “ý kiến thứ hai” từ **model khác** (Claude Code / Gemini qua Antigravity CLI) chạy trên **máy khác** của bạn, đạt qua Tailscale bằng **advisor daemon**; trả lời post vào topic riêng, hỏi tiếp được. **Chỉ tư vấn**: agent chạy read-only (plan mode, không lệnh, không sửa file). (`src/advisor/`, `advisor-daemon/`). Bật bằng `ADVISOR_URL`+`ADVISOR_TOKEN`. Manager cũng có thể gọi qua tool `consult`.

### 2.16 Media & uploads
- Gửi sticker, ảnh, voice, file — **caption = prompt**. Media không caption được nhận ngắn gọn (bot đọc text, không đọc pixel). `OPENCODE_TG_UPLOADS=1` chấp nhận document/photo ≤20MB, gắn path vào prompt, sweep theo TTL (7 ngày) + cap 500MB. (`src/uploads.ts`).
- **Rich replies** (`OPENCODE_TG_RICH=1`): gửi GFM server-side. **Sticker emoji** được trả như thể user gõ emoji đó.

---

## 3. Kiến trúc & cách hoạt động

### 3.1 Luồng message
```
Telegram ──(long polling getUpdates)──▶ bot.enqueue(u)        [src/index.ts:111]
   └▶ bot.handle(u)                       [src/bot.ts:972]
         ├─ callback_query   → handleCallback  [src/bot.ts:3234]
         ├─ message "/"      → handleCommand   [src/bot.ts]
         ├─ advisor topic    → advisor.followUp (không đụng OpenCode session)
         └─ text thường      → OpenCode prompt → chờ idle → gửi reply
```
- `enqueue()` **xếp hàng per-conversation** (promise chain theo conv key) để các update trong cùng một topic được xử lý tuần tự, không giẫm chân nhau (`src/bot.ts:953`).
- `handle()` tách: native stop button / `callback_query` / message. Media caption đi cùng dispatch với text thường; sticker không caption dùng `sticker.emoji` làm prompt.
- Mỗi chat/topic là một **conversation** (`src/conv.ts`) có session + directory + model + agent riêng, lưu trong `StateManager`.

### 3.2 OpenCode service (REST + event stream)
- `OpenCodeCtl` (`src/opencode.ts`) bọc `@opencode/client`: sessions, prompts, models, agents, và **event stream** (`session.text.delta`, tool-start, permission, question…).
- Bot **tự khám phá** service đang chạy (hoặc nối `OPENCODE_SERVICE_URL`), **retry** các lỗi thoáng qua và **tự re-discover** khi service restart ở port mới.
- Event stream **không replay** → mỗi lần (re)connect, bot đọc lại trạng thái để lấp khoảng hở (deltas bị mất trong reconnect được bù).

### 3.3 Streaming transport (preview trực tiếp)
- State machine **thuần** trong `src/stream.ts` (không I/O): mỗi conversation một `DraftState`; `onTextDelta()` fold các delta text, `onToolStart()` thay text draft thành `""` (placeholder “Thinking…”). Mỗi *part* (một đoạn text liền mạch, ngắt sau tool call) có `draft_id` riêng.
- **Chọn transport theo loại chat** (`isDmConv`, `src/stream.ts:42`):
  - **1-1 DM** (chat_id > 0): dùng `sendMessageDraft` (Bot API 10.1+), draft ephemeral 30s, có native stop button.
  - **Group**: `sendMessageDraft` bị từ chối (`TEXTDRAFT_PEER_INVALID`) → dùng **tin tự chỉnh sửa** `editMessageText`, có **budget chỉnh sửa hữu hạn** (`EDIT_BUDGET=20`) để turn 3 phút không “đánh bom” API.
- Đây là **lớp preview thuần** — path reply cuối không bị đụng; preview bị drop khi turn kết thúc/stop. Bật bằng `OPENCODE_TG_STREAM=1`.

### 3.4 State persistence & reattach
- `StateManager` (`src/state.ts`) persist **per-conversation state** (session id, directory, model, agent, worker info, user prefs…) ra **`data/state.json`** (mặc định `./data/state.json`, đổi bằng `STATE_FILE`). Ghi bằng write-tmp + `rename` (atomic).
- **Restart reattach** vào cùng session — vì vậy `data/state.json` sống qua restart và **không được xoá cẩu thả**. Chỉnh file khi bot đang chạy sẽ không giữ (bot giữ state trong memory và ghi lại khi SIGTERM).
- **Recover orphaned replies:** reply mà tiến trình trước đã sinh nhưng chưa relay được sẽ thu hồi lại khi khởi động (`src/index.ts:72`, `src/bot.ts:882`).
- **Graceful drain:** SIGTERM đầu → dừng polling, cho các turn in-flight chạy hết và gửi reply cuối (cap 45s, nhỏ hơn `TimeoutStopSec=90s` của unit); SIGTERM thứ hai → thoát ngay. (`src/index.ts:79-108`)

### 3.5 Callback registry (nút bấm kiểu typed)
- Mọi inline button mang `callback_data` dạng `"prefix:arg:arg…"`. Module `src/callbacks.ts` **khai báo mỗi prefix MỘT lần** với encoder/decoder typed + handler.
- **36 prefixes** được đăng ký trong `registerBotCallbacks()` (`src/bot.ts:3883-3927`). Khởi động tự **self-check** log số + tên prefix (`src/index.ts:69`); đăng ký trùng prefix thì **throw** (nêu cả hai owner).
- **Dispatch** qua `dispatchCallback()` (`src/callbacks.ts:346`): prefix đã đăng ký → chạy handler và **đáp đúng một lần** (dù handler throw hay quên trả lời cũng được trả lời, không bỏ sót spinner). Prefix chưa đăng ký / decode lỗi → **toast “nút hết hạn”** (C2.2, warn đúng một lần mỗi data). **Chuỗi `startsWith` legacy đã bỏ** (migration T6).
- Các prefix (36, giá trị wire thật): `cmd`, `mode`, `agent`, `variant`, `mdl`, `bs` (browse), `use`, `nw` (new confirm), `fq` (question form), `perm`, `rot`, `pb` (plan-to-build), `ch` (choices), `cont` (continue), `reboot`, `q` (busy queue/steer), `note`, `ns` (next steps), `ww` (working watch), `w` (watch card), `ap` (approval), `kill`, `wt` (worktree), `sch` (schedule), `prune`, và nhóm spec: `spec`, `specrun`, `specblocked`, `specrunok`, `spcacc`, `spcauto`, `spcredo`, `spcstop`, `spcpr`, `spcready`, `spcclean`.

### 3.6 Worktree per worker
- Mỗi worker ghi file trong repo git (khi cần cách ly) được cấp **worktree + branch riêng** (`src/worktree.ts`, chạy `git` bằng **argument vector, không shell string**). Branch đặt tên `tg/<name>`, đặt trong `<repo>.worktrees/<name>`.
- Khi xong, topic đề xuất **Diff / Merge / Remove**; merge chỉ chạy trên main checkout sạch ở base branch.

### 3.7 Orchestrator (vai trò)
- `Orchestrator` (`src/orchestrator.ts:213-219`): **lớp đa-session nằm trên Bot** — worker sessions trong forum topic, **Manager agent** ở top-level chat, **MCP tool bridge** Manager dùng để điều khiển worker, **card confirm-trước-khi-dispatch**, và **worktree isolation** cho writer song song.
- Manager là một OpenCode session có agent prompt riêng, điều khiển worker qua các tool bridge (vd `tg-bridge_spawn_worker`, `run_script`, spec tools, `consult`).
- `src/orchestrator/*` (templates, topics, purge) nhận Orchestrator làm tham số đầu.

### 3.8 Vận hành: systemd + watchdog + DNS heal
- **systemd user service `opencode-bot`** (`deploy/opencode-bot.service`): chạy `tsx src/index.ts`, **pin đường dẫn tuyệt đối của nvm Node 24** (PATH mặc định của systemd thấy `/usr/bin/node` v18 → hỏng `Promise.withResolvers`), `NODE_OPTIONS=--dns-result-order=ipv4first`, `KillMode=mixed` + `TimeoutStopSec=90s` cho drain.
- **Watchdog** (`deploy/bot-watchdog.{service,timer,sh}`, chạy mỗi 60s): (1) có **maintenance lock** `data/bot-maintenance.lock` → bỏ qua (đang dừng chủ ý); (2) service chưa active → **start**; (3) journal **im lặng >15 phút** (wedge) → **restart**. Im lặng khi khoẻ, chỉ log khi hành động.
- **DNS heal** xem §2.12.

---

## 4. Cơ chế an toàn

### 4.1 Allow-list
- `TELEGRAM_ALLOWED_USER_IDS` (danh sách numeric user ID) **bắt buộc** trừ khi `OPENCODE_TG_ALLOW_ANY=1` (không khuyến nghị) — thiếu thì **throw lúc load config** (`src/config.ts:256-260`).
- Cổng `allowed()` chạy **một chỗ duy nhất** trong `Bot.handleCallback` cho mọi nút bấm và trong `handle()` cho message (trước khi dispatch) — registry không bao giờ tự kiểm tra lại (nguyên tắc C2.3). Người lạ bị từ chối, log lại.

### 4.2 Redact secrets
- `redactSecrets()` (`src/redact.ts:46`) — **luôn bật, không có bề mặt config**, chạy trên **mọi text Telegram đi ra** và **audit log**. Thay các định dạng secret đã biết bằng fingerprint `first4…last4` (quy ước hiển thị secret của repo): private key block (xoá cả block), GitHub PAT, Telegram bot token, `sk-…` (OpenAI/Anthropic), AWS `AKIA…`, Slack `xox…`, Google `AIza…`, JWT `eyJ…`. **Idempotent**, phần còn lại byte-identical.
- Bot token **không bao giờ vào env cho child process**: `delete process.env.TELEGRAM_BOT_TOKEN` ngay sau khi load config, trước khi spawn child (`src/index.ts:24`). Nguồn token ưu tiên: **systemd credential** > `TELEGRAM_BOT_TOKEN_FILE` (file 0600) > `TELEGRAM_BOT_TOKEN` (plaintext `.env`) — `src/secrets.ts`.

### 4.3 Token-validated reboot
- `/reboot` là **2 bước**: nút confirm mang **thời điểm phát hành** (`reboot:go:<epoch-ms>`), chỉ hợp lệ trong `REBOOT_CONFIRM_TTL_MS=2 phút` — tap cũ không bao giờ reboot được máy (`src/uptime.ts:86-91`).
- Máy chỉ reboot qua wrapper **`/usr/local/sbin/safe-reboot`** (`SAFE_REBOOT_BIN`, `src/uptime.ts:28`) với **token dùng một lần** (`rebootTokenFile`, TTL 10s): bot mint token mới vào file ngay trước khi fire, wrapper (chạy root) **so khớp arg == token file AND tuổi < TTL** rồi **burn** file. NOPASSWD sudoers chỉ cấp cho wrapper này, **không phải** `systemctl reboot` trần. (`deploy/safe-reboot.sh`). Đây là bài học từ sự cố 2026-10-23 (commit message có backtick quanh lệnh reboot thật đã reboot máy).

### 4.4 Callback 64-byte cap + tokenArg
- Telegram giới hạn `callback_data` **64 BYTE** (không phải ký tự — tiếng Việt/emoji đa byte). `CALLBACK_MAX_BYTES=64` (`src/callbacks.ts:40`), encoder đo bằng `Buffer.byteLength`.
- Vượt hạn: def thường **throw** `CallbackLimitError` (log warn trước); def **`tokenArg`** (`src/callbacks.ts:271`) — giá trị dài (path đầy đủ, session id) — **fallback sang token ngắn hạn** (12 ký tự base36 ≈ 60 bit, TTL 24h, in-memory, không persist, cap 2048) và nút chỉ mang token. Token hết hạn/ lạ → decode null → toast “hết hạn”, không crash.

### 4.5 C2.2 expired toast
- Data mà prefix **đã đăng ký nhưng decode lỗi**, hoặc **không khớp gì** → toast ngắn “⌛ Nút đã hết hạn — hãy gửi lại lệnh” (vi/en), **warn đúng một lần** mỗi data string, **không bao giờ throw** (`src/callbacks.ts:67-70, 395-398`).

### 4.6 State persistence / reattach
- Xem §3.4 — atomic write (tmp + rename), reattach sau restart, recover orphaned replies, graceful drain.

### 4.7 Guards (test bắt drift)
- **`test-doc-sync`** (`scripts/test-doc-sync.ts`): README **phải đề cập mọi lệnh** trong catalog và **mọi biến `OPENCODE_TG_*`** trong `config.ts` — bắt lỗi “tính năng lên mà chưa có doc”.
- **`test-ui-consistency`**: nhất quán bề mặt UI (menu/help/grid).
- **`test-script-preamble`**, **`test-audit`**, **`test-secrets`**: kiểm tra các khối an toàn khác.

### 4.8 Audit log
- Append-only **JSONL, mode 0600**, bên cạnh state file; **secrets redacted**, free text bị truncate; **rotate** sang `.1` theo size (giữ một thế hệ); **không bao giờ throw** (audit không được phép làm hỏng bot). (`src/audit.ts`)

### 4.9 Sandbox / Script Mode (zero-context)
- Worker build có thể gom task 5+ bước thành **một script** gọi tool qua `rpc()` (`read_file`, `write_file`, `grep`, `glob`, `exec`) chạy trong **worker_thread** 60s timeout — I/O tool trung gian không bao giờ vào context worker (`src/sandbox/runner.ts`, `src/sandbox/scriptPreamble.ts`). `exec` cấm shell metacharacters (`; | & > < $( `), interpreter/shell, và `git push`. Đây là cơ chế chống context overflow.

---

## 5. Test & chất lượng

### 5.1 Cấu trúc test
- **88 script `scripts/test-*.ts`** (99 file `.ts` trong `scripts/` tổng cộng), tổng **~21.400 dòng**.
- **Style thống nhất:** mỗi script là một chương trình standalone (`npx tsx scripts/test-xxx.ts`), dùng hàm `check(name, cond, detail?)` in `ok`/`FAIL` và `process.exit(1)` khi có fail. **3.622 checks chạy & pass** qua `npm run test:unit` (số `check()` tĩnh ~3.517 vì một số lệnh nằm trong loop).
- **Pattern “module thuần”:** logic nghiệp vụ (usage, pr-watch, scheduler, nextsteps, choices, recovery, spec parser, checkpoint, dns-heal, uptime, callbacks…) được tách thành **hàm thuần, không I/O**, inject `now`/clock → unit-testable không cần Telegram/OpenCode thật.
- **MockTelegram** (`scripts/smoke.ts:19+`): monkeypatch Telegram API (sendMessage, editMessageText, sendMessageDraft, keyboards…) để bắt mọi thứ bot *sẽ* gửi — chạy được mà không cần bot token.
- fetch / `gh api` được **stub qua seam injectable** (vd `setGhApiImpl` trong `src/github.ts`) để test không đụng GitHub thật.

### 5.2 Chuỗi `test:unit`
- `npm run test:unit` chạy **chuỗi ~80 script** nối tiếp (một lệnh npm chain trong `package.json`), từ format/redact/state → multi-session → queue/busy → spec suite (spec/spec-prompt/spec-cmd/spec-run/spec-checkpoint/spec-auto/spec-controls/spec-pr/spec-gh) → callbacks/ui/keyboards/ui-consistency/message-split. Không cần service chạy.

### 5.3 Smoke E2E
- **`npm run smoke`** (`scripts/smoke.ts`, ~825 dòng): E2E qua **MockTelegram + OpenCode thật** (không cần bot token), in ra mọi tin bot sẽ gửi. Các section (đã verify trong code): **command menu** (nút dưới /help), **prompt task**, **status** (model line), **context** (files/tokens), **mode picker**, **out-of-band sweep** (background-wake), **permission relay** (tạo + tap), **plan→build handoff** (plan turn + tap), **browse** (keyboard), **question relay** (E2E), **next-step Review** (build turn viết file → nút Review → tap → review turn), **quick replies** (soft compliance `[OPTIONS: …]`), **queue** (auto-queue khi busy → drain), **watch** (live card). Chạy vài phút, cần OpenCode service chạy.
- **`npm run smoke:multi`** (`scripts/smoke-multi.ts`): E2E **topics + Manager + approval** song song với OpenCode thật.

### 5.4 Typecheck gate
- `npm run typecheck` = `tsc --noEmit` (strict). **CI** (`.github/workflows/ci.yml`) chạy **Typecheck** rồi **Test** trên mỗi push/PR (Node 24). **Typecheck là required check** của branch protection `main`.

---

## 6. Release & vận hành

### 6.1 Release pipeline (release-please, tự động hoàn toàn)
Push lên `main` → `.github/workflows/release-please.yml`:
1. **Bootstrap guard**: job no-op cho tới khi có tag `v1.*` (release đầu `v1.0.0` tag tay) — tránh push đầu tiên của workflow đua với tag tay hoặc phát release lạc.
2. **release-please** tạo **release PR** (bump version + CHANGELOG) do app `github-actions[bot]`.
3. **trigger-auto-merge**: vì GitHub **khử sự kiện `opened`** cho PR do app tạo (ngồi ở `action_required`), job này **push một commit no-op** lên release branch để tạo sự kiện `synchronize`. Commit no-op phải push bằng **chủ nhân (RELEASE_PAT), KHÔNG phải app** — push của app tạo PR sẽ bị khử luôn sự kiện `synchronize`. Push qua **RAW FETCH** tới `git/refs/heads/<branch>` (tham số `{ref}` là `heads/<branch>` **không tiền tố `refs/`**, GitHub tự nối → gửi `refs/heads/…` sẽ 422).
→ `.github/workflows/auto-merge-release.yml` (chạy trên `pull_request_target`, **hard-gate** bằng actor `github-actions[bot]` + head ref `release-please--`):
- **Typecheck job** — báo required check “Typecheck” cho release PR (ci.yml bỏ qua chúng).
- **Merge job** — `gh pr merge --squash --admin` với `GH_TOKEN=RELEASE_PAT` (owner token). **`--admin` là bắt buộc** (branch protection main yêu cầu 1 review; app không tự approve được PR của mình).
- **Normalize tag** — release-please 17.3.0 tag theo `<component>-v<version>` (config `tag-template` không được tuân thủ thực tế). Giữ tag tiền tố (là **anchor commit-boundary** của release-please — xoá sẽ sinh release giả), chỉ **thêm alias `v<version>`** và **repoint GitHub Release** về nó. Bước này có wait-for-tag + validate release ID all-digits.
- **Branch protection `main`**: required reviews=1 + required check “Typecheck”, **`enforce_admins=false`** → API merge bằng owner token hoạt động.

### 6.2 Vận hành hằng ngày
- **Trạng thái/log:** `systemctl --user status opencode-bot`, `journalctl --user -u opencode-bot -f` (hoặc `-n 20 --no-pager`).
- **`/status`** — bot đang nối vào OpenCode URL/version nào, allow-list, default dir, state file.
- **`/health`** — một dòng mỗi subsystem nền (OK/warn/fail/off + thời gian thành công gần nhất).
- **Watchdog + DNS heal** xem §3.8.
- **Dừng chủ ý** (vd sửa `data/state.json` khi stopped): tạo **maintenance lock** `touch data/bot-maintenance.lock` rồi xoá khi xong — không có nó, watchdog sẽ restart bot giữa chừng và state trong memory làm sống lại file edits. Chỉnh `data/state.json` khi bot đang chạy **không giữ** (bản ghi lại khi SIGTERM) → phải `systemctl --user stop` → sửa → `start`.
- **Lưu ý merge qua API:** merge PR qua GitHub API cập nhật `origin/main` nhưng **không cập nhật checkout `main` cục bộ** mà bot đang chạy → phải `git merge --ff-only origin/main` trong thư mục bot **trước** khi restart, và verify restart thật sự nạp code mới bằng cách grep một dòng khởi động đặc trưng trong journal.

---

## 7. Số liệu hiện tại

*(đo bằng lệnh thật vào 2026-11-19)*

| Chỉ số | Giá trị | Nguồn |
| --- | --- | --- |
| Phiên bản | **1.47.2** | `package.json` + HEAD commit `#312` |
| File `.ts` trong `src/` | **84 file** | `find src -name '*.ts' \| wc -l` |
| Dòng code `src/` | **23.353 dòng** | `find src -name '*.ts' \| xargs cat \| wc -l` |
| File `.ts` trong `scripts/` | **99 file** (88 là `test-*.ts`) | `find scripts -name '*.ts'` |
| Dòng code `scripts/` | **21.410 dòng** | `find scripts -name '*.ts' \| xargs cat \| wc -l` |
| Test scripts | **88** script `test-*.ts` | `ls scripts/test-*.ts \| wc -l` |
| Checks (chạy `test:unit`) | **3.622 pass / 0 fail** (exit 0) | log `npm run test:unit` 2026-11-19 |
| Lệnh trong catalog | **40 lệnh** (+ 6 alias) | `src/commands.ts:52` |
| Callback prefixes | **36** | `src/bot.ts:3883-3927` |
| File spec trong `docs/sdd/` | **14** (spec EARS + research/design) | `ls docs/sdd/*.md` |

**Các file `src/` lớn nhất** (dòng): `bot.ts` 3930 · `orchestrator.ts` 2201 · `commands/spec.ts` 1500 · `telegram.ts` 855 · `opencode.ts` 798 · `config.ts` 546 · `state.ts` 511 · `watch.ts` 493 · `format.ts` 439 · `callbacks.ts` 398 · `prompt-runner.ts` 388 · `model.ts`(commands) 386.

### Kết quả chạy verify (2026-11-19)
- `npm run typecheck`: **PASS** (strict `tsc --noEmit`, không emit).
- `npm run test:unit`: **PASS — 3.622 checks, 0 fail, exit 0** (chạy 2026-11-19; không chạy `npm run smoke` theo yêu cầu).

---

## Ghi chú về tài liệu SDD
- `docs/sdd/` chứa 14 file: các spec EARS (requirements → design → tasks, có human checkpoint sau mỗi task) + research/design. Các spec đã **implement trong code** (worker, spec-pipeline, callbacks, queue/steer, watch, quick-replies, next-step, i18n…) nhưng **trạng thái header của một số file SDD vẫn ghi “Draft”** (drift doc — chính guard `test-doc-sync` nhắm vào loại drift lệnh/env, không phải trạng thái spec). Trạng thái thật của từng spec: **cần xác minh** bằng cách đọc phần tasks trong từng file.
- `docs/sdd/callback-registry.md`: task list **T1–T7 đều [x] done** (T7 = smoke E2E, kết quả 2026-11-18 SMOKE_EXIT=0 all-green) — nhưng **Status header vẫn ghi T7 pending** (stale, chưa cập nhật). Spec inventory 35 prefix; code hiện đăng ký **36** (thêm `spcauto` ở fix `551a4d1` — đúng 36 như bảng §7).
- `docs/sdd/phase1-foundations.md`: **Done** (verify 2026-11-18).
