/**
 * Unit tests for src/commands/office.ts — the /office command (spec
 * docs/sdd/office-view.md, task O4: R1.1–R1.3, R9.3, R9.4).
 *
 * The reply core is pure, so no Telegram is needed here: the audit rate
 * limit is exercised through the real shared audit() pointed at a temp file.
 *
 * Run:  npx tsx scripts/test-office-command.ts
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const requireCjs = createRequire(import.meta.url);
const { encode: b64enc, decode: b64dec } = requireCjs("../src/office/web/encoding.cjs"); // the exact file the web app loads
import { configureAudit } from "../src/audit.js";
import {
  OFFICE_TEXTS,
  OFFICE_APP_SLUG,
  encodeStartParam,
  auditOfficeOpen,
  officeDirectLink,
  officeLaunchButton,
  officeReply,
  officeStartParamUrl,
  _clearOfficeOpenForTest,
} from "../src/commands/office.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

const dir = mkdtempSync(join(tmpdir(), "office-cmd-test-"));
const T0 = 1_765_000_000_000; // fixed "now" — every time is driven explicitly
const CFG_ON = { office: true, officeUrl: "https://office.example.net/office" };
const CFG_OFF = { office: false, officeUrl: "https://office.example.net/office" };
const CFG_NO_URL = { office: true, officeUrl: "" };
const BOT = "phat_office_bot";
const PRIVATE_CONV = "123456789";
const GROUP_TOPIC_CONV = "-1001234567890:42";

try {
  // ── (1) feature on + URL set + private chat → web_app button ─────────────
  {
    const r = officeReply(CFG_ON, BOT, PRIVATE_CONV, true, "vi", T0);
    const rows = r.inlineKeyboard?.inline_keyboard;
    check("private: exactly one button row", rows?.length === 1, JSON.stringify(r.inlineKeyboard));
    const btn = rows?.[0][0];
    check("private: row has exactly one button", rows?.[0].length === 1);
    check("private: web_app button (no plain url)", !!btn?.web_app && !btn?.url, JSON.stringify(btn));
    check(
      "private: url carries the ENCODED conv as startapp",
      btn?.web_app?.url === `https://office.example.net/office?startapp=${encodeStartParam(PRIVATE_CONV)}`,
      btn?.web_app?.url,
    );
  }

  // ── (2) group → url button on the t.me direct link ───────────────────────
  {
    const r = officeReply(CFG_ON, BOT, GROUP_TOPIC_CONV, false, "vi", T0);
    const btn = r.inlineKeyboard?.inline_keyboard[0][0];
    check("group: url button (no web_app)", !!btn?.url && !btn?.web_app, JSON.stringify(btn));
    check(
      "group: direct link carries the ENCODED conv",
      btn?.url === `https://t.me/${BOT}/${OFFICE_APP_SLUG}?startapp=${encodeStartParam(GROUP_TOPIC_CONV)}`,
      btn?.url,
    );
  }

  // ── (3) feature off → reason text, no keyboard ───────────────────────────
  {
    const r = officeReply(CFG_OFF, BOT, PRIVATE_CONV, true, "vi", T0);
    check("off: no keyboard", r.inlineKeyboard === undefined, JSON.stringify(r.inlineKeyboard));
    check("off: reason is 'off'", r.reason === "off", String(r.reason));
    check("off: text names the flag", r.text.includes("OPENCODE_TG_OFFICE"));
  }

  // ── (4) feature on but empty URL → DIFFERENT reason, no keyboard ─────────
  {
    const r = officeReply(CFG_NO_URL, BOT, PRIVATE_CONV, true, "vi", T0);
    check("no url: no keyboard", r.inlineKeyboard === undefined);
    check("no url: reason is 'no_url'", r.reason === "no_url", String(r.reason));
    const off = officeReply(CFG_OFF, BOT, PRIVATE_CONV, true, "vi", T0);
    check("no url: text differs from the off text", r.text !== off.text, r.text);
    check("no url: text names the URL flag", r.text.includes("OPENCODE_TG_OFFICE_URL"));
  }

  // ── group + unknown bot username → reason, no (broken) link ──────────────
  {
    const r = officeReply(CFG_ON, undefined, GROUP_TOPIC_CONV, false, "vi", T0);
    check("group + no username: no keyboard", r.inlineKeyboard === undefined);
    check("group + no username: reason 'no_bot_username'", r.reason === "no_bot_username", String(r.reason));
  }

  // ── (5) the pure fn is deterministic — no hidden clock ───────────────────
  {
    const a = officeReply(CFG_ON, BOT, PRIVATE_CONV, true, "vi", T0);
    const realNow = Date.now;
    (Date as { now: () => number }).now = () => T0 + 999_999; // sabotage the hidden clock
    let b: typeof a;
    try {
      b = officeReply(CFG_ON, BOT, PRIVATE_CONV, true, "vi", T0);
    } finally {
      (Date as { now: () => number }).now = realNow;
    }
    check("deterministic: identical output despite a different hidden clock", JSON.stringify(a) === JSON.stringify(b));
    check("deterministic: group variant stable too", JSON.stringify(officeReply(CFG_ON, BOT, GROUP_TOPIC_CONV, false, "vi", T0)) === JSON.stringify(officeReply(CFG_ON, BOT, GROUP_TOPIC_CONV, false, "vi", T0)));
  }

  // ── one pure helper builds BOTH link forms ───────────────────────────────
  {
    check("start-param url form (encoded)", officeStartParamUrl("https://x.y/z", "42") === `https://x.y/z?startapp=${encodeStartParam("42")}`);
    check("direct link form (encoded)", officeDirectLink("somebot", "-1:2") === `https://t.me/somebot/${OFFICE_APP_SLUG}?startapp=${encodeStartParam("-1:2")}`);
    const b1 = officeLaunchButton({ officeUrl: "https://x.y/z", botUsername: "somebot", conv: "42", chatIsPrivate: true, label: "B" });
    const b2 = officeLaunchButton({ officeUrl: "https://x.y/z", botUsername: "somebot", conv: "42", chatIsPrivate: false, label: "B" });
    const b3 = officeLaunchButton({ officeUrl: "https://x.y/z", botUsername: undefined, conv: "42", chatIsPrivate: false, label: "B" });
    check("helper: private → web_app", b1?.web_app?.url === `https://x.y/z?startapp=${encodeStartParam("42")}` && !b1?.url);
    check("helper: group → url", b2?.url === `https://t.me/somebot/${OFFICE_APP_SLUG}?startapp=${encodeStartParam("42")}` && !b2?.web_app);
    check("helper: group + unknown username → null", b3 === null);
  }

  // ── start-param encoding: platform charset [A-Za-z0-9_-], round-trips the app decoder ──
  {
    const convs = ["8635324226", "-1004495820706", "-1004495820706:42", "123:45"];
    for (const c of convs) {
      const e = encodeStartParam(c);
      check(`charset: ${c} → [A-Za-z0-9_-] only`, /^[A-Za-z0-9_-]+$/.test(e), e);
      check(`node encoder ≡ shipped browser encoder (${c})`, e === b64enc(c), e);
      check(`shipped browser decoder round-trips (${c})`, b64dec(e) === c, b64dec(e));
    }
    check("browser decoder rejects the RAW forum key (fallback regex must catch it)", b64dec("-1004495820706:42") === "");
    check("raw conv-key fallback regex accepts forum topic keys", /^-?\d+(:\d+)?$/.test("-1004495820706:42") && /^-?\d+(:\d+)?$/.test("123456789"));
  }

  // ── (6) R9.4 audit rate limit: one line per minute per user ──────────────
  {
    _clearOfficeOpenForTest();
    const p = join(dir, "office-audit.log");
    configureAudit({ path: p });
    const uid = 111222333;
    const c1 = auditOfficeOpen(uid, PRIVATE_CONV, T0); // first open
    const c2 = auditOfficeOpen(uid, PRIVATE_CONV, T0 + 30_000); // within a minute
    const c3 = auditOfficeOpen(uid, PRIVATE_CONV, T0 + 61_000); // after 61 s
    const c4 = auditOfficeOpen(uid + 1, GROUP_TOPIC_CONV, T0 + 30_000); // another user
    const c5 = auditOfficeOpen(undefined, PRIVATE_CONV, T0 + 70_000); // no user
    check("audit: first open writes a line", c1 === true);
    check("audit: second within 60 s is suppressed", c2 === false);
    check("audit: after 61 s writes again", c3 === true);
    check("audit: a different user is not rate-limited", c4 === true);
    check("audit: unknown user writes nothing", c5 === false);
    const rows = readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    const opens = rows.filter((r) => r.action === "office_open");
    check("audit: exactly 3 office_open lines on disk", opens.length === 3, JSON.stringify(rows));
    check(
      "audit: line carries user id + conv",
      opens.length === 3 && opens.every((o) => o.chatId === PRIVATE_CONV || o.chatId === GROUP_TOPIC_CONV) &&
        opens[0].userId === uid && opens[0].chatId === PRIVATE_CONV &&
        opens[1].userId === uid && opens[1].chatId === PRIVATE_CONV &&
        opens[2].userId === uid + 1 && opens[2].chatId === GROUP_TOPIC_CONV,
      JSON.stringify(opens),
    );
  }

  // ── (7) the Tailscale one-liner is in the default-language reply ─────────
  {
    const r = officeReply(CFG_ON, BOT, PRIVATE_CONV, true, "vi", T0);
    check("vi (default) text contains the Tailscale one-liner", r.text.includes(OFFICE_TEXTS.tailscale.vi), r.text);
    check("vi text is two lines (intro + tailscale)", r.text.split("\n").length === 2, r.text);
  }

  // ── (8) vi/en variants follow the repo's tr() convention ─────────────────
  {
    const vi = officeReply(CFG_ON, BOT, PRIVATE_CONV, true, "vi", T0);
    const en = officeReply(CFG_ON, BOT, PRIVATE_CONV, true, "en", T0);
    check("open text localized per lang", vi.text.includes(OFFICE_TEXTS.open.vi) && en.text.includes(OFFICE_TEXTS.open.en));
    check("button label localized per lang", vi.inlineKeyboard?.inline_keyboard[0][0].text === OFFICE_TEXTS.button.vi && en.inlineKeyboard?.inline_keyboard[0][0].text === OFFICE_TEXTS.button.en);
    check("tailscale line localized per lang", vi.text.includes(OFFICE_TEXTS.tailscale.vi) && en.text.includes(OFFICE_TEXTS.tailscale.en));
    check("vi and en differ", vi.text !== en.text);
    const offVi = officeReply(CFG_OFF, BOT, PRIVATE_CONV, true, "vi", T0);
    const offEn = officeReply(CFG_OFF, BOT, PRIVATE_CONV, true, "en", T0);
    check("reason text localized per lang", offVi.text !== offEn.text && offVi.text.includes(OFFICE_TEXTS.off.vi) && offEn.text.includes(OFFICE_TEXTS.off.en));
    check("unknown lang falls back to vi (tr convention)", officeReply(CFG_ON, BOT, PRIVATE_CONV, true, "de" as never, T0).text === vi.text);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nALL PASSED — office command checks");
