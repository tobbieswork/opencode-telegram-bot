/**
 * /sprint — the authenticated, sprint-scoped, cross-tenant (IDOR/BOLA)
 * dynamic-testing phase (T3, docs/sdd/security-dast-sprint.md).
 *
 * The command flow mirrors /security --dast (T8):
 *  1. Owner gate.
 *  2. Parse `/sprint <url> <json>` — the JSON carries
 *     { roe, accounts, checklist, budget? }.
 *  3. Validate: the live target + RoE (the SAME T8 URL/RoE/resolve gate),
 *     ≥2 distinct-tenant test accounts, the sprint checklist, the per-account
 *     budget (clamped), and the RoE write-whitelist checked against the
 *     name-level destructive blacklist.
 *  4. Two-step confirm card (a NO-credentials summary, Confirm/Cancel).
 *  5. On confirm: startRun with the sprint config + credentials (the
 *     credentials are written to <run-dir>/accounts.json at 0600 and never
 *     persisted on run.json or echoed in any brief).
 *
 * The run itself (state machine, dispatch, brief) lives in
 * src/security/run.ts + src/security/sprint.ts (pure logic).
 */
import { randomBytes } from "node:crypto";
import { defineCallback } from "../callbacks.js";
import type { CallbackQuery } from "../telegram.js";
import type { Bot } from "../bot.js";
import { esc } from "../format.js";
import { tr } from "../i18n.js";
import { checkDastTarget } from "./security.js";
import {
  accountRefs,
  applyDestructiveBlacklist,
  extractWriteWhitelist,
  validateSprintAccounts,
  validateSprintChecklist,
  type SprintAccount,
  type SprintRunConfig,
} from "../security/sprint.js";
import type { ConvKey } from "../conv.js";
import type { Lang } from "../state.js";

export const SPRINT_TOKEN_TTL_MS = 10 * 60 * 1000;

export interface PendingSprint {
  /** The worker home dir (the chat's directory) — NOT the live URL. */
  target: string;
  sprint: SprintRunConfig;
  /** The full test accounts (with credentials) — written to accounts.json. */
  accounts: SprintAccount[];
  conv: ConvKey;
  uid: number;
  lang: Lang;
  at: number;
}

/** token → pending sprint (in memory; lost on restart, like /security's). */
const pendingSprints = new Map<string, PendingSprint>();
export function _clearPendingSprintsForTest(): void {
  pendingSprints.clear();
}

// ── callback defs ───────────────────────────────────────────────────────────
export const sprintCb = defineCallback<{ token: string }>({
  prefix: "sprint",
  encode: (a) => `sprint:${a.token}`,
  decode: (rest) => (rest ? { token: rest } : null),
});
export const sprintCancelCb = defineCallback<void>({
  prefix: "sprintx",
  encode: () => "sprintx",
  decode: (rest) => (rest === "" ? undefined : null),
});

// ── args ────────────────────────────────────────────────────────────────────
type ParsedSprint =
  | { ok: true; url: string; roe: string; accounts: unknown; checklist: string; budget?: number }
  | { ok: false; reason: string };

/** `/sprint <url> <json>` — the JSON is the sprint payload object. */
export function parseSprintArgs(arg: string): ParsedSprint {
  const m = arg.trim().match(/^(https?:\/\/\S+)\s+([\s\S]+)$/);
  if (!m) return { ok: false, reason: "expected: /sprint <url> <json>" };
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(m[2]);
  } catch {
    return { ok: false, reason: "the payload must be a JSON object" };
  }
  if (typeof obj.roe !== "string" || !obj.roe.trim()) return { ok: false, reason: "payload.roe (string) is required" };
  if (!Array.isArray(obj.accounts)) return { ok: false, reason: "payload.accounts (array) is required" };
  if (typeof obj.checklist !== "string") return { ok: false, reason: "payload.checklist (string, one feature per line) is required" };
  return {
    ok: true,
    url: m[1],
    roe: obj.roe,
    accounts: obj.accounts,
    checklist: obj.checklist,
    budget: typeof obj.budget === "number" ? obj.budget : undefined,
  };
}

/** Clamp a per-account request budget to 1..500 (the owner may only tighten). */
export function clampBudget(raw: number | undefined, dflt: number): number {
  const v = typeof raw === "number" && Number.isFinite(raw) ? raw : dflt;
  return Math.min(500, Math.max(1, Math.round(v)));
}

// ── validation ──────────────────────────────────────────────────────────────
export type SprintTargetCheck =
  | { ok: true; sprint: SprintRunConfig; accounts: SprintAccount[] }
  | { ok: false; error: string }; // error: HTML

/**
 * Validate the /sprint input before the confirm card is offered. Reuses the
 * T8 URL/RoE/resolve gate (checkDastTarget), then layers the sprint checks:
 * accounts, checklist, budget, and the write-whitelist vs destructive
 * blacklist. The resolver is injectable via security's _setDastResolverForTest.
 */
export async function checkSprintTarget(
  bot: Bot,
  url: string,
  roe: string,
  accounts: unknown,
  checklist: string,
  budget: number | undefined,
  lang: Lang,
): Promise<SprintTargetCheck> {
  const fail = (viMsg: string, enMsg: string): SprintTargetCheck => ({ ok: false, error: tr(lang, viMsg, enMsg) });
  // 1. The same T8 URL + RoE + resolve gate as /security --dast.
  const dc = await checkDastTarget(bot, url, roe, lang);
  if (!dc.ok) return { ok: false, error: dc.error };
  const base = dc.dast;
  // 2. Test accounts (≥2, distinct tenants).
  const acc = validateSprintAccounts(accounts);
  if (!acc.ok) return fail(`Tài khoản test: ${esc(acc.error)}`, `Test accounts: ${esc(acc.error)}`);
  // 3. Sprint checklist (non-empty).
  const cl = validateSprintChecklist(checklist);
  if (!cl.ok) return fail(`Sprint checklist: ${esc(cl.error)}`, `Sprint checklist: ${esc(cl.error)}`);
  // 4. Write whitelist + destructive blacklist (refused entries → REFUSED log).
  const wl = extractWriteWhitelist(roe);
  const bl = applyDestructiveBlacklist(wl);
  // 5. Budget.
  const b = clampBudget(budget, bot.cfg.sprintBudgetDefault);
  const sprint: SprintRunConfig = {
    targetUrl: base.targetUrl,
    roe: base.roe,
    allowlist: base.allowlist,
    resolved: base.resolved,
    loopbackOptIn: base.loopbackOptIn,
    privateOptIn: base.privateOptIn,
    methods: base.methods,
    rps: base.rps,
    accounts: accountRefs(acc.accounts),
    checklist: cl.checklist,
    writeWhitelist: bl.effective,
    refusedWrites: bl.refused,
    budgetPerAccount: b,
  };
  return { ok: true, sprint, accounts: acc.accounts };
}

// ── command ─────────────────────────────────────────────────────────────────
export function sprintUsage(lang: Lang): string {
  return tr(
    lang,
    "<b>Usage:</b> /sprint <url> <json>\n" +
      "json = { \"roe\": \"…\", \"accounts\": [ {id,label,username,password,tenant?}, … ≥2 tenant ], \"checklist\": \"… mỗi dòng 1 tính năng\", \"budget\"?: số }\n" +
      "Dynamic test ĐÃ XÁC THỰC (IDOR/BOLA) trên URL live theo sprint checklist — cần tài khoản test nhiều tenant.",
    "<b>Usage:</b> /sprint <url> <json>\n" +
      "json = { \"roe\": \"…\", \"accounts\": [ {id,label,username,password,tenant?}, … ≥2 tenants ], \"checklist\": \"… one feature per line\", \"budget\"?: number }\n" +
      "Authenticated (IDOR/BOLA) dynamic test on the live URL, per the sprint checklist — needs multi-tenant test accounts.",
  );
}

/** The confirm-card body — a summary that NEVER shows credentials. */
export function sprintCardHtml(s: SprintRunConfig, lang: Lang): string {
  const accounts = s.accounts.map((a) => `${a.id} — ${a.label}${a.tenant ? ` (${a.tenant})` : ""}`).join("\n");
  const wl = s.writeWhitelist.join(", ") || (lang === "en" ? "(none)" : "(không có)");
  const refused = s.refusedWrites.length
    ? `\n${lang === "en" ? "Refused (destructive): " : "Từ chối (phá hoại): "}${esc(s.refusedWrites.join(", "))}`
    : "";
  return tr(
    lang,
    `<b>Xác nhận DAST sprint</b>\n` +
      `Mục tiêu (live): <code>${esc(s.targetUrl)}</code>\n` +
      `RoE: <code>${esc(s.roe)}</code>\n` +
      `Phương pháp: ${s.methods.join(", ")} · ≤${s.rps} rps · ngân sách/tài khoản: ${s.budgetPerAccount}\n` +
      `Tài khoản test (theo id — <b>không lộ mật khẩu</b>):\n${esc(accounts)}\n` +
      `Checklist: ${esc(s.checklist.join(" · "))}\n` +
      `Whitelist ghi: ${esc(wl)}${refused}\n` +
      `Nhấn “Chạy sprint” để bắt đầu.`,
    `<b>Confirm DAST sprint</b>\n` +
      `Target (live): <code>${esc(s.targetUrl)}</code>\n` +
      `RoE: <code>${esc(s.roe)}</code>\n` +
      `Methods: ${s.methods.join(", ")} · ≤${s.rps} rps · budget/account: ${s.budgetPerAccount}\n` +
      `Test accounts (by id — <b>no credentials shown</b>):\n${esc(accounts)}\n` +
      `Checklist: ${esc(s.checklist.join(" · "))}\n` +
      `Write whitelist: ${esc(wl)}${refused}\n` +
      `Tap “Run sprint” to start.`,
  );
}

export async function sprintCmd(bot: Bot, conv: ConvKey, arg: string, uid: number): Promise<void> {
  const lang = bot.userPrefs.getLang(String(uid));
  // Owner gate: /sprint is only for the owner's user ids.
  if (!bot.cfg.allowedUserIds.includes(uid)) {
    await bot.sendHtml(conv, tr(lang, "⛔ Chỉ owner mới dùng được /sprint.", "⛔ /sprint is for the owner only.")).catch(() => {});
    return;
  }
  const parsed = parseSprintArgs(arg);
  if (!parsed.ok) {
    await bot.sendHtml(conv, tr(lang, `⛔ ${esc(parsed.reason)}\n\n`, "") + sprintUsage(lang)).catch(() => {});
    return;
  }
  const chatDir = bot.st.peek(conv)?.directory ?? bot.cfg.opencodeDirectory;
  const check = await checkSprintTarget(bot, parsed.url, parsed.roe, parsed.accounts, parsed.checklist, parsed.budget, lang);
  if (!check.ok) {
    await bot.sendHtml(conv, check.error).catch(() => {});
    return;
  }
  // Prune expired confirm tokens.
  const now = Date.now();
  for (const [t, p] of pendingSprints) if (now - p.at > SPRINT_TOKEN_TTL_MS) pendingSprints.delete(t);
  const token = randomBytes(12).toString("base64url");
  pendingSprints.set(token, { target: chatDir, sprint: check.sprint, accounts: check.accounts, conv, uid, lang, at: now });
  const kb = {
    inline_keyboard: [
      [
        { text: tr(lang, "🚀 Chạy sprint", "🚀 Run sprint"), callback_data: sprintCb.encode({ token }) },
        { text: tr(lang, "✖ Huỷ", "✖ Cancel"), callback_data: sprintCancelCb.encode() },
      ],
    ],
  };
  await bot.sendHtml(conv, sprintCardHtml(check.sprint, lang), { reply_markup: kb }).catch(() => {});
}

// ── confirm handlers ────────────────────────────────────────────────────────
export async function handleSprintConfirm(
  bot: Bot,
  cb: CallbackQuery,
  conv: ConvKey,
  answer: (t?: string) => void,
  token: string,
  messageId?: number,
): Promise<void> {
  const p = pendingSprints.get(token);
  if (!p || Date.now() - p.at > SPRINT_TOKEN_TTL_MS) {
    pendingSprints.delete(token);
    answer("Expired");
    return;
  }
  if (p.uid !== cb.from?.id || p.conv !== conv) {
    answer(tr(p.lang, "Không có quyền.", "Not your confirmation."));
    return;
  }
  pendingSprints.delete(token); // single-use
  if (messageId) await bot.tg.editMessageReplyMarkup(conv, messageId).catch(() => {});
  const res = await bot.security.startRun({
    target: p.target,
    ownerUid: p.uid,
    conv: p.conv,
    lang: p.lang,
    sprint: p.sprint,
    sprintCredentials: p.accounts,
  });
  if (!res.ok) {
    await bot.sendHtml(conv, esc(res.error)).catch(() => {});
    return;
  }
  answer(tr(p.lang, "Đã bắt đầu DAST sprint.", "DAST sprint started."));
}

export async function handleSprintCancel(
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
