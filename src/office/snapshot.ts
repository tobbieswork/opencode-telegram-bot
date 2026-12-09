/**
 * The office-view snapshot (spec: docs/sdd/office-view.md — task O2, R3 / R6 /
 * R8 / 5.2 / 5.5).
 *
 * PURE function: no I/O, no clock, no network. It turns the bot's in-memory
 * state into the JSON the Mini App renders (spec 5.2):
 *
 *   { version: 2, now, bot: { busy }, wall: { agentsOn, agentsRunning,
 *     missionSince, lastError, errorDetail? }, desks: [...], more: number,
 *     canWrite }
 *
 * v2 (docs/sdd/office-interactions.md, tasks A1 + B1): desks may carry
 * `activity` (a running session's current activity label) and the wall may
 * carry `errorDetail` (the failed worker's name, time and lastResult tail);
 * waiting desks may carry `prompt` (the pending form / permission question);
 * `canWrite` tells the app whether write endpoints are enabled. The app
 * treats every missing field as "not available", so old apps keep working
 * against a new server and vice versa.
 *
 * The server (task O3) wires it to `GET /api/office?conv=<convKey>`; the app
 * polls it every 3 s (R8.2).
 *
 * Security (R8.4, 5.5): the snapshot NEVER carries a session directory, file
 * paths, message text, or tokens. It serialises only names, statuses, short
 * labels and at most SESSION_CAP desk objects (the app pages them DESK_CAP
 * per room page, R3.4) — task / lastResult / lastError go through
 * src/redact.ts before leaving this function.
 *
 * Design notes (where the spec is silent):
 * - `state.running` is part of the input because ChatState carries no turn
 *   field: the running-turn bookkeeping lives in the bot (inflight map,
 *   orchestrator manager-busy set). The server fills it in.
 * - The manager desk's `updatedAt` is the running turn's start, else the last
 *   relayed assistant reply time (`lastRelayedTime`), else null.
 * - The wall counts (agentsOn / agentsRunning) span ALL desks of the
 *   conversation, before the SESSION_CAP serialisation cut, so the room's
 *   truth is not skewed by the cut.
 * - Redaction happens BEFORE the 200-char cut: a secret past the cut point
 *   must not survive as an unredacted fragment.
 */
import type { ChatState, StateMap, WorkerInfo, WorkerStatus } from "../state.js";
import { chatOf, isBackgroundConv, parseConv, type ConvKey } from "../conv.js";
import { redactSecrets } from "../redact.js";

/** The snapshot format version (office-interactions spec 5.2: `version: 2`). */
export const SNAPSHOT_VERSION = 2;
/** R3.4: desks per room page; `more` counts the desks beyond one page. */
export const DESK_CAP = 8;
/** R8.4: the server never serialises more than 20 sessions — the hard cap on
 *  the snapshot's `desks` array (the app pages it, R3.4; DESK_CAP ≤ this). */
export const SESSION_CAP = 20;
/** R4.1: task / lastResult are cut to 200 chars for the detail panel. */
export const DETAIL_CHARS = 200;
/** v2 A1/D8: activity labels are cut to 80 chars (the bubble shows the first 18). */
export const ACTIVITY_CHARS = 80;
/** v2 A5/D9: error details show the TAIL of the redacted lastResult, ≤ 300 chars. */
export const ERROR_DETAIL_CHARS = 300;
/** v2 B1: prompt bodies (form field title / option labels, permission text)
 *  are cut to 600 chars for the answer panel. */
export const PROMPT_CHARS = 600;

/** The six desk statuses (spec R3.3). `WorkerStatus` maps 1:1 onto these. */
export type DeskStatus = "idle" | "running" | "waiting" | "done" | "failed" | "stopped";

/**
 * v2 B1: the pending question of a `waiting` desk, ready for the answer
 * panel (spec 4.B1 / 5.2). String fields are typed exactly as serialised.
 *
 * D3: a permission prompt never offers "always" in the room — the shape
 * carries no options at all (once / reject are decided by the app later),
 * so nothing option-like can leak into the snapshot.
 */
export interface OfficePromptField {
  title: string;
  /** Option list, serialised as `[{ i, label }]`. Absent when the field has
   *  no options (custom answer only). */
  options?: { i: number; label: string }[];
  allowCustom: boolean;
}

export type OfficePrompt =
  | {
      id: string;
      kind: "form";
      field: OfficePromptField;
      /** Index of the field being asked (forms walk one field at a time). */
      index: number;
      /** Total number of fields in the form. */
      total: number;
    }
  | {
      id: string;
      kind: "permission";
      text: string;
    };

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
  /** v2 A1: the current activity label (redacted, ≤ 80 chars). Present ONLY
   *  on desks that are `running` and have a label in `OfficeState.activity`;
   *  absent otherwise (cleared when the turn ends). */
  activity?: string;
  /** v2 B1: the pending form / permission, present ONLY on a `waiting`
   *  desk that has one in `OfficeState.prompts`; absent otherwise. Every
   *  string is redacted and cut to PROMPT_CHARS. */
  prompt?: OfficePrompt;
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
    /** v2 A5: the worker behind `lastError` plus the tail of its redacted
     *  lastResult (≤ 300 chars, null when the worker has none). Present only
     *  when a failed worker exists. */
    errorDetail?: { name: string; at: number | null; text: string | null };
  };
  desks: Desk[];
  /** Number of desks beyond one 8-desk room page (the page placard count,
   *  R3.4) — kept so old clients keep rendering their "+N more" tile. */
  more: number;
  /** v2 D-6: whether the server has the write endpoints enabled
   *  (OPENCODE_TG_OFFICE_WRITE). The app hides all write UI when false. */
  canWrite: boolean;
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
  /** v2 A1: per-conv activity labels from the bot's `showActivity` (set on
   *  tool events, cleared on turn end — task A2). Displayed only while the
   *  desk is running. */
  activity?: Readonly<Record<ConvKey, string>>;
  /** v2 B1: pending form / permission per conv (from the bot's
   *  `questionForms` / permission map — wired in task B3). Surfaced only on
   *  the matching desk when it is `waiting`. */
  prompts?: Readonly<Record<ConvKey, OfficePrompt>>;
}

/** Server-side options for buildSnapshot (kept out of OfficeState: the
 *  server decides them, the bot's state does not). */
export interface BuildOpts {
  /** v2 D-6: the write switch (OPENCODE_TG_OFFICE_WRITE). Default false. */
  canWrite?: boolean;
}

/**
 * Build the office snapshot for the conversation `convKey` (the Manager's
 * conversation). Unknown conversation → a valid empty snapshot, never a throw.
 */
export function buildSnapshot(state: OfficeState, convKey: ConvKey, now: number, opts: BuildOpts = {}): OfficeSnapshot {
  const mgr = state.convs[convKey];
  if (!mgr) return emptySnapshot(now, opts);

  const chat = chatOf(convKey);

  // Manager desk: status from the Manager's turn state (busy → running,
  // otherwise idle). updatedAt: the running turn's start, else the last
  // relayed assistant reply, else null (ChatState has no turn timestamp).
  const mgrTurnStart = state.running[convKey];
  const mgrDesk: Desk = {
    id: "manager",
    kind: "manager",
    name: "Manager",
    status: mgrTurnStart != null ? "running" : "idle",
    updatedAt: mgrTurnStart ?? mgr.lastRelayedTime ?? null,
  };
  const mgrActivity = mgrTurnStart != null ? detail(state.activity?.[convKey], ACTIVITY_CHARS) : null;
  if (mgrActivity) mgrDesk.activity = mgrActivity;
  const mgrPrompt = mgrDesk.status === "waiting" ? redactPrompt(state.prompts?.[convKey]) : undefined;
  if (mgrPrompt) mgrDesk.prompt = mgrPrompt;
  const desks: Desk[] = [mgrDesk];

  // One desk per worker of the conversation: every sibling conversation of
  // the same chat whose state is a worker topic (ChatState.worker present),
  // including background (topic-less) workers.
  // v2 A5: track the most recent failed worker with its RAW lastResult —
  // errorDetail needs up to 300 chars of tail, more than the desk's 200-char
  // head, so the desk's cut copy cannot be reused.
  let failedBest: { name: string; at: number | null; result: string | undefined } | null = null;
  for (const [k, s] of Object.entries(state.convs)) {
    if (k === convKey || !s.worker) continue;
    if (chatOf(k) !== chat) continue;
    const w = s.worker;
    const status = mapStatus(w.status);
    if (status === "failed" && (!failedBest || (w.updatedAt ?? 0) > (failedBest.at ?? 0))) {
      failedBest = { name: w.name, at: w.updatedAt ?? null, result: w.lastResult };
    }
    const desk: Desk = {
      id: `w:${w.name}`,
      kind: "worker",
      name: w.name, // full name — truncation is the client's job (R3.7)
      status,
      updatedAt: w.updatedAt,
      task: detail(w.task),
      lastResult: detail(w.lastResult),
    };
    const url = topicUrlFor(k, w);
    if (url) desk.topicUrl = url;
    const activity = status === "running" ? detail(state.activity?.[k], ACTIVITY_CHARS) : null;
    if (activity) desk.activity = activity;
    // v2 B1: only WAITING desks surface a prompt, and only when the bot has
    // one in state for that conv; running / done / failed / stopped / idle
    // desks never carry one, even if state has a stale entry.
    const prompt = status === "waiting" ? redactPrompt(state.prompts?.[k]) : undefined;
    if (prompt) desk.prompt = prompt;
    desks.push(desk);
  }

  // R3.4: running first, then waiting, then most recently updated.
  // Array.prototype.sort is stable, so equal (rank, updatedAt) keeps the
  // manager ahead of workers and workers in state order.
  desks.sort((a, b) => rank(a.status) - rank(b.status) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

  // R8.4: never serialise more than SESSION_CAP sessions. The FULL sorted
  // list goes out (up to the cap): the app pages it 8 desks per room page
  // (R3.4), so the old DESK_CAP slice is no longer cut here.
  const shown = desks.slice(0, SESSION_CAP);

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
      ...(failedBest
        ? { errorDetail: { name: redactSecrets(failedBest.name), at: failedBest.at, text: detailTail(failedBest.result, ERROR_DETAIL_CHARS) } }
        : {}),
    },
    desks: shown,
    more: Math.max(0, desks.length - DESK_CAP),
    canWrite: opts.canWrite ?? false,
  };
}

/** A valid snapshot for a conversation that does not exist in state. */
function emptySnapshot(now: number, opts: BuildOpts = {}): OfficeSnapshot {
  return {
    version: SNAPSHOT_VERSION,
    now,
    bot: { busy: false },
    wall: { agentsOn: 0, agentsRunning: 0, missionSince: null, lastError: null },
    desks: [],
    more: 0,
    canWrite: opts.canWrite ?? false,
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
function detail(s: string | undefined, cap: number = DETAIL_CHARS): string | null {
  if (!s) return null;
  const r = redactSecrets(s);
  return r.length > cap ? r.slice(0, cap) : r;
}

/** Like detail() but keeps the TAIL (errors end, they don't start). */
function detailTail(s: string | undefined, cap: number = DETAIL_CHARS): string | null {
  if (!s) return null;
  const r = redactSecrets(s);
  return r.length > cap ? r.slice(-cap) : r;
}

/**
 * v2 B1: redact every string of a pending prompt, then cut each to
 * PROMPT_CHARS — same redact-BEFORE-cut order as detail(), so a secret
 * straddling the 600-char boundary cannot survive as a raw fragment.
 * Returns undefined when there is nothing to surface (missing entry).
 */
function redactPrompt(p: OfficePrompt | undefined): OfficePrompt | undefined {
  if (!p) return undefined;
  const cut = (s: string): string => {
    const r = redactSecrets(s);
    return r.length > PROMPT_CHARS ? r.slice(0, PROMPT_CHARS) : r;
  };
  if (p.kind === "permission") return { id: p.id, kind: "permission", text: cut(p.text) };
  return {
    id: p.id,
    kind: "form",
    index: p.index,
    total: p.total,
    field: {
      title: cut(p.field.title),
      ...(p.field.options ? { options: p.field.options.map((o) => ({ i: o.i, label: cut(o.label) })) } : {}),
      allowCustom: p.field.allowCustom,
    },
  };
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
