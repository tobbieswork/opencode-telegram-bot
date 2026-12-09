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
 * ?mock=mission | ?mock=pages (13 desks = 2 room pages, R3.4) |
 * ?mock=idle,running,waiting,done,failed,stopped — built-in fixture, no
 * network. ?mock=question and ?mock=question-ro add two waiting desks
 * carrying prompts (a form: 2 options + custom, field 1/2; and a
 * permission) so the answer panel can be reviewed; question-ro flips
 * canWrite off (read-only panel). ?mock=task and ?mock=task-ro review the
 * C3 whiteboard + "Give a task" button: the Manager sits under the
 * whiteboard wall slot, canWrite on (task) / off (task-ro); in mock mode
 * the send button shows a short "mock" note instead of POSTing. See the
 * clearly-marked block below; it is unreachable from the real data path
 * (which only runs when ?mock= is absent).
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
    activity: "Hoạt động", lastError: "Lỗi gần nhất",
    worker: "Người thực hiện", time: "Thời gian", error: "Lỗi",
    noDetails: "không có chi tiết",
    answeredInChat: "Đã trả lời trong chat",
    allowOnce: "Cho phép một lần",
    reject: "Từ chối",
    typeFreely: "Gõ tự do…",
    send: "Gửi",
    readOnly: "chỉ đọc",
    answerSent: "Đã gửi câu trả lời",
    mockNotSent: "Mô phỏng — không gửi",
    giveTask: "Giao việc",
    newTask: "Việc mới",
    taskPlaceholder: "Mô tả việc cần làm…",
    chars: "ký tự",
    sent: "Đã gửi",
    queuedPos: "Đang chờ, vị trí",
    cancel: "Huỷ",
    confirmTask: "Gửi việc này cho Manager?",
    rateLimit: "Thử lại sau",
    needText: "Nhập nội dung trước",
    sendFailed: "Không gửi được",
  },
  en: {
    idle: "Idle", running: "Running", waiting: "Waiting",
    done: "Done", failed: "Failed", stopped: "Stopped",
    openTopic: "Open topic", offline: "OFFLINE",
    task: "Task", updated: "Updated", result: "Result",
    empty: "—",
    openTopicDesktop: "Only opens inside Telegram",
    activity: "Activity", lastError: "Last error",
    worker: "Worker", time: "Time", error: "Error",
    noDetails: "no details",
    answeredInChat: "Answered in chat",
    allowOnce: "Allow once",
    reject: "Reject",
    typeFreely: "Type freely…",
    send: "Send",
    readOnly: "read-only",
    answerSent: "Answer sent",
    mockNotSent: "Mock — nothing sent",
    giveTask: "Give a task",
    newTask: "New task",
    taskPlaceholder: "Describe the task…",
    chars: "chars",
    sent: "Sent",
    queuedPos: "Queued, position",
    cancel: "Cancel",
    confirmTask: "Send this task to the Manager?",
    rateLimit: "Try again in",
    needText: "Type a task first",
    sendFailed: "Send failed",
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
    /* raw = the full flat param map (signature, chat_type, chat_instance,
     * auth_date, …) — the diagnostics panel reads it. */
    return { raw: p, user: dec(p.get("user")), chat: dec(p.get("chat")) };
  } catch {
    return { raw: null, user: null, chat: null };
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
  lastPoll: "-",
  backoff: POLL_MS,
  slotAssign: new Map(), /* desk id -> slot 0..7, stable across polls (5.2) */
  page: 0,              /* R3.4: 0-based room page (8 desks per page) */
  doneAt: new Map(),     /* desk id -> ms time of the "done" transition */
  panelDeskId: null,
  /* B4: question-panel state (see the question panel section below) */
  qMode: "none",         /* "none" | "question" | "answered" | "success" */
  qKey: null,              /* identity of the rendered question (id:idx:write) */
  qDeskId: null,           /* desk id the rendered question belongs to */
  qButtons: [],            /* answer buttons enabled/disabled together */
  qCustomToggle: null,     /* the "Type freely..." button, until revealed */
  qCustomInput: null,      /* the revealed free-text input, if any */
  qCustomSend: null,       /* the revealed send button, if any */
  qStatusEl: null,         /* the transient status line element */
  qInFlight: false,        /* an answer POST is in flight */
  qLocked: false,          /* buttons locked (after success, before close) */
  qGuardUntil: 0,          /* 300 ms accidental-tap guard expiry (ms) */
  qForceReadOnly: false,   /* set after a 403 writes_disabled (D-6); also
                              hides the whiteboard + "Give a task" (C1) */
  qCloseTimer: null,       /* auto-close timer (answered / success) */
  pendingPoll: false,      /* re-poll once the in-flight poll ends (B4) */
  /* C3: task box (give the Manager a task) state */
  taskboxOpen: false,      /* the modal overlay is showing */
  tbInFlight: false,       /* a task POST is in flight */
  lastClose: null,        /* why the task box last closed (i-panel) */
  tbLocked: false,         /* controls locked (after a 200, before close) */
  tbCloseTimer: null,      /* auto-close timer after a successful send */
  errorPanel: null,     /* A5: { name, at, text } while the LAST ERROR panel is open */
  bubbleSeen: new Map(), /* A3: desk id -> activity text already faded in (reset on change) */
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
/* startParam arrives base64url-encoded (the platform start-param charset is
 * [A-Za-z0-9_-] but forum conv keys contain ":"); encoding.cjs decodes it.
 * Raw conv-key fallback covers links built before the encoding landed. */
function resolveStartParam(p) {
  if (!p) return "";
  const d = typeof OFFICE_ENCODING !== "undefined" ? OFFICE_ENCODING.decode(p) : "";
  if (d) return d;
  return /^-?\d+(:\d+)?$/.test(p) ? p : "";
}
/* Which source supplied the conv key — surfaced in the diagnostics panel
 * (ⓘ button or ?debug=1) so a live entry point can be verified on-device. */
let convSource = 'none (sentinel "0")';
let convRaw = "";
function convPick(source, raw, value) {
  if (value) { convSource = source; convRaw = String(raw == null ? "" : raw); return value; }
  return "";
}
state.conv =
  convPick("sdk.start_param", tg && tg.startParam, resolveStartParam(tg && tg.startParam)) ||
  /* desktop: Telegram opens the app in a plain browser (no window.Telegram),
   * so the start param only exists as the ?startapp= URL parameter. */
  convPick("url.?startapp", params.get("startapp"), resolveStartParam(params.get("startapp"))) ||
  convPick("url.?conv", params.get("conv"), params.get("conv")) ||
  convPick("initData.chat.id", parsedInitData.chat && parsedInitData.chat.id != null ? String(parsedInitData.chat.id) : "",
    parsedInitData.chat && parsedInitData.chat.id != null ? String(parsedInitData.chat.id) : "") ||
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

/* ============================ BOT character (R5) ============================
 * Client-only walk state — intentionally NOT in the snapshot, so it survives
 * polls naturally. No desk running/waiting -> the BOT wanders between
 * corridor waypoints (open floor between/around the 2x4 grid); any desk
 * running/waiting -> it parks at the coffee machine and resumes from there.
 * Path = BFS over the waypoint graph (axis-aligned legs only, so it never
 * crosses a desk); isFreeFloor() is the backstop (R5.1). */
const BOT_HOME = SPRITES.COFFEE_POS; /* feet at the coffee machine */
const WAYPOINTS = [
  /* back corridor: in front of the wall, behind row 0 (feet y=80) */
  [31, 80], [96, 80], [192, 80], [288, 80], [360, 80],
  /* middle corridor: between the rows (feet y=196) */
  [24, 196], [96, 196], [192, 196], [288, 196], [360, 196],
  /* front corridor: in front of row 1 (feet y=288) */
  [24, 288], [96, 288], [192, 288], [288, 288], [360, 288],
  /* lounge corridor: along the top of the lounge, above the furniture (feet y=330) */
  [24, 330], [96, 330], [192, 330], [288, 330], [360, 330],
];
const WAY_EDGES = [
  [0, 1], [1, 2], [2, 3], [3, 4],       /* back corridor */
  [5, 6], [6, 7], [7, 8], [8, 9],       /* middle corridor */
  [10, 11], [11, 12], [12, 13], [13, 14], /* front corridor */
  [15, 16], [16, 17], [17, 18], [18, 19], /* lounge corridor */
  [1, 6], [2, 7], [3, 8],               /* verticals in the gaps between desks */
  [6, 11], [7, 12], [8, 13],            /* verticals in the gaps between desks */
  [10, 15], [14, 19], [12, 17],         /* down into the lounge */
];
const wayAdj = WAYPOINTS.map(() => []);
for (const [a, b] of WAY_EDGES) { wayAdj[a].push(b); wayAdj[b].push(a); }

const bot = {
  x: BOT_HOME.x, y: BOT_HOME.y,
  mode: "coffee", /* "walk" | "coffee" */
  frame: 0,       /* 0/1 walk-cycle frame */
  stepMs: 0,      /* 400ms step accumulator */
  path: [],       /* remaining waypoints of the current path */
};

function wpIndex(x, y) {
  for (let i = 0; i < WAYPOINTS.length; i++)
    if (WAYPOINTS[i][0] === x && WAYPOINTS[i][1] === y) return i;
  return -1;
}
function nearestWaypoint() {
  let best = 0, bd = Infinity;
  WAYPOINTS.forEach((p, i) => {
    const d = Math.abs(p[0] - bot.x) + Math.abs(p[1] - bot.y);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}
function findPath(from, to) {
  /* BFS over the tiny fixed graph; returns the waypoint list incl. both ends. */
  const prev = new Array(WAYPOINTS.length).fill(-1);
  const seen = new Array(WAYPOINTS.length).fill(false);
  const q = [from];
  seen[from] = true;
  while (q.length) {
    const cur = q.shift();
    if (cur === to) break;
    for (const nx of wayAdj[cur]) {
      if (!seen[nx]) { seen[nx] = true; prev[nx] = cur; q.push(nx); }
    }
  }
  if (!seen[to]) return [];
  const path = [];
  for (let c = to; c !== -1; c = prev[c]) path.push(WAYPOINTS[c]);
  path.reverse();
  return path;
}
/* Backstop (R5.1): the BOT's body box must never intersect a desk rect. */
function isFreeFloor(x, y) {
  const l = x - 4, r = x + 3, tp = y - 16, b = y;
  if (l < 0 || r >= SPRITES.W || tp < 0 || b >= SPRITES.H) return false;
  for (const d of SPRITES.DESK_RECTS) {
    if (l < d.x + d.w && r > d.x && tp < d.y + d.h && b > d.y) return false;
  }
  return true;
}
function pickNewTarget() {
  const here = wpIndex(bot.x, bot.y);
  const from = here >= 0 ? here : nearestWaypoint();
  /* prefer targets >= 60px away so it never ping-pongs across one gap */
  let options = WAYPOINTS.map((_, i) => i)
    .filter((i) => i !== from)
    .filter((i) => Math.abs(WAYPOINTS[i][0] - WAYPOINTS[from][0]) +
                   Math.abs(WAYPOINTS[i][1] - WAYPOINTS[from][1]) >= 60);
  if (!options.length) options = WAYPOINTS.map((_, i) => i).filter((i) => i !== from);
  const to = options[Math.floor(Math.random() * options.length)];
  bot.path = findPath(from, to).slice(1); /* drop the start */
}
function updateBot(dt, parked) {
  /* R5.2 / R5.3: parked, or reduce motion = one static pose at the machine. */
  if (state.reduceMotion || parked) {
    bot.x = BOT_HOME.x; bot.y = BOT_HOME.y;
    bot.mode = "coffee"; bot.frame = 0; bot.stepMs = 0; bot.path = [];
    return;
  }
  /* R5.1: free -> walk corridor waypoints, one step each 400 ms. */
  bot.mode = "walk";
  bot.stepMs += dt;
  while (bot.stepMs >= 400) { bot.stepMs -= 400; bot.frame ^= 1; }
  if (!bot.path.length) pickNewTarget();
  /* 1-2 px per frame along the current axis-aligned leg */
  let left = (bot.frame | 0) === 1 ? 2 : 1;
  while (left-- > 0) {
    if (!bot.path.length) break;
    const [tx, ty] = bot.path[0];
    const sx = tx - bot.x, sy = ty - bot.y;
    if (!sx && !sy) { bot.path.shift(); continue; }
    const nx = bot.x + (sx ? (sx > 0 ? 1 : -1) : 0);
    const ny = bot.y + (!sx && sy ? (sy > 0 ? 1 : -1) : 0);
    if (!isFreeFloor(nx, ny)) { bot.path = []; break; } /* backstop */
    bot.x = nx; bot.y = ny;
  }
}

/* ============================ MOCK MODE — dev only, no network ============================
 * Fixture for desktop screenshot review (O5 done-when). Enabled ONLY by the
 * ?mock= URL param; the real polling path below never touches this block.
 * -------------------------------------------------------------------------------------------- */
const MOCK_NAMES = ["cart-api", "auth-svc", "ui-polish", "data-pipe", "search-idx", "notify-hub", "legacy-mig", "metrics-db", "billing-etl", "mail-out", "cache-warmer", "log-ship"];
const MOCK_TASKS = [
  "Implement the cart API endpoints",
  "Fix OAuth token refresh race",
  "Polish the onboarding screens",
  "Rebuild the ingest data pipeline",
  "Tune the search index shards",
  "Add delivery retry with backoff",
  "Migrate legacy config keys",
  "Rebuild the metrics warehouse jobs",
  "Fix the billing ETL drift",
  "Purge the outbound mail queue",
  "Warm the edge cache on deploy",
  "Ship structured logs to the warehouse",
];
/* v2 A3 mock: one long label per name so the bubble truncation (18 + …) is visible */
const MOCK_ACTIVITY = [
  "Reading src/bot.ts", "Refactoring the OAuth token refresh flow",
  "Polishing the onboarding screens", "Rebuilding the ingest data pipeline",
  "Tuning the search index shards", "Adding delivery retry with backoff",
  "Migrating legacy config keys",
  "Rebuilding the metrics warehouse jobs",
  "Fixing the billing ETL drift",
  "Purging the outbound mail queue",
  "Warming the edge cache on deploy",
  "Shipping structured logs to the warehouse",
];
function buildMockSnapshot(mode) {
  const now = Date.now();
  const ages = [20e3, 2 * 60e3, 5 * 60e3, 9 * 60e3, 15 * 60e3, 26 * 60e3, 41 * 60e3,
               55 * 60e3, 62 * 60e3, 71 * 60e3, 85 * 60e3, 100 * 60e3];
  const worker = (i, status) => ({
    id: "w:" + MOCK_NAMES[i],
    kind: "worker",
    name: MOCK_NAMES[i],
    status,
    /* v2 (A1): present only while running */
    activity: status === "running" ? MOCK_ACTIVITY[i] : undefined,
    task: MOCK_TASKS[i],
    lastResult: status === "done" ? "All 12 tests pass, merged to main."
      : status === "failed" ? "tsc error: cannot find module './db'"
      : null,
    updatedAt: now - ages[i],
    /* one desk without a topicUrl to exercise the hidden-button case */
    topicUrl: status === "stopped" ? undefined : "https://t.me/c/999999999/123",
  });
  const mgrRunning = mode === "all" || mode === "mission";
  const mgr = {
    id: "manager", kind: "manager", name: "Manager",
    status: mgrRunning ? "running" : "idle",
    /* v2 (A1): the Manager shows its own activity line while steering */
    activity: mgrRunning ? "Steering 3 workers" : undefined,
    updatedAt: now - 60e3,
  };
  let desks, more;
  /* B4: waiting desks carrying prompts (form + permission) so the
   * answer panel can be reviewed; question-ro flips canWrite off (D-6). */
  if (mode === "question" || mode === "question-ro") {
    const f = worker(0, "waiting");
    f.prompt = {
      id: "frm_mock1", kind: "form", index: 0, total: 2,
      field: {
        title: "Which database should the API use?",
        options: [{ i: 0, label: "Postgres" }, { i: 1, label: "SQLite" }],
        allowCustom: true,
      },
    };
    const pm = worker(1, "waiting");
    pm.prompt = { id: "perm_mock1", kind: "permission", text: "Allow this tool to run: rm -rf build/" };
    desks = [mgr, f, pm];
    more = 0;
  } else if (mode === "task" || mode === "task-ro") {
    /* C3: review the whiteboard + "Give a task". The Manager is the 3rd
     * desk (slot 2, x0=200) so the whiteboard wall slot (x243) hangs right
     * above its desk; one running worker parks the BOT at the coffee
     * machine for a livelier frame. */
    desks = [worker(0, "running"), worker(1, "idle"), mgr, worker(2, "idle")];
    more = 0;
  } else if (mode === "manager-only") {
    desks = [mgr]; more = 0;
  } else if (mode === "mission") {
    desks = [mgr, worker(0, "idle"), worker(1, "idle"), worker(2, "idle")];
    more = 0;
  } else if (mode === "all") {
    /* R3.4: the extra desk is IN the snapshot now (the server sends the full
     * list up to the 20-session cap) — 9 desks → 2 pages, "1/2" + one desk
     * on page 2. */
    desks = [mgr, ...["running", "waiting", "done", "failed", "stopped", "idle", "idle", "idle"]
      .map((s, i) => worker(i, s))];
    more = 1;
  } else if (mode === "pages") {
    /* R3.4 paging review: 13 desks → 2 pages (8 + 5). The array is built in
     * the server's GLOBAL running-first order (the mock does not sort): the
     * manager (running, freshest) leads, all four running desks fill page 1,
     * page 2 has none — the running-first order is visible across pages. */
    desks = [
      { ...mgr, updatedAt: now - 10e3 },
      worker(0, "running"), worker(1, "running"), worker(2, "running"),
      worker(3, "waiting"), worker(4, "waiting"),
      worker(5, "failed"), worker(6, "failed"),
      worker(7, "done"), worker(8, "done"), worker(9, "stopped"),
      worker(10, "idle"), worker(11, "idle"),
    ];
    more = 5;
  } else {
    const list = mode.split(",").map((s) => s.trim()).filter((s) => s && s !== "manager");
    desks = [mgr, ...list.map((s, i) => worker(i, s))];
    more = 0;
  }
  const running = desks.filter((d) => d.status === "running").length;
  const failed = desks.find((d) => d.kind === "worker" && d.status === "failed");
  /* v2 (A1/A5): a failed worker carries wall.errorDetail so mock mode can
   * demo the LAST ERROR panel (name + time + redacted tail, ≤ 300 chars). */
  const errAt = now - 6 * 60e3;
  return {
    version: 2,
    now,
    bot: { busy: running > 0 },
    /* B4/C3: the question and task mocks are writable so the answer
     * buttons / whiteboard / "Give a task" render; every other mock stays
     * read-only (D-6). */
    canWrite: mode === "question" || mode === "task",
    wall: {
      agentsOn: desks.length,
      agentsRunning: running,
      missionSince: mgr.status === "running" ? now - 750e3 : null,
      lastError: failed ? failed.name : null,
      errorDetail: failed ? {
        name: failed.name,
        at: errAt,
        text: "tsc: cannot find module './db' (3 sites)\n" +
          "TS2307: Module \"./db\" or its corresponding type declarations could not be found.\n" +
          "Hint: regenerate the db client before building.",
      } : undefined,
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
/* Stable seats (5.2), R3.4 paging: seats are PER PAGE. The page's 8 desks
 * keep their slots across polls; a desk that leaves the page (removed from
 * state, or on another page after an arrow tap) frees its slot; new desks
 * take the first free one. */
function assignPageSeats() {
  const snap = state.snapshot;
  if (!snap) return;
  const pageDesks = snap.desks.slice(state.page * 8, (state.page + 1) * 8);
  const seen = new Set(pageDesks.map((d) => d.id));
  for (const id of [...state.slotAssign.keys()]) {
    if (!seen.has(id)) state.slotAssign.delete(id);
  }
  const taken = new Set(state.slotAssign.values());
  for (const d of pageDesks) {
    if (state.slotAssign.has(d.id)) continue;
    for (let i = 0; i < 8; i++) {
      if (!taken.has(i)) { state.slotAssign.set(d.id, i); taken.add(i); break; }
    }
  }
}

function applySnapshot(snap) {
  if (!snap || !Array.isArray(snap.desks)) return;
  const prev = state.snapshot;
  state.snapshot = snap;
  state.clock = { server: snap.now || Date.now(), client: Date.now() };

  /* R3.4 paging: clamp the page to the desk set — it is only pulled back
   * when the page no longer exists (never reset by incremental changes),
   * then assign the CURRENT page's seats. */
  state.page = Math.min(state.page, Math.max(0, Math.ceil(snap.desks.length / 8) - 1));
  assignPageSeats();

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
  if (state.errorPanel && !(snap.wall && snap.wall.lastError)) closePanel();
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
        state.lastPoll = "304 unchanged";
        state.backoff = POLL_MS;
      } else if (res.ok) {
        const et = res.headers.get("ETag");
        if (et) state.etag = et;
        const snap = await res.json();
        state.online = true;
        state.lastPoll = "200 ok";
        state.backoff = POLL_MS;
        applySnapshot(snap);
      } else {
        /* show WHY (fixed reason strings from the server, e.g. unknown conv) */
        let reason = String(res.status);
        try {
          const j = await res.json();
          if (j && typeof j.error === "string") reason = j.error.slice(0, 40);
        } catch { /* body not JSON — keep the status code */ }
        failPoll(reason);
      }
    }
  } catch {
    failPoll("network");
  }
  setOffline(!state.online);
  polling = false;
  /* B4: an answer was just applied (or dropped stale) - fetch again at
   * once instead of waiting for the 3 s tick. */
  if (state.pendingPoll) { state.pendingPoll = false; schedulePoll(0); }
  else schedulePoll(state.backoff);
}

/* B4: force an immediate re-poll. If a poll is already in flight, a flag
 * makes it chain one more poll right after it finishes. */
function pollNow() {
  state.pendingPoll = true;
  clearTimeout(pollTimer);
  if (!polling) poll();
}

function failPoll(reason) {
  state.online = false;
  state.lastPoll = "fail: " + reason;
  state.offlineReason = reason || "";
  state.backoff = Math.min(MAX_BACKOFF_MS, (state.backoff || POLL_MS) * 2);
}

function schedulePoll(delay) {
  clearTimeout(pollTimer);
  if (document.visibilityState !== "visible") return;
  pollTimer = setTimeout(poll, delay);
}

/* ============================ diagnostics panel =============================
 * What did the entry point hand us? conv source, Telegram SDK presence,
 * initData presence/signature, last poll outcome — for verifying live launch
 * paths on-device (ⓘ button, or ?debug=1). DOM + textContent only (R7: no
 * inline scripts, no innerHTML from the network). */
const diag = (function buildDiag() {
  const el = $("diag");
  const btn = $("diag-btn");
  if (!el || !btn) return { open: () => {}, close: () => {} };
  const rows = [
    ["conv (sent)", () => state.conv || "-"],
    ["conv source", () => convSource + (convRaw ? "  raw=" + convRaw.slice(0, 48) : "")],
    ["Telegram SDK", () => (tg ? "present (" + (tg.platform || "unknown") + ")" : "absent (plain browser)")],
    ["initData", () => (state.initData ? "present (" + state.initData.length + " chars)" : "absent")],
    ["signature", () => {
      const r = parsedInitData.raw;
      if (!r) return "n/a";
      return r.get("signature") ? "ed25519" : r.get("hash") ? "hmac-sha256" : "none";
    }],
    ["user id", () => (parsedInitData.user && parsedInitData.user.id != null ? String(parsedInitData.user.id) : "-")],
    ["chat_type", () => (parsedInitData.raw && parsedInitData.raw.get("chat_type")) || "-"],
    ["chat_instance", () => {
      const c = parsedInitData.raw && parsedInitData.raw.get("chat_instance");
      return c ? c.slice(0, 24) + "…" : "-";
    }],
    ["url", () => location.href.slice(0, 90)],
    ["last poll", () => state.lastPoll || "-"],
    ["last write", () => state.lastWrite || "-"],
    ["last close", () => state.lastClose || "-"],
    ["showConfirm", () => (tg && typeof tg.showConfirm === "function") ? "sdk" : "none"],
  ];
  const cells = rows.map(([label, get]) => {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    el.appendChild(dt);
    el.appendChild(dd);
    return { dd, get };
  });
  const refresh = () => cells.forEach((c) => { c.dd.textContent = String(c.get()); });
  const open = () => { refresh(); el.hidden = false; };
  const close = () => { el.hidden = true; };
  btn.addEventListener("click", () => (el.hidden ? open() : close()));
  return { open, close };
})();
if (params.get("debug")) diag.open();

document.addEventListener("visibilitychange", () => {
  clearTimeout(pollTimer);
  if (document.visibilityState === "visible") poll(); /* resume = immediate */
});

const offlineEl = $("offline");
function setOffline(on) {
  offlineEl.hidden = !on;
  /* textContent, never innerHTML: the reason comes from the network */
  offlineEl.textContent = on && state.offlineReason ? L.offline + " · " + state.offlineReason : L.offline;
}

/* ============================ detail panel (R4) ============================ */
const panel = $("panel");
const pName = $("p-name"), pStatus = $("p-status"), pTask = $("p-task"),
  pUpdated = $("p-updated"), pResult = $("p-result"), pOpen = $("p-open"),
  lTask = $("l-task"), lUpdated = $("l-updated"), lResult = $("l-result"),
  lActivity = $("l-activity"), pActivity = $("p-activity"), pErr = $("p-err"),
  pRows = $("p-rows"), pQuestion = $("p-question"), pTaskbox = $("p-taskbox");

function fmtHMS(ms) {
  /* HH:MM:SS, local time, from a ms epoch (errorDetail.at) */
  if (ms == null || !isFinite(ms)) return "";
  const d = new Date(ms);
  const p2 = (n) => String(n).padStart(2, "0");
  return p2(d.getHours()) + ":" + p2(d.getMinutes()) + ":" + p2(d.getSeconds());
}

function openPanel(desk) {
  state.panelDeskId = desk.id;
  state.errorPanel = null;
  resetQuestion();
  refreshPanel();
  panel.hidden = false;
}
function openErrorPanel(detail) {
  /* A5: detail = { name, at (ms epoch | null), text (string | null) } */
  state.panelDeskId = null;
  state.errorPanel = detail;
  resetQuestion();
  refreshPanel();
  panel.hidden = false;
}
function closePanel() {
  state.panelDeskId = null;
  state.errorPanel = null;
  resetQuestion();
  panel.hidden = true;
}
$("p-close").addEventListener("click", (e) => { e.stopPropagation(); closePanel(); });
/* B4: a tap inside the question area must NOT dismiss the panel - stop the
 * click from bubbling to the document-level "tap outside" handler. The
 * buttons' own handlers still run first (bubbling order). */
pQuestion.addEventListener("click", (e) => e.stopPropagation());

function refreshErrorPanel() {
  const ep = state.errorPanel;
  /* restore the desk-mode chrome, then rewrite for the error layout */
  pStatus.hidden = false;
  pName.textContent = L.lastError;
  pStatus.textContent = L.failed;
  pStatus.dataset.status = "failed";
  lTask.textContent = L.worker;
  lUpdated.textContent = L.time;
  lResult.textContent = L.error;
  lActivity.hidden = true; pActivity.hidden = true;
  pTask.textContent = ep.name || L.empty;
  pUpdated.textContent = fmtHMS(ep.at) || L.empty;
  if (ep.text) {
    /* (c) the error tail, wrapped at word boundaries by CSS (pre-wrap) */
    pResult.hidden = true; lResult.hidden = false;
    pErr.hidden = false;
    pErr.textContent = ep.text;
    pErr.scrollTop = 0;
  } else {
    /* old server: lastError set but no errorDetail */
    pResult.hidden = false; lResult.hidden = false;
    pResult.textContent = L.noDetails;
    pErr.hidden = true;
  }
  pOpen.hidden = true;
  pTaskbox.hidden = true;
  pRows.hidden = false;
  resetQuestion();
}

function refreshPanel() {
  if (state.errorPanel) { refreshErrorPanel(); return; }
  const d = deskById(state.panelDeskId);
  if (!d) { closePanel(); return; }
  pStatus.hidden = false;
  pErr.hidden = true;
  pName.textContent = d.name;
  pStatus.textContent = L[d.status] || d.status;
  pStatus.dataset.status = d.status;

  /* B4: a waiting desk whose snapshot carries a prompt shows the answer
   * panel instead of the plain desk rows. */
  if (d.prompt) { enterQuestionMode(d); return; }
  if (state.qMode === "question" && state.qDeskId === d.id) {
    /* B8: the prompt vanished while the question was up - answered in chat */
    enterAnsweredMode(d); return;
  }
  if (state.qMode === "success" || state.qMode === "answered") {
    /* keep the transient line; its timer closes the panel */
    return;
  }
  enterNormalMode(d);
}

/* The plain desk layout (pre-B4 refreshPanel body, minus the chrome). */
function enterNormalMode(d) {
  /* restore desk-mode labels (the error panel rewrites the same dts) */
  pRows.hidden = false;
  lTask.textContent = L.task;
  lUpdated.textContent = L.updated;
  lResult.textContent = L.result;
  pResult.hidden = false; lResult.hidden = false; lTask.hidden = false; lUpdated.hidden = false;
  /* A4: full activity line under the status; row omitted when absent */
  const hasAct = d.status === "running" && typeof d.activity === "string" && d.activity.length > 0;
  lActivity.hidden = !hasAct; pActivity.hidden = !hasAct;
  if (hasAct) pActivity.textContent = d.activity;
  pTask.textContent = d.task || L.empty;
  pResult.textContent = d.lastResult || L.empty;
  pUpdated.textContent = d.updatedAt != null ? timeAgo(effNow() - d.updatedAt) : L.empty;
  pQuestion.hidden = true;
  state.qMode = "none";
  /* C1: the Manager desk gets a "Give a task" button while writes are
   * enabled (D-6); it opens the same task box as the whiteboard. */
  const isMgr = d.kind === "manager";
  if (isMgr && effectiveCanWrite()) {
    pTaskbox.hidden = false;
    pTaskbox.textContent = L.giveTask;
    pTaskbox.onclick = () => openTaskbox();
  } else {
    pTaskbox.hidden = true;
    pTaskbox.onclick = null;
  }
  /* ONE button (R4.2/R4.3 — read-only, no other controls): hidden when the
   * desk has no topicUrl (5.2); disabled with a tooltip on desktop. The
   * Manager desk never carries a topicUrl, so the two buttons never show
   * together. */
  if (!isMgr && d.topicUrl) {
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
  if (state.errorPanel) return; /* pUpdated shows the fixed HH:MM:SS here */
  const d = deskById(state.panelDeskId);
  if (d && d.updatedAt != null) pUpdated.textContent = timeAgo(effNow() - d.updatedAt);
}

/* ============================ question panel (B4) ============================
 * A waiting desk whose snapshot carries a prompt is answered from the panel
 * (spec B2/B3, D-3/D-5/D-6): a form shows one large button per option (plus a
 * "Type freely\u2026" flow when allowCustom), a permission shows "Allow once" /
 * "Reject" only (D-3 - "always" is never offered in the room). canWrite false
 * renders the question read-only (D-6). Answers go to POST /api/office/answer
 * with the raw initData in the X-Telegram-Init-Data header (D-2) and a fresh
 * requestId (B6); buttons stay disabled for 300 ms after a paint (the
 * accidental-tap guard, 5.5). #p-question is built with createElement +
 * textContent only - never innerHTML with server data (R7). */

function effectiveCanWrite() {
  return !!(state.snapshot && state.snapshot.canWrite) && !state.qForceReadOnly;
}
function qKeyOf(d) {
  const p = d.prompt;
  const w = effectiveCanWrite() ? "w" : "r";
  return p.id + ":" + (p.kind === "form" ? p.index : "p") + ":" + w;
}
function clearQCloseTimer() {
  if (state.qCloseTimer) { clearTimeout(state.qCloseTimer); state.qCloseTimer = null; }
}
function scheduleQClose(ms) {
  clearQCloseTimer();
  state.qCloseTimer = setTimeout(() => { state.qCloseTimer = null; closePanel(); }, ms);
}
function resetQuestion() {
  clearQCloseTimer();
  state.qMode = "none";
  state.qKey = null;
  state.qDeskId = null;
  state.qButtons = [];
  state.qCustomToggle = null;
  state.qCustomInput = null;
  state.qCustomSend = null;
  state.qStatusEl = null;
  state.qInFlight = false;
  state.qLocked = false;
  state.qGuardUntil = 0;
  state.qForceReadOnly = false;
  pQuestion.hidden = true;
  pQuestion.textContent = "";
}
/* Buttons live only once the 300 ms guard has expired and no POST is in
 * flight and the panel is not locked after a success. */
function syncQButtons() {
  const on = !state.qInFlight && !state.qLocked && Date.now() >= state.qGuardUntil;
  for (const b of state.qButtons) b.disabled = !on;
  if (state.qCustomInput) state.qCustomInput.disabled = state.qInFlight || state.qLocked;
}
function showQStatus(msg, cls) {
  const s = state.qStatusEl;
  if (!s) return;
  s.textContent = msg;
  s.className = "q-status" + (cls ? " " + cls : "");
}
function enterQuestionMode(d) {
  clearQCloseTimer();
  pRows.hidden = true;
  pOpen.hidden = true;
  pTaskbox.hidden = true;
  pQuestion.hidden = false;
  state.qLocked = false;
  const key = qKeyOf(d);
  if (key !== state.qKey || state.qDeskId !== d.id) {
    buildQuestionUI(d);
    state.qKey = key;
    state.qDeskId = d.id;
  }
  state.qMode = "question";
  syncQButtons();
}
function enterAnsweredMode(d) {
  /* B8: the prompt vanished from the snapshot while the question was up -
   * it was answered in chat. Lock the controls, show the "answered in chat"
   * label, and close the panel after ~2 s. */
  clearQCloseTimer();
  state.qLocked = true;
  state.qMode = "answered";
  for (const b of state.qButtons) b.disabled = true;
  if (state.qCustomInput) state.qCustomInput.disabled = true;
  if (!state.qStatusEl || !state.qStatusEl.isConnected) {
    const line = document.createElement("div");
    line.className = "q-status ok";
    pQuestion.appendChild(line);
    state.qStatusEl = line;
  }
  showQStatus(L.answeredInChat, "ok");
  scheduleQClose(2000);
}
function buildQuestionUI(d) {
  const p = d.prompt;
  const canWrite = effectiveCanWrite();
  pQuestion.textContent = "";
  state.qButtons = [];
  state.qCustomToggle = null;
  state.qCustomInput = null;
  state.qCustomSend = null;

  const addBtn = (label, extraCls, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "q-opt" + (extraCls ? " " + extraCls : "");
    b.textContent = label;
    b.addEventListener("click", onClick);
    pQuestion.appendChild(b);
    state.qButtons.push(b);
    return b;
  };
  const addReadOnly = () => {
    const ro = document.createElement("div");
    ro.className = "q-readonly";
    ro.textContent = L.readOnly;
    pQuestion.appendChild(ro);
  };

  if (p.kind === "form") {
    if (p.field && p.field.title) {
      const t = document.createElement("div");
      t.className = "q-title";
      t.textContent = p.field.title;
      pQuestion.appendChild(t);
    }
    if (canWrite) {
      for (const o of (p.field && p.field.options) || []) {
        addBtn(o.label, "", () => sendAnswer({ option: o.i }));
      }
      if (p.field && p.field.allowCustom) {
        state.qCustomToggle = addBtn(L.typeFreely, "q-custom-toggle", revealCustomInput);
      }
    } else addReadOnly();
  } else {
    /* permission: redacted text + exactly two buttons (D-3) */
    const t = document.createElement("div");
    t.className = "q-text";
    t.textContent = p.text || "";
    pQuestion.appendChild(t);
    if (canWrite) {
      addBtn(L.allowOnce, "", () => sendAnswer({ decision: "once" }));
      addBtn(L.reject, "q-reject", () => sendAnswer({ decision: "reject" }));
    } else addReadOnly();
  }

  const s = document.createElement("div");
  s.className = "q-status";
  pQuestion.appendChild(s);
  state.qStatusEl = s;

  /* 300 ms accidental-tap guard (5.5) */
  state.qGuardUntil = Date.now() + 300;
  state.qLocked = false;
  syncQButtons();
  setTimeout(syncQButtons, 300);
}
function revealCustomInput() {
  const toggle = state.qCustomToggle;
  if (!toggle || state.qCustomInput) return;
  const row = document.createElement("div");
  row.className = "q-custom-row";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "q-custom-input";
  input.maxLength = 500;
  const send = document.createElement("button");
  send.type = "button";
  send.className = "q-opt q-send";
  send.textContent = L.send;
  row.appendChild(input);
  row.appendChild(send);
  toggle.parentNode.insertBefore(row, toggle);
  toggle.remove();
  state.qButtons = state.qButtons.filter((b) => b !== toggle);
  state.qCustomToggle = null;
  state.qCustomInput = input;
  state.qCustomSend = send;
  state.qButtons.push(send);
  send.addEventListener("click", submitCustom);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); submitCustom(); }
  });
  input.focus();
  syncQButtons();
}
function submitCustom() {
  const v = state.qCustomInput ? state.qCustomInput.value.trim() : "";
  if (!v) return;
  sendAnswer({ text: v });
}
/* B6/D-7: a fresh id per request so a replayed body does nothing twice. */
function newRequestId() {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch { /* fall through to the Math.random fallback */ }
  return "req-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}
/* Telegram HapticFeedback - in-SDK only; desktop has no window.Telegram. */
function haptic(ok) {
  const h = tg && tg.HapticFeedback;
  if (!h) return;
  try {
    if (ok) {
      if (typeof h.notificationOccurred === "function") h.notificationOccurred("success");
    } else if (typeof h.errorOccurred === "function") {
      h.errorOccurred();
    } else if (typeof h.notificationOccurred === "function") {
      h.notificationOccurred("error");
    }
  } catch { /* haptics are best-effort */ }
}
async function sendAnswer(choice) {
  if (state.qInFlight || state.qLocked) return;
  const d = deskById(state.panelDeskId);
  const p = d && d.prompt;
  if (!p) return;

  if (state.mockMode) {
    /* mock mode: the buttons must not hit the network - show a short note */
    showQStatus(L.mockNotSent, "warn");
    return;
  }

  state.qInFlight = true;
  state.lastWrite = "answer: fetching";
  syncQButtons();
  const body = { conv: state.conv, promptId: p.id, requestId: newRequestId() };
  if (p.kind === "form") body.index = p.index;
  Object.assign(body, choice); /* exactly one of option | text | decision */

  try {
    const res = await fetch("/api/office/answer", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        /* D-2: initData in the header, never the URL */
        "x-telegram-init-data": state.initData,
      },
      body: JSON.stringify(body),
    });
    let data = {};
    try { data = await res.json(); } catch { /* non-JSON body */ }
    state.lastWrite = "answer: status=" + res.status + " code=" + (data.code || data.result || "-");
    state.qInFlight = false;
    if (res.status === 200) {
      haptic(true);
      if (data.result === "next_field") {
        /* keep the panel open; the re-poll repaints the next field */
        pollNow();
      } else {
        /* "submitted" | "answered" */
        state.qLocked = true;
        syncQButtons();
        showQStatus(L.answerSent, "ok");
        state.qMode = "success";
        scheduleQClose(700);
        pollNow();
      }
    } else if (res.status === 409) {
      /* stale - the re-poll repaints the current state */
      haptic(false);
      pollNow();
    } else if (res.status === 403 && data.code === "writes_disabled") {
      /* D-6: the server says writes are off - repaint read-only */
      state.qForceReadOnly = true;
      state.qKey = null; /* force a rebuild */
      const d2 = deskById(state.panelDeskId);
      if (d2 && d2.prompt) enterQuestionMode(d2);
    } else {
      /* 400/401/413/500 - the prompt may have vanished in a race */
      haptic(false);
      closePanel();
      pollNow();
    }
  } catch {
    state.lastWrite = "answer: network-error";
    state.qInFlight = false;
    haptic(false);
    closePanel();
    pollNow();
  }
  syncQButtons();
}

/* ============================ task box (C1-C7) ============================
 * Give the Manager a task from the room (spec C1-C8, D-2/D-5/D-6, 5.3/5.5).
 * The box is a FIXED modal overlay (5.5: the in-app keyboard can scroll the
 * canvas; a fixed overlay stays put). Opened from the whiteboard OR the
 * Manager panel's "Give a task" button - both call openTaskbox(). While it
 * is open the desk panel is left in place (visually behind the backdrop)
 * and is NOT dismissed, so it is still there when the box closes; the
 * document "tap outside" handler is suppressed meanwhile. Taps INSIDE the
 * card must not dismiss it (stopPropagation), consistent with B4.
 *
 * Send (C3/D-2/5.3): Telegram's native showConfirm first when the SDK is
 * present (D2; a plain desktop browser sends without an extra confirm),
 * then POST /api/office/task with { conv, text, requestId } and the raw
 * initData in the X-Telegram-Init-Data header. Results (C5): 200 sent ->
 * "Sent" for ~1 s; 200 queued -> "Queued, position N" (1-based, as
 * delivered) for ~1.5 s - both close the box and re-poll immediately;
 * 429 -> the server's retry time, box stays open (the draft is kept);
 * 403 writes_disabled -> hide whiteboard + button (D-6), close;
 * 400/401/409/413/500 -> close + re-poll. Haptics: success on accepted,
 * error on failure (B4's haptic()). Static DOM + textContent only (R7). */
const tbEl = $("taskbox");
const tbCard = tbEl && tbEl.querySelector(".tb-card");
const tbText = $("tb-text");
const tbCount = $("tb-count");
const tbStatus = $("tb-status");
const tbSend = $("tb-send");
const tbCancel = $("tb-cancel");
const tbCloseBtn = $("tb-close");

function tbLen() { return Array.from(tbText.value).length; }
function updateTbCount() {
  if (!tbCount) return;
  /* code points, the same unit the server counts (C2) */
  tbCount.textContent = tbLen() + "/2000 " + L.chars;
}
function tbValid() { return tbText.value.trim().length > 0; } /* D6: >= 1 non-space char */
function syncTbButtons() {
  if (!tbSend) return;
  tbSend.disabled = !state.taskboxOpen || state.tbInFlight || state.tbLocked || !tbValid();
}
function showTbStatus(msg, cls) {
  if (!tbStatus) return;
  tbStatus.textContent = msg;
  tbStatus.className = "tb-status" + (cls ? " " + cls : "");
}
function openTaskbox() {
  if (!state.taskboxOpen && !effectiveCanWrite()) return; /* D-6 */
  state.taskboxOpen = true;
  tbEl.hidden = false;
  tbText.value = "";
  updateTbCount();
  showTbStatus("", "");
  state.tbInFlight = false;
  state.tbLocked = false;
  if (state.tbCloseTimer) { clearTimeout(state.tbCloseTimer); state.tbCloseTimer = null; }
  syncTbButtons();
  /* focus after the box is visible, so the in-app keyboard can open */
  requestAnimationFrame(() => { try { tbText.focus(); } catch { /* no-op */ } });
}
function closeTaskbox(reason) {
  state.lastClose = reason || "other";
  state.taskboxOpen = false;
  if (state.tbCloseTimer) { clearTimeout(state.tbCloseTimer); state.tbCloseTimer = null; }
  state.tbInFlight = false;
  state.tbLocked = false;
  tbEl.hidden = true;
}
async function sendTask() {
  /* first act: leave a trace BEFORE any guard, so a dead tap is
     diagnosable (2026-12-09: lastWrite "-" could not tell empty-text
     from a tap that never reached the handler). */
  state.lastWrite = "task: handler";
  if (state.tbInFlight) { state.lastWrite = "task: guard-inflight"; return; }
  if (state.tbLocked) { state.lastWrite = "task: guard-locked"; return; }
  const text = tbText.value;
  if (!text.trim()) {
    /* D6 - was a silent return; now says why the Send did nothing. */
    state.lastWrite = "task: guard-empty";
    showTbStatus(L.needText, "warn");
    return;
  }
  if (state.mockMode) {
    /* mock mode: no network - show a short note (B4 pattern) */
    showTbStatus(L.mockNotSent, "warn");
    return;
  }
  /* D2: Telegram's native confirm before a write; desktop has no SDK. */
  state.lastWrite = "task: confirm";
  if (tg && typeof tg.showConfirm === "function") {
    let ok = false;
    try { ok = await tg.showConfirm(L.confirmTask, L.send); } catch { ok = true; }
    if (!ok) { state.lastWrite = "task: confirm-cancelled"; return; }
  }
  state.lastWrite = "task: fetching";
  state.tbInFlight = true;
  syncTbButtons();
  showTbStatus("", "");
  const body = { conv: state.conv, text, requestId: newRequestId() };
  try {
    const res = await fetch("/api/office/task", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        /* D-2: initData in the header, never the URL */
        "x-telegram-init-data": state.initData,
      },
      body: JSON.stringify(body),
    });
    let data = {};
    try { data = await res.json(); } catch { /* non-JSON body */ }
    state.lastWrite = "task: status=" + res.status + " code=" + (data.code || data.result || "-");
    state.tbInFlight = false;
    if (res.status === 200) {
      haptic(true);
      state.tbLocked = true;
      syncTbButtons();
      if (data.result === "queued") {
        showTbStatus(L.queuedPos + " " + (data.position != null ? data.position : 1), "ok");
        state.tbCloseTimer = setTimeout(() => { closeTaskbox("queued"); pollNow(); }, 1500);
      } else {
        showTbStatus(L.sent, "ok");
        state.tbCloseTimer = setTimeout(() => { closeTaskbox("sent"); pollNow(); }, 1000);
      }
    } else if (res.status === 429) {
      /* C6: rate limited - keep the box open so the draft is not lost */
      haptic(false);
      const sec = data.retryAfterSec != null ? Math.ceil(data.retryAfterSec) : "";
      showTbStatus(L.rateLimit + (sec !== "" ? " " + sec + "s" : ""), "warn");
      syncTbButtons();
    } else if (res.status === 403 && data.code === "writes_disabled") {
      /* D-6: writes off - hide the whiteboard + button, close the box */
      state.qForceReadOnly = true;
      closeTaskbox("writes_disabled");
      if (state.panelDeskId) refreshPanel();
    } else {
      /* 400/401/409/413/500 - show the failure, then close + refresh
         (was a SILENT immediate close - 2026-12-09: a rejected send and
         "nothing happened" were indistinguishable on the phone). */
      haptic(false);
      showTbStatus(L.sendFailed + " (" + res.status + ")", "warn");
      state.tbCloseTimer = setTimeout(() => { closeTaskbox("status=" + res.status); pollNow(); }, 1500);
    }
  } catch {
    state.lastWrite = "task: network-error";
    state.tbInFlight = false;
    haptic(false);
    showTbStatus(L.sendFailed + " (network)", "warn");
    state.tbCloseTimer = setTimeout(() => { closeTaskbox("network"); pollNow(); }, 1500);
  }
  syncTbButtons();
}
/* Wiring: taps INSIDE the card never dismiss the box (B4 pattern); a tap on
 * the backdrop (the overlay itself) closes it. */
if (tbCard) tbCard.addEventListener("click", (e) => e.stopPropagation());
if (tbEl) tbEl.addEventListener("click", (e) => { if (e.target === tbEl) closeTaskbox("backdrop"); });
if (tbCloseBtn) tbCloseBtn.addEventListener("click", (e) => { e.stopPropagation(); closeTaskbox("x"); });
if (tbCancel) tbCancel.addEventListener("click", (e) => { e.stopPropagation(); closeTaskbox("cancel"); });
if (tbSend) tbSend.addEventListener("click", (e) => { e.stopPropagation(); sendTask(); });
if (tbText) tbText.addEventListener("input", () => { updateTbCount(); syncTbButtons(); });
/* Static labels, once (R7: textContent only); app language is fixed at load. */
if (tbText) tbText.placeholder = L.taskPlaceholder;
if (tbCancel) tbCancel.textContent = L.cancel;
if (tbSend) tbSend.textContent = L.send;
if ($("tb-title")) $("tb-title").textContent = L.newTask;
updateTbCount();

/* ============================ hit-testing (5.4) ============================ */
canvas.addEventListener("click", (e) => {
  e.stopPropagation(); /* keep the document-level "tap outside" handler off */
  const r = canvas.getBoundingClientRect();
  const x = (e.clientX - r.left) * SPRITES.W / r.width;
  const y = (e.clientY - r.top) * SPRITES.H / r.height;
  /* D9: the LAST ERROR wall screen is tappable when it carries an error.
   * C1: the "+ New task" whiteboard (taskbox) opens the task box while
   * writes are enabled (D-6); when off it is not drawn, so the tap is a
   * tap-outside. The other real screens are display-only (R6.3) — a tap on
   * them is a tap-outside for the panel, like the floor. */
  const wall = state.snapshot && state.snapshot.wall;
  if (SPRITES.WALL_HITS) {
    for (const h of SPRITES.WALL_HITS) {
      if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) {
        if (h.real === "taskbox") {
          if (effectiveCanWrite()) openTaskbox(); else closePanel();
          return;
        }
        if (h.real === "lasterr" && wall && wall.lastError) {
          const det = wall.errorDetail;
          openErrorPanel({
            name: (det && det.name) || wall.lastError,
            at: det && det.at != null ? det.at : null,
            text: det && typeof det.text === "string" && det.text ? det.text : null,
          });
          return;
        }
        closePanel();
        return;
      }
    }
  }
  /* R3.4: the ◀/▶ page arrows sit in the corridor; checked BEFORE the desk
   * hits so they can never shadow a desk tap. An arrow is only active off
   * the first/last page (the other one is not drawn). */
  const totalPages = state.snapshot ? Math.max(1, Math.ceil(state.snapshot.desks.length / 8)) : 1;
  if (SPRITES.ARROW_HITS) {
    const prev = SPRITES.ARROW_HITS.prev, next = SPRITES.ARROW_HITS.next;
    if (state.page > 0 && x >= prev.x && x < prev.x + prev.w && y >= prev.y && y < prev.y + prev.h) {
      state.page--;
      assignPageSeats();
      closePanel();
      return;
    }
    if (state.page < totalPages - 1 && x >= next.x && x < next.x + next.w && y >= next.y && y < next.y + next.h) {
      state.page++;
      assignPageSeats();
      closePanel();
      return;
    }
  }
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
  if (state.taskboxOpen) return; /* the modal overlay owns the screen */
  if (state.panelDeskId || state.errorPanel) closePanel(); /* tap outside */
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
  const dt = Math.min(250, ts - lastDraw);
  lastDraw = ts;
  const snap = state.snapshot;
  const deskAt = new Array(8).fill(null);
  if (snap) {
    const bySlot = new Map();
    const visible = new Set();
    for (const [id, slot] of state.slotAssign) if (slot < 8) bySlot.set(slot, id);
    for (const [slot, id] of bySlot) {
      const d = deskById(id);
      if (!d) continue;
      const doneAt = state.doneAt.get(id);
      d.__doneYoung = doneAt != null && effNow() - doneAt < DONE_MS;
      deskAt[slot] = d;
      visible.add(d.id);
    }
    /* A3: drop bubble fade state for desks that are no longer displayed */
    for (const id of [...state.bubbleSeen.keys()]) {
      if (!visible.has(id)) state.bubbleSeen.delete(id);
    }
  }
  /* R5.2: parked when ANY desk is running or waiting; bot.busy additionally
   * catches running desks hidden behind the 20-session serialisation cap. */
  const parked = !!snap && (snap.bot.busy ||
    snap.desks.some((d) => d.status === "running" || d.status === "waiting"));
  updateBot(dt, parked);
  SPRITES.drawRoom(ctx, {
    t: ts,
    reduce: state.reduceMotion,
    fontReady: state.fontReady,
    deskAt,
    more: (snap && snap.more) || 0,
    /* R3.4: the room pages the desk list 8 per page; the arrows + "p/q"
     * placard only render while more > 0. */
    page: state.page,
    totalPages: snap ? Math.max(1, Math.ceil(snap.desks.length / 8)) : 1,
    /* R6.1: real wall values; now is extrapolated so MISSION ticks between
     * polls (same trick as the detail panel's "2m ago"). */
    wall: snap ? {
      agentsOn: snap.wall.agentsOn, agentsRunning: snap.wall.agentsRunning,
      missionSince: snap.wall.missionSince, lastError: snap.wall.lastError,
      now: effNow(),
    } : null,
    bot,
    /* C1/D-6: the "+ New task" whiteboard is drawn only while writes are
     * enabled (the 403 force-readonly flag included). */
    canWrite: effectiveCanWrite(),
  });
  if (state.panelDeskId) refreshPanelTimes();
}


/* ============================ go ============================ */
$("l-task").textContent = L.task;
$("l-updated").textContent = L.updated;
$("l-result").textContent = L.result;
$("l-activity").textContent = L.activity;
setOffline(false);
requestAnimationFrame(frame);
poll(); /* first poll immediately (also renders the first mock frame) */
