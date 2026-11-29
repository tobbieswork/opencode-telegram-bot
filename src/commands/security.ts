/**
 * T7 (security-team-agent) — the /security command.
 *
 * Usage:
 *   /security                full run in this chat's current directory
 *   /security <path>         full run on a validated target repo
 *   /security <disc> <path>  ONE discipline on a validated target
 *     disc ∈ recon | sast | sca | secrets-config | authn-authz | dast | scoring | report
 *   /security [path] --dast <url> --roe <text>
 *     full run + DAST (T8) on the live URL, under the confirmed RoE —
 *     the RoE is free text: --roe takes everything after it on the line.
 *
 * Flow: validate (owner-gated, read-only target; DAST target validated
 * host-by-host) → confirm card (Run/Cancel, single-use uid-bound token, like
 * /cmd) → the run state machine (src/security/run.ts) dispatches read-only
 * background workers into the TARGET repo. Progress lines go to the
 * originating chat; the final report goes to the owner's PRIVATE chat only
 * (S1/T4.4).
 *
 * DAST (T8) is two-step: after the run's static phase settles, the run posts
 * a SECOND confirm card with the verbatim RoE + scope — only the owner's
 * "Confirm RoE" tap spawns the DAST worker; no confirmation within the window
 * skips dast (the run continues with the static results).
 *
 * Target validation:
 *  - must exist and be a directory inside a git repo (the repo root is used);
 *  - must be under one of the bot's browse roots (the same boundary workers
 *    may run in);
 *  - must NOT be the bot's own checkout (no self-scan — the bot would grade
 *    its own homework).
 *
 * DAST target validation (checkDastTarget):
 *  - http/https URL only;
 *  - the resolved addresses of the host pass the layered gate in
 *    src/security/dast.ts (hard-deny ranges never; loopback/private need an
 *    explicit opt-in; denylist > allowlist > default-allow);
 *  - the RoE must not loosen the S3 limits (write methods, rate > 5 rps).
 */
import { randomBytes } from "node:crypto";
import { lstatSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { resolve4 as dnsResolve4, resolve6 as dnsResolve6 } from "node:dns/promises";
import { defineCallback } from "../callbacks.js";
import type { CallbackQuery } from "../telegram.js";
import type { Bot } from "../bot.js";
import { esc } from "../format.js";
import { tr } from "../i18n.js";
import { gitRoot } from "../worktree.js";
import { ALL_DISCIPLINES, ALL_DISCIPLINES_WITH_DAST, DAST, type Discipline } from "../security/briefs.js";
import { secRoeCb, secRoeCancelCb } from "../security/run.js";
import {
  allowlistFor,
  checkDastRoe,
  checkResolvedHost,
  deriveOptIns,
  dastMethods,
  type DastRunConfig,
} from "../security/dast.js";
import type { ConvKey } from "../conv.js";
import type { Lang } from "../state.js";

export const SEC_TOKEN_TTL_MS = 10 * 60 * 1000;

export interface PendingSecurity {
  target: string;
  /** Undefined = full run. */
  discipline?: Discipline;
  /** DAST (T8) only: the validated target + RoE + limits. */
  dast?: DastRunConfig;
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

// ── DAST target validation (T8) ────────────────────────────────────────────

/**
 * Injectable DNS seam — tests pass a fake resolver (the command layer only
 * resolves the TARGET host once, at validation time; the worker re-resolves
 * on every request).
 */
type DnsResolver = (host: string) => Promise<string[]>;
let dastResolver: DnsResolver = async (host) => {
  const [v4, v6] = await Promise.allSettled([dnsResolve4(host), dnsResolve6(host)]);
  return [
    ...(v4.status === "fulfilled" ? v4.value : []),
    ...(v6.status === "fulfilled" ? v6.value : []),
  ];
};
export function _setDastResolverForTest(fn: DnsResolver | null): void {
  dastResolver = fn ?? dastResolver;
}

export type DastTargetCheck = { ok: true; dast: DastRunConfig } | { ok: false; error: string }; // error: HTML

/**
 * Validate a DAST target URL + RoE before the run is offered. Returns the
 * run's DastRunConfig (roes unconfirmed — the run's second card confirms it)
 * or an HTML error. The resolver is injectable for tests.
 */
export async function checkDastTarget(bot: Bot, url: string, roe: string, lang: Lang): Promise<DastTargetCheck> {
  const fail = (viMsg: string, enMsg: string): DastTargetCheck => ({ ok: false, error: tr(lang, viMsg, enMsg) });
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return fail(`URL không hợp lệ: <code>${esc(url)}</code>.`, `Invalid URL: <code>${esc(url)}</code>.`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return fail(`Chỉ hỗ trợ http/https: <code>${esc(u.protocol)}</code>.`, `Only http/https URLs are supported: <code>${esc(u.protocol)}</code>.`);
  }
  const host = u.hostname.toLowerCase();
  if (!host) return fail(`URL thiếu host.`, `The URL has no host.`);
  // The RoE can only tighten the S3 limits.
  const roeCheck = checkDastRoe(roe);
  if (!roeCheck.ok) {
    return fail(
      `RoE vi phạm giới hạn DAST: ${esc(roeCheck.error)}`,
      `RoE violates the DAST limits: ${esc(roeCheck.error)}`,
    );
  }
  // Resolve the host and gate every resolved address (layered policy).
  let addresses: string[];
  try {
    addresses = await dastResolver(host);
  } catch (e) {
    return fail(`Không thể resolve host <code>${esc(host)}</code>: ${esc((e as Error).message)}`, `Could not resolve host <code>${esc(host)}</code>: ${esc((e as Error).message)}`);
  }
  const optIns = deriveOptIns(host, roeCheck.roe);
  const rc = checkResolvedHost(host, addresses, {
    ...optIns,
    denylist: bot.cfg.dastDeny,
    allowlist: bot.cfg.dastHosts,
  });
  if (!rc.ok) {
    return fail(
      `Mục tiêu DAST từ chối: ${esc(rc.error)}`,
      `DAST target refused: ${esc(rc.error)}`,
    );
  }
  const dast: DastRunConfig = {
    targetUrl: u.toString(),
    roe,
    allowlist: allowlistFor(host, roeCheck.roe),
    resolved: rc.ok ? [{ host, addresses: rc.resolved }] : [],
    loopbackOptIn: optIns.loopbackOptIn,
    privateOptIn: optIns.privateOptIn,
    methods: dastMethods(roeCheck.roe),
    rps: Math.min(roeCheck.roe.rps ?? bot.cfg.dastDefaultRps, 5),
    roeConfirmed: false,
  };
  return { ok: true, dast };
}

// ── args ────────────────────────────────────────────────────────────────────
export type ParsedSecurityArgs =
  | { ok: true; discipline?: Discipline; targetArg: string; dastUrl?: string; dastRoe?: string }
  | { ok: false; reason: "too many args" | `unknown discipline: ${string}` | "dast: missing URL or RoE" };

export function parseSecurityArgs(arg: string): ParsedSecurityArgs {
  // Flags: --dast <url> --roe <text> — the RoE is free text, so --roe takes
  // everything after it (positionally it is always last).
  const parts = arg.trim().split(/\s+/).filter(Boolean);
  let dastUrl: string | undefined;
  let dastRoe: string | undefined;
  const rest: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i];
    if (t === "--dast") {
      if (dastUrl) return { ok: false, reason: "dast: missing URL or RoE" };
      i++;
      if (i >= parts.length || parts[i] === "--dast" || parts[i] === "--roe") return { ok: false, reason: "dast: missing URL or RoE" };
      dastUrl = parts[i];
    } else if (t === "--roe") {
      if (dastRoe) return { ok: false, reason: "dast: missing URL or RoE" };
      dastRoe = parts.slice(i + 1).join(" ");
      break; // --roe is terminal: the rest of the line is RoE text
    } else {
      rest.push(t);
    }
  }
  const hasDast = dastUrl !== undefined || dastRoe !== undefined;
  if (hasDast && (!dastUrl || !dastRoe?.trim())) return { ok: false, reason: "dast: missing URL or RoE" };
  if (rest.length > 2) return { ok: false, reason: "too many args" };
  if (rest.length === 2) {
    const d = rest[0] as Discipline;
    const known = (ALL_DISCIPLINES as readonly string[]).includes(d) || d === DAST;
    if (!known) return { ok: false, reason: `unknown discipline: ${d}` };
    if (d === DAST && !hasDast) return { ok: false, reason: "dast: missing URL or RoE" }; // single dast needs --dast
    return { ok: true, discipline: d, targetArg: rest[1], dastUrl, dastRoe };
  }
  return { ok: true, discipline: undefined, targetArg: rest[0] ?? "", dastUrl, dastRoe };
}

function usage(lang: Lang): string {
  return tr(
    lang,
    "<b>Usage:</b> /security [path] | /security <disc> [path] | /security <path> --dast <url> <RoE>\n" +
      `disc ∈ ${ALL_DISCIPLINES.join(", ")}\n` +
      "Không tham số = full run ở thư mục hiện tại. --dast = full run + DAST trên URL live.",
    "<b>Usage:</b> /security [path] | /security <disc> [path] | /security <path> --dast <url> <RoE>\n" +
      `disc ∈ ${ALL_DISCIPLINES.join(", ")}\n` +
      "No args = full run in the current directory. --dast = full run + DAST on the live URL.",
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
    if (parsed.reason === "too many args" || parsed.reason === "dast: missing URL or RoE") {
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
  // DAST (T8): validate the live target + RoE before offering the run.
  let dast: DastRunConfig | undefined;
  if (parsed.dastUrl) {
    const dc = await checkDastTarget(bot, parsed.dastUrl, parsed.dastRoe!, lang);
    if (!dc.ok) {
      await bot.sendHtml(conv, dc.error).catch(() => {});
      return;
    }
    dast = dc.dast;
  }
  // Prune expired confirm tokens.
  const now = Date.now();
  for (const [t, p] of pendingSecs) if (now - p.at > SEC_TOKEN_TTL_MS) pendingSecs.delete(t);
  const token = randomBytes(12).toString("base64url");
  pendingSecs.set(token, { target: check.target, discipline: parsed.discipline, dast, conv, uid, lang, at: now });
  const label = parsed.discipline
    ? tr(lang, `chỉ <b>${parsed.discipline}</b>`, `only <b>${parsed.discipline}</b>`)
    : tr(lang, "chạy full", "full run");
  const dastLine = dast
    ? tr(
        lang,
        `+ DAST (live): <code>${esc(dast.targetUrl)}</code> — ${dast.methods.join(", ")} · ≤${dast.rps} rps · require RoE confirm`,
        `+ DAST (live): <code>${esc(dast.targetUrl)}</code> — ${dast.methods.join(", ")} · ≤${dast.rps} rps · RoE confirmation required`,
      )
    : "";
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
        `<b>Chạy bảo mật</b> — ${label}\nMục tiêu (chỉ đọc): <code>${esc(check.target)}</code>${dastLine ? "\n" + dastLine : ""}`,
        `<b>Security run</b> — ${label}\nTarget (read-only): <code>${esc(check.target)}</code>${dastLine ? "\n" + dastLine : ""}`,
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
  const res = await bot.security.startRun({ target: p.target, ownerUid: p.uid, conv: p.conv, discipline: p.discipline, lang, extraInputs, dast: p.dast });
  if (!res.ok) {
    await bot.sendHtml(conv, esc(res.error)).catch(() => {});
    return;
  }
  // DAST (T8): the run's static phase will post the SECOND confirm card when
  // it settles — nothing more to do here.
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

// ── T8: second-step RoE confirm / skip handlers ─────────────────────────────
export async function handleRoeConfirm(
  bot: Bot,
  cb: CallbackQuery,
  conv: ConvKey,
  answer: (t?: string) => void,
  runId: string,
  messageId?: number,
): Promise<void> {
  const uid = cb.from?.id ?? 0;
  const run = bot.security.load(runId);
  const lang = bot.userPrefs.getLang(String(uid));
  if (!run || !run.dast) {
    answer(tr(lang, "Chạy không còn tồn tại.", "That run is gone."));
    return;
  }
  if (run.ownerUid !== uid) {
    answer(tr(lang, "Không có quyền.", "Not your confirmation."));
    return;
  }
  if (run.phase !== "dast" || run.dast.roeConfirmed || run.dast.skippedReason) {
    answer(tr(lang, "Đã xử lý rồi.", "Already handled."));
    return;
  }
  if (messageId) await bot.tg.editMessageReplyMarkup(conv, messageId).catch(() => {});
  await bot.security.confirmRoe(runId, uid);
  answer(tr(lang, "Đã xác nhận RoE — bắt đầu dast.", "RoE confirmed — starting dast."));
}

export async function handleRoeSkip(
  bot: Bot,
  cb: CallbackQuery,
  conv: ConvKey,
  answer: (t?: string) => void,
  runId: string,
  messageId?: number,
): Promise<void> {
  const uid = cb.from?.id ?? 0;
  const run = bot.security.load(runId);
  const lang = bot.userPrefs.getLang(String(uid));
  if (!run || !run.dast || run.ownerUid !== uid) {
    answer(tr(lang, "Không có quyền.", "Not your confirmation."));
    return;
  }
  if (run.phase !== "dast" || run.dast.roeConfirmed || run.dast.skippedReason) {
    answer(tr(lang, "Đã xử lý rồi.", "Already handled."));
    return;
  }
  if (messageId) await bot.tg.editMessageReplyMarkup(conv, messageId).catch(() => {});
  await bot.security.skipDast(runId, "owner skipped");
  answer(tr(lang, "Đã bỏ qua dast.", "dast skipped."));
}
