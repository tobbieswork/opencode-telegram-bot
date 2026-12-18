/**
 * Qwen3-ASR voice transcription client (voice-asr-spec.md §6.1).
 *
 * Gate: OPENCODE_TG_ASR unset/empty → parseAsrConfig() returns null (OFF) and
 * the voice path stays byte-identical to today's "text only" ack. When on, the
 * bot downloads the OGG, POSTs the raw bytes to the loopback sidecar, and feeds
 * the transcript through the normal text pipeline (the transcript is user
 * speech — same trust level as typed text; egress guards already cover it).
 */

export interface AsrConfig {
  /** Sidecar base URL, e.g. http://127.0.0.1:43101 (trailing slashes stripped). */
  url: string;
  /** X-ASR-Token; may be "" when the sidecar runs in dev mode (no token). */
  token: string;
  /** Voice duration cap, seconds — default 120 (D7: 300s was infeasible at RTF 0.66). */
  maxS: number;
  /** Voice byte cap — default 5MB (matches the sidecar's 413 threshold). */
  maxB: number;
}

export type AsrFailure = "down" | "busy" | "timeout" | "undecodable" | "toobig";

/** Carries the classified failure so the caller can map it to a user line. */
export class AsrError extends Error {
  constructor(public readonly failure: AsrFailure) {
    super(`asr: ${failure}`);
  }
}

function intSetting(env: NodeJS.ProcessEnv, key: string, def: number): number {
  const n = parseInt((env[key] ?? "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : def;
}

/** OFF (null) unless OPENCODE_TG_ASR is a non-empty http(s) URL. */
export function parseAsrConfig(env: NodeJS.ProcessEnv): AsrConfig | null {
  const raw = (env.OPENCODE_TG_ASR ?? "").trim();
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  // Loopback-only is a trust boundary, not a convenience: the sidecar binds
  // 127.0.0.1 and REFUSES other hosts; the caller must not be able to point
  // raw voice bytes at anything else via a misconfigured env (review of
  // PR #436, warning 2).
  if (!["127.0.0.1", "::1", "localhost"].includes(u.hostname)) return null;
  return {
    url: raw.replace(/\/+$/, ""),
    token: (env.OPENCODE_TG_ASR_TOKEN ?? "").trim(),
    maxS: intSetting(env, "OPENCODE_TG_ASR_MAX_S", 120),
    maxB: intSetting(env, "OPENCODE_TG_ASR_MAX_B", 5 * 1024 * 1024),
  };
}

/** Trim + cap 8000 chars + the 🎤 prefix the agent sees (empty → ""). */
export function transcriptPrompt(text: string): string {
  const t = text.trim().slice(0, 8000);
  return t ? `🎤 ${t}` : "";
}

/**
 * Pure transport-outcome → user-facing failure mapping (the testable heart of
 * fetchTranscript). 401 = token mismatch = a config bug, reported as "down".
 * 503 covers BOTH "loading" and "busy" — the sidecar cannot distinguish usefully.
 */
export function classifyAsrFailure(kind: string): AsrFailure {
  if (kind === "timeout") return "timeout";
  if (kind === "http413") return "toobig";
  if (kind === "http503") return "busy";
  if (kind === "http422") return "undecodable";
  return "down"; // connect error, http401, any other status
}

export async function fetchTranscript(
  cfg: Pick<AsrConfig, "url" | "token">,
  bytes: Uint8Array,
  opts: { timeoutMs?: number } = {},
): Promise<{ language: string; text: string; elapsedMs: number }> {
  // D7 (P0 spike 2026-12-15): a 120s voice needs ~80s of inference at RTF 0.66
  // → 150s default leaves margin for decode + model variance on this CPU.
  const timeoutMs = opts.timeoutMs ?? 150_000;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(cfg.url + "/transcribe", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        ...(cfg.token ? { "X-ASR-Token": cfg.token } : {}),
      },
      body: bytes,
      signal: ac.signal,
    });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      throw new AsrError(classifyAsrFailure(`http${res.status}`));
    }
    const j = (await res.json()) as { language?: string; text?: string; elapsed_ms?: number };
    return { language: j.language ?? "", text: j.text ?? "", elapsedMs: j.elapsed_ms ?? 0 };
  } catch (e) {
    if (e instanceof AsrError) throw e;
    if (e instanceof Error && e.name === "AbortError") throw new AsrError("timeout");
    throw new AsrError(classifyAsrFailure("connect"));
  } finally {
    clearTimeout(timer);
  }
}
