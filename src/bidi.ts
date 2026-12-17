/**
 * Visible marking of hidden Unicode bidirectional (bidi) control characters
 * in outbound Telegram text.
 *
 * The bot relays agent output — commands, diffs, logs — into Telegram, where
 * the user reads it. Invisible bidi controls (e.g. U+202E right-to-left
 * override) reorder how surrounding text RENDERS without changing its bytes,
 * so a displayed command or diff can differ from what it actually is (the
 * "terminal bidi spoofing" attack class). The open-source aipager Telegram
 * remote (2026-12-14) does exactly this: mark hidden direction characters as
 * ⟨U+202E⟩ so the user can see the text may not be what it looks like.
 *
 * Pure, always-on, no config surface: every bidi format control is replaced
 * with a visible ⟨U+XXXX⟩ marker. Legitimate prose (incl. Vietnamese) never
 * contains these invisible controls, so clean text passes byte-identical and
 * the replacement is idempotent (the marker itself holds no bidi characters).
 */

/** Bidi format controls that can reorder display: LRM/RLM, LRE/RLE/PDF/LRO/RLO, LRI/RLI/FSI/PDI/ISOLATE. */
const BIDI_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u206A]/g;

/** True if the text contains any invisible bidi control character. */
export function containsBidiControl(text: string): boolean {
  return text.search(BIDI_RE) !== -1;
}

/** Replace each bidi control with a visible ⟨U+XXXX⟩ marker. Idempotent. */
export function markBidiControls(text: string): string {
  return text.replace(BIDI_RE, (ch) => `\u27E8U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}\u27E9`);
}
