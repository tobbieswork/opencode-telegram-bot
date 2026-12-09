/*
 * sprites.js — the office room, all art drawn in code (spec:
 * docs/sdd/office-view.md — decision 11, R3, R5.3, R6.2, R7, 5.4).
 *
 * Plain ES2020+ JS, no dependencies, no build step. Loaded by index.html
 * BEFORE app.js; exposes `window.OfficeSprites`.
 *
 * Pixel font (R7.3):
 *   Name    : "Press Start 2P" (Cody/CodeMan38, 2011-2012)
 *   License : SIL Open Font License 1.1 (OFL-1.1) — free for any use
 *   Source  : https://fonts.google.com/specimen/Press+Start+2P
 *   File    : fonts/PressStart2P-Regular.woff2 (latin subset, 12.5 KB),
 *             fetched from fonts.gstatic.com/s/pressstart2p/v16/
 *             e3t4euO8T-267oIAQAu6jDQyK3nVivM.woff2
 *   Use     : at its native 8px for wall-screen captions and the "+N MORE"
 *             tile. Name plates (up to 12 chars, R3.7) use the built-in 3x5
 *             bitmap table below — 12 glyphs cannot fit a 96px desk cell at
 *             8px, and the task allows drawn 3-5px glyphs for plates/wall
 *             text. drawText() falls back to the bitmap while the woff2 is
 *             still loading.
 *
 * Layout (internal resolution 384x448, portrait, spec R7.1/R7.4):
 *   wall y 0..75 (6 wall screens: 3 real R6.1 + 3 decorative, + coffee prop)
 *   floor y 76..311, checker tiles, a carpet under each desk row
 *   8 desk slots, 2 rows of 4 (spec decision 8): back row y0=104, front y0=214
 *   lounge y 312..447 (decoration only): bookshelf, water cooler, sofa on a
 *   rug, coffee table, floor lamp, server rack, vending machine, plants
 *   "+N MORE" placard: bottom-right lounge corner (R3.4)
 */
(function (global) {
  "use strict";

  /* Portrait-friendly 384x448 (was 384x256): fills a phone screen instead of
   * a letterboxed strip, with wider corridors and a lounge (y 312..447). */
  const W = 384, H = 448, WALL_H = 76;
  const LOUNGE_Y = 312;

  /* ---- palette: the room is dark in BOTH Telegram themes (R7.2) ---- */
  const PALETTE = {
    roomBg: "#10141f",
    wall: "#1d2537",
    wallTrim: "#2a3550",
    base: "#12182a",
    floorA: "#1a2133",
    floorB: "#171d2e",
    floorLine: "#131928",
    screenOff: "#0a0e18",
    screenIdle: "#16203a",
    frame: "#39456b",
    frameDim: "#2c3554",
    table: "#4c3d2e",
    tableHi: "#5d4b38",
    tableLeg: "#3a2f24",
    chair: "#333e5e",
    chairLeg: "#232c44",
    skin: "#e6b98d",
    text: "#dfe7ff",
    textDim: "#8fa0c7",
    gold: "#ffd76a",
    green: "#35d463",
    greenHi: "#7ded9d",
    greenBg: "#0d2417",
    greenDone: "#2fbf4f",
    amber: "#ffb020",
    amberDim: "#8a5a10",
    red: "#d63a3f",
    bubble: "#e8edf7",
    shadow: "rgba(0,0,0,0.35)",
    cup: "#c8d2e8",
    plate: "#0d1120",
    bubbleBg: "#0c1120",
    bubbleEdge: "#5a6b95",
    bubbleText: "#dfe7ff",
  };

  /* ---- 12 character colours, picked by a hash of the desk id (5.4) ---- */
  const COLORS = [
    "#e8804c", "#d9b23c", "#9bc53d", "#4cc38a",
    "#3db8d4", "#5c8ce0", "#8a6fd8", "#c46bc4",
    "#e06c8a", "#d46a5a", "#a08a6a", "#7d8ca3",
  ];

  /* ---- 3x5 bitmap font (A-Z, 0-9, "?!:+-. ") for name plates & fallback ---- */
  const FONT3X5 = {
    "A": [2, 5, 7, 5, 5], "B": [6, 5, 6, 5, 6], "C": [3, 4, 4, 4, 3],
    "D": [6, 5, 5, 5, 6], "E": [7, 4, 6, 4, 7], "F": [7, 4, 6, 4, 4],
    "G": [3, 4, 5, 5, 3], "H": [5, 5, 7, 5, 5], "I": [7, 2, 2, 2, 7],
    "J": [1, 1, 1, 5, 2], "K": [5, 6, 4, 6, 5], "L": [4, 4, 4, 4, 7],
    "M": [5, 7, 7, 5, 5], "N": [7, 5, 5, 5, 5], "O": [2, 5, 5, 5, 2],
    "P": [6, 5, 6, 4, 4], "Q": [2, 5, 5, 5, 7], "R": [6, 5, 6, 6, 5],
    "S": [3, 4, 2, 1, 6], "T": [7, 2, 2, 2, 2], "U": [5, 5, 5, 5, 7],
    "V": [5, 5, 5, 5, 2], "W": [5, 5, 7, 7, 5], "X": [5, 5, 2, 5, 5],
    "Y": [5, 5, 2, 2, 2], "Z": [7, 1, 2, 4, 7],
    "0": [2, 5, 5, 5, 2], "1": [2, 6, 2, 2, 7], "2": [2, 5, 2, 4, 7],
    "3": [7, 4, 2, 4, 7], "4": [5, 5, 7, 4, 4], "5": [7, 4, 6, 1, 6],
    "6": [3, 4, 6, 5, 3], "7": [7, 1, 2, 2, 2], "8": [2, 5, 2, 5, 2],
    "9": [2, 5, 3, 1, 6],
    "?": [2, 5, 2, 0, 2], "!": [2, 2, 2, 0, 2], ":": [0, 2, 0, 2, 0],
    "…": [0, 0, 0, 0, 7],
    "+": [0, 2, 7, 2, 0], "-": [0, 0, 7, 0, 0], ".": [0, 0, 0, 0, 2],
    " ": [0, 0, 0, 0, 0],
    /* R3.4 paging arrows (bitmap fallback for the 8px font) */
    "<": [4, 6, 7, 6, 4], /* left triangle */
    ">": [1, 3, 7, 3, 1], /* right triangle */
  };

  /* ---- slot geometry (2 rows of 4, 96px cells) ---- */
  const ROW_Y = [104, 214];
  const SLOT_X = (i) => (i % 4) * 96 + 8;
  const SLOT_Y = (i) => ROW_Y[i >> 2];
  /* Hit rects for the detail panel (R4): desk area incl. name plate. */
  const SLOT_HITS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
    x: SLOT_X(i) + 2, y: SLOT_Y(i) - 4, w: 76, h: 54,
  }));

  /* R5.1: desk rectangles the BOT must never cross — the hit rects ARE the
   * desk footprint for collision (exported for the walk logic in app.js). */
  const DESK_RECTS = SLOT_HITS;

  /* R3.4 paging arrows: hit rects in the corridor between the two desk rows
   * (the bare-floor band between the carpets, y 158..206), at the room's
   * left/right edges. They never overlap a desk hit rect, and app.js checks
   * them BEFORE the desk hits so they can never shadow a desk tap. */
  const ARROW_HITS = {
    prev: { x: 0, y: 160, w: 26, h: 44 },
    next: { x: 358, y: 160, w: 26, h: 44 },
  };
  /* R5.2/R5.3: the BOT's parked feet position, at the coffee machine
   * (wall-mounted above the left of the back row). Also a walk waypoint. */
  const COFFEE_POS = { x: 31, y: 80 };

  /* ---- tiny helpers ---- */
  function px(ctx, x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x | 0, y | 0, w, h);
  }

  /* djb2-ish hash: a desk keeps its colour across polls (5.4). */
  function hashId(id) {
    let h = 5381;
    for (let i = 0; i < id.length; i++) h = ((h << 5) + h + id.charCodeAt(i)) | 0;
    return h >>> 0;
  }
  function deskColors(id) {
    const h = hashId(id);
    return { shirt: COLORS[h % COLORS.length], hair: COLORS[(h >> 5) % COLORS.length] };
  }

  /* ---- text ----
   * fontReady flag is set by app.js once the woff2 has loaded. */
  let fontReady = false;
  function setFontReady(v) { fontReady = !!v; }

  function textWidth3(text, scale) {
    scale = scale || 1;
    return Math.max(0, text.length * 4 * scale - scale);
  }

  function drawBitmapText(ctx, text, x, y, color, scale) {
    scale = scale || 1;
    let cx = x | 0;
    for (let i = 0; i < text.length; i++) {
      const g = FONT3X5[text[i].toUpperCase()];
      if (g) {
        for (let r = 0; r < 5; r++) {
          const row = g[r];
          for (let c = 0; c < 3; c++) {
            if (row & (1 << (2 - c))) px(ctx, cx + c * scale, y + r * scale, scale, scale, color);
          }
        }
      }
      cx += 4 * scale;
    }
    return cx - (x | 0);
  }

  /* 8px Press Start 2P when available, else the 3x5 bitmap (scale 1).
   * Press Start 2P advances 1em per glyph, so width = 8*len. */
  function drawText(ctx, text, x, y, color, use8px, align) {
    const t = String(text).toUpperCase();
    if (use8px && fontReady) {
      ctx.font = "8px 'Press Start 2P'";
      ctx.textBaseline = "top";
      ctx.textAlign = "left";
      ctx.fillStyle = color;
      const w = t.length * 8;
      const ox = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
      ctx.fillText(t, ox | 0, y | 0);
      return w;
    }
    const w = textWidth3(t, 1);
    const ox = align === "center" ? x - (w >> 1) : align === "right" ? x - w : x;
    drawBitmapText(ctx, t, ox, y, color, 1);
    return w;
  }

  /* ---- floor & wall ---- */
  function drawFloor(ctx) {
    px(ctx, 0, WALL_H, W, H - WALL_H, PALETTE.floorA);
    for (let ty = 0; ty < H - WALL_H; ty += 16) {
      for (let tx = ((ty / 16) & 1) ? 8 : 0; tx < W; tx += 32) {
        px(ctx, tx, WALL_H + ty, 16, 16, PALETTE.floorB);
      }
    }
    px(ctx, 0, WALL_H, W, 1, PALETTE.floorLine);
  }

  /* ---- wall screens (R6) ----
   * Three screens carry REAL values from the snapshot (R6.1, wired by O6):
   * AGENTS / MISSION / LAST ERROR. VOYAGER / ISS / COMMS stay decorative
   * (R6.2): fixed in-world names, fixed fake loops — they must never look
   * like real bot data (R6.3: no tokens, chat ids or file paths in them).
   * x/w are the INNER rect; the frame is drawn 2px outside it. All text is
   * the 3x5 bitmap (legible at 1x on the 384px wall). */
  const WALL_SCREENS = [
    { x: 48,  w: 56, label: "AGENTS",     real: "agents",  tint: "#0f2430", fg: "#5cd6e8", fgDim: "#2a7d92" },
    { x: 113, w: 56, label: "MISSION",    real: "mission", tint: "#12351f", fg: "#3fae67", fgDim: "#1d6b3a" },
    { x: 178, w: 56, label: "LAST ERROR", real: "lasterr", tint: "#2e1512", fg: "#d66a5a", fgDim: "#8a3a30" },
    /* C1: "+ New task" whiteboard — the first free (decorative) wall slot,
     * repurposed from VOYAGER. Real + tappable like LAST ERROR (A3 pattern);
     * drawn only while canWrite (D-6), in drawWhiteboard(). */
    { x: 243, w: 40, label: "+ NEW TASK", real: "taskbox", tint: "#eef2fa", fg: "#1d2537", fgDim: "#5a6b95" },
    { x: 292, w: 40, label: "ISS",        tint: "#101f38", fg: "#5c8ce0", fgDim: "#2f4c85" },
    { x: 341, w: 40, label: "COMMS",      tint: "#2e2410", fg: "#d9a13c", fgDim: "#8a6a25" },
  ];

  /* Tappable wall screens (A3/D9, C1): the 2px frame rect of each REAL
   * screen. LAST ERROR opens the error panel (app.js); the TASKBOX whiteboard
   * opens the task box (C1, only while canWrite); the other real screens are
   * display-only (R6.3) and tapping them just closes any open panel. */
  const WALL_HITS = WALL_SCREENS.filter((s) => s.real).map((s) => ({
    real: s.real, x: s.x - 2, y: 10, w: s.w + 4, h: 44,
  }));

  /* R6.1 MISSION: "12M 30S" / "1H 05M", or IDLE. Ticks between polls from
   * the extrapolated now (same trick as the detail panel's "2m ago"). */
  function missionLabel(wall) {
    const ms = Math.max(0, (wall.now || 0) - wall.missionSince);
    const m = Math.floor(ms / 60000);
    if (m >= 60) return Math.floor(m / 60) + "H " + String(m % 60).padStart(2, "0") + "M";
    return m + "M " + String(Math.floor(ms / 1000) % 60).padStart(2, "0") + "S";
  }

  /* R6.1 LAST ERROR: at most 2 lines of maxChars (the server already cut +
   * redacted the value; nothing else from the snapshot is echoed). */
  function wrapWallText(text, maxChars) {
    const s = String(text).toUpperCase();
    if (s.length <= maxChars) return [s];
    if (s.length <= maxChars * 2) return [s.slice(0, maxChars), s.slice(maxChars)];
    return [s.slice(0, maxChars), s.slice(maxChars, maxChars * 2 - 1) + "."];
  }

  /* Centre-aligned 3x5 bitmap body lines: two lines at y 24/32, one at 29. */
  function drawScreenLines(ctx, x0, iw, lines, color) {
    const y0 = lines.length > 1 ? 24 : 29;
    for (let i = 0; i < lines.length; i++) {
      const ln = String(lines[i]);
      const w = Math.max(0, ln.length * 4 - 1);
      drawBitmapText(ctx, ln, x0 + ((iw - w) >> 1), y0 + i * 8, color, 1);
    }
  }

  /* C1: the "+ New task" whiteboard (repurposes the decorative VOYAGER wall
   * slot). A white CTA surface, deliberately distinct from the dark monitor
   * screens: metal frame, white board, a 3x5 "+ NEW TASK" label, faint note
   * lines and a marker tray. It carries NO snapshot data (R6.3) - it is a
   * pure tap target that opens the task box (app.js). Drawn only while
   * canWrite (D-6). Frame/inner rects match the other wall screens:
   * frame (x0-2, 10, iw+4, 44), surface (x0, 12, iw, 40). */
  function drawWhiteboard(ctx, x0, iw) {
    px(ctx, x0 - 2, 10, iw + 4, 44, "#8fa0c7");   /* metal frame (2px) */
    px(ctx, x0 - 1, 11, iw + 2, 42, "#5a6b95");
    px(ctx, x0, 12, iw, 40, "#eef2fa");           /* white board */
    const label = "+ NEW TASK";
    const lw = Math.max(0, label.length * 4 - 1);
    drawBitmapText(ctx, label, x0 + ((iw - lw) >> 1), 20, "#1d2537", 1);
    px(ctx, x0 + 5, 32, iw - 10, 1, "#b9c6e0");   /* faint note lines */
    px(ctx, x0 + 5, 38, iw - 14, 1, "#b9c6e0");
    px(ctx, x0 + 2, 48, iw - 4, 2, "#5a6b95");    /* marker tray */
    px(ctx, x0 + 8, 47, 6, 1, "#d63a3f");        /* a marker resting on it */
  }

  function drawWall(ctx, t, reduce, wall, canWrite) {
    px(ctx, 0, 0, W, WALL_H, PALETTE.wall);
    px(ctx, 0, 0, W, 2, PALETTE.wallTrim);
    px(ctx, 0, WALL_H - 4, W, 4, PALETTE.base);
    for (let x = 64; x < W; x += 64) px(ctx, x, 2, 1, WALL_H - 6, PALETTE.wallTrim);

    /* Wall screens: 3 real (R6.1) + the taskbox whiteboard (C1) + 2
     * decorative fake loops (R6.2). */
    for (const s of WALL_SCREENS) {
      const x0 = s.x, iw = s.w;
      if (s.real === "taskbox") {
        /* C1/D-6: the whiteboard is drawn only while writes are enabled. */
        if (canWrite) drawWhiteboard(ctx, x0, iw);
        continue;
      }
      px(ctx, x0 - 2, 10, iw + 4, 44, PALETTE.frameDim);
      px(ctx, x0, 12, iw, 40, s.tint);
      const lw = Math.max(0, s.label.length * 4 - 1);
      drawBitmapText(ctx, s.label, x0 + ((iw - lw) >> 1), 14, s.fg, 1);
      px(ctx, x0 + 4, 21, iw - 8, 1, s.fgDim);
      if (s.real === "agents") {
        const c = wall && wall.agentsRunning > 0 ? s.fg : s.fgDim;
        drawScreenLines(ctx, x0, iw, wall
          ? [wall.agentsOn + " ON", wall.agentsRunning + " RUNNING"] : ["..."], c);
      } else if (s.real === "mission") {
        const c = wall && wall.missionSince ? s.fg : s.fgDim;
        drawScreenLines(ctx, x0, iw, [wall
          ? (wall.missionSince ? missionLabel(wall) : "IDLE") : "..."], c);
      } else if (s.real === "lasterr") {
        const c = wall && wall.lastError ? s.fg : s.fgDim;
        drawScreenLines(ctx, x0, iw, wall && wall.lastError
          ? wrapWallText(wall.lastError, 14) : [wall ? "NONE" : "..."], c);
      } else if (s.label === "VOYAGER") {
        for (let i = 0; i < 3; i++) {
          if (reduce || ((t / 400 | 0) + i) % 3 !== 0) {
            px(ctx, x0 + 6 + i * 9, 26, 2, 2, s.fg);
          }
        }
        px(ctx, x0 + 4 + (reduce ? 7 : (t / 80 | 0) % 15), 36, 14, 1, s.fgDim);
      } else if (s.label === "ISS") {
        const a = (reduce ? 90 : (t / 600 | 0) * 6) * (Math.PI / 180);
        px(ctx, x0 + 17 + Math.round(13 * Math.sin(a)), 34 + Math.round(6 * Math.cos(a)), 2, 2, s.fg);
        px(ctx, x0 + 17 + Math.round(-13 * Math.sin(a)), 34 + Math.round(-6 * Math.cos(a)), 2, 2, s.fgDim);
      } else { /* COMMS */
        for (let i = 0; i < 4; i++) {
          const hgt = reduce ? 6 : 3 + ((t / 200 | 0) + i * 2) % 10;
          px(ctx, x0 + 4 + i * 8, 46 - hgt, 5, hgt, i % 2 ? s.fg : s.fgDim);
        }
      }
    }

    /* Coffee machine prop (wall-mounted, left side). */
    px(ctx, 20, 14, 22, 2, PALETTE.wallTrim);
    px(ctx, 20, 16, 22, 26, PALETTE.frame);
    px(ctx, 24, 20, 14, 6, PALETTE.screenOff);
    px(ctx, 36, 20, 2, 2, reduce || (t % 800 < 400) ? PALETTE.green : PALETTE.red);
    px(ctx, 28, 42, 6, 3, PALETTE.frameDim);
    px(ctx, 27, 45, 8, 6, PALETTE.cup);
    px(ctx, 28, 46, 6, 1, "#4a2f1d");
    if (!reduce) {
      const s = (t / 350 | 0) % 3;
      px(ctx, 30, 42 - s, 1, 1, "#7c8aa5");
      px(ctx, 32, 41 - ((s + 1) % 3), 1, 1, "#7c8aa5");
    }
  }

  /* ---- monitor screens: status lives on the MONITOR (R5.4/R3.3) ---- */
  function drawScreen(ctx, sx, sy, sw, sh, status, t, reduce) {
    switch (status) {
      case "idle":
        px(ctx, sx, sy, sw, sh, PALETTE.screenIdle);
        if (reduce || t % 1000 < 500) px(ctx, sx + 3, sy + 2, 1, sh - 4, "#6b7ea8");
        break;
      case "running": {
        px(ctx, sx, sy, sw, sh, PALETTE.greenBg);
        const widths = [sw - 4, sw - 6, sw - 5, sw - 7, sw - 4];
        const shift = reduce ? 0 : (t / 150 | 0) % 5;
        for (let k = 0; k < 5; k++) {
          px(ctx, sx + 2, sy + k * 2, widths[(k + shift) % 5], 1, k % 2 ? PALETTE.green : PALETTE.greenHi);
        }
        break;
      }
      case "waiting":
        px(ctx, sx, sy, sw, sh, reduce || t % 900 < 450 ? PALETTE.amber : PALETTE.amberDim);
        break;
      case "done": {
        px(ctx, sx, sy, sw, sh, PALETTE.greenDone);
        const cxr = sx + (sw >> 1) - 1, cyr = sy + (sh >> 1);
        px(ctx, cxr - 4, cyr, 1, 1, "#eafff0");
        px(ctx, cxr - 3, cyr + 1, 1, 1, "#eafff0");
        px(ctx, cxr - 2, cyr + 2, 1, 1, "#eafff0");
        px(ctx, cxr - 1, cyr + 1, 1, 1, "#eafff0");
        px(ctx, cxr, cyr, 1, 1, "#eafff0");
        px(ctx, cxr + 1, cyr - 1, 1, 1, "#eafff0");
        px(ctx, cxr + 2, cyr - 2, 1, 1, "#eafff0");
        break;
      }
      case "failed":
        px(ctx, sx, sy, sw, sh, PALETTE.red);
        drawBitmapText(ctx, "!", sx + ((sw - 3) >> 1), sy + ((sh - 5) >> 1), "#ffffff", 1);
        break;
      default: /* stopped + empty: monitor off */
        px(ctx, sx, sy, sw, sh, PALETTE.screenOff);
    }
    /* attention bubbles (R3.3): waiting "?", failed "!" */
    if (status === "waiting" || status === "failed") {
      const bx = sx + sw - 5, by = sy - 9;
      px(ctx, bx, by, 9, 9, PALETTE.bubble);
      px(ctx, bx + 2, by + 9, 2, 2, PALETTE.bubble);
      drawBitmapText(ctx, status === "waiting" ? "?" : "!", bx + 3, by + 2,
        status === "waiting" ? PALETTE.amberDim : PALETTE.red, 1);
    }
  }

  /* ---- character (back to viewer, seated at the desk) ----
   * (cx, y0) = desk centre / monitor-top origin. */
  function drawCharacter(ctx, cx, y0, shirt, hair, pose, t, reduce) {
    const head = (x, y) => {
      px(ctx, x, y, 8, 2, hair);
      px(ctx, x, y + 2, 8, 5, PALETTE.skin);
    };
    const torso = (x, y, h) => px(ctx, x, y, 10, h, shirt);
    switch (pose) {
      case "typing": {
        head(cx - 4, y0 + 13);
        torso(cx - 5, y0 + 20, 6);
        const f = reduce ? 0 : (t / 250 | 0);
        px(ctx, cx - 6, y0 + 18 + (f % 2), 2, 2, PALETTE.skin);
        px(ctx, cx + 4, y0 + 18 + ((f + 1) % 2), 2, 2, PALETTE.skin);
        break;
      }
      case "waiting":
        head(cx - 4, y0 + 13);
        torso(cx - 5, y0 + 20, 6);
        px(ctx, cx + 5, y0 + 12, 2, 5, PALETTE.skin); /* raised arm */
        break;
      case "thumbsup":
        head(cx - 4, y0 + 13);
        torso(cx - 5, y0 + 20, 6);
        px(ctx, cx + 5, y0 + 14, 2, 4, PALETTE.skin);
        px(ctx, cx + 5, y0 + 11, 3, 3, PALETTE.skin); /* fist */
        break;
      case "slumped":
        head(cx - 3, y0 + 16);
        torso(cx - 4, y0 + 22, 5);
        break;
      case "standing": /* stopped: up and away, chair stays empty */
        px(ctx, cx + 12, y0 + 18, 8, 2, hair);
        px(ctx, cx + 12, y0 + 20, 8, 5, PALETTE.skin);
        px(ctx, cx + 11, y0 + 25, 10, 7, shirt);
        px(ctx, cx + 12, y0 + 32, 3, 6, PALETTE.chairLeg);
        px(ctx, cx + 17, y0 + 32, 3, 6, PALETTE.chairLeg);
        break;
      default: /* sitting (idle, settled done) */
        head(cx - 4, y0 + 13);
        torso(cx - 5, y0 + 20, 6);
    }
  }

  /* A3/D8: activity bubble above a running desk. 18 chars + "…" (D8),
   * 3x5 bitmap font (same small face as the wall text), 1px-rounded rect,
   * dark bg / light text, pointer toward the desk. The body sits in the
   * clear strip between the wall and the monitor, so it never occludes the
   * status screen or the name plate. Alpha = fade-in on text change
   * (computed by app.js; 1 under reduce motion, R5.3). */
  function roundedRectPixel(ctx, x, y, w, h, color) {
    /* pixel-rounded rect: 1px corner notches on all four corners */
    px(ctx, x + 1, y, w - 2, 1, color);
    px(ctx, x, y + 1, w, h - 2, color);
    px(ctx, x + 1, y + h - 1, w - 2, 1, color);
  }
  function drawActivityBubble(ctx, cx, y0, desk, reduce) {
    const label = String(desk.activity).slice(0, 18) +
      (String(desk.activity).length > 18 ? "…" : "");
    const tw = Math.max(0, label.length * 4 - 1);
    const bw = tw + 6;              /* 3px padding each side */
    const bh = 11;                  /* 5px glyphs + 3 top + 3 bottom */
    const bx = Math.round(cx - bw / 2);
    const tipY = y0 - 1;            /* pointer tip 1px above the monitor top */
    const by = tipY - 2 - bh + 1;   /* body top (2px tail below the body) */
    const alpha = reduce || desk.__bubbleAlpha == null
      ? 1 : Math.max(0, Math.min(1, desk.__bubbleAlpha));
    ctx.save();
    ctx.globalAlpha = alpha;
    roundedRectPixel(ctx, bx, by, bw, bh, PALETTE.bubbleBg);
    /* 1px edge */
    px(ctx, bx + 1, by, bw - 2, 1, PALETTE.bubbleEdge);
    px(ctx, bx, by + 1, 1, bh - 2, PALETTE.bubbleEdge);
    px(ctx, bx + bw - 1, by + 1, 1, bh - 2, PALETTE.bubbleEdge);
    px(ctx, bx + 1, by + bh - 1, bw - 2, 1, PALETTE.bubbleEdge);
    /* tail: opens the bottom edge, 3px wide narrowing to a 1px tip */
    px(ctx, cx - 1, by + bh - 1, 3, 1, PALETTE.bubbleBg);
    px(ctx, cx - 1, by + bh, 3, 1, PALETTE.bubbleBg);
    px(ctx, cx, by + bh + 1, 1, 1, PALETTE.bubbleBg);
    /* text, vertically centred in the body */
    drawBitmapText(ctx, label, bx + ((bw - tw) >> 1), by + 3, PALETTE.bubbleText, 1);
    ctx.restore();
  }

  /* ---- desk ---- */
  function drawDesk(ctx, i, desk, t, reduce) {
    const x0 = SLOT_X(i), y0 = SLOT_Y(i), cx = x0 + 40;
    const mgr = desk.kind === "manager";
    const { shirt, hair } = deskColors(desk.id);

    px(ctx, cx - 22, y0 + 37, 44, 2, PALETTE.shadow);
    /* chair */
    px(ctx, cx - 7, y0 + 26, 14, 4, PALETTE.chair);
    px(ctx, cx - 6, y0 + 30, 2, 4, PALETTE.chairLeg);
    px(ctx, cx + 4, y0 + 30, 2, 4, PALETTE.chairLeg);
    px(ctx, cx - 7, y0 + 34, 14, 4, PALETTE.chair);
    /* table */
    px(ctx, cx - 20, y0 + 22, 4, 5, PALETTE.tableLeg);
    px(ctx, cx + 16, y0 + 22, 4, 5, PALETTE.tableLeg);
    px(ctx, mgr ? cx - 24 : cx - 22, y0 + 16, mgr ? 48 : 44, 6, PALETTE.table);
    px(ctx, mgr ? cx - 24 : cx - 22, y0 + 16, mgr ? 48 : 44, 1, PALETTE.tableHi);
    /* monitor — manager's is larger (R3.6) */
    if (mgr) {
      px(ctx, cx - 12, y0 - 2, 24, 18, PALETTE.frame);
      drawScreen(ctx, cx - 10, y0, 20, 14, desk.status, t, reduce);
    } else {
      px(ctx, cx - 10, y0, 20, 14, PALETTE.frame);
      px(ctx, cx - 2, y0 + 14, 4, 2, PALETTE.frameDim);
      drawScreen(ctx, cx - 8, y0 + 2, 16, 10, desk.status, t, reduce);
    }
    /* character (none when stopped — they stood up; see "standing") */
    const celebrating = desk.status === "done" && desk.__doneYoung;
    const pose = desk.status === "stopped" ? "standing"
      : desk.status === "running" ? "typing"
      : desk.status === "waiting" ? "waiting"
      : desk.status === "failed" ? "slumped"
      : celebrating ? "thumbsup" : "sitting";
    drawCharacter(ctx, cx, y0, shirt, hair, pose, t, reduce);
    /* A3/D8: activity bubble (running + non-empty activity only) */
    if (desk.status === "running" && typeof desk.activity === "string" && desk.activity) {
      drawActivityBubble(ctx, cx, y0, desk, reduce);
    }
    /* name plate (R3.6/R3.7): 12 chars max */
    const label = mgr ? "MANAGER" : desk.name.slice(0, 12);
    px(ctx, cx - 26, y0 + 40, 52, 9, PALETTE.plate);
    px(ctx, cx - 26, y0 + 40, 52, 1, PALETTE.frameDim);
    drawBitmapText(ctx, label, cx - (textWidth3(label, 1) >> 1), y0 + 42,
      mgr ? PALETTE.gold : PALETTE.text, 1);
  }

  /* Empty slot (R3.5): chair + dark monitor, no character, no plate. */
  function drawEmptyDesk(ctx, i) {
    const y0 = SLOT_Y(i), cx = SLOT_X(i) + 40;
    px(ctx, cx - 22, y0 + 37, 44, 2, PALETTE.shadow);
    px(ctx, cx - 7, y0 + 26, 14, 4, PALETTE.chair);
    px(ctx, cx - 6, y0 + 30, 2, 4, PALETTE.chairLeg);
    px(ctx, cx + 4, y0 + 30, 2, 4, PALETTE.chairLeg);
    px(ctx, cx - 7, y0 + 34, 14, 4, PALETTE.chair);
    px(ctx, cx - 20, y0 + 22, 4, 5, PALETTE.tableLeg);
    px(ctx, cx + 16, y0 + 22, 4, 5, PALETTE.tableLeg);
    px(ctx, cx - 22, y0 + 16, 44, 6, PALETTE.table);
    px(ctx, cx - 10, y0, 20, 14, PALETTE.frameDim);
    px(ctx, cx - 2, y0 + 14, 4, 2, PALETTE.frameDim);
    drawScreen(ctx, cx - 8, y0 + 2, 16, 10, "stopped", 0, true);
  }

  /* R3.4: page-indicator placard on the floor corner — the same corner and
   * frame as the old "+N more" tile, now showing "p/q" (page+1 of total
   * pages). Drawn only while more than one page exists (more > 0). */
  function drawPageTile(ctx, page, totalPages) {
    const y = 424;
    px(ctx, 318, y, 60, 18, PALETTE.plate);
    px(ctx, 318, y, 60, 1, PALETTE.amberDim);
    px(ctx, 318, y + 17, 60, 1, PALETTE.amberDim);
    px(ctx, 318, y, 1, 18, PALETTE.amberDim);
    px(ctx, 377, y, 1, 18, PALETTE.amberDim);
    drawText(ctx, (page + 1) + "/" + totalPages, 348, y + 5, PALETTE.amber, true, "center");
  }

  /* R3.4: the ◀ / ▶ page arrows — pixel text in the corridor between the
   * rows (ARROW_HITS), same amber style as the page placard. ◀ hides on the
   * first page, ▶ on the last. Drawn last so the walking BOT never covers
   * them; the tap handling lives in app.js (arrows are the interaction —
   * no swipe). */
  function drawPageArrows(ctx, page, totalPages) {
    const y = 178; /* 8px glyph centred in the 44px corridor hit rect */
    if (page > 0) drawText(ctx, "<", ARROW_HITS.prev.x + 13, y, PALETTE.amber, true, "center");
    if (page < totalPages - 1) drawText(ctx, ">", ARROW_HITS.next.x + 13, y, PALETTE.amber, true, "center");
  }

  /* ---- BOT character (R5): a little robot, same 1px fillRect style ----
   * (x, y) = feet anchor (bottom-centre), body box 8x17 (x-4..x+3, y-16..y).
   * mode "walk": 2-frame leg cycle driven by the 400ms step timer in app.js.
   * mode "coffee": parked at the machine holding a cup (R5.2; and the ONLY
   * pose under reduce motion, R5.3 — the BOT carries no status). */
  const BOT_COLORS = {
    body: "#b7c6e2", shade: "#7d8ca3", visor: "#1a2233",
    eye: "#7ded9d", tip: "#ffd76a",
  };
  function drawBot(ctx, bot, t, reduce) {
    const x = bot.x | 0, y = bot.y | 0;
    const walking = bot.mode === "walk" && !reduce;
    const f = walking ? (bot.frame | 0) : 0;
    /* legs (2x3 each); the walk frame lifts one foot 1px */
    px(ctx, x - 3, y - 3 - (walking && f === 1 ? 1 : 0), 2, 3, BOT_COLORS.shade);
    px(ctx, x + 1, y - 3 - (walking && f === 0 ? 1 : 0), 2, 3, BOT_COLORS.shade);
    /* body + chest light */
    px(ctx, x - 4, y - 9, 8, 6, BOT_COLORS.body);
    px(ctx, x - 4, y - 4, 8, 1, BOT_COLORS.shade);
    px(ctx, x - 1, y - 8, 2, 2, BOT_COLORS.eye);
    /* arms: both down while walking, right arm raised with a cup parked */
    px(ctx, x - 5, y - 8, 1, 3, BOT_COLORS.shade);
    if (bot.mode === "coffee") {
      px(ctx, x + 4, y - 10, 1, 2, BOT_COLORS.shade);
      px(ctx, x + 3, y - 12, 3, 3, PALETTE.cup);
      px(ctx, x + 4, y - 12, 1, 1, "#4a2f1d");
      if (!reduce) px(ctx, x + 4, y - 14 - ((t / 400 | 0) % 2), 1, 1, "#7c8aa5");
    } else {
      px(ctx, x + 4, y - 8, 1, 3, BOT_COLORS.shade);
    }
    /* head + visor + eyes (occasional blink) */
    px(ctx, x - 3, y - 13, 6, 4, BOT_COLORS.body);
    px(ctx, x - 3, y - 12, 6, 2, BOT_COLORS.visor);
    if (reduce || (t % 4200) > 150) {
      px(ctx, x - 2, y - 12, 1, 1, BOT_COLORS.eye);
      px(ctx, x + 1, y - 12, 1, 1, BOT_COLORS.eye);
    }
    /* antenna with a blinking tip */
    px(ctx, x, y - 15, 1, 2, BOT_COLORS.shade);
    if (reduce || ((t / 500 | 0) % 2) === 0) px(ctx, x, y - 16, 1, 1, BOT_COLORS.tip);
  }

  /* ---- decoration (purely visual; never carries bot data, R6.2) ----
   * Everything sits OFF the BOT's corridor legs (app.js WAYPOINTS):
   * corridors at feet y 80 / 196 / 288 / 330, verticals at x 24/96/192/288/360.
   * Edge plants live at x < 17 and x > 367; lounge furniture at y >= 338. */
  const DECOR = {
    carpet: "#1f2340", carpetEdge: "#2a2f55",
    wood: "#2b2421", woodLine: "#241e1b", woodHi: "#332b27",
    leaf: "#3f9a55", leafHi: "#63c374", leafDark: "#2b6b3c",
    pot: "#a0583a", potHi: "#c06e4a",
    sofa: "#2f7f86", sofaHi: "#3fa0a8", sofaDark: "#225c61",
    rug: "#5a2f4f", rugEdge: "#7d4370", rugDot: "#9b5a8b",
    metal: "#4a5470", metalHi: "#6a7697", metalDark: "#323a52",
    water: "#8fd3f4", lamp: "#ffd76a",
  };

  /* floor layer: carpets under the desk rows + the lounge's wooden floor */
  function drawCarpets(ctx) {
    for (const ry of ROW_Y) {
      px(ctx, 0, ry - 8, W, 62, DECOR.carpet);
      px(ctx, 0, ry - 8, W, 1, DECOR.carpetEdge);
      px(ctx, 0, ry + 53, W, 1, DECOR.carpetEdge);
    }
    px(ctx, 0, LOUNGE_Y, W, H - LOUNGE_Y, DECOR.wood);
    for (let y = LOUNGE_Y; y < H; y += 8) {
      px(ctx, 0, y, W, 1, DECOR.woodLine);
      for (let x = ((y / 8) & 1) ? 20 : 52; x < W; x += 64) px(ctx, x, y, 1, 8, DECOR.woodLine);
    }
    px(ctx, 0, LOUNGE_Y, W, 2, DECOR.woodHi);
  }

  function plant(ctx, x, y, t, reduce, big) {
    /* pot (feet at y), leaves sway 1px every ~1.6 s */
    const sway = reduce ? 0 : ((t / 1600 | 0) % 2);
    const pw = big ? 12 : 10, ph = big ? 9 : 7;
    px(ctx, x - (pw >> 1), y - ph, pw, ph, DECOR.pot);
    px(ctx, x - (pw >> 1), y - ph, pw, 2, DECOR.potHi);
    const top = y - ph;
    px(ctx, x - 1, top - 6, 2, 6, DECOR.leafDark);
    px(ctx, x - 6 + sway, top - 10, 5, 4, DECOR.leaf);
    px(ctx, x + 1 + sway, top - 12, 5, 4, DECOR.leaf);
    px(ctx, x - 3, top - 15, 5, 4, DECOR.leafHi);
    if (big) {
      px(ctx, x - 7 + sway, top - 18, 5, 4, DECOR.leaf);
      px(ctx, x + 2 + sway, top - 20, 5, 4, DECOR.leafHi);
      px(ctx, x - 2, top - 23, 4, 4, DECOR.leaf);
    }
  }

  function drawEdgePlants(ctx, t, reduce) {
    plant(ctx, 9, 176, t, reduce, false);
    plant(ctx, 375, 176, t, reduce, false);
    plant(ctx, 9, 284, t, reduce, false);
    plant(ctx, 375, 284, t, reduce, false);
  }

  function drawLounge(ctx, t, reduce) {
    /* bookshelf */
    px(ctx, 10, 340, 40, 64, DECOR.metalDark);
    px(ctx, 12, 342, 36, 60, "#1b1f30");
    const books = ["#d9b23c", "#5c8ce0", "#d46a5a", "#4cc38a", "#8a6fd8", "#e8804c", "#3db8d4"];
    for (let s = 0; s < 3; s++) {
      const sy = 344 + s * 20;
      let bx = 14;
      for (let b = 0; bx < 44; b++) {
        const bw = 3 + ((s * 7 + b * 3) % 3), bh = 12 + ((s + b) % 4);
        px(ctx, bx, sy + 16 - bh, bw, bh, books[(s * 3 + b) % books.length]);
        bx += bw + 1;
      }
      px(ctx, 12, sy + 16, 36, 2, DECOR.metal);
    }
    /* water cooler */
    px(ctx, 62, 344, 12, 14, DECOR.water);
    px(ctx, 64, 346, 3, 8, "#c6ecfb");
    px(ctx, 60, 358, 16, 44, "#c8d2e8");
    px(ctx, 60, 358, 16, 2, "#e8edf7");
    px(ctx, 66, 372, 4, 3, DECOR.metalDark);
    px(ctx, 62, 400, 12, 4, DECOR.metal);

    /* rug + sofa + coffee table */
    px(ctx, 112, 362, 160, 70, DECOR.rugEdge);
    px(ctx, 115, 365, 154, 64, DECOR.rug);
    for (let x = 122; x < 266; x += 12) px(ctx, x, 428, 2, 2, DECOR.rugDot);
    px(ctx, 134, 344, 116, 14, DECOR.sofaDark);       /* back */
    px(ctx, 134, 344, 116, 2, DECOR.sofaHi);
    px(ctx, 134, 358, 116, 14, DECOR.sofa);           /* seat */
    px(ctx, 172, 358, 1, 12, DECOR.sofaDark);
    px(ctx, 211, 358, 1, 12, DECOR.sofaDark);
    px(ctx, 128, 348, 8, 26, DECOR.sofaDark);         /* arms */
    px(ctx, 248, 348, 8, 26, DECOR.sofaDark);
    px(ctx, 140, 350, 14, 8, "#d9b23c");              /* cushion */
    px(ctx, 162, 392, 60, 4, DECOR.woodHi);           /* coffee table */
    px(ctx, 162, 396, 60, 8, "#4c3d2e");
    px(ctx, 166, 404, 3, 6, "#3a2f24");
    px(ctx, 215, 404, 3, 6, "#3a2f24");
    px(ctx, 172, 387, 5, 5, PALETTE.cup);             /* mug */
    px(ctx, 173, 388, 3, 1, "#4a2f1d");
    if (!reduce) px(ctx, 174, 383 - ((t / 450 | 0) % 2), 1, 1, "#7c8aa5");
    px(ctx, 194, 386, 14, 6, "#5c8ce0");              /* laptop */
    px(ctx, 195, 387, 12, 4, (reduce || t % 1400 < 900) ? "#16203a" : "#22305a");

    /* floor lamp */
    /* soft glow: three nested low-alpha boxes instead of one hard square */
    px(ctx, 256, 334, 20, 16, "rgba(255,215,106,0.05)");
    px(ctx, 258, 335, 16, 12, "rgba(255,215,106,0.06)");
    px(ctx, 259, 336, 14, 9, "rgba(255,215,106,0.08)");
    px(ctx, 260, 338, 12, 6, DECOR.lamp);
    px(ctx, 265, 344, 2, 52, DECOR.metal);
    px(ctx, 260, 396, 12, 3, DECOR.metalDark);

    /* server rack with blinking LEDs */
    px(ctx, 288, 338, 30, 74, DECOR.metalDark);
    for (let u = 0; u < 6; u++) {
      const uy = 342 + u * 11;
      px(ctx, 291, uy, 24, 9, "#1b1f30");
      px(ctx, 293, uy + 3, 10, 1, DECOR.metal);
      const on = reduce || ((t / 300 | 0) + u * 3) % 5 !== 0;
      px(ctx, 307, uy + 3, 2, 2, on ? PALETTE.green : PALETTE.greenBg);
      px(ctx, 311, uy + 3, 2, 2, (u === 2 && !reduce && (t / 700 | 0) % 2) ? PALETTE.amber : PALETTE.greenBg);
    }

    /* vending machine */
    px(ctx, 328, 338, 48, 76, "#3a2347");
    px(ctx, 331, 341, 30, 52, "#141826");
    const snacks = ["#d46a5a", "#d9b23c", "#4cc38a", "#5c8ce0", "#c46bc4", "#e8804c"];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
      px(ctx, 333 + c * 7, 344 + r * 12, 5, 8, snacks[(r * 4 + c) % snacks.length]);
    }
    px(ctx, 364, 344, 9, 14, DECOR.metal);
    px(ctx, 366, 362, 5, 2, PALETTE.gold);
    px(ctx, 333, 398, 26, 8, "#0a0e18");
    drawBitmapText(ctx, "SNACKS", 334, 408 - 1, "#c46bc4", 1);

    /* trash can + big corner plant */
    px(ctx, 86, 424, 12, 16, DECOR.metal);
    px(ctx, 85, 422, 14, 3, DECOR.metalHi);
    px(ctx, 89, 418, 4, 4, "#c8d2e8");
    plant(ctx, 22, 442, t, reduce, true);
  }

  /* ---- the whole room, one pass per frame (5.4: 8 fps, throttled in app) ----
   * view: { t, reduce, fontReady, deskAt[8], more, page, totalPages, wall,
   *          bot, canWrite }
   *   wall (R6.1): { agentsOn, agentsRunning, missionSince, lastError, now }
   *   bot  (R5):   { x, y, frame, mode } — feet anchor, cycle frame, mode.
   *   canWrite (D-6): gates the "+ New task" whiteboard (C1).
   * The BOT is drawn in its corridor band so it is occluded correctly:
   * 0 = behind the back row (incl. the coffee pose), 1 = between the rows,
   * 2 = in front of the front row (waypoints only land on y 80/196/288/330). */
  function drawRoom(ctx, view) {
    const { t, reduce, deskAt, more, wall, bot, canWrite } = view;
    const page = view.page || 0; /* R3.4: 0-based current page */
    const totalPages = view.totalPages || 1;
    setFontReady(view.fontReady);
    px(ctx, 0, 0, W, H, PALETTE.roomBg);
    drawFloor(ctx);
    drawCarpets(ctx);
    drawWall(ctx, t, reduce, wall, canWrite);
    drawEdgePlants(ctx, t, reduce);
    const band = bot ? (bot.y < ROW_Y[0] + 20 ? 0 : bot.y < ROW_Y[1] + 20 ? 1 : 2) : -1;
    if (band === 0) drawBot(ctx, bot, t, reduce);
    for (let i = 0; i < 4; i++) {
      if (deskAt[i]) drawDesk(ctx, i, deskAt[i], t, reduce);
      else drawEmptyDesk(ctx, i);
    }
    if (band === 1) drawBot(ctx, bot, t, reduce);
    for (let i = 4; i < 8; i++) {
      if (deskAt[i]) drawDesk(ctx, i, deskAt[i], t, reduce);
      else drawEmptyDesk(ctx, i);
    }
    if (band === 2) drawBot(ctx, bot, t, reduce);
    drawLounge(ctx, t, reduce); /* below the lounge corridor: always in front */
    /* R3.4: paging UI only while more than one page exists (more > 0);
     * the arrows are drawn last so the BOT never occludes them. */
    if (more > 0) {
      drawPageArrows(ctx, page, totalPages);
      drawPageTile(ctx, page, totalPages);
    }
  }

  global.OfficeSprites = {
    W, H, WALL_H,
    PALETTE, COLORS, SLOT_HITS, WALL_HITS, FONT3X5,
    DESK_RECTS, ARROW_HITS, COFFEE_POS,
    deskColors,
    drawRoom,
    drawBitmapText,
    setFontReady,
  };
})(typeof window !== "undefined" ? window : globalThis);
