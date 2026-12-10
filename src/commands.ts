/**
 * Single source of truth for the bot's command surface.
 *
 * Three places render this catalog, and they must never drift apart
 * (drift has bitten us twice: /agents missing from the menu+help, and
 * /reboot in the menu but not in the text dispatch):
 *
 *   1. Telegram's /autocomplete menu   → myCommands()      (setMyCommands)
 *   2. The /help card text             → helpText()        (sendHtml)
 *   3. The tappable button grid        → commandGrid()     (inline keyboard)
 *
 * Add a command here and all three surfaces update automatically.
 */

export type CmdGroupId = "session" | "model" | "manager" | "control";

export interface CmdGroup {
  id: CmdGroupId;
  /** Emoji + title, rendered as a <b> heading in /help (Vietnamese, the default). */
  title: string;
  /** English variant of the title, shown when the user's language is "en". */
  titleEn: string;
}

export interface BotCommand {
  /** Canonical command, without the leading slash. */
  cmd: string;
  /** Aliases accepted by the dispatcher, without slashes. */
  aliases?: string[];
  /** Vietnamese one-liner shown in the autocomplete menu and in /help. */
  desc: string;
  /** English one-liner, shown in /help when the user's language is "en". */
  descEn: string;
  /** Argument hint for the /help line only: "<id>", "[path]", "on|off", … */
  arg?: string;
  /** English variant of the arg hint (shown when the user's language is "en"). */
  argEn?: string;
  /** When set, the command gets a tappable button in the /help grid. */
  button?: string;
  /** English variant of the button label (used when the user's language is "en"). */
  buttonEn?: string;
  group: CmdGroupId;
}

export const CMD_GROUPS: CmdGroup[] = [
  { id: "session", title: "📁 Phiên &amp; thư mục", titleEn: "📁 Session &amp; directory" },
  { id: "model", title: "🎛 Mode &amp; model", titleEn: "🎛 Mode &amp; model" },
  { id: "manager", title: "🧩 Worker (Manager)", titleEn: "🧩 Worker (Manager)" },
  { id: "control", title: "⚙️ Điều khiển", titleEn: "⚙️ Control" },
];

export const COMMANDS: BotCommand[] = [
  // ── session ────────────────────────────────────────────────────────────
  // `note` intentionally sits above `new` in the "/" autocomplete menu: the
  // two are adjacent and easy to mistype when tapping fast, and note is the
  // safe one. The /help card is grouped (note stays in the control group),
  // so this only affects the flat menu order.
  { cmd: "note", arg: "[ghi chú]", argEn: "[note]", desc: "Ghi chú khi agent bận (trống = xem ghi chú)", descEn: "Jot a note while the agent is busy (empty = view notes)", group: "control" },
  { cmd: "new", desc: "Bắt đầu phiên làm việc mới", descEn: "Start a new work session", button: "🆕 Session mới", buttonEn: "🆕 New session", group: "session" },
  { cmd: "ls", aliases: ["sessions"], desc: "Liệt kê phiên gần đây", descEn: "List recent sessions", button: "📄 Sessions", group: "session" },
  { cmd: "use", arg: "<id>", desc: "Chuyển sang một phiên", descEn: "Switch to a session", group: "session" },
  { cmd: "dir", arg: "[path]", desc: "Xem/đặt thư mục làm việc", descEn: "View/set working directory", button: "📍 Thư mục", buttonEn: "📍 Directory", group: "session" },
  { cmd: "browse", aliases: ["b"], arg: "[path]", desc: "Duyệt thư mục bằng nút bấm", descEn: "Browse directories with buttons", button: "📁 Duyệt", buttonEn: "📁 Browse", group: "session" },

  // ── model ──────────────────────────────────────────────────────────────
  { cmd: "mode", aliases: ["modes"], desc: "Chọn mode: build / plan / general / explore", descEn: "Pick mode: build / plan / general / explore", button: "🎛 Mode", group: "model" },
  { cmd: "models", desc: "Liệt kê model khả dụng", descEn: "List available models", button: "🤖 Models", group: "model" },
  { cmd: "model", arg: "<id>", desc: "Đặt model cho phiên này", descEn: "Set the model for this session", group: "model" },
  { cmd: "agents", desc: "Liệt kê agent khả dụng", descEn: "List available agents", button: "🤵 Agents", group: "model" },
  { cmd: "agent", arg: "<id>", desc: "Đặt agent cho phiên này", descEn: "Set the agent for this session", group: "model" },
  { cmd: "variants", arg: "[tên]", argEn: "[name]", desc: "Xem/đặt reasoning variant (vd: xhigh)", descEn: "View/set reasoning variant (e.g. xhigh)", button: "🎚 Variants", group: "model" },
  { cmd: "variant", arg: "<tên>", argEn: "<name>", desc: "Đặt reasoning variant", descEn: "Set reasoning variant", group: "model" },

  // ── manager ────────────────────────────────────────────────────────────
  { cmd: "spawn", arg: "<tên> [dir]", argEn: "<name> [dir]", desc: "Tạo worker: topic + session riêng", descEn: "Create a worker: own topic + session", group: "manager" },
  { cmd: "board", aliases: ["workers"], desc: "Trạng thái mọi worker", descEn: "Status of all workers", group: "manager" },
  { cmd: "kill", arg: "<tên>", desc: "Dừng một worker", descEn: "Stop a worker", group: "manager" },
  { cmd: "stopall", desc: "Dừng mọi worker", descEn: "Stop all workers", group: "manager" },
  { cmd: "manager", arg: "on|off", desc: "Manager nhận việc ở chat chính và giao cho worker", descEn: "Manager takes work in the main chat, delegates to workers", group: "manager" },
  { cmd: "auto", arg: "on|off", desc: "Manager tự giao việc hay chờ duyệt", descEn: "Manager auto-dispatches or waits for approval", group: "manager" },
  { cmd: "wt", desc: "Worktree: diff / merge / xoá (trong topic worker)", descEn: "Worktree: diff / merge / remove (in worker topic)", group: "manager" },
  { cmd: "prune", arg: "[số_ngày]", argEn: "[days]", desc: "Dọn topic worker đã xong (mặc định >7 ngày)", descEn: "Clean up finished worker topics (default >7 days)", group: "manager" },

  // ── control ────────────────────────────────────────────────────────────
  { cmd: "stop", desc: "Dừng task đang chạy", descEn: "Stop the running task", button: "⏹ Dừng", buttonEn: "⏹ Stop", group: "control" },
  { cmd: "btw", arg: "<câu hỏi>", argEn: "<question>", desc: "Hỏi nhanh trên phiên tạm — không lẫn ngữ cảnh manager", descEn: "Quick question on a temp session — no manager context", group: "control" },
  { cmd: "ask", arg: "[claude|gemini] <câu hỏi>", argEn: "[claude|gemini] <question>", desc: "Hỏi cố vấn Claude/Gemini — topic riêng, hỏi tiếp được", descEn: "Ask the Claude/Gemini advisor — own topic, follow-ups ok", group: "control" },
  { cmd: "security", arg: "[path]", argEn: "[path] | <disc> [path]", desc: "Chạy bảo mật trên repo (chỉ đọc) — báo cáo gửi chat riêng", descEn: "Security scan of a repo (read-only) — report to your private chat", group: "control" },
  { cmd: "sprint", arg: "<url> <json>", desc: "DAST sprint (IDOR/BOLA) — tài khoản test + checklist", descEn: "DAST sprint (IDOR/BOLA) — needs test accounts + checklist", group: "control" },
  { cmd: "review", arg: "[PR|branch|commit]", desc: "Review code (chỉ đọc, chạy skill review-code)", descEn: "Review code (read-only, runs review-code skill)", group: "control" },
  { cmd: "context", aliases: ["ctx"], desc: "Ảnh chụp phiên hiện tại (usage + files)", descEn: "Snapshot of the current session (usage + files)", button: "📸 Context", group: "control" },
  { cmd: "usage", desc: "Mức dùng context theo phiên + cảnh báo gần tràn", descEn: "Context usage per session + near-overflow warning", button: "📊 Usage", group: "control" },
  { cmd: "rotation", desc: "Sức khoẻ xoay phiên Manager (nền + lịch sử)", descEn: "Manager session rotation health (floor + history)", button: "♻️ Rotation", group: "control" },
  { cmd: "history", desc: "Xem tin nhắn gần đây", descEn: "View recent messages", button: "📜 Lịch sử", buttonEn: "📜 History", group: "control" },
  { cmd: "watch", aliases: ["live"], desc: "Xem trực tiếp phiên đang chạy (thẻ tự cập nhật)", descEn: "Watch the live session (self-updating card)", group: "control" },
  { cmd: "status", desc: "Trạng thái kết nối", descEn: "Connection status", button: "🔌 Trạng thái", buttonEn: "🔌 Status", group: "control" },
  { cmd: "health", desc: "Sức khoẻ các hệ thống nền (OK / cảnh báo / lỗi)", descEn: "Health of the background subsystems (OK / warn / fail)", group: "control" },
  { cmd: "vpn", arg: "[up|down]", desc: "VPN: trạng thái / bật / tắt", descEn: "VPN: status / connect / disconnect", group: "control" },
  { cmd: "reboot", desc: "Reboot máy (2 bước xác nhận)", descEn: "Reboot the machine (2-step confirm)", button: "🔄 Reboot", group: "control" },
  { cmd: "cmd", arg: "<lệnh>", argEn: "<command>", desc: "Chạy lệnh shell trên máy (60s)", descEn: "Run a shell command on the host (60s)", group: "control" },
  { cmd: "clear", desc: "Xoá state của chat này", descEn: "Clear this chat's state", button: "🧹 Xoá state", buttonEn: "🧹 Clear state", group: "control" },
  { cmd: "queue", arg: "[clear]", desc: "Xem/xoá tin đang chờ trong hàng đợi", descEn: "View/clear messages in the queue", group: "control" },
  { cmd: "schedule", arg: "<spec> <prompt>", desc: "Đặt lịch chạy prompt tự động", descEn: "Schedule an automated prompt run", button: "⏰ Lịch", buttonEn: "⏰ Schedule", group: "control" },
  { cmd: "spec", desc: "Specs trong docs/sdd: tiến độ + danh sách tasks", descEn: "Specs in docs/sdd: progress + task list", group: "control" },
  { cmd: "lang", arg: "vi|en", desc: "Đặt ngôn ngữ: vi (Tiếng Việt) / en (English)", descEn: "Set language: vi (Tiếng Việt) / en (English)", group: "control" },
  { cmd: "style", arg: "[default|concise|explanatory|learning|proactive]", desc: "Đặt style trả lời (trống = xem danh sách)", descEn: "Set reply style (empty = view the list)", group: "control" },
  { cmd: "help", desc: "Danh sách lệnh + nút bấm", descEn: "Command list + buttons", button: "📖 Help", group: "control" },
];

import type { Lang } from "./state.js";
import { oneArg } from "./callbacks.js";

/** Escape < > & for Telegram HTML (descriptions are trusted, args are not). */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** One "/cmd [arg] — desc" line for the help card, localized by lang. */
function cmdLine(c: BotCommand, lang: Lang): string {
  const arg = c.arg ? ` ${lang === "en" ? c.argEn ?? c.arg : c.arg}` : "";
  const desc = lang === "en" ? c.descEn : c.desc;
  return `/${c.cmd}${esc(arg)} — ${esc(desc)}`;
}

/**
 * The Telegram /autocomplete menu. `help` is pinned first (it's the
 * discovery entry point); the rest follow catalog order.
 */
export function myCommands(lang: Lang = "vi"): Array<{ command: string; description: string }> {
  const rest = COMMANDS.filter((c) => c.cmd !== "help");
  const help = COMMANDS.find((c) => c.cmd === "help");
  const ordered = help ? [help, ...rest] : rest;
  return ordered.map((c) => ({ command: c.cmd, description: lang === "en" ? c.descEn : c.desc }));
}

/**
 * The /help card body (Telegram HTML). Sent via sendHtml, so <b>/<code>
 * markup is expected and raw <>& are escaped by esc().
 */
export function helpText(lang: Lang = "vi"): string {
  const en = lang === "en";
  const parts: string[] = [
    "<b>🤖 OpenCode Remote</b>",
    en
      ? "Message me — I run on OpenCode and reply with results."
      : "Gửi tin nhắn cho tôi — tôi chạy bằng OpenCode và trả kết quả.",
    en
      ? "📎 Send files (image, PDF, code, zip ≤ 20MB) — caption = instructions."
      : "📎 Gửi file (ảnh, PDF, code, zip ≤ 20MB) — kèm caption = chỉ dẫn.",
    "",
  ];
  for (const g of CMD_GROUPS) {
    const inGroup = COMMANDS.filter((c) => c.group === g.id);
    if (!inGroup.length) continue;
    parts.push(`<b>${en ? g.titleEn : g.title}</b>`);
    parts.push(...inGroup.map((c) => cmdLine(c, lang)));
    parts.push("");
  }
  parts.push(
    en
      ? "💡 <b>Tip:</b> type <code>/</code> for the command menu · when I need to ask, pick an option by button or type it · 🔥 my message to dispatch a worker · 👍/👎 a worker report to approve/reject"
      : "💡 <b>Mẹo:</b> gõ <code>/</code> để hiện menu lệnh · khi tôi cần hỏi, chọn đáp án bằng nút hoặc tự gõ · 🔥 vào tin của tôi để giao worker · 👍/👎 vào báo cáo worker để duyệt/bác",
    "",
    en ? "Tap a button below to run a command:" : "Bấm một nút bên dưới để chạy lệnh ngay:",
  );
  return parts.join("\n");
}

/**
 * The `cmd:` callback def (docs/sdd/callback-registry.md — T4 migration).
 * Wire form: `cmd:<name>` (name = a command's `c.cmd`, e.g. "new", "ls").
 */
export const cmdCb = oneArg("cmd");

/**
 * The tappable button grid under /help — two buttons per row, in catalog
 * order. Button callback data is `cmd:<name>`, handled by runCommandButton.
 */
export function commandGrid(lang: Lang = "vi"): { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } {
  const rows: Array<Array<{ text: string; callback_data: string }>> = [];
  let row: Array<{ text: string; callback_data: string }> = [];
  for (const c of COMMANDS) {
    if (!c.button) continue;
    row.push({ text: lang === "en" ? c.buttonEn ?? c.button : c.button, callback_data: cmdCb.encode(c.cmd) });
    if (row.length === 2) {
      rows.push(row);
      row = [];
    }
  }
  if (row.length) rows.push(row);
  return { inline_keyboard: rows };
}

/** Every command name (canonical + aliases) the dispatcher accepts. */
export function knownCommands(): Set<string> {
  const s = new Set<string>();
  for (const c of COMMANDS) {
    s.add(c.cmd);
    for (const a of c.aliases ?? []) s.add(a);
  }
  return s;
}
