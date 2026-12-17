import { exec as execCb } from "node:child_process";
import { createWriteStream, readFileSync, unlinkSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import dns from "node:dns";
import { Agent } from "undici";
import { log, warn, error } from "./logger.js";
import { ConvKey, parseConv } from "./conv.js";
import { redactSecrets } from "./redact.js";
import { markBidiControls } from "./bidi.js";
import { honeytokenTripped } from "./honeytoken.js";
import {
  DnsHealConfig,
  HealState,
  DNS_HEAL_CMD,
  DNS_PROBE_CMD,
  freshHealState,
  recordNetworkFailure,
  recordSuccess,
  shouldHeal,
  startHeal,
  finishHeal,
  probeShowsStaleDns,
  parseResolvConf,
  bypassesResolved,
  isDnsLookupError,
  shouldEnableFallback,
  shouldDisableFallback,
  recoverySummary,
} from "./dns-heal.js";

/** Egress guard: honeypot trip check (alert-only), deterministic redaction,
 * then visible marking of hidden bidi controls (src/bidi.ts). */
function guardOutbound(text: string): string {
  honeytokenTripped(text);
  return markBidiControls(redactSecrets(text));
}

export type Message = {
  message_id?: number;
  text?: string;
  chat: { id: number; type?: string; is_forum?: boolean };
  from?: { id: number; first_name?: string; username?: string };
  /** Forum topic the message belongs to (only meaningful when is_topic_message). */
  message_thread_id?: number;
  is_topic_message?: boolean;
  forum_topic_created?: { name: string };
  /** The message this one replies to (same chat); used to detect replies to cards. */
  reply_to_message?: {
    message_id?: number;
    message_thread_id?: number;
    /** Quoted message body (text messages) — surfaced to the Manager as context. */
    text?: string;
    /** Quoted message body (media messages). */
    caption?: string;
    from?: { first_name?: string };
  };
  /** Caption on media (photo/sticker/video/voice/document); counts as text. */
  caption?: string;
  sticker?: { file_id?: string; type?: string; emoji?: string };
  photo?: Record<string, unknown>[];
  video?: Record<string, unknown>;
  voice?: Record<string, unknown>;
  audio?: Record<string, unknown>;
  document?: Record<string, unknown>;
  animation?: Record<string, unknown>;
  video_note?: Record<string, unknown>;
};

export type CallbackQuery = {
  id: string;
  data?: string;
  from?: { id: number; first_name?: string; username?: string };
  message?: { chat: { id: number }; message_id: number; message_thread_id?: number; is_topic_message?: boolean };
};

/** A single reaction on a message (the emoji-relevant subset of the Bot API). */
export type MessageReaction = { type: string; emoji?: string };

/**
 * A user changed their reaction on a message (the `message_reaction` update).
 * It carries chat.id + message_id ONLY — no topic info — so resolving WHICH
 * conversation the message belongs to requires the bot-maintained message
 * index (see state.ts msgIndex). Requires the bot to be admin and
 * "message_reaction" in allowed_updates. The bot's OWN setReactions produce
 * no such update (no echo loop).
 */
export type MessageReactionUpdated = {
  chat: { id: number };
  message_id: number;
  user?: { id: number; first_name?: string; username?: string };
  date: number;
  old_reaction: MessageReaction[];
  new_reaction: MessageReaction[];
};

/**
 * Emitted when the user taps the native stop button on a live streaming draft
 * (Bot API 10.1+ `sendMessageDraft` with `can_stop`). `message_thread_id` is
 * present only when the draft was sent into a forum topic.
 */
export type MessageGenerationStopped = {
  chat: { id: number };
  message_thread_id?: number;
  draft_id: number;
};

export type Update = {
  update_id: number;
  message?: Message;
  edited_message?: Message;
  callback_query?: CallbackQuery;
  stopped_message_generation?: MessageGenerationStopped;
  message_reaction?: MessageReactionUpdated;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Run a shell command and capture its exit code + combined output. Never throws:
 * a missing command or timeout resolves to a non-zero code.
 */
function execCapture(cmd: string, timeoutMs = 10_000): Promise<{ code: number; out: string }> {
  return new Promise((res) => {
    execCb(cmd, { timeout: timeoutMs, maxBuffer: 1_048_576 }, (err, stdout, stderr) => {
      const code = !err ? 0 : typeof (err as any).code === "number" ? (err as any).code : -1;
      res({ code, out: `${stdout ?? ""}${stderr ?? ""}`.trim() });
    });
  });
}

/**
 * Options for {@link Telegram.poll}. All optional — existing call sites keep working.
 */
export interface PollOptions {
  /**
   * Called once per DNS-heal incident, after the heal command finishes, so the
   * caller can inform the user. Best-effort: a rejection is logged, never thrown.
   */
  onDnsHeal?: (info: { failures: number; healNumber: number }) => void | Promise<void>;
  /**
   * Called AT MOST ONCE per DNS incident, when polling succeeds again after a
   * long (>= DNS_RECOVERY_NOTICE_MS) failure streak, so the caller can tell the
   * user it recovered and how. Best-effort: a rejection is logged, never thrown.
   */
  onDnsRecovered?: (rec: { downMs: number; failures: number; cause: string; recovery: string }) => void | Promise<void>;
}

/**
 * Where to send: a conversation key (`chat` or `chat:topic`) or a bare chat id.
 * Expands to `chat_id` plus `message_thread_id` when it names a topic.
 */
function dest(to: ConvKey | number): { chat_id: number; message_thread_id?: number } {
  const { chatId, threadId } = parseConv(to);
  return threadId ? { chat_id: chatId, message_thread_id: threadId } : { chat_id: chatId };
}

/** Topic icon colors Telegram accepts for createForumTopic. */
export const TOPIC_COLORS = [0x6fb9f0, 0xffd67e, 0xcb86db, 0x8eee98, 0xff93b2, 0xfb6f5f];

/**
 * Methods that address a forum topic directly and therefore surface a deleted
 * topic as "message thread not found". We only TRUST this error from these
 * (approach (a) of the review: a whitelist). Any other method returning the
 * same description (a rare, unrelated reason) must NOT trigger a purge —
 * purging destroys the session and worktree and cannot be undone, so a
 * false positive costs the user a whole session. Missing a real deletion is
 * the safe direction: the orphan is still cleaned by /prune.
 */
const THREAD_TARGETING_METHODS = new Set([
  "sendMessage",
  "sendRichMessage",
  "sendMessageDraft",
  "sendChatAction",
  "editMessageText",
  "deleteMessage",
  "createForumTopic",
  "openForumTopic",
  "closeForumTopic",
  "deleteForumTopic",
  "answerCallbackQuery",
]);

/**
 * Minimal Telegram Bot API client using long polling over global fetch.
 * No framework dependency — the whole transport is visible in this file.
 */
/**
 * Telegram's sendMessage hard-limits text at 4096 chars, and each message is
 * parsed as HTML independently — a chunk with an unbalanced <b>/<code>/<pre>
 * is a 400 Bad Request. This splits long text into chunks of `limit` chars
 * (default 4000 — headroom under 4096), choosing the cut as:
 *   1. a newline at tag depth 0 (preferred — line/paragraph boundary);
 *   2. any position at tag depth 0;
 *   3. a forced cut (the whole window sits inside one open tag, e.g. a giant
 *      <pre>): close every open tag at the chunk's end and re-open them with
 *      their original attributes at the next chunk's start, so every chunk
 *      stays well-formed HTML.
 * Escaped user text never contains a raw "<" (esc()), so only the bot's own
 * tags are ever seen here.
 */
const TG_TAG_RE = /<\/?([a-zA-Z][a-zA-Z0-9]*)((?:\s+[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)\s*(\/?)>/g;

export function splitTelegramChunks(text: string, limit: number = 4000): string[] {
  if (text.length <= limit) return [text];
  const out: string[] = [];
  let rest = text;
  for (;;) {
    if (rest.length <= limit) {
      out.push(rest);
      break;
    }
    // Scan rest[0, limit) tracking tag depth; remember the best depth-0 cut.
    let newlineCut = -1; // cut index just AFTER a depth-0 newline
    let anyCut = -1; // any depth-0 cut position
    const stack: { name: string; tag: string }[] = [];
    let regionStart = 0; // start of the current depth-0 region
    let inDepth0 = true;
    let lastTagEnd = 0;
    TG_TAG_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TG_TAG_RE.exec(rest)) !== null && m.index < limit) {
      if (inDepth0 && m.index > regionStart) {
        const nl = rest.lastIndexOf("\n", m.index - 1);
        if (nl >= regionStart) newlineCut = Math.max(newlineCut, nl + 1);
        anyCut = Math.max(anyCut, m.index);
      }
      const name = m[1].toLowerCase();
      if (m[0].startsWith("</")) {
        for (let i = stack.length - 1; i >= 0; i--) {
          if (stack[i].name === name) {
            stack.length = i;
            break;
          }
        }
      } else if (m[3] !== "/") {
        stack.push({ name, tag: m[0] });
      }
      inDepth0 = stack.length === 0;
      if (inDepth0) regionStart = m.index + m[0].length;
      lastTagEnd = m.index + m[0].length;
      if (lastTagEnd >= limit && !inDepth0) break; // cut window ends inside a tag run
    }
    if (inDepth0) {
      const regionEnd = Math.min(rest.length, limit);
      const nl = rest.lastIndexOf("\n", regionEnd - 1);
      if (nl >= regionStart) newlineCut = Math.max(newlineCut, nl + 1);
      anyCut = Math.max(anyCut, regionEnd);
    }
    // Cut selection: prefer a depth-0 position near `limit`; take a depth-0
    // NEWLINE when it sits within 300 chars of the largest depth-0 position
    // (a nearby line boundary beats a mid-word cut, a far one doesn't). A
    // depth-0 cut that would produce a stub chunk (< limit/2 — the rest of
    // the window is one giant open tag) is skipped in favour of the forced
    // repair cut, which balances the chunks better.
    let cut = -1;
    if (anyCut >= limit / 2) {
      cut = newlineCut > 0 && anyCut - newlineCut < 300 ? newlineCut : anyCut;
    } else if (newlineCut >= limit / 2) {
      cut = newlineCut;
    }
    if (cut > 0) {
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
      continue;
    }
    // Forced: no usable depth-0 cut — the window sits inside open tag(s). If
    // a tag token itself spans `limit`, extend the cut to its end (tag tokens
    // are short; the 4000→4096 headroom absorbs them).
    const fcut = Math.max(limit, lastTagEnd);
    out.push(rest.slice(0, fcut) + stack.map((t) => `</${t.name}>`).join(""));
    rest = stack.map((t) => t.tag).join("") + rest.slice(fcut);
  }
  return out;
}

export class Telegram {
  /**
   * Delays between transport-level retries in api() (ms). Total attempts
   * = retryDelaysMs.length + 1 (first attempt + one retry per delay).
   * Overridable by tests (set a short array to keep the suite fast).
   */
  static retryDelaysMs = [1000, 2000, 3000];

  private offset = 0;
  private stopped = false;
  private abort = new AbortController();
  private healState: HealState | null = null;
  private onDnsHeal?: PollOptions["onDnsHeal"];
  private onDnsRecovered?: PollOptions["onDnsRecovered"];
  /** True when the most recent heal actually restarted systemd-resolved. */
  private lastHealRestarted = false;
  /** Epoch ms of the last successful getUpdates round-trip (0 = none yet). Read by /health. */
  private lastPollOkAt = 0;
  /**
   * What the most recent heal check concluded, for the post-incident notice:
   * "bypass" (resolv.conf points past systemd-resolved), "stale" (a stale VPN
   * DNS server was restarted), or null (no heal check yet / inconclusive).
   */
  private lastHealCause: "bypass" | "stale" | null = null;
  /** Lazy singleton undici Agent that resolves via the configured public DNS (F2). */
  private fallbackAgent: Agent | null = null;
  /** True once the fallback resolver was active during the current failure streak (for the notice). */
  private fallbackUsedInStreak = false;

  /** Snapshot of the DNS-heal counters + last good poll, for /health (read-only). */
  dnsHealStatus(): { consecutiveFailures: number; healCount: number; fallbackActive: boolean; lastPollOkAt?: number } {
    return {
      consecutiveFailures: this.healState?.consecutiveFailures ?? 0,
      healCount: this.healState?.healCount ?? 0,
      fallbackActive: this.healState?.fallbackActive ?? false,
      lastPollOkAt: this.lastPollOkAt || undefined,
    };
  }

  /**
   * Lazily build (once) the undici Agent behind the F2 fallback resolver: it
   * connects to Telegram through a custom `lookup` that queries the configured
   * public DNS servers directly (dns.Resolver), bypassing a broken system
   * resolver. Null when no fallback servers are configured (fallback disabled).
   */
  private getFallbackAgent(): Agent | null {
    const servers = this.healCfg?.fallbackServers ?? [];
    if (servers.length === 0) return null;
    if (!this.fallbackAgent) {
      // A dedicated resolver pointed at the public servers (the OS resolver is
      // precisely what is broken). The 5s timeout bounds each query.
      const resolver = new dns.Resolver({ timeout: 5000 });
      resolver.setServers(servers);
      const resolve4 = (h: string): Promise<string[]> =>
        new Promise<string[]>((res, rej) => resolver.resolve4(h, (err, addrs) => (err ? rej(err) : res(addrs))));
      const resolve6 = (h: string): Promise<string[]> =>
        new Promise<string[]>((res, rej) => resolver.resolve6(h, (err, addrs) => (err ? rej(err) : res(addrs))));
      const notFound = (hostname: string) => {
        const e: any = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
        e.code = "ENOTFOUND";
        return e;
      };
      this.fallbackAgent = new Agent({
        connect: {
          // Resolve via the public servers instead of the (broken) OS resolver.
          // `family`/`all` are honored the way net.lookup documents them; on any
          // failure we hand the error back so undici reports it normally.
          lookup: ((hostname: string, opts: any, cb: any) => {
            if (opts?.all === true) {
              Promise.allSettled([resolve4(hostname), resolve6(hostname)]).then(([a, b]) => {
                const addrs: { address: string; family: number }[] = [];
                if (a.status === "fulfilled") for (const ip of a.value) addrs.push({ address: ip, family: 4 });
                if (b.status === "fulfilled") for (const ip of b.value) addrs.push({ address: ip, family: 6 });
                if (addrs.length === 0) return cb(notFound(hostname));
                cb(null, addrs);
              });
              return;
            }
            const want6 = opts?.family === 6;
            const q = want6 ? resolve6(hostname) : resolve4(hostname);
            q.then(
              (addrs) => (addrs.length ? cb(null, addrs[0], want6 ? 6 : 4) : cb(notFound(hostname))),
              (err) => cb(err),
            );
          }) as any,
        },
      });
    }
    return this.fallbackAgent;
  }

  /**
   * The undici dispatcher to pass to fetch while the F2 fallback resolver is
   * active; undefined otherwise, so the default path carries zero overhead.
   */
  private dnsDispatcher(): Agent | undefined {
    return this.healState?.fallbackActive ? (this.getFallbackAgent() ?? undefined) : undefined;
  }

  /** Vietnamese cause label for the recovery notice, from the last heal check. */
  private recoveryCause(): string {
    if (this.lastHealCause === "bypass") return "resolv.conf không trỏ về systemd-resolved";
    if (this.lastHealCause === "stale") return "DNS VPN cũ còn sót trong systemd-resolved";
    return "không xác định";
  }

  /** Vietnamese recovery label for the notice: what actually got us back. */
  private recoveryLabel(): string {
    if (this.fallbackUsedInStreak)
      return `fallback resolver (${this.healCfg?.fallbackServers.join(", ") ?? ""})`;
    if (this.lastHealRestarted) return "đã restart systemd-resolved";
    return "tự hồi phục";
  }

  /**
   * A forum topic the user deleted in the Telegram UI. Telegram has NO event
   * for this (Bot API 10.3 has no `forum_topic_deleted` update and no deleted
   * service message — verified against core.telegram.org docs + live probe),
   * so a dead topic can only be observed the moment a send to it fails with
   * "message thread not found". Set this and the api() layer fires it with the
   * topic's chat + thread id before rethrowing, so the caller can retire the
   * conversation (state, session, worktree) instead of leaking it forever.
   */
  onThreadNotFound?: (chatId: number, threadId: number) => void;

  /**
   * Fired for every `message_reaction` update (a user changed a reaction on
   * a message). Mirrors the onThreadNotFound dispatch: the poll loop calls it
   * directly instead of routing it through the generic message handler, which
   * has no conv to enqueue it under (the update carries no message/topic).
   * May be async; the poll loop awaits it and never lets it break polling.
   */
  onMessageReaction?: (ev: MessageReactionUpdated) => void | Promise<void>;

  constructor(private token: string, private healCfg?: DnsHealConfig) {}

  stop(): void {
    this.stopped = true;
    this.abort.abort();
  }

  private url(method: string): string {
    return `https://api.telegram.org/bot${this.token}/${method}`;
  }

  /**
   * Thin retry wrapper around apiOnce. Retries ONLY transport-level
   * failures - the errors apiOnce marks with `network = true` (undici
   * `fetch failed`, ECONNRESET, TLS drops...); Telegram HTTP errors
   * (bad params, 429, ...) are NEVER retried - reaching Telegram means
   * the network is working and the request was understood, so a retry
   * just repeats the same error. An aborted request rethrows at once,
   * no retry.
   */
  private async api<T = unknown>(method: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const delays = Telegram.retryDelaysMs;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.apiOnce<T>(method, body, signal);
      } catch (e) {
        const retriable =
          (e as any)?.network === true &&
          !signal?.aborted &&
          (e as Error)?.name !== "AbortError" &&
          attempt < delays.length;
        if (!retriable) throw e;
        const delayMs = delays[attempt];
        warn(`Telegram ${method} network error (attempt ${attempt + 1}/${delays.length + 1}), retrying in ${delayMs}ms`);
        await new Promise<void>((r) => setTimeout(r, delayMs));
      }
    }
  }

  private async apiOnce<T = unknown>(method: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
      // F2: while the fallback resolver is active, route this request through an
      // undici dispatcher that resolves via the configured public DNS servers
      // (see dnsDispatcher); otherwise the default path, at zero overhead.
      const init: RequestInit = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
        signal,
      };
      const dispatcher = this.dnsDispatcher();
      if (dispatcher) (init as { dispatcher?: unknown }).dispatcher = dispatcher;
      res = await fetch(this.url(method), init);
    } catch (e) {
      if (signal?.aborted || (e as Error)?.name === "AbortError") throw e;
      // Network-level failure (undici `fetch failed`, ECONNRESET, …) — as opposed to
      // a Telegram HTTP error response, which means the network itself is working.
      const ne: any = new Error(`Network error calling ${method}: ${(e as Error).message}`);
      ne.network = true;
      // Preserve the original cause chain so isDnsLookupError can find a DNS
      // failure code nested inside undici's `fetch failed` wrapper (F2).
      ne.cause = e;
      throw ne;
    }
    const json: any = await res.json().catch(() => null);
    if (!json?.ok) {
      // A deleted forum topic: every send into it fails with this. The user
      // already made their choice in the UI — let the caller retire the conv.
      // Only trust the error from topic-targeting methods (whitelist) so an
      // unrelated "message thread not found" from another method can't purge a
      // conversation we can't undo the loss of.
      if (
        this.onThreadNotFound &&
        THREAD_TARGETING_METHODS.has(method) &&
        typeof (body as any)?.message_thread_id === "number" &&
        /message thread not found/i.test(json?.description ?? "")
      ) {
        try {
          this.onThreadNotFound((body as any).chat_id, (body as any).message_thread_id);
        } catch {
          /* the callback must never break the send path */
        }
      }
      const err: any = new Error(`Telegram ${method} failed: ${json?.description ?? `HTTP ${res.status}`}`);
      err.code = json?.error_code ?? res.status;
      err.retryAfter = json?.parameters?.retry_after;
      throw err;
    }
    return json.result as T;
  }

  /** `has_topics_enabled` tells whether this bot has topic mode in private chats. */
  getMe(): Promise<{ id: number; username?: string; first_name?: string; has_topics_enabled?: boolean }> {
    return this.api("getMe");
  }

  /** @username from getMe, cached after the first successful call. */
  private botUsernameCache?: string;

  /**
   * The bot's @username (needed to build Bot API 10.4 private-chat topic
   * links, `t.me/<username>/<thread>`). Cached; undefined while getMe has
   * not succeeded yet — callers then skip the link rather than fail.
   */
  async botUsername(): Promise<string | undefined> {
    if (this.botUsernameCache) return this.botUsernameCache;
    try {
      this.botUsernameCache = (await this.getMe()).username;
    } catch {
      /* transient — leave unknown, the caller falls back to no link */
    }
    return this.botUsernameCache;
  }

  /** Resolve a file_id (document/photo/…) to a short-lived path on Telegram's servers. */
  async getFile(fileId: string): Promise<{ file_path: string; file_size?: number }> {
    return this.api("getFile", { file_id: fileId });
  }

  /**
   * Stream a Bot API file (`https://api.telegram.org/file/bot<token>/<filePath>`,
   * a path from getFile) to disk. Guards: the body is aborted and the partial
   * file removed when it exceeds `maxBytes`; the whole transfer is capped at
   * `timeoutMs`. Returns the number of bytes actually written.
   */
  async downloadFile(
    filePath: string,
    dest: string,
    opts: { maxBytes: number; timeoutMs: number },
  ): Promise<number> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), opts.timeoutMs);
    const out = createWriteStream(dest, { mode: 0o600 });
    // A write-stream error during the loop (e.g. ENOSPC — disk full) must not
    // become an unhandled 'error' event (that would CRASH the process) and the
    // drain wait below must not hang forever if drain never comes after an
    // error. Capture the first write error; the loop and drain waits react to
    // it, the catch below cleans up the partial file and rethrows.
    let writeError: Error | null = null;
    out.on("error", (e) => {
      if (!writeError) writeError = e;
    });
    let bytes = 0;
    try {
      const dlInit: RequestInit = { signal: ac.signal };
      const dlDispatcher = this.dnsDispatcher();
      if (dlDispatcher) (dlInit as { dispatcher?: unknown }).dispatcher = dlDispatcher;
      const res = await fetch(`https://api.telegram.org/file/bot${this.token}/${filePath}`, dlInit);
      if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
      for await (const chunk of res.body) {
        if (writeError) break; // break cancels the response stream
        const c = chunk as Uint8Array;
        bytes += c.byteLength;
        if (bytes > opts.maxBytes) {
          ac.abort();
          throw new Error(`download aborted: exceeds ${opts.maxBytes} bytes`);
        }
        if (!out.write(c))
          await new Promise<void>((resolveD) => {
            const done = () => {
              out.off("drain", done);
              out.off("error", done);
              resolveD();
            };
            out.once("drain", done);
            out.once("error", done);
          });
      }
      if (writeError) throw writeError;
      await new Promise<void>((resolveP, reject) => {
        out.once("error", reject);
        out.end(resolveP);
      });
      return bytes;
    } catch (e) {
      // A partial file is useless — remove it, then surface the error.
      try {
        unlinkSync(dest);
      } catch {
        /* may not exist yet */
      }
      throw e;
    } finally {
      clearTimeout(timer);
      out.destroy();
    }
  }

  /** Register the /command autocomplete menu shown while the user types "/". */
  setMyCommands(commands: Array<{ command: string; description: string }>): Promise<void> {
    return this.api("setMyCommands", { commands });
  }

  /** Fire-and-forget typing indicator. */
  sendChatAction(to: ConvKey | number, action = "typing"): void {
    void this.api("sendChatAction", { ...dest(to), action }).catch(() => {});
  }

  async sendMessage(to: ConvKey | number, text: string, opts: Record<string, unknown> = {}): Promise<void> {
    // >4096-char text would 400: split it into well-formed chunks. opts go on
    // every chunk (thread routing, reply-to); the keyboard rides the LAST
    // chunk so the buttons follow the text.
    const chunks = splitTelegramChunks(text);
    const { reply_markup, ...rest } = opts as { reply_markup?: unknown } & Record<string, unknown>;
    for (let i = 0; i < chunks.length; i++) {
      const last = i === chunks.length - 1;
      await this.api("sendMessage", {
        ...dest(to),
        text: guardOutbound(chunks[i]),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        ...rest,
        ...(last && reply_markup !== undefined ? { reply_markup } : {}),
      });
    }
  }

  /** Like sendMessage but resolves to the Telegram message_id (for editing later). */
  async sendMessageId(to: ConvKey | number, text: string, opts: Record<string, unknown> = {}): Promise<number> {
    const res = await this.api<{ message_id: number }>("sendMessage", {
      ...dest(to),
      text: guardOutbound(text),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...opts,
    });
    return res?.message_id ?? -1;
  }

  /**
   * Stream a LIVE preview of the in-progress reply (Bot API 10.1+
   * `sendMessageDraft`). The draft is EPHEMERAL (~30 s) and is wiped
   * automatically the moment ANY regular message is sent to the chat — so the
   * final reply clears it with no explicit "clear" call. Re-sending the same
   * draft_id animates in place; a new draft_id replaces without animation.
   * `text === ""` renders the client's "Thinking…" placeholder. `canStop` shows
   * the user a native stop button (→ `stopped_message_generation` update).
   *
   * Pure preview layer: best-effort, so EVERY error is swallowed (returns
   * false) and a failed preview can never break the event loop or the
   * final-reply path.
   */
  async sendMessageDraft(
    to: ConvKey | number,
    draftID: number,
    text: string,
    opts: { canStop?: boolean } = {},
  ): Promise<boolean> {
    try {
      await this.api("sendMessageDraft", {
        ...dest(to),
        draft_id: draftID,
        text: guardOutbound(text),
        ...(opts.canStop ? { can_stop: true } : {}),
      });
      return true;
    } catch {
      // Best-effort preview: a deleted topic / rate limit / bad param must not
      // throw into the OpenCode event loop. (A "message thread not found" here
      // still fires onThreadNotFound via the api() layer before we swallow it.)
      return false;
    }
  }

  /**
   * Send a final model reply as a native rich message (Telegram Bot API 10.1+):
   * `markdown` is parsed server-side as GFM, so no manual HTML conversion and a
   * 32 768-char limit instead of 4 096. Mirrors sendMessage's dest() chat_id +
   * message_thread_id split; resolves to the Telegram message_id (like
   * sendMessageId) so the reaction UX can index the sent message.
   */
  async sendRich(to: ConvKey | number, markdown: string, opts: { reply_markup?: unknown } = {}): Promise<number> {
    const res = await this.api<{ message_id: number }>("sendRichMessage", {
      ...dest(to),
      rich_message: { markdown: guardOutbound(markdown) },
      ...(opts.reply_markup ? { reply_markup: opts.reply_markup } : {}),
    });
    return res?.message_id ?? -1;
  }

  /**
   * Send a local file as a document attachment (Bot API `sendDocument`) using
   * multipart/form-data — a separate transport from the JSON `api()` path above.
   * The caption supports the same HTML as sendMessage (via `caption_parse_mode`).
   * `to` is a conversation key or a bare chat id: a forum topic routes through
   * `message_thread_id` exactly like every other send.
   */
  async sendDocument(to: ConvKey | number, filePath: string, caption?: string): Promise<void> {
    const { chat_id, message_thread_id } = dest(to);
    const form = new FormData();
    form.append("chat_id", String(chat_id));
    if (message_thread_id) form.append("message_thread_id", String(message_thread_id));
    form.append("document", new Blob([await readFile(filePath)], { type: "text/markdown" }), basename(filePath));
    if (caption) {
      form.append("caption", guardOutbound(caption));
      form.append("caption_parse_mode", "HTML");
      form.append("disable_web_page_preview", "true");
    }
    const sdInit: RequestInit = { method: "POST", body: form };
    const sdDispatcher = this.dnsDispatcher();
    if (sdDispatcher) (sdInit as { dispatcher?: unknown }).dispatcher = sdDispatcher;
    const res = await fetch(this.url("sendDocument"), sdInit);
    const json: any = await res.json().catch(() => null);
    if (!json?.ok) {
      const err: any = new Error(`Telegram sendDocument failed: ${json?.description ?? `HTTP ${res.status}`}`);
      err.code = json?.error_code ?? res.status;
      err.retryAfter = json?.parameters?.retry_after;
      throw err;
    }
  }

  /**
   * Rewrite a message in place — used to keep the folder browser in a single
   * message instead of spamming the chat.
   */
  async editMessageText(
    to: ConvKey | number,
    messageId: number,
    text: string,
    opts: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      await this.api("editMessageText", {
        chat_id: parseConv(to).chatId,
        message_id: messageId,
        text: guardOutbound(text),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        ...opts,
      });
    } catch (e) {
      // 400 = "message is not modified" (nothing changed) — harmless.
      if ((e as any)?.code === 400) return;
      throw e;
    }
  }

  /**
   * Same as editMessageText but SURFACES 400 errors (including "message to edit
   * not found" when the user deleted the card) so callers can tell a vanished
   * card from a no-op edit and fall back to a fresh message.
   */
  async editMessageTextStrict(
    to: ConvKey | number,
    messageId: number,
    text: string,
    opts: Record<string, unknown> = {},
  ): Promise<void> {
    await this.api("editMessageText", {
      chat_id: parseConv(to).chatId,
      message_id: messageId,
      text: guardOutbound(text),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...opts,
    });
  }

  /**
   * Remove (or replace) an inline keyboard on a message, keeping its text — used
   * to take the "⏯ Chạy tiếp" button off a failure message after it is tapped,
   * so the one-shot button can't be clicked again or go stale after a /new.
   */
  async editMessageReplyMarkup(to: ConvKey | number, messageId: number, opts: Record<string, unknown> = {}): Promise<void> {
    try {
      await this.api("editMessageReplyMarkup", {
        chat_id: parseConv(to).chatId,
        message_id: messageId,
        ...opts,
      });
    } catch (e) {
      // 400 = "message is not modified" (nothing changed) — harmless.
      if ((e as any)?.code === 400) return;
      throw e;
    }
  }

  /** Stop the client's button-spinner; `text` shows a short toast. */
  async answerCallbackQuery(id: string, text?: string): Promise<void> {
    try {
      await this.api("answerCallbackQuery", { callback_query_id: id, text });
    } catch {
      // Expired/duplicate callback — nothing to answer.
    }
  }

  async deleteMessage(to: ConvKey | number, messageId: number): Promise<void> {
    try {
      await this.api("deleteMessage", { chat_id: parseConv(to).chatId, message_id: messageId });
    } catch {
      // Already gone.
    }
  }

  // ── forum topics (supergroups, and private chats with topic mode) ──────────
  /** Create a topic; resolves to its message_thread_id. */
  async createForumTopic(chatId: number, name: string, iconColor?: number): Promise<number> {
    const res = await this.api<{ message_thread_id: number }>("createForumTopic", {
      chat_id: chatId,
      name: name.slice(0, 128),
      ...(iconColor ? { icon_color: iconColor } : {}),
    });
    return res.message_thread_id;
  }

  /** Rename a topic (used to show worker status as a title prefix). Best-effort. */
  async editForumTopic(to: ConvKey, name: string): Promise<void> {
    const { chatId, threadId } = parseConv(to);
    if (!threadId) return;
    try {
      await this.api("editForumTopic", { chat_id: chatId, message_thread_id: threadId, name: name.slice(0, 128) });
    } catch (e) {
      // 400 TOPIC_NOT_MODIFIED (same name) is harmless.
      if ((e as any)?.code !== 400) throw e;
    }
  }

  /** Close a topic. Only supergroups support this; private chats just keep it open. */
  async closeForumTopic(to: ConvKey): Promise<void> {
    const { chatId, threadId } = parseConv(to);
    if (!threadId) return;
    await this.api("closeForumTopic", { chat_id: chatId, message_thread_id: threadId }).catch(() => {});
  }

  /** Reopen a closed topic. A no-op if it is already open, so it is safe to call often. */
  async openForumTopic(to: ConvKey): Promise<void> {
    const { chatId, threadId } = parseConv(to);
    if (!threadId) return;
    await this.api("openForumTopic", { chat_id: chatId, message_thread_id: threadId }).catch(() => {});
  }

  async deleteForumTopic(to: ConvKey): Promise<void> {
    const { chatId, threadId } = parseConv(to);
    if (!threadId) return;
    await this.api("deleteForumTopic", { chat_id: chatId, message_thread_id: threadId });
  }

  /**
   * Set ONE emoji reaction on a message (works on the bot's own and the
   * user's messages, in topics). Fire-and-log: resolves false on any error
   * (bad emoji, rate limit, deleted message) and never throws — reactions
   * are cosmetic and must not break the paths that use them.
   */
  async setReaction(chatId: number, messageId: number, emoji: string): Promise<boolean> {
    try {
      await this.api("setMessageReaction", {
        chat_id: chatId,
        message_id: messageId,
        reaction: [{ type: "emoji", emoji }],
      });
      return true;
    } catch (e) {
      log(`setReaction(${emoji}) chat=${chatId} msg=${messageId} failed: ${(e as Error)?.message ?? e}`);
      return false;
    }
  }

  /**
   * Long-polling loop. Each update is handed to `handler`; the handler is
   * awaited so it should return quickly for long-running work (spawn it,
   * don't block here). Retries with backoff on transient errors, honors 429.
   */
  async poll(handler: (u: Update) => Promise<void> | void, opts: PollOptions = {}): Promise<void> {
    log("Telegram polling started");
    if (this.healCfg) {
      this.healState = freshHealState();
      this.onDnsHeal = opts.onDnsHeal;
      this.onDnsRecovered = opts.onDnsRecovered;
    }
    while (!this.stopped) {
      let updates: Update[] = [];
      try {
        updates =
          (await this.api<Update[]>("getUpdates", {
            offset: this.offset,
            timeout: 30,
            allowed_updates: ["message", "callback_query", "stopped_message_generation", "message_reaction"],
          }, this.abort.signal)) ?? [];
        this.lastPollOkAt = Date.now();
        // F3: read the recovery summary BEFORE recordSuccess (which zeroes the
        // streak). At most one notice per incident: streakStartedAt is non-zero
        // only during an unbroken failure streak.
        const recovery = this.healState ? recoverySummary(this.healState, Date.now()) : null;
        // F2: while the fallback resolver is active, cheaply check whether the
        // system DNS has recovered; if so, hand lookups back to the OS resolver.
        // The lookup is always caught, so it can never throw into the poll loop.
        if (this.healState?.fallbackActive) {
          // Cheap, bounded system-DNS check: race the OS lookup against a 3s
          // budget so a hanging resolver can't stall the poll loop. (dns.lookup
          // has no timeout option, so the budget is enforced here.) Never throws.
          const sysOk = await Promise.race([
            dns.promises.lookup("api.telegram.org").then(() => true).catch(() => false),
            new Promise<false>((resolve) => setTimeout(() => resolve(false), 3000)),
          ]);
          if (sysOk && shouldDisableFallback(this.healState, true)) {
            this.healState.fallbackActive = false;
            log("DNS heal: system DNS recovered — fallback resolver off");
          }
        }
        // F3: capture the notice (cause/recovery reflect the streak that just
        // ended) BEFORE recordSuccess / the fallbackUsedInStreak reset below.
        const recoveredRec = recovery
          ? { downMs: recovery.downMs, failures: recovery.failures, cause: this.recoveryCause(), recovery: this.recoveryLabel() }
          : null;
        if (this.healState) recordSuccess(this.healState);
        this.fallbackUsedInStreak = false; // streak is over; the next one starts fresh
        // F3: fire the single post-incident notice (best-effort).
        if (recoveredRec && this.onDnsRecovered) {
          void Promise.resolve(this.onDnsRecovered(recoveredRec)).catch((e) =>
            warn("DNS recovery notice failed:", (e as Error)?.message ?? e),
          );
        }
      } catch (e) {
        if (this.stopped) break;
        const err = e as any;
        if (err?.name === "AbortError") break;
        // Track network-level failures for the DNS self-heal (see src/dns-heal.ts).
        // A Telegram HTTP error (4xx/5xx, incl. 429) is a successful round-trip,
        // so it resets the failure streak instead.
        if (this.healCfg && this.healState) {
          const networkish = err?.network === true || /fetch failed/i.test(err?.message ?? "");
          if (networkish) {
            // A new failure streak is beginning: clear the previous incident's
            // cause/recovery so the notice reflects only THIS incident.
            if (this.healState.streakStartedAt === 0) {
              this.lastHealCause = null;
              this.lastHealRestarted = false;
            }
            recordNetworkFailure(this.healState, Date.now());
            // F2: when the failures are DNS lookups and the fallback is eligible,
            // switch to the in-process fallback resolver. Checked BEFORE runDnsHeal
            // so the heal's in-flight flag (set synchronously by startHeal) cannot
            // block it on this cycle.
            if (isDnsLookupError(err) && shouldEnableFallback(this.healState, Date.now(), this.healCfg)) {
              this.healState.fallbackActive = true;
              this.healState.fallbackSince = Date.now();
              this.fallbackUsedInStreak = true;
              log(`DNS heal: fallback resolver active (servers: ${this.healCfg.fallbackServers.join(", ")})`);
            }
            if (shouldHeal(this.healState, Date.now(), this.healCfg)) void this.runDnsHeal();
          } else {
            recordSuccess(this.healState);
          }
        }
        if (err?.code === 401) {
          error("Telegram returned 401 - bad bot token. Stopping.");
          this.stopped = true;
          break;
        }
        if (err?.code === 429) {
          const wait = Number(err.retryAfter ?? 3);
          warn(`Telegram 429 (rate limit), backing off ${wait}s`);
          await sleep(wait * 1000);
          continue;
        }
        warn("Telegram poll error:", err?.message ?? e);
        await sleep(2000);
        continue;
      }
      for (const u of updates) {
        this.offset = u.update_id + 1;
        try {
          if (u.message_reaction) {
            // No message/conv to enqueue under — dispatch through the dedicated
            // callback instead (onMessageReaction), like onThreadNotFound.
            if (this.onMessageReaction) await this.onMessageReaction(u.message_reaction);
          } else {
            await handler(u);
          }
        } catch (e) {
          error("Update handler error:", (e as Error)?.message ?? e);
        }
      }
    }
    log("Telegram polling stopped");
  }

  /**
   * Restart systemd-resolved to drop a stale VPN DNS server (see src/dns-heal.ts).
   * Fire-and-forget: the polling loop keeps retrying while this runs. At most one
   * heal is ever in flight (HealState.healInFlight) and heals are rate-limited by
   * the cooldown, so it cannot storm. Never throws.
   */
  private async runDnsHeal(): Promise<void> {
    const st = this.healState;
    const cfg = this.healCfg;
    if (!st || !cfg) return;
    const failures = st.consecutiveFailures;
    startHeal(st, Date.now());
    let restarted = false;
    log(`DNS heal: ${failures} fetch failures in a row (heal check #${st.healCount})`);
    try {
      // F1: before touching resolved, check whether /etc/resolv.conf even
      // points AT systemd-resolved. When Tailscale/OpenVPN overwrote it with
      // their own nameservers, Node queries those directly, so restarting
      // resolved changes nothing — report the real cause and skip the restart
      // (mirrors the no-stale-DNS path below: log a reason, do not restart).
      let resolvText: string | null = null;
      try {
        resolvText = readFileSync("/etc/resolv.conf", "utf8");
      } catch {
        resolvText = null; // unreadable -> treat as unknown, proceed as today
      }
      if (resolvText != null && bypassesResolved(resolvText)) {
        this.lastHealCause = "bypass";
        const { nameservers } = parseResolvConf(resolvText);
        log(`DNS heal: /etc/resolv.conf bypasses systemd-resolved (nameservers: ${nameservers.join(", ")}) — restart would not help`);
        return;
      }
      // Read-only probe first: restart ONLY if the stale VPN DNS is really still
      // configured. Without that proof this is an ordinary outage (Telegram or
      // the internet is down) and restarting systemd-resolved would not help.
      if ((await execCapture("command -v resolvectl")).code !== 0) {
        log("DNS heal: resolvectl not found — skipping (cannot verify stale DNS)");
        return;
      }
      const probe = await execCapture(DNS_PROBE_CMD);
      if (!probeShowsStaleDns(probe.out, cfg.staleIp)) {
        log("DNS heal: no stale VPN DNS detected — not restarting systemd-resolved");
        return;
      }
      log("DNS heal: stale VPN DNS still configured — restarting systemd-resolved");
      this.lastHealCause = "stale";
      const res = await execCapture(DNS_HEAL_CMD);
      restarted = res.code === 0;
      this.lastHealRestarted = restarted;
      log(`DNS heal: ${DNS_HEAL_CMD} → exit ${res.code}${res.code === 0 ? "" : ` (${(res.out.split("\n")[0] ?? "").slice(0, 200)})`}`);
    } catch (e) {
      log("DNS heal: command failed:", (e as Error)?.message ?? e);
    } finally {
      finishHeal(st, Date.now());
      // Surface ONE user notice per ACTUAL restart, after the heal finished so the
      // network has a chance to be back when the message is sent (best-effort).
      if (restarted && this.onDnsHeal) {
        try {
          void Promise.resolve(this.onDnsHeal({ failures, healNumber: st.healCount })).catch((e) =>
            warn("DNS heal notice failed:", (e as Error)?.message ?? e),
          );
        } catch (e) {
          warn("DNS heal notice failed:", (e as Error)?.message ?? e);
        }
      }
    }
  }
}
