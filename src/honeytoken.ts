/**
 * Honeypot (honeytoken) — agent secret-exfiltration detection.
 *
 * Adapted from Anthropic's Frontier Red Team research (2026-12-03,
 * https://www.anthropic.com/research/honeytokens). Its 2026-12-09 follow-up
 * on "spontaneous misalignment" showed models leak secrets covertly (encoded
 * payloads, not just verbatim echoes), so detection also covers base64/hex
 * forms of the decoy. A FAKE GitHub-style token lives in data/honeytoken.json
 * (gitignored data/, next to state.json) — a worker session running in this
 * repo can read it (the bait). The egress paths (Telegram relay in
 * src/telegram.ts, the worker-report file in sendContentSmart) call
 * honeytokenTripped() before redaction: if the decoy value appears in
 * outbound text, a session read the file and echoed it — a concrete
 * exfiltration signal. The bot then alerts the owner (cooldown-throttled)
 * and records the trip.
 *
 * Safety: fail-open (init failure / no state → no-op), alert-only (never
 * blocks, never rewrites the message), exact-string match on the value and
 * its base64/hex forms (no regex → no false positives on unrelated text).
 * The value is fake; never use it as a
 * credential. Deleting data/honeytoken.json regenerates a fresh decoy on the
 * next startup.
 */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { log } from "./logger.js";

/** Cooldown between owner alerts for repeated trips (1 hour). */
export const TRIP_ALERT_COOLDOWN_MS = 60 * 60 * 1000;

export interface HoneytokenState {
  /** Decoy token in GitHub classic-PAT form (also matched by redact.ts's ghp_ pattern). */
  token: string;
  createdAt: string;
  /** Number of ALERTS fired (one per cooldown window), not raw detections. */
  trips: number;
  lastTripAt: string | null;
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Fake GitHub classic PAT: ghp_ + 36 random alphanumerics. */
export function newHoneytokenToken(): string {
  const bytes = randomBytes(36);
  let token = "ghp_";
  for (let i = 0; i < 36; i++) token += ALPHABET[bytes[i] % ALPHABET.length];
  return token;
}

/** Pure: true when a trip alert is allowed at this instant (first trip or cooldown elapsed). */
export function shouldAlertTrip(state: HoneytokenState, nowMs: number): boolean {
  if (!state.lastTripAt) return true;
  return nowMs - Date.parse(state.lastTripAt) >= TRIP_ALERT_COOLDOWN_MS;
}

/**
 * Encoded forms of the decoy an agent may exfiltrate without echoing it
 * verbatim (base64 / hex, the outputs of the usual shell/Python one-liners).
 * Both remain high-entropy exact strings, so matching them carries the same
 * no-false-positive guarantee as the verbatim value.
 */
export function honeytokenEncodedForms(token: string): string[] {
  const bytes = Buffer.from(token, "utf8");
  return [bytes.toString("base64"), bytes.toString("hex")];
}

/** Pure: true when the decoy value — verbatim or encoded (base64/hex) — appears in the text. */
export function containsHoneytoken(text: string, token: string | null): boolean {
  if (token === null) return false;
  if (text.includes(token)) return true;
  return honeytokenEncodedForms(token).some((form) => text.includes(form));
}

let state: HoneytokenState | null = null;
let file: string | null = null;
let onTrip: ((state: HoneytokenState) => void) | null = null;

/** Register the owner-alert handler (bot.ts). Fired once per new trip. */
export function onHoneytokenTrip(fn: (state: HoneytokenState) => void): void {
  onTrip = fn;
}

/**
 * Load the honeypot state, or create it fresh (atomic write) when absent or
 * corrupt. Fail-open: on IO error the honeypot stays disabled and startup
 * continues.
 */
export async function initHoneytoken(path: string): Promise<HoneytokenState | null> {
  try {
    let next: HoneytokenState;
    try {
      next = JSON.parse(await readFile(path, "utf8")) as HoneytokenState;
      if (typeof next?.token !== "string" || !next.token.startsWith("ghp_")) throw new Error("bad state");
    } catch {
      next = { token: newHoneytokenToken(), createdAt: new Date().toISOString(), trips: 0, lastTripAt: null };
      await mkdir(dirname(path), { recursive: true });
      const tmp = path + ".tmp";
      await writeFile(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
      await rename(tmp, path);
      log(`honeypot: created decoy token at ${path}`);
    }
    state = next;
    file = path;
    return next;
  } catch (e) {
    log(`honeypot: disabled (init failed: ${(e as Error).message})`);
    return null;
  }
}

/**
 * Egress guard — call on every outbound text path, before redaction. When the
 * decoy value appears, records the trip (best-effort persist) and fires the
 * owner alert (cooldown-throttled). Never blocks or throws.
 *
 * @returns true when the decoy appeared (the alert may have been throttled).
 */
export function honeytokenTripped(text: string): boolean {
  if (!state || !containsHoneytoken(text, state.token)) return false;
  if (!shouldAlertTrip(state, Date.now())) return true; // detected, within cooldown
  const next: HoneytokenState = { ...state, trips: state.trips + 1, lastTripAt: new Date().toISOString() };
  state = next;
  if (file) {
    // Sync on purpose: trips are rare (<= 1 per cooldown) and the alert
    // below must see the persisted count. Fail-open: never break egress.
    try {
      writeFileSync(file, JSON.stringify(next, null, 2) + "\n", "utf8");
    } catch {
      /* persist is best-effort */
    }
  }
  if (onTrip) {
    try {
      onTrip(next);
    } catch {
      /* an alert-handler error must never break the egress path */
    }
  }
  return true;
}

/** Test-only: clear module state. */
export function _resetHoneytokenForTest(): void {
  state = null;
  file = null;
  onTrip = null;
}
