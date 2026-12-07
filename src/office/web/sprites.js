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
 * Layout (internal resolution 384x256, spec R7.1/R7.4):
 *   wall y 0..75 (3 wall screens + coffee machine prop)
 *   floor y 76..255, checker tiles
 *   8 desk slots, 2 rows of 4 (spec decision 8): back row y0=88, front y0=164
 *   "+N MORE" placard: bottom-right floor corner (R3.4)
 */
(function (global) {
  "use strict";

  const W = 384, H = 256, WALL_H = 76;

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
    "+": [0, 2, 7, 2, 0], "-": [0, 0, 7, 0, 0], ".": [0, 0, 0, 0, 2],
    " ": [0, 0, 0, 0, 0],
  };

  /* ---- slot geometry (2 rows of 4, 96px cells) ---- */
  const ROW_Y = [88, 164];
  const SLOT_X = (i) => (i % 4) * 96 + 8;
  const SLOT_Y = (i) => ROW_Y[i >> 2];
  /* Hit rects for the detail panel (R4): desk area incl. name plate. */
  const SLOT_HITS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
    x: SLOT_X(i) + 2, y: SLOT_Y(i) - 4, w: 76, h: 54,
  }));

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

  const WALL_SCREENS = [
    { x: 96, label: "VOYAGER", tint: "#12351f", fg: "#3fae67", fgDim: "#1d6b3a" },
    { x: 176, label: "ISS", tint: "#101f38", fg: "#5c8ce0", fgDim: "#2f4c85" },
    { x: 256, label: "COMMS", tint: "#2e2410", fg: "#d9a13c", fgDim: "#8a6a25" },
  ];

  function drawWall(ctx, t, reduce) {
    px(ctx, 0, 0, W, WALL_H, PALETTE.wall);
    px(ctx, 0, 0, W, 2, PALETTE.wallTrim);
    px(ctx, 0, WALL_H - 4, W, 4, PALETTE.base);
    for (let x = 64; x < W; x += 64) px(ctx, x, 2, 1, WALL_H - 6, PALETTE.wallTrim);

    /* Wall screens (R6.2): in-world names + clearly-fake loops only —
     * never anything that looks like real bot data.
     * O6 will wire the R6.1 real values (Agents / Mission / Last error) here. */
    for (const s of WALL_SCREENS) {
      px(ctx, s.x - 2, 10, 68, 44, PALETTE.frameDim);
      px(ctx, s.x, 12, 64, 40, s.tint);
      drawText(ctx, s.label, s.x + 32, 15, s.fg, true, "center");
      if (s.label === "VOYAGER") {
        for (let i = 0; i < 3; i++) {
          if (reduce || ((t / 400 | 0) + i) % 3 !== 0) {
            px(ctx, s.x + 12 + i * 18, 26, 2, 2, s.fg);
          }
        }
        const off = reduce ? 8 : (t / 50 | 0) % 20;
        px(ctx, s.x + 4, 36 + off, 56, 1, s.fgDim);
      } else if (s.label === "ISS") {
        px(ctx, s.x + 30, 32, 4, 4, s.fg);
        const a = (reduce ? 90 : (t / 600 | 0) * 6) * (Math.PI / 180);
        px(ctx, s.x + 32 + Math.round(20 * Math.sin(a)), 34 + Math.round(7 * Math.cos(a)), 2, 2, s.fg);
        px(ctx, s.x + 32 + Math.round(-20 * Math.sin(a)), 34 + Math.round(-7 * Math.cos(a)), 2, 2, s.fgDim);
      } else { /* COMMS */
        for (let i = 0; i < 6; i++) {
          const hgt = reduce ? 6 : 3 + ((t / 200 | 0) + i * 2) % 10;
          px(ctx, s.x + 8 + i * 9, 48 - hgt, 4, hgt, i % 2 ? s.fg : s.fgDim);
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

  /* R3.4: "+N more" placard on the floor corner.
   * LIMITATION: the remaining sessions are NOT in the snapshot (R8.4 caps it),
   * so this tile is display-only — it cannot open a list of them. */
  function drawMoreTile(ctx, n, t) {
    px(ctx, 318, 232, 60, 18, PALETTE.plate);
    px(ctx, 318, 232, 60, 1, PALETTE.amberDim);
    px(ctx, 318, 249, 60, 1, PALETTE.amberDim);
    px(ctx, 318, 232, 1, 18, PALETTE.amberDim);
    px(ctx, 377, 232, 1, 18, PALETTE.amberDim);
    drawText(ctx, "+" + n + " MORE", 348, 237, PALETTE.amber, true, "center");
  }

  /* ---- the whole room, one pass per frame (5.4: 8 fps, throttled in app) ---- */
  function drawRoom(ctx, view) {
    const { t, reduce, deskAt, more } = view;
    setFontReady(view.fontReady);
    px(ctx, 0, 0, W, H, PALETTE.roomBg);
    drawFloor(ctx);
    drawWall(ctx, t, reduce);
    for (let i = 0; i < 8; i++) {
      if (deskAt[i]) drawDesk(ctx, i, deskAt[i], t, reduce);
      else drawEmptyDesk(ctx, i);
    }
    if (more > 0) drawMoreTile(ctx, more);
  }

  global.OfficeSprites = {
    W, H, WALL_H,
    PALETTE, COLORS, SLOT_HITS, FONT3X5,
    deskColors,
    drawRoom,
    drawBitmapText,
    setFontReady,
  };
})(typeof window !== "undefined" ? window : globalThis);
