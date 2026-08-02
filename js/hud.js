// hud.js — the vector stroke font and the heads-up display.
//
// Presentation layer: takes a 2D context and reads `game`, never writes to it.
//
// The font is strokes, not a bitmap and not a system typeface. On a vector
// display there is no such thing as a filled glyph — the beam draws lines, so
// the letters are lines, and they pick up exactly the same bloom as the rest
// of the picture for free. Each glyph is one or more polylines on a 4x6 cell
// with the origin at its top-left.

import { ENTITY_COLORS } from './levels.js';
import { MAX_MULT } from './combo.js';

export const GLYPH_W = 4;
export const GLYPH_H = 6;
/** Gap between cells, in the same units. */
export const GLYPH_GAP = 2;

/** @type {Record<string, number[][][]>} */
export const GLYPHS = {
  ' ': [],
  '0': [[[0, 0], [4, 0], [4, 6], [0, 6], [0, 0]], [[0, 6], [4, 0]]],
  '1': [[[1, 1], [2, 0], [2, 6]]],
  '2': [[[0, 0], [4, 0], [4, 3], [0, 3], [0, 6], [4, 6]]],
  '3': [[[0, 0], [4, 0], [4, 6], [0, 6]], [[1, 3], [4, 3]]],
  '4': [[[0, 0], [0, 3], [4, 3]], [[4, 0], [4, 6]]],
  '5': [[[4, 0], [0, 0], [0, 3], [4, 3], [4, 6], [0, 6]]],
  '6': [[[4, 0], [0, 0], [0, 6], [4, 6], [4, 3], [0, 3]]],
  '7': [[[0, 0], [4, 0], [4, 6]]],
  '8': [[[0, 0], [4, 0], [4, 6], [0, 6], [0, 0]], [[0, 3], [4, 3]]],
  '9': [[[4, 3], [0, 3], [0, 0], [4, 0], [4, 6], [0, 6]]],
  A: [[[0, 6], [0, 1], [1, 0], [3, 0], [4, 1], [4, 6]], [[0, 3], [4, 3]]],
  B: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]], [[3, 3], [4, 4], [4, 5], [3, 6], [0, 6]]],
  C: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5]]],
  D: [[[0, 0], [3, 0], [4, 1], [4, 5], [3, 6], [0, 6], [0, 0]]],
  E: [[[4, 0], [0, 0], [0, 6], [4, 6]], [[0, 3], [3, 3]]],
  F: [[[4, 0], [0, 0], [0, 6]], [[0, 3], [3, 3]]],
  G: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 3], [2, 3]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  I: [[[1, 0], [3, 0]], [[2, 0], [2, 6]], [[1, 6], [3, 6]]],
  J: [[[4, 0], [4, 5], [3, 6], [1, 6], [0, 5]]],
  K: [[[0, 0], [0, 6]], [[4, 0], [0, 3], [4, 6]]],
  L: [[[0, 0], [0, 6], [4, 6]]],
  M: [[[0, 6], [0, 0], [2, 2], [4, 0], [4, 6]]],
  N: [[[0, 6], [0, 0], [4, 6], [4, 0]]],
  O: [[[1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0]]],
  P: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]]],
  Q: [[[1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0]], [[2, 4], [4, 6]]],
  R: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]], [[2, 3], [4, 6]]],
  S: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 2], [1, 3], [3, 3], [4, 4], [4, 5], [3, 6], [1, 6], [0, 5]]],
  T: [[[0, 0], [4, 0]], [[2, 0], [2, 6]]],
  U: [[[0, 0], [0, 5], [1, 6], [3, 6], [4, 5], [4, 0]]],
  V: [[[0, 0], [2, 6], [4, 0]]],
  W: [[[0, 0], [0, 6], [2, 4], [4, 6], [4, 0]]],
  X: [[[0, 0], [4, 6]], [[4, 0], [0, 6]]],
  Y: [[[0, 0], [2, 3], [4, 0]], [[2, 3], [2, 6]]],
  Z: [[[0, 0], [4, 0], [0, 6], [4, 6]]],
  '.': [[[2, 5], [2, 6]]],
  ',': [[[2, 4], [1, 6]]],
  ':': [[[2, 1], [2, 2]], [[2, 4], [2, 5]]],
  '-': [[[1, 3], [3, 3]]],
  '+': [[[2, 1], [2, 5]], [[0, 3], [4, 3]]],
  '/': [[[0, 6], [4, 0]]],
  '!': [[[2, 0], [2, 4]], [[2, 5], [2, 6]]],
  '?': [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [2, 3], [2, 4]], [[2, 5], [2, 6]]],
  '<': [[[3, 1], [1, 3], [3, 5]]],
  '>': [[[1, 1], [3, 3], [1, 5]]],
  '(': [[[3, 0], [1, 2], [1, 4], [3, 6]]],
  ')': [[[1, 0], [3, 2], [3, 4], [1, 6]]],
  '=': [[[0, 2], [4, 2]], [[0, 4], [4, 4]]],
  '*': [[[0, 1], [4, 5]], [[4, 1], [0, 5]], [[2, 0], [2, 6]]],
};

/** Advance per character, in glyph units. */
export const ADVANCE = GLYPH_W + GLYPH_GAP;

/**
 * Width of `text` at `scale` px per glyph unit. The trailing gap is trimmed
 * so centring is not half a space off.
 */
export function textWidth(text, scale) {
  if (!text.length) return 0;
  return (text.length * ADVANCE - GLYPH_GAP) * scale;
}

export function textHeight(scale) {
  return GLYPH_H * scale;
}

/**
 * Build `text` into the CURRENT path without stroking it. The caller strokes,
 * which is what lets render.js run the same path through its multi-pass glow
 * instead of every call site reimplementing the bloom.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x left edge
 * @param {number} y TOP edge
 * @param {number} scale pixels per glyph unit
 */
export function pathText(ctx, text, x, y, scale, align = 'left') {
  const str = String(text).toUpperCase();
  let ox = x;
  if (align === 'center') ox = x - textWidth(str, scale) / 2;
  else if (align === 'right') ox = x - textWidth(str, scale);

  for (let i = 0; i < str.length; i++) {
    const glyph = GLYPHS[str[i]];
    if (glyph) {
      const gx = ox + i * ADVANCE * scale;
      for (const stroke of glyph) {
        ctx.moveTo(gx + stroke[0][0] * scale, y + stroke[0][1] * scale);
        for (let k = 1; k < stroke.length; k++) {
          ctx.lineTo(gx + stroke[k][0] * scale, y + stroke[k][1] * scale);
        }
      }
    }
  }
  return textWidth(str, scale);
}

// --- HUD --------------------------------------------------------------------

/** One-letter badge per power-up, for the capsule and the status strip. */
export const POWERUP_LETTER = {
  rapid: 'R',
  spread: 'W', // Wide
  shield: 'S',
  slow: 'T', // Time
  zap: 'Z',
};

export const POWERUP_NAME = {
  rapid: 'RAPID',
  spread: 'WIDE',
  shield: 'SHIELD',
  slow: 'SLOW',
  zap: 'ZAP',
};

/**
 * Path the player's claw into the current path, in a unit frame. Shared with
 * render.js so the life counter shows the actual ship and not an approximation
 * of it — if the claw's silhouette changes, both change together.
 */
export const CLAW_PATH = [
  [-1, 0.58], [-1, 0], [-0.42, 0], [0, -0.55], [0.42, 0], [1, 0], [1, 0.58],
];

export function pathClaw(ctx, cx, cy, halfW, halfH) {
  ctx.moveTo(cx + CLAW_PATH[0][0] * halfW, cy + CLAW_PATH[0][1] * halfH);
  for (let i = 1; i < CLAW_PATH.length; i++) {
    ctx.lineTo(cx + CLAW_PATH[i][0] * halfW, cy + CLAW_PATH[i][1] * halfH);
  }
}

/** Score formatting: the arcade pads to six digits and so do we. */
export function formatScore(n) {
  return String(Math.max(0, Math.floor(n))).padStart(6, '0');
}

/**
 * Draw the HUD. `beam` is render.js's glow-stroke helper, passed in rather
 * than imported, so hud.js stays free of any opinion about how a line is lit.
 *
 * @param {(color:string, width:number)=>void} beam strokes the current path
 */
export function drawHUD(ctx, game, beam, view) {
  const S = 1.6; // glyph scale for the main readouts
  const dim = '#7f8fb0';

  ctx.beginPath();
  pathText(ctx, formatScore(game.score), 8, 8, S);
  beam(ENTITY_COLORS.player, 1.4);

  const best = game.highScores?.[0]?.score ?? 0;
  ctx.beginPath();
  pathText(ctx, formatScore(Math.max(best, game.score)), view.w / 2, 8, S * 0.8, 'center');
  beam(dim, 1);

  // The level readout takes the well's colour, except on a boss wave: those
  // wells are a deliberately deep indigo (see levels.js) that reads as almost
  // black at this size, and the Hydra's amber flags the wave anyway.
  ctx.beginPath();
  pathText(ctx, `L${game.level}`, view.w - 8, 8, S, 'right');
  beam(game.spec.boss ? ENTITY_COLORS.boss : game.spec.color, 1.4);

  // Lives, as the claw itself.
  const shown = Math.min(game.lives - 1, 5);
  for (let i = 0; i < shown; i++) {
    ctx.beginPath();
    pathClaw(ctx, 15 + i * 19, 25, 7.5, 7);
    beam(ENTITY_COLORS.player, 1.1);
  }
  if (game.lives - 1 > shown) {
    ctx.beginPath();
    pathText(ctx, `+${game.lives - 1 - shown}`, 15 + shown * 19, 21, 1);
    beam(ENTITY_COLORS.player, 1);
  }

  drawStatusStrip(ctx, game, beam, view);
}

/**
 * The bottom strip: superzapper charges, the held power-up and the chain
 * multiplier. Kept off the top bar because during play your eyes are at the
 * rim, which is the bottom of the screen on most wells.
 */
function drawStatusStrip(ctx, game, beam, view) {
  const y = view.h - 15;

  ctx.beginPath();
  pathText(ctx, 'ZAP', 8, y, 1.1);
  beam(game.zapCharges > 0 ? '#ffffff' : '#3c4560', 1);
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    const x = 34 + i * 9;
    ctx.moveTo(x, y + 7);
    ctx.lineTo(x + 3, y + 2);
    ctx.lineTo(x + 1, y + 2);
    ctx.lineTo(x + 4, y - 3);
    beam(i < game.zapCharges ? '#ffffff' : '#2b3348', 1.1);
  }

  if (game.powerup) {
    const p = game.powerup;
    const label = POWERUP_NAME[p.type] ?? p.type;
    // Blink the last three seconds of a timed power-up.
    const ending = p.type !== 'shield' && p.remaining < 3;
    const on = !ending || Math.floor(p.remaining * 6) % 2 === 0;
    if (on) {
      ctx.beginPath();
      pathText(ctx, label, view.w / 2, y, 1.2, 'center');
      beam(ENTITY_COLORS.capsule, 1.2);
    }
  }

  if (game.combo.mult > 1) {
    ctx.beginPath();
    pathText(ctx, `X${game.combo.mult}`, view.w - 8, y - 2, 1.6, 'right');
    beam(game.combo.mult >= MAX_MULT ? '#ffffff' : '#ffd400', 1.4);
  }
}
