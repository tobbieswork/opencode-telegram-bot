import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { error, warn } from "./logger.js";
import { ConvKey, chatOf } from "./conv.js";
import type { StyleName } from "./style.js";
import type { PrSnapshot } from "./pr-watch.js";
import type { AgentId } from "./advisor/agents.js";
import type { RotationHistoryEntry, FloorTrendEntry } from "./rotation-health.js";
import type { WorkerReport } from "./spec-report.js";

export interface ModelRef {
  id: string;
  providerID: string;
}

export type WorkerStatus = "idle" | "running" | "waiting" | "done" | "failed" | "stopped";

/** What an indexed message is, for the reaction UX (see msgIndex below). */
export type MsgPurpose = "user-msg" | "reply" | "worker-done";

/**
 * One entry of the machine-wide message index for the reaction UX. A
 * `message_reaction` update carries only chat.id + message_id (no topic
 * info), so the bot indexes every relevant message it sends or receives; the
 * index is what a reaction is resolved through.
 */
export interface MsgIndexEntry {
  /** The conversation the message lives in (`"<chat>"` or `"<chat>:<thread>"`). */
  conv: string;
  /** user-msg (a user's message) | reply (a bot reply) | worker-done (a worker's DONE report). */
  purpose: MsgPurpose;
  /** Set when purpose is "worker-done": the worker's conv (the topic to approve/reject). */
  workerConv?: string;
  /** The message text, truncated (the 🔥 spawn turns the stored text into a task). */
  text: string;
  /** When it was indexed, ms epoch (drives pruning: oldest dropped first). */
  ts: number;
}

/** A worker: one session bound to its own forum topic. */
export interface WorkerInfo {
  /** Short slug used in the topic title and by the Manager to address it. */
  name: string;
  status: WorkerStatus;
  /** The task it was spawned with (Manager-spawned workers). */
  task?: string;
  spawnedBy: "user" | "manager" | "schedule";
  /** Whether the task may edit files (decides worktree isolation). */
  writes?: boolean;
  /** Git repo root of its directory (main checkout), when in a repo. */
  repoRoot?: string;
  /** Set when the worker runs in its own git worktree (root dir, branch, and the base it merges back to). */
  worktree?: { root: string; branch: string; base: string };
  /**
   * Git fingerprint baseline for the Review rule — captured at spawn, rolled
   * forward after each Review offer, carried over on respawn. Undefined when
   * the next-steps feature is off or the directory is not a git repo (the
   * offer then falls back to the session-report heuristic).
   */
  fpBase?: string;
  createdAt: number;
  updatedAt: number;
  /** Short tail of the last reply, fed back to the Manager. */
  lastResult?: string;
  /**
   * Set when this worker was AUTO-RESPAWNED after its predecessor died from
   * context overflow — the predecessor's name. Persisted (survives a restart) so
   * the one-respawn-per-task budget is never exceeded, and shown for lineage.
   */
  respawnedFrom?: string;
  /**
   * S4 (spec Run): set when this worker was spawned by a spec Run button — the
   * spec it runs, its spec branch, and the task id. Drives the one-running-per-
   * spec release: when the worker reaches a terminal status, the owner chat's
   * `specRunning[spec]` marker is cleared (see Orchestrator.releaseSpecRun).
   * `conv` + `uid` are S5: the OWNER chat (where the Run tap happened, where
   * the checkpoint card is posted) and the tapping user's id (S6.2 `tapped_by`).
   * `auto` (S6.5): when on, a GREEN task finish is accepted and the next task
   * is spawned without a tap (specAutoContinue); any red finish clears it.
   */
  specRun?: { spec: string; branch: string; task: string; conv: ConvKey; uid: number; auto?: boolean };
  /**
   * Id of the topic intro message; anchor for switch_to_topic navigation (the
   * manager board's per-worker jump buttons). Set at spawn.
   */
  introMessageId?: number;
  /**
   * T2 (ocr-hardening): the worker's final-message report block, parsed by the
   * host when a SPEC worker reaches a terminal status (postSpecCheckpoint).
   * Optional → state.json backward compatible (old entries simply lack it).
   */
  report?: WorkerReport;
  /**
   * T7 (security-team-agent): set when this worker was spawned by a /security
   * run — the run it belongs to, the discipline it runs, and the originating
   * chat (where progress is posted) + owner uid. Drives the security-run
   * completion hook (Orchestrator.onSecurityWorkerFinished).
   * Optional → state.json backward compatible (old entries simply lack it).
   */
  securityRun?: { runId: string; discipline: string; conv: ConvKey; uid: number };
  /**
   * T5 (ocr-hardening): the SHA256 fingerprint of this run's inputs (task
   * brief text + worktree spec content + base branch + base HEAD commit),
   * computed at spawn. The re-run guard compares a re-tap's fingerprint
   * against the previous done entry's; a match posts the "Chạy lại / Hủy"
   * card instead of re-spawning silently. Optional → state.json backward
   * compatible (old entries simply lack it).
   */
  briefFp?: string;
}

/** One entry of ChatState.specRunning: a spec task with a running worker. */
export interface SpecRunState {
  /** The branch the worker runs on (`spec/<name>`). */
  branch: string;
  /** The task id being run (e.g. "S2"). */
  task: string;
  /** The worker's name (e.g. "spec-<name>"). */
  worker: string;
  /** When the run was claimed (epoch ms). */
  since: number;
}

/** S5 (spec PR): one recorded pull request for a spec, keyed by spec NAME. */
export interface SpecPrState {
  /** The `owner/name` GitHub repo slug (from the git root's origin). */
  repo: string;
  /** The PR number. */
  number: number;
  /** The PR title (`feat: <spec title>`). */
  title: string;
  /** Whether the PR is still a draft. */
  draft: boolean;
  /** Cache (S5.5): true once we have confirmed the PR is merged — a second /spec
   * tap then does not re-query GitHub. Cleared by the Clean up action. */
  merged?: boolean;
}

/**
 * An advisor thread: one forum topic bound to one agent session (Claude or
 * Gemini/agy) on the advisor daemon's machine (reached over Tailscale). Unlike
 * a worker, it has NO OpenCode sessionID — the "session" is the agent CLI's
 * own (resumed on each follow-up). Pure advice: it answers the Manager/user's
 * questions, it does not run code.
 */
export interface AdvisorInfo {
  /** The agent this thread talks to. Missing on threads created before agents existed — those are Claude. */
  agent?: AgentId;
  /** The thread's display title (a short form of the question). */
  title: string;
  /** The agent's session id on the daemon's machine ("" until the first answer returns). */
  sessionId: string;
  /** Number of /ask exchanges in this session (drives the per-session turn cap). */
  turns: number;
  lastActive: number;
  createdAt: number;
}

/**
 * A pending question-form or permission the user hasn't answered yet, with the
 * bookkeeping for the exponential-backoff reminder nudges (see cfg.remind*). The
 * actual prompt lives in OpenCode; this is only the bot's reminder schedule. It
 * is persisted so a bot restart resumes nudging where it left off. One entry per
 * pending prompt (keyed by the form/permission id in ChatState.pendingPrompts),
 * so a conv's form and permission don't overwrite each other.
 */
export interface PendingPrompt {
  kind: "form" | "permission";
  /** Rendered question/permission body (Telegram HTML), re-sent on each reminder. */
  text: string;
  /** Inline keyboard for the prompt, so a reminder can re-offer the answer buttons. */
  keyboard?: unknown;
  /**
   * Telegram message_id of the card currently showing this prompt. Reminders
   * EDIT this card in place (⏰ count line) instead of posting a duplicate;
   * a missing id (legacy entries) falls back to a fresh message once.
   */
  messageId?: number;
  /** When the prompt was first shown (ms epoch). */
  firstShownAt: number;
  /** How many reminders have been sent so far. */
  remindersSent: number;
  /** When the next reminder is due (ms epoch). */
  nextReminderAt: number;
  /**
   * The chat where the prompt card is relayed (the owning conv's main channel,
   * `chatOf(conv)`) — reminders edit/re-send the card THERE even though the
   * schedule itself is persisted under the owning conv. Missing on entries
   * written before main-channel relay (legacy) — fall back to the owning conv.
   */
  relayConv?: ConvKey;
}

export interface ChatState {
  sessionID?: string;
  directory?: string;
  model?: ModelRef;
  agent?: string;
  /** Reasoning variant for the current model (e.g. "xhigh"); falls back to cfg.defaultVariant. */
  variant?: string;
  /** Set once this session has received the "ask via question tool" preamble. */
  guided?: boolean;
  /**
   * The sessionID the "stay in the user's language" instruction was applied to.
   * Stored per-session (not a boolean) so a brand-new session after /new, /use,
   * setsess, or plan→build gets the instruction re-applied on its first prompt.
   */
  guidedLanguageSession?: string;
  /**
   * The sessionID the per-user language pin ("en" → English reply) was applied
   * to, via the tgbot.language_en instruction. "en" sets it; "vi"/unset clears
   * it. Per-session (not a boolean) so a fresh session after /new, /use, or
   * rotation re-applies on its first prompt. See src/language.ts.
   */
  languageEnSession?: string;
  /** Session the quick-replies instruction was applied to (R2; self-tracked like languageEnSession). */
  suggestSession?: string;
  /** Fingerprint (SUGGEST_VERSION) of the instruction text applied to suggestSession; a text change re-pins. */
  suggestVersion?: string;
  /** Session the per-user output-style instruction was applied to (self-tracked like suggestSession). */
  styleSession?: string;
  /** Fingerprint (styleVersionFor) of the style text applied to styleSession; a text/style change re-pins. */
  styleVersion?: string;
  /**
   * The Telegram uid that last drove this conversation. Lets the orchestrator
   * (which has no message uid) resolve the conv owner's language preference for
   * user-facing cards (worker intro, confirm). Approximate for multi-user
   * groups (last-speaker wins); exact for the single-manager case.
   */
  createdBy?: number;
  /**
   * Pending form/permission prompts awaiting the user's answer, keyed by the
   * prompt id (form id / permission request id). Each carries its reminder
   * schedule, so a conv may hold several at once without them overwriting.
   */
  pendingPrompts?: Record<string, PendingPrompt>;
  /** time.created of the last assistant reply already relayed to Telegram (drives orphan recovery). */
  lastRelayedTime?: number;
  /**
   * The turn id (prompt message id) we last offered the "⏯ Chạy tiếp" button
   * for in this conv, so the same failed turn never gets the button twice. A
   * fresh turn has a fresh id, so it self-invalidates — no explicit clearing
   * needed on /new, /use, or /stop.
   */
  continueOfferedTurn?: string;
  /**
   * Scratchpad note written via /note while the agent is busy (see src/notes.ts).
   * Injected into the model's system context on the next user turn, retired on
   * the turn after that. notesStage: "pending" = not yet shown, "shown" = the
   * model has seen it on the previous turn.
   */
  notes?: string;
  notesStage?: "pending" | "shown";
  /** Present when this conversation is a worker topic. */
  worker?: WorkerInfo;
  /** Present when this conversation is an advisor thread topic. */
  advisor?: AdvisorInfo;
  /**
   * True when this conversation's Telegram topic was deleted in the UI and its
   * purge is still pending — the worker was running/waiting so the purge was
   * deferred (see Orchestrator.onTopicDeleted / pendingTopicDelete), or a purge
   * attempt failed. PERSISTED (survives a restart): the in-memory
   * `pendingTopicDelete` flag is lost on restart, so this marker is what the
   * startup sweep (Orchestrator.reapPendingTopicDeletes) uses to re-purge the
   * conv. Cleared automatically when the purge succeeds (purgeConv clears the
   * whole entry). Not a live state — it only means "purge this when safe".
   */
  topicDeletedPending?: boolean;
  /** True when this conversation's session is the Manager agent. */
  manager?: boolean;
  /**
   * S4 (spec Run): one-running-per-spec guard, keyed by spec NAME, on the
   * top-level chat conv (the marker lives on `chatOf(conv)`, shared by all of
   * the chat's topics). At most one running spec worker per SPEC (not per
   * chat): a second Run of the same spec is refused until the current worker
   * finishes or is stopped/killed. PERSISTED (survives a restart); a dead
   * marker (no matching busy worker) is reaped at startup.
   */
  specRunning?: Record<string, SpecRunState>;
  /** Manager dispatch without asking (top-level conversation only). */
  auto?: boolean;
  /** epoch ms of the last COMPLETED manager rotation (idempotency guard: no re-rotation before the min interval). */
  lastRotationMs?: number;
  /** The session id the manager most recently rotated FROM. */
  lastRotationSID?: string;
  /** The manager's context floor (thousands of tokens) at the last rotation. */
  lastRotationFloor?: number;
  /** epoch ms of the last manager-rotation CONFIRM shown/dismissed (avoids re-prompting every tick). */
  lastRotationPromptMs?: number;
  /**
   * Part 1 (rotation tracking): the manager's recent rotation attempts, newest
   * last. Capped at ROTATION_HISTORY_CAP (oldest dropped). PERSISTED (survives a
   * restart) so the /rotation report and the durability snapshot keep their
   * history. See src/rotation-health.ts.
   */
  rotationHistory?: RotationHistoryEntry[];
  /**
   * Part 1 (rotation tracking): the manager's context floor (K) per local day
   * (YYYY-MM-DD), min/max of the ticks that day. Capped at FLOOR_TREND_DAYS
   * (oldest pruned). PERSISTED. Gives a 7-day floor trend. See rotation-health.ts.
   */
  floorTrend?: FloorTrendEntry[];
  /**
   * MACHINE-WIDE (only ever written on the reserved MACHINE_STATE_KEY entry):
   * when we last sent the reboot reminder, in epoch ms. Drives the snooze
   * interval so a /stop-able reminder doesn't re-fire every check while the
   * box keeps running.
   */
  lastRebootReminderMs?: number;
  /**
   * MACHINE-WIDE (only ever written on the reserved MACHINE_STATE_KEY entry):
   * the PR watcher's last snapshot, keyed by PR number. Persists across
   * restarts so the watcher doesn't re-announce every already-seen PR/comment
   * after a bot restart (it diffs against this to know what is NEW).
   */
   prWatchSnapshot?: Record<number, PrSnapshot>;
  /**
   * MACHINE-WIDE (only ever written on the reserved MACHINE_STATE_KEY entry):
   * the reaction UX's message index, keyed by `${chatId}:${messageId}`. A
   * `message_reaction` update carries no topic info, so this is how a reaction
   * is resolved to a conv/purpose. Persisted across restarts; pruned on every
   * save (REACT_INDEX_CAP, oldest ts first).
   */
  msgIndex?: Record<string, MsgIndexEntry>;
  /**
   * MACHINE-WIDE: (message,emoji) pairs that already fired a reaction action,
   * keyed by `${chatId}:${messageId}:${emoji}`. One pair triggers at most ONCE
   * ever. Persisted across restarts; pruned on every save (REACTED_CAP,
   * oldest insertion first).
   */
  reacted?: Record<string, true>;
  /**
   * MACHINE-WIDE (only ever written on the reserved MACHINE_STATE_KEY entry):
   * the spec-to-tasks PR state (S5), keyed by spec NAME. Survives restarts so a
   * recorded PR is not re-opened; cleared by the Clean up action (S5.5).
   */
  specPr?: Record<string, SpecPrState>;
}

export type StateMap = Record<string, ChatState>;

/**
 * Reserved state key holding MACHINE-WIDE (not per-conversation) bookkeeping.
 * It is deliberately not a real conversation: chatOf("__machine__") matches no
 * chat, so it is invisible to per-chat sweeps (convsOfChat, the orphan sweep),
 * and it has no sessionID, so the session index skips it.
 */
export const MACHINE_STATE_KEY = "__machine__";

/** Supported UI languages. */
export type Lang = "vi" | "en";

/** Per-user preferences (keyed by Telegram user ID). */
export interface UserPrefs {
  language?: Lang;
  /** Output style pinned to the user's Manager conversation (default = no injection). */
  style?: StyleName;
}

/** A best-effort one-line description of a thrown value for logs. */
function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Load a JSON store file. A missing file returns the empty default (the
 * normal first start). A corrupt or unreadable file is moved to
 * `<file>.corrupt-<timestamp>` so the evidence survives the next atomic
 * write, a warning carries the path, and the empty default is returned:
 * startup always proceeds, but nothing is ever lost silently.
 */
function loadJsonFileOrEmpty<T>(file: string): T {
  if (!existsSync(file)) return {} as T;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch (e) {
    const backup = `${file}.corrupt-${Date.now()}`;
    warn(`state store: ${file} is corrupt or unreadable (${errText(e)}) — moving to ${backup} and starting empty`);
    try {
      renameSync(file, backup);
    } catch {
      /* best effort — the store still starts empty in memory either way */
    }
    return {} as T;
  }
}

/** Save failures already logged, keyed by file+error so a persistent failure isn't re-logged on every write. */
const loggedSaveFailures = new Set<string>();
function noteSaveFailure(file: string, e: unknown): void {
  const key = `${file} :: ${errText(e)}`;
  if (loggedSaveFailures.has(key)) return;
  loggedSaveFailures.add(key);
  error(`state store: failed to write ${file}: ${errText(e)}`);
}

/**
 * Tiny JSON-backed store for per-user preferences (separate from the
 * per-conversation state so /clear and topic sweeps never wipe them).
 * File: data/users.json (same dir as state.json).
 */
export class UserPrefsStore {
  private data: Record<string, UserPrefs> = {};

  constructor(private file: string) {
    this.data = loadJsonFileOrEmpty<Record<string, UserPrefs>>(file);
  }

  /** Returns the user's language preference, defaulting to "vi" (backward compatible). */
  getLang(userId: string | number): Lang {
    return this.data[String(userId)]?.language ?? "vi";
  }

  /**
   * The language of the first user who set one explicitly (insertion order),
   * or undefined when no user has a preference yet. Used to render the
   * bot-global /autocomplete menu in a sensible language at startup.
   */
  anyExplicitLang(): Lang | undefined {
    for (const u of Object.values(this.data)) if (u.language) return u.language;
    return undefined;
  }

  /** Set the user's language preference and persist. */
  setLang(userId: string | number, lang: Lang): void {
    const key = String(userId);
    if (!this.data[key]) this.data[key] = {};
    this.data[key].language = lang;
    this.save();
  }

  /** Returns the user's output style, defaulting to "default" (no injection). */
  getStyle(userId: string | number): StyleName {
    return this.data[String(userId)]?.style ?? "default";
  }

  /** Set the user's output style preference and persist. */
  setStyle(userId: string | number, style: StyleName): void {
    const key = String(userId);
    if (!this.data[key]) this.data[key] = {};
    this.data[key].style = style;
    this.save();
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (e) {
      noteSaveFailure(this.file, e);
    }
  }
}

/**
 * Tiny JSON-backed store mapping a conversation (chat or chat:topic) to its
 * OpenCode state. Survives restarts so a bot restart reattaches to the same
 * session/dir/model. Writes are atomic (temp file + rename) so a crash mid-write
 * can't leave a truncated file behind.
 */
export class StateManager {
  private data: StateMap = {};
  /** sessionID -> conversation, kept in sync on every write. */
  private bySession = new Map<string, ConvKey>();

  constructor(private file: string) {
    this.data = loadJsonFileOrEmpty<StateMap>(file);
    this.reindex();
  }

  get(key: ConvKey | number): ChatState {
    const k = String(key);
    if (!this.data[k]) this.data[k] = {};
    return this.data[k];
  }

  /** Read without creating an entry. */
  peek(key: ConvKey | number): ChatState | undefined {
    return this.data[String(key)];
  }

  set(key: ConvKey | number, patch: ChatState): void {
    Object.assign(this.get(key), patch);
    this.reindex();
    this.save();
  }

  clear(key: ConvKey | number): void {
    delete this.data[String(key)];
    this.reindex();
    this.save();
  }

  /** Find the conversation that currently owns a given session (routes OpenCode events). */
  findChatBySession(sessionID: string): ConvKey | undefined {
    return this.bySession.get(sessionID);
  }

  /** All conversations (used by the startup orphan-recovery sweep). */
  all(): StateMap {
    return this.data;
  }

  /** Every conversation of one chat (its top level plus all its topics). */
  convsOfChat(key: ConvKey | number): [ConvKey, ChatState][] {
    const chat = chatOf(String(key));
    return Object.entries(this.data).filter(([k]) => chatOf(k) === chat);
  }

  /** The worker topic of a chat with this name, if any. */
  findWorker(key: ConvKey | number, name: string): [ConvKey, ChatState] | undefined {
    return this.convsOfChat(key).find(([, s]) => s.worker?.name === name);
  }

  private reindex(): void {
    this.bySession.clear();
    for (const [k, s] of Object.entries(this.data)) {
      // First writer wins, like the old linear scan did.
      if (s.sessionID && !this.bySession.has(s.sessionID)) this.bySession.set(s.sessionID, k);
    }
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (e) {
      noteSaveFailure(this.file, e);
    }
  }
}
