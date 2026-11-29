/**
 * T7 (security-team-agent) — the /security command.
 *
 * Usage:
 *   /security                full run in this chat's current directory
 *   /security <path>         full run on a validated target repo
 *   /security <disc> <path>  ONE discipline on a validated target
 *     disc ∈ recon | sast | sca | secrets-config | authn-authz | scoring | report
 *
 * Flow: validate (owner-gated, read-only target) → confirm card (Run/Cancel,
 * single-use uid-bound token, like /cmd) → the run state machine
 * (src/security/run.ts) dispatches read-only background workers into the
 * TARGET repo. Progress lines go to the originating chat; the final report
 * goes to the owner's PRIVATE chat only (S1/T4.4).
 *
 * Target validation:
 *  - must exist and be a directory inside a git repo (the repo root is used);
 *  - must be under one of the bot's browse roots (the same boundary workers
 *    may run in);
 *  - must NOT be the bot's own checkout (no self-scan — the bot would grade
 *    its own homework).
 */
import { randomBytes } from "node:crypto";
import { lstatSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { defineCallback } from "../callbacks.js";
import type { CallbackQuery } from "../telegram.js";
import type { Bot } from "../bot.js";
import { esc } from "../format.js";
import { tr } from "../i18n.js";
import { gitRoot } from "../worktree.js";
import { ALL_DISCIPLINES, type Discipline } from "../security/briefs.js";
import type { ConvKey } from "../conv.js";
import type { Lang } from "../state.js";

export const SEC_TOKEN_TTL_MS = 10 * 60 * 1000;

export interface PendingSecurity {
  target: string;
  /** Undefined = full run. */
  discipline?: Discipline;
  conv: ConvKey;
  uid: number;
  lang: Lang;
  at: number;
}

/** token → pending run (in memory; lost on restart, like /cmd's). */
const pendingSecs = new Map<string, PendingSecurity>();
export function _clearPendingSecsForTest(): void {
  pendingSecs.clear();
}

// ── callback defs ───────────────────────────────────────────────────────────
export const secCb = defineCallback<{ token: string }>({
  prefix: "sec",
  encode: (a) => `sec:${a.token}`,
  decode: (rest) => (rest ? { token: rest } : null),
});
export const secCancelCb = defineCallback<void>({
  prefix: "secx",
  encode: () => "secx",
  decode: (rest) => (rest === "" ? undefined : null),
});

function isAbs(p: string): boolean {
  return p.startsWith("/");
}

export type TargetCheck = { ok: true; target: string } | { ok: false; error: string }; // error: HTML

/** Validate a /security target against the bot's boundaries. */
export async function checkTarget(bot: Bot, rawPath: string, chatDir: string, lang: Lang): Promise<TargetCheck> {
  const fail = (viMsg: string, enMsg: string): TargetCheck => ({ ok: false, error: tr(lang, viMsg, enMsg) });
  const p = resolve(isAbs(rawPath) ? rawPath : join(chatDir, rawPath));
  let st;
  try {
    st = lstatSync(p);
  } catch {
    return fail(`Không tìm thấy đường dẫn <code>${esc(p)}</code>.`, `Path not found: <code>${esc(p)}</code>.`);
  }
  if (!st.isDirectory()) return fail(`<code>${esc(p)}</code> không phải là thư mục.`, `<code>${esc(p)}</code> is not a directory.`);
  const root = await gitRoot(p);
  if (!root) return fail(`<code>${esc(p)}</code> không nằm trong repo git.`, `<code>${esc(p)}</code> is not inside a git repo.`);
  // No self-scan: the bot's own checkout is off limits.
  const botRoot = await gitRoot(bot.cfg.opencodeDirectory);
  if (botRoot && (root === botRoot || root.startsWith(botRoot + sep))) {
    return fail(`Không tự quét chính bot được — hãy chọn repo khác.`, `Self-scans are not allowed — pick a different repo.`);
  }
  // Workers may only run inside the bot's browse roots.
  const roots = bot.cfg.browseRoots;
  const inRoots = roots.some((r) => {
    const rr = r.replace(/\/+$/, "");
    return root === rr || root.startsWith(rr + sep);
  });
  if (!inRoots) {
    return fail(
      `Repo phải nằm trong khu vực được phép duyệt (OPENCODE_TG_BROWSE_ROOTS).`,
      `The repo must be under one of the bot's browse roots (OPENCODE_TG_BROWSE_ROOTS).`,
    );
  }
  return { ok: true, target: root };
}

export type ParsedSecurityArgs =
  | { ok: true; discipline?: Discipline; targetArg: string }
  | { ok: false; reason: "too many args" | `unknown discipline: ${string}` };

export function parseSecurityArgs(arg: string): ParsedSecurityArgs {
  const parts = arg.trim().split(/\s+/).filter(Boolean);
  if (parts.length > 2) return { ok: false, reason: "too many args" };
  if (parts.length === 2) {
    const d = parts[0] as Discipline;
    if (!(ALL_DISCIPLINES as readonly string[]).includes(d)) return { ok: false, reason: `unknown discipline: ${d}` };
    return { ok: true, discipline: d, targetArg: parts[1] };
  }
  return { ok: true, discipline: undefined, targetArg: parts[0] ?? "" };
}

function usage(lang: Lang): string {
  return tr(
    lang,
    "<b>Usage:</b> /security [path] | /security <disc> [path]\n" +
      `disc ∈ ${ALL_DISCIPLINES.join(", ")}\n` +
      "Không tham số = full run ở thư mục hiện tại.",
    "<b>Usage:</b> /security [path] | /security <disc> [path]\n" +
      `disc ∈ ${ALL_DISCIPLINES.join(", ")}\n` +
      "No args = full run in the current directory.",
  );
}

// ── command ─────────────────────────────────────────────────────────────────
export async function securityCmd(bot: Bot, conv: ConvKey, arg: string, uid: number): Promise<void> {
  const lang = bot.userPrefs.getLang(String(uid));
  // Owner gate: /security is only for the owner's user ids.
  if (!bot.cfg.allowedUserIds.includes(uid)) {
    await bot.sendHtml(conv, tr(lang, "⛔ Chỉ owner mới dùng được /security.", "⛔ /security is for the owner only.")).catch(() => {});
    return;
  }
  const parsed = parseSecurityArgs(arg);
  if (!parsed.ok) {
    if (parsed.reason === "too many args") {
      await bot.sendHtml(conv, usage(lang)).catch(() => {});
      return;
    }
    const d = parsed.reason.replace("unknown discipline: ", "");
    await bot
      .sendHtml(
        conv,
        tr(
          lang,
          `Discipline không rõ: <code>${esc(d)}</code>. Dùng: ${ALL_DISCIPLINES.join(", ")}`,
          `Unknown discipline: <code>${esc(d)}</code>. Use: ${ALL_DISCIPLINES.join(", ")}`,
        ),
      )
      .catch(() => {});
    return;
  }
  const chatDir = bot.st.peek(conv)?.directory ?? bot.cfg.opencodeDirectory;
  const check = await checkTarget(bot, parsed.targetArg, chatDir, lang);
  if (!check.ok) {
    await bot.sendHtml(conv, check.error).catch(() => {});
    return;
  }
  // Prune expired confirm tokens.
  const now = Date.now();
  for (const [t, p] of pendingSecs) if (now - p.at > SEC_TOKEN_TTL_MS) pendingSecs.delete(t);
  const token = randomBytes(12).toString("base64url");
  pendingSecs.set(token, { target: check.target, discipline: parsed.discipline, conv, uid, lang, at: now });
  const label = parsed.discipline
    ? tr(lang, `chỉ <b>${parsed.discipline}</b>`, `only <b>${parsed.discipline}</b>`)
    : tr(lang, "chạy full", "full run");
  const kb = {
    inline_keyboard: [
      [
        { text: tr(lang, "🏃 Chạy", "🏃 Run"), callback_data: secCb.encode({ token }) },
        { text: tr(lang, "✖ Huỷ", "✖ Cancel"), callback_data: secCancelCb.encode() },
      ],
    ],
  };
  await bot
    .sendHtml(
      conv,
      tr(
        lang,
        `<b>Chạy bảo mật</b> — ${label}\nMục tiêu (chỉ đọc): <code>${esc(check.target)}</code>`,
        `<b>Security run</b> — ${label}\nTarget (read-only): <code>${esc(check.target)}</code>`,
      ),
      { reply_markup: kb },
    )
    .catch(() => {});
}

// ── confirm handlers ────────────────────────────────────────────────────────
export async function handleSecurityConfirm(
  bot: Bot,
  cb: CallbackQuery,
  conv: ConvKey,
  answer: (t?: string) => void,
  token: string,
  messageId?: number,
): Promise<void> {
  const p = pendingSecs.get(token);
  if (!p || Date.now() - p.at > SEC_TOKEN_TTL_MS) {
    pendingSecs.delete(token);
    answer("Expired");
    return;
  }
  if (p.uid !== cb.from?.id || p.conv !== conv) {
    answer(tr(p.lang, "Không có quyền.", "Not your confirmation."));
    return;
  }
  pendingSecs.delete(token); // single-use
  if (messageId) await bot.tg.editMessageReplyMarkup(conv, messageId).catch(() => {});
  const lang = p.lang;
  // Single scoring/report consumes a previous run's outputs on the same
  // target — resolve them up front; without them the phase has nothing to
  // score / assemble.
  let extraInputs: string[] | undefined;
  if (p.discipline === "scoring" || p.discipline === "report") {
    const prev = bot.security.previousRunInputs(p.target, p.discipline);
    if (!prev) {
      await bot
        .sendHtml(
          conv,
          tr(
            lang,
            `Không có dữ liệu đầu vào trên <code>${esc(p.target)}</code>. Chạy full trước đã.`,
            `No input data on <code>${esc(p.target)}</code>. Run a full run first.`,
          ),
        )
        .catch(() => {});
      return;
    }
    extraInputs = prev.inputs;
  }
  const res = await bot.security.startRun({ target: p.target, ownerUid: p.uid, conv: p.conv, discipline: p.discipline, lang, extraInputs });
  if (!res.ok) {
    await bot.sendHtml(conv, esc(res.error)).catch(() => {});
  }
}

export async function handleSecurityCancel(
  bot: Bot,
  cb: CallbackQuery,
  conv: ConvKey,
  answer: (t?: string) => void,
  messageId?: number,
): Promise<void> {
  if (messageId) await bot.tg.editMessageReplyMarkup(conv, messageId).catch(() => {});
  const lang = bot.userPrefs.getLang(cb.from?.id ?? "");
  answer(tr(lang, "Đã huỷ.", "Cancelled."));
}
