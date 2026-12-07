/**
 * `/office` — open the office Mini App (spec: docs/sdd/office-view.md, task O4).
 *
 * Behaviour (R1):
 *   R1.1  An allow-listed user gets a short reply + ONE button that opens the
 *         room. Allow-listing itself is NOT enforced here: the onMessage gate
 *         in src/bot.ts rejects non-allow-listed users before any command
 *         dispatches (same as every other command).
 *   R1.2  Private chat → a `web_app` inline button on the public base
 *         (`officeUrl?startapp=<conv>`); group/forum → a `url` button on the
 *         bot's named Mini App direct link (`t.me/<bot>/<app>?startapp=<conv>`
 *         — Telegram only allows web_app inline buttons in private chats).
 *         BOTH forms are built by ONE pure helper (officeLaunchButton).
 *   R1.3  Feature off / no public URL → the reason as text, NO button.
 *   R1.4  The chat MENU button is intentionally NOT registered here — that is
 *         a later task (O7 BotFather step), off by default.
 *
 * R9.4: at most one `office_open` audit line (user id, conv) per user per
 * minute. The per-user last-timestamp lives in a small in-module Map; the
 * audit call can never throw into the handler.
 *
 * R9.3: every user-facing string is Vietnamese + English via `tr()` — the
 * repo's i18n convention (see the other commands).
 *
 * Pure core (repo convention): officeReply() is the ENTIRE reply + button
 * construction — no Telegram, no hidden clock (`now` is part of the
 * signature), unit-testable without a bot. The thin handler only resolves the
 * real conv key, chat type and bot username, calls the pure fn, rate-limits
 * the audit line, and sends.
 *
 * Notes for O5/O7:
 *  - The launch links pass the RAW conv key as the `startapp` value. Telegram
 *    restricts start parameters to [A-Za-z0-9_-]{0,512} — a forum-topic conv
 *    key ("-100…:42") contains ":", which the platform may refuse. O7 should
 *    verify this on the real phone; the fix, if needed, is a base64url
 *    encoding applied in BOTH the link builders below and the web app's
 *    start-param reader.
 *  - The web_app button URL carries the conv as a plain query string; the
 *    official start_param docs cover bot/direct links, so the app should
 *    also read `startapp` from its own URL query as the fallback.
 *  - OFFICE_APP_SLUG must match the Mini App NAME created in BotFather
 *    (/newapp) during O7.
 */
import { audit } from "../audit.js";
import { tr, type Str } from "../i18n.js";
import type { Lang } from "../state.js";
import type { ConvKey } from "../conv.js";
import { parseConv } from "../conv.js";
import type { Bot } from "../bot.js";

/**
 * The app slug in the group/forum direct link (R1.2):
 * `t.me/<bot>/<app>?startapp=…`. Must equal the Mini App name given to
 * BotFather's /newapp (task O7). "office" mirrors the /office command.
 */
export const OFFICE_APP_SLUG = "office";

/** All user-facing /office strings (R9.3): Vietnamese first, English fallback. */
export const OFFICE_TEXTS: Record<"open" | "tailscale" | "off" | "noUrl" | "noBotUsername" | "button", Str> = {
  open: {
    vi: "🏢 <b>Văn phòng</b> — phòng điều khiển của Manager và các worker. Bấm nút bên dưới để mở.",
    en: "🏢 <b>Office</b> — the control room of the Manager and your workers. Tap the button below to open it.",
  },
  /** The 5.6/section-8 one-liner: the phone must be on the tailnet. */
  tailscale: {
    vi: "📱 Điện thoại của bạn phải đang kết nối <b>Tailscale</b> để mở được phòng.",
    en: "📱 Your phone must be connected to <b>Tailscale</b> to open the room.",
  },
  off: {
    vi: "🏢 Chức năng văn phòng đang tắt (OPENCODE_TG_OFFICE chưa bật) — bật trên máy chủ rồi dùng /office.",
    en: "🏢 The office feature is off (OPENCODE_TG_OFFICE is not set) — enable it on the server, then use /office.",
  },
  noUrl: {
    vi: "🏢 Văn phòng đã bật nhưng chưa có URL công khai (OPENCODE_TG_OFFICE_URL đang trống) — cấu hình URL rồi dùng /office.",
    en: "🏢 The office is on but has no public URL (OPENCODE_TG_OFFICE_URL is empty) — set it, then use /office.",
  },
  noBotUsername: {
    vi: "🏢 Chưa tạo được link trong nhóm (bot chưa biết username của mình) — thử lại sau ít giây.",
    en: "🏢 Can't build the group link yet (the bot doesn't know its username) — try again in a few seconds.",
  },
  button: {
    vi: "🏢 Mở văn phòng",
    en: "🏢 Open office",
  },
};

/**
 * An office inline button: a `web_app` button (private chats) or a `url`
 * button (groups/forums). Kept local because the shared Btn type predates
 * Mini Apps and knows no web_app field.
 */
export interface OfficeBtn {
  text: string;
  /** Private chats: opens the Mini App; the url carries `?startapp=<conv>`. */
  web_app?: { url: string };
  /** Groups/forums: the bot's named Mini App direct link; carries `?startapp=<conv>`. */
  url?: string;
}

export type OfficeKeyboard = { inline_keyboard: OfficeBtn[][] };

/**
 * Telegram only allows [A-Za-z0-9_-] in a Mini App start param, but forum-topic
 * conv keys contain ":" (src/conv.ts). Encode base64url (no padding); the web
 * app decodes it in src/office/web/encoding.cjs (OFFICE_ENCODING).
 */
export function encodeStartParam(conv: ConvKey): string {
  return Buffer.from(conv, "utf8").toString("base64url");
}

/** The launch query appended to every link (R1.2): the encoded conv as startParam. */
export function officeStartParamUrl(base: string, conv: ConvKey): string {
  return `${base}?startapp=${encodeStartParam(conv)}`;
}

/** The group/forum direct link (R1.2): `t.me/<bot>/<app>?startapp=<encoded conv>`. */
export function officeDirectLink(botUsername: string, conv: ConvKey): string {
  return `https://t.me/${botUsername}/${OFFICE_APP_SLUG}?startapp=${encodeStartParam(conv)}`;
}

/**
 * THE one pure helper behind both R1.2 link forms: a private chat gets a
 * web_app button on the public base; a group/forum gets a url button on the
 * bot's direct link. Returns null only when a group link cannot be built
 * (bot username unknown) — the caller then replies with the reason.
 */
export function officeLaunchButton(opts: {
  officeUrl: string;
  botUsername: string | undefined;
  conv: ConvKey;
  chatIsPrivate: boolean;
  label: string;
}): OfficeBtn | null {
  if (opts.chatIsPrivate) {
    return { text: opts.label, web_app: { url: officeStartParamUrl(opts.officeUrl, opts.conv) } };
  }
  if (!opts.botUsername) return null;
  return { text: opts.label, url: officeDirectLink(opts.botUsername, opts.conv) };
}

export interface OfficeReply {
  /** HTML text (the bot sends parse_mode HTML). */
  text: string;
  /** Present only when the room can be opened: exactly one row, one button. */
  inlineKeyboard?: OfficeKeyboard;
  /** Set when the reply is an inactive reason (R1.3) or a link fallback. */
  reason?: "off" | "no_url" | "no_bot_username";
}

/**
 * The pure core (R1.1–R1.3, R9.3): builds the whole /office reply — text +
 * the ONE button — from configuration alone. Deterministic: `now` is part of
 * the contract so tests can prove no hidden clock is read.
 */
export function officeReply(
  cfg: { office: boolean; officeUrl: string },
  botUsername: string | undefined,
  conv: ConvKey,
  chatIsPrivate: boolean,
  lang: Lang = "vi",
  // Deterministic contract: the reply never reads the hidden clock; `now` is
  // accepted so callers/tests drive every time dependency explicitly.
  _now: number = Date.now(),
): OfficeReply {
  // R1.3a: feature off → the reason, no button.
  if (!cfg.office) return { text: tr(lang, OFFICE_TEXTS.off.vi, OFFICE_TEXTS.off.en), reason: "off" };
  // R1.3b: no public URL set → a different reason, no button.
  if (!cfg.officeUrl) return { text: tr(lang, OFFICE_TEXTS.noUrl.vi, OFFICE_TEXTS.noUrl.en), reason: "no_url" };

  const label = tr(lang, OFFICE_TEXTS.button.vi, OFFICE_TEXTS.button.en);
  const button = officeLaunchButton({
    officeUrl: cfg.officeUrl,
    botUsername,
    conv,
    chatIsPrivate,
    label,
  });
  if (!button) {
    // Group/forum but the bot username is still unknown (getMe not done):
    // a broken link is worse than no link — say so, post nothing.
    return { text: tr(lang, OFFICE_TEXTS.noBotUsername.vi, OFFICE_TEXTS.noBotUsername.en), reason: "no_bot_username" };
  }
  const text =
    tr(lang, OFFICE_TEXTS.open.vi, OFFICE_TEXTS.open.en) +
    "\n" +
    tr(lang, OFFICE_TEXTS.tailscale.vi, OFFICE_TEXTS.tailscale.en);
  return { text, inlineKeyboard: { inline_keyboard: [[button]] } };
}

// ── R9.4: office_open audit, at most once per minute per user ────────────────
const OFFICE_OPEN_WINDOW_MS = 60_000;
/** userId → last office_open audit ts. In-memory only (lost on restart — fine: the window is 1 min). */
const lastOfficeOpen = new Map<string, number>();

/** Test hook: drop the rate-limit state (prevents cross-test bleed). */
export function _clearOfficeOpenForTest(): void {
  lastOfficeOpen.clear();
}

/**
 * R9.4: write the `office_open` audit line (user id, conv) at most once per
 * minute per user. Returns true when a line was written. NEVER throws —
 * auditing must not break the handler (audit() itself never throws either;
 * the try is belt-and-braces per R9.4).
 */
export function auditOfficeOpen(userId: number | string | undefined, conv: ConvKey, now: number = Date.now()): boolean {
  if (userId == null) return false;
  const key = String(userId);
  const last = lastOfficeOpen.get(key);
  if (last !== undefined && now - last < OFFICE_OPEN_WINDOW_MS) return false;
  lastOfficeOpen.set(key, now);
  if (lastOfficeOpen.size > 256) {
    // Opportunistic GC, mirroring cmd.ts' pending map: keep only live windows.
    for (const [k, ts] of lastOfficeOpen) if (now - ts >= OFFICE_OPEN_WINDOW_MS) lastOfficeOpen.delete(k);
  }
  try {
    audit({ action: "office_open", userId, chatId: conv });
  } catch {
    /* auditing must never throw into the handler */
  }
  return true;
}

/**
 * `/office` — the thin handler: resolve the real conv + chat type + bot
 * username, call the pure core, rate-limit the audit line, send. Non-allow-
 * listed users never reach here (the onMessage gate in bot.ts).
 */
export async function cmdOffice(bot: Bot, conv: ConvKey, uid?: number): Promise<void> {
  const lang: Lang = bot.userPrefs.getLang(uid ?? "");
  // Private chat ids are positive; groups/forums are negative — the same rule
  // topicDeepLink in src/shared.ts uses, so no chat object is needed.
  const chatIsPrivate = parseConv(conv).chatId > 0;
  const reply = officeReply(
    { office: bot.cfg.office, officeUrl: bot.cfg.officeUrl },
    await bot.tg.botUsername(),
    conv,
    chatIsPrivate,
    lang,
  );
  // R9.4: one office_open per user per minute — only when the room actually
  // opens (a button was offered). Never throws (see auditOfficeOpen).
  if (reply.inlineKeyboard) auditOfficeOpen(uid, conv);
  await bot.tg.sendMessage(conv, reply.text, reply.inlineKeyboard ? { reply_markup: reply.inlineKeyboard } : {});
}
