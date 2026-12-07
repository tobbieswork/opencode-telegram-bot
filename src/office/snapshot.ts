/**
 * The office-view snapshot (spec: docs/sdd/office-view.md — task O2, R3 / R6 /
 * R8 / 5.2 / 5.5).
 *
 * PURE function: no I/O, no clock, no network. It turns the bot's in-memory
 * state into the JSON the Mini App renders (spec 5.2):
 *
 *   { version: 1, now, bot: { busy }, wall: { agentsOn, agentsRunning,
 *     missionSince, lastError }, desks: [...], more: number }
 *
 * The server (task O3) wires it to `GET /api/office?conv=<convKey>`; the app
 * polls it every 3 s (R8.2).
 *
 * Security (R8.4, 5.5): the snapshot NEVER carries a session directory, file
 * paths, message text, or tokens. It serialises only names, statuses, short
 * labels and at most DESK_CAP desk objects — task / lastResult / lastError go
 * through src/redact.ts before leaving this function.
 *
 * Design notes (where the spec is silent):
 * - `state.running` is part of the input because ChatState carries no turn
 *   field: the running-turn bookkeeping lives in the bot (inflight map,
 *   orchestrator manager-busy set). The server fills it in.
 * - The manager desk's `updatedAt` is the running turn's start, else the last
 *   relayed assistant reply time (`lastRelayedTime`), else null.
 * - The wall counts (agentsOn / agentsRunning) span ALL desks of the
 *   conversation, before the 8-desk display cap, so the room's truth is not
 *   skewed by the cap.
 * - Redaction happens BEFORE the 200-char cut: a secret past the cut point
 *   must not survive as an unredacted fragment.
 */
import type { ChatState, StateMap, WorkerInfo, WorkerStatus } from "../state.js";
import { chatOf, isBackgroundConv, parseConv, type ConvKey } from "../conv.js";
import { redactSecrets } from "../redact.js";

/** The snapshot format version (spec 5.2: `version: 1`). */
export const SNAPSHOT_VERSION = 1;
/** R3.4: the room shows at most 8 desks; the rest becomes the "+N more" tile. */
export const DESK_CAP = 8;
/** R8.4: the server never serialises more than 20 sessions. DESK_CAP ≤ this. */
export const SESSION_CAP = 20;
/** R4.1: task / lastResult are cut to 200 chars for the detail panel. */
export const DETAIL_CHARS = 200;

/** The six desk statuses (spec R3.3). `WorkerStatus` maps 1:1 onto these. */
export type DeskStatus = "idle" | "running" | "waiting" | "done" | "failed" | "stopped";

export interface Desk {
  /** Stable key so the app keeps each character at its desk across polls:
   *  `"manager"` or `"w:<worker name>"` (spec 5.2). */
  id: string;
  kind: "manager" | "worker";
  /** FULL name — the client truncates to 12 chars for display (R3.7). */
  name: string;
  status: DeskStatus;
  /** Last known activity, ms epoch; null when unknown. */
  updatedAt: number | null;
  /** Worker desks only: redacted + cut to 200 chars; null when absent. */
  task?: string | null;
  lastResult?: string | null;
  /** Only when it can be built from state (see topicUrlFor) — omitted otherwise. */
  topicUrl?: string;
}

export interface OfficeSnapshot {
  version: typeof SNAPSHOT_VERSION;
  /** The caller's clock (ms epoch) — the function itself never reads time. */
  now: number;
  bot: {
    /** R5.2: true when any session of the conversation is running. */
    busy: boolean;
  };
  wall: {
    /** R6.1 "Agents": total desks (manager + workers). */
    agentsOn: number;
    /** R6.1 "Agents": desks with status running. */
    agentsRunning: number;
    /** R6.1 "Mission": the Manager's current turn's start, or null. */
    missionSince: number | null;
    /** R6.1 "Last error": most recent failed worker's name (redacted), or null. */
    lastError: string | null;
  };
  desks: Desk[];
  /** Number of desks beyond the R3.4 cap (the "+N more" tile count). */
  more: number;
}

/**
 * The in-memory state the snapshot is built from (R8.1: no network call to
 * OpenCode). `convs` is the StateManager's map; `running` lists the convs
 * with a turn in flight RIGHT NOW, mapped to the turn's start time (ms) —
 * the server fills it from the bot's inflight set and the orchestrator's
 * manager-busy set (neither is persisted in ChatState).
 */
export interface OfficeState {
  convs: Readonly<StateMap>;
  running: Readonly<Record<ConvKey, number>>;
}

/**
 * Build the office snapshot for the conversation `convKey` (the Manager's
 * conversation). Unknown conversation → a valid empty snapshot, never a throw.
 */
export function buildSnapshot(state: OfficeState, convKey: ConvKey, now: number): OfficeSnapshot {
  const mgr = state.convs[convKey];
  if (!mgr) return emptySnapshot(now);

  const chat = chatOf(convKey);

  // Manager desk: status from the Manager's turn state (busy → running,
  // otherwise idle). updatedAt: the running turn's start, else the last
  // relayed assistant reply, else null (ChatState has no turn timestamp).
  const mgrTurnStart = state.running[convKey];
  const desks: Desk[] = [
    {
      id: "manager",
      kind: "manager",
      name: "Manager",
      status: mgrTurnStart != null ? "running" : "idle",
      updatedAt: mgrTurnStart ?? mgr.lastRelayedTime ?? null,
    },
  ];

  // One desk per worker of the conversation: every sibling conversation of
  // the same chat whose state is a worker topic (ChatState.worker present),
  // including background (topic-less) workers.
  for (const [k, s] of Object.entries(state.convs)) {
    if (k === convKey || !s.worker) continue;
    if (chatOf(k) !== chat) continue;
    const w = s.worker;
    const desk: Desk = {
      id: `w:${w.name}`,
      kind: "worker",
      name: w.name, // full name — truncation is the client's job (R3.7)
      status: mapStatus(w.status),
      updatedAt: w.updatedAt,
      task: detail(w.task),
      lastResult: detail(w.lastResult),
    };
    const url = topicUrlFor(k, w);
    if (url) desk.topicUrl = url;
    desks.push(desk);
  }

  // R3.4: running first, then waiting, then most recently updated.
  // Array.prototype.sort is stable, so equal (rank, updatedAt) keeps the
  // manager ahead of workers and workers in state order.
  desks.sort((a, b) => rank(a.status) - rank(b.status) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

  // R8.4: never serialise more than SESSION_CAP sessions (DESK_CAP ≤ it).
  const shown = desks.slice(0, DESK_CAP);

  // R5.2 / R6.1: the wall spans ALL desks of the conversation (pre-cap).
  const agentsRunning = desks.filter((d) => d.status === "running").length;
  const lastFailed = desks
    .filter((d) => d.kind === "worker" && d.status === "failed")
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];

  return {
    version: SNAPSHOT_VERSION,
    now,
    bot: { busy: agentsRunning > 0 },
    wall: {
      agentsOn: desks.length,
      agentsRunning,
      missionSince: mgrTurnStart ?? null,
      lastError: lastFailed ? redactSecrets(lastFailed.name) : null,
    },
    desks: shown,
    more: desks.length - shown.length,
  };
}

/** A valid snapshot for a conversation that does not exist in state. */
function emptySnapshot(now: number): OfficeSnapshot {
  return {
    version: SNAPSHOT_VERSION,
    now,
    bot: { busy: false },
    wall: { agentsOn: 0, agentsRunning: 0, missionSince: null, lastError: null },
    desks: [],
    more: 0,
  };
}

/**
 * WorkerStatus → desk status (spec R3.3). The two unions are identical, so
 * the map is 1:1 — kept explicit so a future change to WorkerStatus is a
 * compile-time decision, not a silent pass-through:
 *
 *   WorkerStatus  →  desk status
 *   "idle"        →  "idle"
 *   "running"     →  "running"
 *   "waiting"     →  "waiting"  (the worker needs an answer)
 *   "done"        →  "done"
 *   "failed"      →  "failed"
 *   "stopped"     →  "stopped"
 *
 * A runtime string outside the union (corrupt state.json) falls back to
 * "idle" rather than crashing the poll.
 */
function mapStatus(s: WorkerStatus): DeskStatus {
  const MAP: Record<WorkerStatus, DeskStatus> = {
    idle: "idle",
    running: "running",
    waiting: "waiting",
    done: "done",
    failed: "failed",
    stopped: "stopped",
  };
  return MAP[s] ?? "idle";
}

/** R3.4 sort rank: running before waiting before everything else. */
function rank(s: DeskStatus): number {
  return s === "running" ? 0 : s === "waiting" ? 1 : 2;
}

/**
 * Redact FIRST, then cut to 200 chars (R4.1 + 5.5). Cutting first would let a
 * secret straddling the cut point survive as a fragment that no longer
 * matches a redaction pattern.
 */
function detail(s: string | undefined): string | null {
  if (!s) return null;
  const r = redactSecrets(s);
  return r.length > DETAIL_CHARS ? r.slice(0, DETAIL_CHARS) : r;
}

/**
 * Build the topic deep link ONLY when state allows it: the worker conv key
 * (chat id + topic) plus WorkerInfo.introMessageId (the topic's intro
 * message id).
 *
 *   supergroup topic → https://t.me/c/<chatIdNoMinus>/<messageId>
 *
 * The private-chat form (t.me/<bot username>/<…>) needs the bot's username,
 * which state does not carry — omit there (spec 5.2: "topicUrl is omitted
 * when the topic link cannot be built"). Background workers have no topic at
 * all.
 */
function topicUrlFor(conv: ConvKey, w: WorkerInfo): string | undefined {
  if (isBackgroundConv(conv)) return undefined;
  const { chatId, threadId } = parseConv(conv);
  if (threadId == null) return undefined; // plain-chat conv: no topic
  if (!Number.isSafeInteger(w.introMessageId) || (w.introMessageId ?? 0) <= 0) return undefined;
  if (chatId >= -1_000_000_000_000) return undefined; // not a supergroup → username form
  return `https://t.me/c/${Math.abs(chatId) - 1_000_000_000_000}/${w.introMessageId}`;
}
