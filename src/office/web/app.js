/*
 * app.js — office Mini App logic (spec: docs/sdd/office-view.md — R3.4-3.7,
 * R4, R5.3, R7, R8.2-8.3, R9.3, 5.2, 5.4).
 *
 * Plain ES2020+ JS, no dependencies, no build step. Loaded by index.html
 * after sprites.js (uses window.OfficeSprites) and after the optional
 * telegram-web-app.js — every Telegram.WebApp use is guarded, so the app
 * works in a plain desktop browser without it.
 *
 * Data: polls GET /api/office?conv=...&initData=... every 3 s while the
 * page is visible (R8.2), pauses on visibilitychange and resumes with an
 * immediate poll; ETag / If-None-Match with 304 = keep snapshot; on failure
 * keeps the last snapshot, shows the OFFLINE badge and backs off to 30 s
 * (R8.3). /api/office is the ONLY fetch in this app.
 *
 * Mock mode (desktop screenshot review): ?mock=all | ?mock=manager-only |
 * ?mock=idle,running,waiting,done,failed,stopped — built-in fixture, no
 * network. See the clearly-marked block below; it is unreachable from the
 * real data path (which only runs when ?mock= is absent).
 */
"use strict";

/* ============================ i18n (R9.3) ============================ */
const LABELS = {
  vi: {
    idle: "Sẵn sàng", running: "Đang chạy", waiting: "Chờ phản hồi",
    done: "Hoàn thành", failed: "Thất bại", stopped: "Đã dừng",
    openTopic: "Mở chuyên đề", offline: "MẤT MẠNG",
    task: "Nhiệm vụ", updated: "Cập nhật", result: "Kết quả",
    empty: "—",
    openTopicDesktop: "Chỉ mở được bên trong Telegram",
  },
  en: {
    idle: "Idle", running: "Running", waiting: "Waiting",
    done: "Done", failed: "Failed", stopped: "Stopped",
    openTopic: "Open topic", offline: "OFFLINE",
    task: "Task", updated: "Updated", result: "Result",
    empty: "—",
    openTopicDesktop: "Only opens inside Telegram",
  },
};

function detectLang(user) {
  const code = (user && user.language_code) || "";
  if (/^vi/i.test(code)) return "vi";
  if (/^en/i.test(code)) return "en";
  const nav = String(navigator.language || "").toLowerCase();
  if (nav.startsWith("vi")) return "vi";
  if (nav.startsWith("en")) return "en";
  return "vi"; /* default per R9.3 */
}

/* ============================ setup ============================ */
const SPRITES = window.OfficeSprites;
const POLL_MS = 3000;
const MAX_BACKOFF_MS = 30000;
const DONE_MS = 4000; /* "done" plays a few seconds of thumbs-up (R3.3) */

const $ = (id) => document.getElementById(id);
const canvas = $("room");
const ctx = canvas.getContext("2d");
const tg = window.Telegram && window.Telegram.WebApp; /* undefined on desktop */
const params = new URLSearchParams(window.location.search);

function parseInitData(raw) {
  try {
    const p = new URLSearchParams(raw);
    const dec = (v) => (v ? JSON.parse(atob(v)) : null);
    return { user: dec(p.get("user")), chat: dec(p.get("chat")) };
  } catch {
    return { user: null, chat: null };
  }
}

/* initData: Telegram's signed string (R2.1) — from the WebApp SDK on
 * Telegram, or the ?initData= URL param for desktop dev. */
const state = {
  mockMode: params.get("mock") || "",
  conv: "",
  initData: (tg && tg.initData) || params.get("initData") || "",
  snapshot: null,
  etag: "",
  online: true,
  backoff: POLL_MS,
  slotAssign: new Map(), /* desk id -> slot 0..7, stable across polls (5.2) */
  doneAt: new Map(),     /* desk id -> ms time of the "done" transition */
  panelDeskId: null,
  reduceMotion: false,
  fontReady: false,
  clock: { server: 0, client: 0 },
};
const parsedInitData = parseInitData(state.initData);

/* conv key: Telegram.WebApp.startParam (the bot passes startapp=<convKey>),
 * then ?conv= (desktop dev), then the chat the app was opened from
 * (initData.chat.id). Conv keys are plain "<chatId>" or "<chatId>:<threadId>"
 * (src/conv.ts) — the chat-id-only form covers private chats. Last resort
 * "0" makes the server answer with an empty snapshot, never a crash. */
state.conv =
  (tg && tg.startParam) ||
  params.get("conv") ||
  (parsedInitData.chat && parsedInitData.chat.id != null ? String(parsedInitData.chat.id) : "") ||
  "0";

const lang = detectLang(parsedInitData.user);
const L = LABELS[lang];

/* "2m ago" style, refreshed each poll and while the panel is open. */
function timeAgo(ms) {
  if (!isFinite(ms) || ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  if (lang === "vi") {
    if (s < 60) return s + " giây trước";
    const m = Math.floor(s / 60); if (m < 60) return m + " phút trước";
    const h = Math.floor(m / 60); if (h < 24) return h + " giờ trước";
    return Math.floor(h / 24) + " ngày trước";
  }
  if (s < 60) return s + "s ago";
  const m = Math.floor(s / 60); if (m < 60) return m + "m ago";
  const h = Math.floor(m / 60); if (h < 24) return h + "h ago";
  return Math.floor(h / 24) + "d ago";
}

/* Server clock, extrapolated between polls (keeps "ago" labels honest
 * even on 304 responses). */
function effNow() {
  if (!state.clock.server) return Date.now();
  return state.clock.server + (Date.now() - state.clock.client);
}

/* ============================ MOCK MODE — dev only, no network ============================
 * Fixture for desktop screenshot review (O5 done-when). Enabled ONLY by the
 * ?mock= URL param; the real polling path below never touches this block.
 * -------------------------------------------------------------------------------------------- */
const MOCK_NAMES = ["cart-api", "auth-svc", "ui-polish", "data-pipe", "search-idx", "notify-hub", "legacy-mig"];
const MOCK_TASKS = [
  "Implement the cart API endpoints",
  "Fix OAuth token refresh race",
  "Polish the onboarding screens",
  "Rebuild the ingest data pipeline",
  "Tune the search index shards",
  "Add delivery retry with backoff",
  "Migrate legacy config keys",
];
function buildMockSnapshot(mode) {
  const now = Date.now();
  const ages = [20e3, 2 * 60e3, 5 * 60e3, 9 * 60e3, 15 * 60e3, 26 * 60e3, 41 * 60e3];
  const worker = (i, status) => ({
    id: "w:" + MOCK_NAMES[i],
    kind: "worker",
    name: MOCK_NAMES[i],
    status,
    task: MOCK_TASKS[i],
    lastResult: status === "done" ? "All 12 tests pass, merged to main."
      : status === "failed" ? "tsc error: cannot find module './db'"
      : null,
    updatedAt: now - ages[i],
    /* one desk without a topicUrl to exercise the hidden-button case */
    topicUrl: status === "stopped" ? undefined : "https://t.me/c/999999999/123",
  });
  const mgr = {
    id: "manager", kind: "manager", name: "Manager",
    status: mode === "all" ? "running" : "idle",
    updatedAt: now - 60e3,
  };
  let desks, more;
  if (mode === "manager-only") {
    desks = [mgr]; more = 0;
  } else if (mode === "all") {
    desks = [mgr, ...["running", "waiting", "done", "failed", "stopped", "idle", "idle"]
      .map((s, i) => worker(i, s))];
    more = 2;
  } else {
    const list = mode.split(",").map((s) => s.trim()).filter((s) => s && s !== "manager");
    desks = [mgr, ...list.map((s, i) => worker(i, s))];
    more = 0;
  }
  const running = desks.filter((d) => d.status === "running").length;
  const failed = desks.find((d) => d.kind === "worker" && d.status === "failed");
  return {
    version: 1,
    now,
    bot: { busy: running > 0 },
    wall: {
      agentsOn: desks.length,
      agentsRunning: running,
      missionSince: mgr.status === "running" ? now - 180e3 : null,
      lastError: failed ? failed.name : null,
    },
    desks,
    more,
  };
}
/* ============================ end MOCK MODE ============================ */

function deskById(id) {
  const s = state.snapshot;
  return s ? s.desks.find((d) => d.id === id) : null;
}

/* ============================ snapshot application ============================ */
function applySnapshot(snap) {
  if (!snap || !Array.isArray(snap.desks)) return;
  const prev = state.snapshot;
  state.snapshot = snap;
  state.clock = { server: snap.now || Date.now(), client: Date.now() };

  /* Stable seats: a desk keeps its slot across polls (5.2); removed desks
   * free their slot; new desks take the first free one. Server caps at 8. */
  const seen = new Set(snap.desks.map((d) => d.id));
  for (const id of [...state.slotAssign.keys()]) {
    if (!seen.has(id)) state.slotAssign.delete(id);
  }
  const taken = new Set(state.slotAssign.values());
  for (const d of snap.desks) {
    if (state.slotAssign.has(d.id)) continue;
    for (let i = 0; i < 8; i++) {
      if (!taken.has(i)) { state.slotAssign.set(d.id, i); taken.add(i); break; }
    }
  }

  /* "done" transition (R3.3): thumbs-up for DONE_MS, then sit. If updatedAt
   * shows the desk went done long ago, settle straight away. */
  for (const d of snap.desks) {
    const wasPrev = prev ? prev.desks.find((p) => p.id === d.id) : null;
    if (d.status === "done" && (!wasPrev || wasPrev.status !== "done")) {
      const old = d.updatedAt != null && (snap.now - d.updatedAt) > DONE_MS
        ? d.updatedAt : snap.now;
      state.doneAt.set(d.id, old);
    } else if (d.status !== "done") {
      state.doneAt.delete(d.id);
    }
  }

  if (state.panelDeskId && !snap.desks.some((d) => d.id === state.panelDeskId)) {
    closePanel();
  }
  if (state.panelDeskId) refreshPanel();
}

/* ============================ polling (R8.2 / R8.3) ============================ */
let pollTimer = null;
let polling = false;

async function poll() {
  if (polling) return;
  polling = true;
  try {
    if (state.mockMode) {
      /* MOCK MODE — dev only, no network. */
      applySnapshot(buildMockSnapshot(state.mockMode));
      state.online = true;
      state.backoff = POLL_MS;
    } else {
      const url = "/api/office?conv=" + encodeURIComponent(state.conv) +
        "&initData=" + encodeURIComponent(state.initData);
      const headers = {};
      if (state.etag) headers["If-None-Match"] = state.etag;
      const res = await fetch(url, { headers, credentials: "same-origin" });
      if (res.status === 304) {
        /* unchanged — keep the current snapshot, reset the backoff */
        state.online = true;
        state.backoff = POLL_MS;
      } else if (res.ok) {
        const et = res.headers.get("ETag");
        if (et) state.etag = et;
        const snap = await res.json();
        state.online = true;
        state.backoff = POLL_MS;
        applySnapshot(snap);
      } else {
        failPoll();
      }
    }
  } catch {
    failPoll();
  }
  setOffline(!state.online);
  polling = false;
  schedulePoll(state.backoff);
}

function failPoll() {
  state.online = false;
  state.backoff = Math.min(MAX_BACKOFF_MS, (state.backoff || POLL_MS) * 2);
}

function schedulePoll(delay) {
  clearTimeout(pollTimer);
  if (document.visibilityState !== "visible") return;
  pollTimer = setTimeout(poll, delay);
}

document.addEventListener("visibilitychange", () => {
  clearTimeout(pollTimer);
  if (document.visibilityState === "visible") poll(); /* resume = immediate */
});

const offlineEl = $("offline");
function setOffline(on) {
  offlineEl.hidden = !on;
  offlineEl.textContent = L.offline;
}

/* ============================ detail panel (R4) ============================ */
const panel = $("panel");
const pName = $("p-name"), pStatus = $("p-status"), pTask = $("p-task"),
  pUpdated = $("p-updated"), pResult = $("p-result"), pOpen = $("p-open");

function openPanel(desk) {
  state.panelDeskId = desk.id;
  refreshPanel();
  panel.hidden = false;
}
function closePanel() {
  state.panelDeskId = null;
  panel.hidden = true;
}
$("p-close").addEventListener("click", (e) => { e.stopPropagation(); closePanel(); });

function refreshPanel() {
  const d = deskById(state.panelDeskId);
  if (!d) { closePanel(); return; }
  pName.textContent = d.name;
  pStatus.textContent = L[d.status] || d.status;
  pStatus.dataset.status = d.status;
  pTask.textContent = d.task || L.empty;
  pResult.textContent = d.lastResult || L.empty;
  pUpdated.textContent = d.updatedAt != null ? timeAgo(effNow() - d.updatedAt) : L.empty;
  /* ONE button (R4.2/R4.3 — read-only, no other controls): hidden when the
   * desk has no topicUrl (5.2); disabled with a tooltip on desktop. */
  if (d.topicUrl) {
    pOpen.hidden = false;
    pOpen.textContent = L.openTopic;
    if (tg && typeof tg.openTelegramLink === "function") {
      pOpen.disabled = false;
      pOpen.title = d.topicUrl;
      pOpen.onclick = () => { tg.openTelegramLink(d.topicUrl); closePanel(); };
    } else {
      pOpen.disabled = true;
      pOpen.title = L.openTopicDesktop;
      pOpen.onclick = null;
    }
  } else {
    pOpen.hidden = true;
  }
}

function refreshPanelTimes() {
  const d = deskById(state.panelDeskId);
  if (d && d.updatedAt != null) pUpdated.textContent = timeAgo(effNow() - d.updatedAt);
}

/* ============================ hit-testing (5.4) ============================ */
canvas.addEventListener("click", (e) => {
  e.stopPropagation(); /* keep the document-level "tap outside" handler off */
  const r = canvas.getBoundingClientRect();
  const x = (e.clientX - r.left) * SPRITES.W / r.width;
  const y = (e.clientY - r.top) * SPRITES.H / r.height;
  for (let i = 0; i < 8; i++) {
    const h = SPRITES.SLOT_HITS[i];
    if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) {
      let id = null;
      for (const [did, slot] of state.slotAssign) if (slot === i) { id = did; break; }
      const desk = id ? deskById(id) : null;
      if (desk) openPanel(desk); else closePanel();
      return;
    }
  }
  closePanel(); /* tap on empty floor */
});

document.addEventListener("click", () => {
  if (state.panelDeskId) closePanel(); /* tap outside the panel */
});

/* ============================ reduce motion (R5.3) ============================ */
const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
state.reduceMotion = mq.matches;
const onMotionChange = () => { state.reduceMotion = mq.matches; };
if (mq.addEventListener) mq.addEventListener("change", onMotionChange);
else if (mq.addListener) mq.addListener(onMotionChange); /* older in-app browsers */

/* ============================ font (R7.3) ============================ */
if (document.fonts && document.fonts.load) {
  document.fonts.load("8px 'Press Start 2P'")
    .then(() => { state.fontReady = true; })
    .catch(() => {}); /* bitmap fallback stays in place */
}

/* ============================ render loop: one rAF, 8 fps (5.4) ============================ */
let lastDraw = 0;
const FRAME_MS = 1000 / 8;
function frame(ts) {
  requestAnimationFrame(frame);
  if (ts - lastDraw < FRAME_MS) return;
  lastDraw = ts;
  const deskAt = new Array(8).fill(null);
  if (state.snapshot) {
    const bySlot = new Map();
    for (const [id, slot] of state.slotAssign) if (slot < 8) bySlot.set(slot, id);
    for (const [slot, id] of bySlot) {
      const d = deskById(id);
      if (!d) continue;
      const doneAt = state.doneAt.get(id);
      d.__doneYoung = doneAt != null && effNow() - doneAt < DONE_MS;
      deskAt[slot] = d;
    }
  }
  SPRITES.drawRoom(ctx, {
    t: ts,
    reduce: state.reduceMotion,
    fontReady: state.fontReady,
    deskAt,
    more: (state.snapshot && state.snapshot.more) || 0,
  });
  if (state.panelDeskId) refreshPanelTimes();
}

/* ============================ go ============================ */
$("l-task").textContent = L.task;
$("l-updated").textContent = L.updated;
$("l-result").textContent = L.result;
setOffline(false);
requestAnimationFrame(frame);
poll(); /* first poll immediately (also renders the first mock frame) */
