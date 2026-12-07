import { convKey, type ConvKey } from "../conv.js";
import { log, warn } from "../logger.js";
import { selectFinishedWorkers, selectStaleFinishedWorkers, WorkerConv } from "../prune.js";
import type { Orchestrator } from "../orchestrator.js";
import { purgeConv } from "./purge.js";

/**
 * The user deleted a forum topic in the Telegram UI. Telegram sends NO event
 * for this (Bot API 10.3 has no forum_topic_deleted update — verified against
 * the docs and live): we observe it when a send into the topic fails with
 * "message thread not found" (Telegram.api → onThreadNotFound). Retire the
 * conversation. A worker still running/waiting is left alone for in-flight
 * work and gets purged when it ends (pendingTopicDelete).
 *
 * ACCEPTED LIMITATION (not a bug): a topic deleted while the conv is IDLE is
 * not detected until the next send into it fails or the user runs /prune.
 * Telegram gives us no idle signal for a deleted topic, so there is nothing
 * to react to until we actually try to send.
 */
export async function onTopicDeleted(o: Orchestrator, conv: ConvKey): Promise<void> {
  if (!String(conv).includes(":")) {
    // Defensive: topic deletion is observed from a topic send, so this can't
    // be a top-level chat — but if it ever is, never retire the main chat.
    warn(`onTopicDeleted: refusing to retire top-level conv ${conv}`);
    return;
  }
  const s = o.h.st.peek(conv);
  if (!s) return; // already gone (repeated send failures are idempotent)
  const w = s.worker;
  if (w && (w.status === "running" || w.status === "waiting")) {
    // Deferred: let the running worker finish — that is the whole point of
    // pendingTopicDelete. Do NOT call onTopicGone here: it stops the in-flight
    // turn (typing/abort/interrupt), which would kill a worker we want to run
    // to completion. Persist a marker so a restart still knows to purge this
    // conv (the in-memory flag is lost on restart); it is cleared when the
    // eventual purge succeeds (purgeConv clears the whole entry).
    o.pendingTopicDelete.add(conv);
    o.h.st.set(conv, { topicDeletedPending: true });
    log(`topic deleted for running worker ${w.name} (${conv}) — purging when the worker ends`);
    return;
  }
  // An advisor thread: tell the Mac to drop the Claude session (best-effort —
  // the Mac's own 24h TTL is the safety net if it's offline when this fires).
  if (s.advisor) await o.h.advisor?.forget(conv).catch(() => {});
  // Purge now: the topic is gone and nothing is running in it. First stop any
  // lingering bot-side turn for a normal/manager topic (a turn can still be
  // live here — typing, inflight, activity — and would keep failing sends),
  // then retire state/session/worktree.
  await o.h.onTopicGone?.(conv);
  log(`topic deleted for ${conv} — retiring (worker=${w?.name ?? "none"}, session=${s.sessionID ?? "none"}, worktree=${w?.worktree?.branch ?? "none"})`);
  const ok = await purgeConv(o, conv);
  // Purge failed (worktree removal error) → keep a persisted marker so a
  // restart can retry. Only if the state still exists (a concurrent purge may
  // have already cleared it — never resurrect a purged conv as a bare marker).
  if (!ok && o.h.st.peek(conv)) o.h.st.set(conv, { topicDeletedPending: true });
}

/**
 * Startup sweep for deferred topic-delete purges that didn't finish before a
 * crash/restart. The in-memory `pendingTopicDelete` flag is lost on restart,
 * but the persisted `topicDeletedPending` marker survives in state.json. For
 * each such conv:
 *  - worker no longer running/waiting (or no worker) → purge it now;
 *  - worker still running/waiting → re-arm the in-memory deferral so the
 *    (post-restart) turn-end triggers the purge via onWorkerFinished.
 * Runs AFTER healWorkers, so a worker that only LOOKS busy (its terminal
 * event was lost) has already been settled to done/failed/stopped and is
 * purged here rather than re-armed.
 */
export async function reapPendingTopicDeletes(o: Orchestrator): Promise<void> {
  for (const [conv, s] of Object.entries(o.h.st.all())) {
    if (!s.topicDeletedPending) continue;
    const w = s.worker;
    if (w && (w.status === "running" || w.status === "waiting")) {
      // Still live after the restart: re-arm so its turn-end purges it.
      o.pendingTopicDelete.add(conv);
      log(`reapPendingTopicDeletes (${conv}): worker ${w.name} still running — re-arming deferred purge`);
      continue;
    }
    const ok = await purgeConv(o, conv);
    if (ok) log(`reapPendingTopicDeletes (${conv}): purged topic-deleted conv after restart`);
    else warn(`reapPendingTopicDeletes (${conv}): purge failed — retry next startup or via /prune`);
  }
}

/**
 * Startup sweep for finished workers, in two passes:
 *  1. AUTO-PURGE (cfg.autoPurgeDays > 0): fully RETIRE finished workers
 *     (done/failed/stopped) untouched for more than autoPurgeDays days —
 *     delete the Telegram topic, then purgeConv (worktree + session + state).
 *     A failed purge (worktree removal error) keeps the state so /prune or
 *     the next startup can retry. This is what keeps the backlog of finished
 *     worker topics from accumulating across restarts (only manual /prune
 *     removed them before).
 *  2. AUTO-CLOSE (cfg.autoClose): close the topic of every REMAINING finished
 *     worker (no age cutoff) — a worker that finished before auto-close
 *     existed (or while the service was down/restarting) never got its topic
 *     closed and otherwise sits open forever. The close pass re-reads state
 *     AFTER the purge pass, so already-purged convs are not selected
 *     (purgeConv cleared their entries); closing an already-closed topic is a
 *     no-op, so this is safe to re-run on every restart.
 * Best-effort — it never fails startup. Returns the number of topics closed
 * (pass 2); the purge pass counts are logged.
 */
export async function closeFinishedTopicsAtStartup(o: Orchestrator): Promise<number> {
  let purged = 0;
  let purgeFailed = 0;
  const days = o.h.cfg.autoPurgeDays ?? 0;
  if (days > 0) {
    try {
      const now = Date.now();
      const items: { conv: string; status: string; updatedAt: number }[] = [];
      for (const [conv, s] of Object.entries(o.h.st.all())) {
        if (s.worker) items.push({ conv, status: s.worker.status, updatedAt: s.worker.updatedAt });
      }
      for (const conv of selectStaleFinishedWorkers(items, now, days * 86_400_000)) {
        await o.h.tg.deleteForumTopic(conv).catch(() => {});
        if (await purgeConv(o, conv)) purged++;
        else purgeFailed++;
      }
    } catch (e) {
      warn("startup auto-purge:", e instanceof Error ? e.message : String(e));
    }
  }
  let closed = 0;
  if (o.h.cfg.autoClose) {
    try {
      // Re-read state: convs purged in pass 1 are already gone, so they are
      // not closed again (their topics were deleted, not closed).
      const items: WorkerConv[] = [];
      for (const [conv, s] of Object.entries(o.h.st.all())) {
        if (s.worker) items.push({ conv, status: s.worker.status });
      }
      const targets = selectFinishedWorkers(items);
      for (const conv of targets) await o.h.tg.closeForumTopic(conv).catch(() => {});
      closed = targets.length;
    } catch (e) {
      warn("startup topic close:", e instanceof Error ? e.message : String(e));
    }
  }
  if (purged || purgeFailed || closed) {
    log(
      `startup: auto-purged ${purged} stale finished worker topic(s)${purgeFailed ? ` (${purgeFailed} failed, kept for retry)` : ""}, closed ${closed} finished worker topic(s)`,
    );
  }
  return closed;
}

/**
 * One-shot maintenance hook: delete the topics listed in
 * `cfg.orphanTopicDeletes` (OPENCODE_TG_DELETE_TOPICS) at startup. For topics
 * the bot has LOST TRACK OF — no longer in state.json — which the Bot API
 * cannot enumerate (there is no list-topics call), e.g. a worker topic left
 * open when its conv was removed out-of-band. Safety:
 *  - an entry whose conv is still tracked in state is SKIPPED (never delete
 *    a live topic);
 *  - malformed entries are already skipped at parse time (config);
 *  - idempotent: deleting an already-deleted topic just logs the error.
 * Fire-and-forget at startup; never fails startup.
 */
export async function deleteOrphanTopicsAtStartup(o: Orchestrator): Promise<void> {
  const list = o.h.cfg.orphanTopicDeletes ?? [];
  if (!list.length) return;
  for (const t of list) {
    const conv = convKey(t.chatId, t.threadId);
    if (o.h.st.peek(conv)) {
      warn(`orphan-topic delete (${conv}): still tracked in state — skipping`);
      continue;
    }
    try {
      await o.h.tg.deleteForumTopic(conv);
      log(`orphan-topic delete (${conv}): deleted`);
    } catch (e) {
      warn(`orphan-topic delete (${conv}): ${(e as Error)?.message ?? e}`);
    }
  }
}
