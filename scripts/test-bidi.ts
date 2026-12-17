/**
 * Pure-function checks for the outbound bidi-control guard — invisible
 * bidirectional characters are marked visible on every Telegram egress path
 * (see src/bidi.ts, wired into src/telegram.ts guardOutbound + src/bot.ts
 * report file / office echo). No service or network needed.
 *
 * Run:  npx tsx scripts/test-bidi.ts
 */
import { containsBidiControl, markBidiControls } from "../src/bidi.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

// ── every invisible bidi format control is marked with its visible code point ─
{
  const cases: Array<[string, string]> = [
    ["\u200E", "⟨U+200E⟩"], // LRM
    ["\u200F", "⟨U+200F⟩"], // RLM
    ["\u202A", "⟨U+202A⟩"], // LRE
    ["\u202B", "⟨U+202B⟩"], // RLE
    ["\u202C", "⟨U+202C⟩"], // PDF
    ["\u202D", "⟨U+202D⟩"], // LRO
    ["\u202E", "⟨U+202E⟩"], // RLO
    ["\u2066", "⟨U+2066⟩"], // LRI
    ["\u2067", "⟨U+2067⟩"], // RLI
    ["\u2068", "⟨U+2068⟩"], // FSI
    ["\u2069", "⟨U+2069⟩"], // PDI
    ["\u206A", "⟨U+206A⟩"], // ISOLATE
  ];
  for (const [ch, marker] of cases) {
    check(`marks ${marker}`, markBidiControls(`x${ch}y`) === `x${marker}y`, markBidiControls(`x${ch}y`));
    check(`detects ${marker}`, containsBidiControl(`a${ch}b`));
  }
}

// ── the spoofing case: a command with a hidden right-to-left override ──────
{
  const r = markBidiControls("git pull \u202Emain");
  check("spoofed command marked", r === "git pull ⟨U+202E⟩main", r);
  check("no invisible char survives", !containsBidiControl(r));
}

// ── multiple controls in one message are ALL marked ─────────────────────────
{
  const r = markBidiControls("a\u202Eb\u202Cc\u2066d");
  check("multi: all marked", r === "a⟨U+202E⟩b⟨U+202C⟩c⟨U+2066⟩d", r);
}

// ── clean text (incl. Vietnamese, URLs, HTML, code) is byte-identical ───────
{
  const clean = "Xong! Xem https://github.com/tobbieswork/opencode-telegram-bot/blob/main/README.md\n<b>đầy</b> context? chạy <code>/clear</code>\nđường dẫn: https://example.com/a-b_c";
  check("clean text identity", markBidiControls(clean) === clean, markBidiControls(clean));
  check("clean not detected", !containsBidiControl(clean));
}

// ── idempotent: marking already-marked text changes nothing ─────────────────
{
  const once = markBidiControls("x\u202Ey\u2069z");
  check("idempotent", markBidiControls(once) === once, `${once}\n---\n${markBidiControls(once)}`);
}

// ── containsBidiControl is stateless across calls (no /g lastIndex trap) ────
{
  const t = "a\u202Eb";
  check("contains: first call", containsBidiControl(t));
  check("contains: clean", !containsBidiControl("abc"));
  check("contains: again after clean", containsBidiControl(t));
}

console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
