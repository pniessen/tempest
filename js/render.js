// render.js — the vector display. Reads `game`, never writes to it.
//
// Everything here is strokes. There is not one filled shape in the game,
// because the machine this is a homage to could not draw one: Tempest ran on
// Atari's Quadrascan, an X-Y monitor whose beam is steered from point to
// point instead of scanned in raster lines. The look that comes out of that —
// impossibly clean lines, blown-out overbright intersections, a soft bloom
// around everything — is reproduced here by stroking each path three times:
// wide and faint, medium, then a thin bright core, all in `lighter` blend.
// See beam().
//
// The canvas is NOT a fixed low-resolution buffer scaled up, which is how the
// sibling pixel-art project works. Vectors have no native resolution, so the
// backing store tracks the displayed size and a transform maps the 480x360
// design space onto it. Lines stay razor sharp at any window size, which is
// the whole point of a vector game.

import {
  VIEW_W, VIEW_H, tubePointAt, depthScale, wrapLanePos, laneOfU,
  warpCulled, WELL_CX, WELL_CY, WELL_R, WARP_K,
} from './geometry.js';
import { ENTITY_COLORS } from './levels.js';
import { isPulsing, pulseCharge } from './enemies.js';
import { segmentU, BOSS_HALF, SEGMENTS } from './boss.js';
import { spikeTip, SPIKE_MIN } from './spikes.js';
import { createParticles, emit, updateParticles, fade } from './particles.js';
import { mulberry32 } from './rng.js';
import { levelInProgress, cameraDepth, CAM_BACK, MODES, INITIALS_LEN } from './state.js';
import {
  pathText, textWidth, drawHUD, formatScore, POWERUP_LETTER, CLAW_PATH,
} from './hud.js';

const CRT_KEY = 'tempest-crt';

/**
 * game.fx kind -> particle burst + screen shake in design pixels. Exported so
 * tests can check it against what the simulation actually emits: an fx kind
 * with no entry here is silently dropped, which is exactly the kind of gap
 * nobody notices until an explosion stops exploding.
 */
export const FX_TABLE = {
  boom: { burst: 'boom', shake: 5 },
  playerBoom: { burst: 'playerBoom', shake: 9 },
  spark: { burst: 'spark', shake: 0 },
  bossDown: { burst: 'bossDown', shake: 11 },
  bossPhase: { burst: 'bossPhase', shake: 4 },
  pickup: { burst: 'pickup', shake: 0 },
  shield: { burst: 'shield', shake: 3 },
  warp: { burst: 'warp', shake: 0 },
};

const SHAKE_MAX = 12;
const SHAKE_DECAY = 26; // px/s

/** How far down the tube the lane lines are drawn. */
const TUBE_END = 1;

function loadCrt() {
  try {
    return localStorage.getItem(CRT_KEY) !== '0';
  } catch {
    return true;
  }
}

export function createRenderer(canvas) {
  return {
    canvas,
    ctx: canvas.getContext('2d', { alpha: false }),
    particles: createParticles(0x7e3f051),
    stars: createStars(),
    shake: 0,
    crt: loadCrt(),
    time: 0,
    overlay: null,
    overlayW: 0,
    overlayH: 0,
    view: { w: VIEW_W, h: VIEW_H },
  };
}

export function toggleCrt(r) {
  r.crt = !r.crt;
  try {
    localStorage.setItem(CRT_KEY, r.crt ? '1' : '0');
  } catch {
    // A rejected preference is not worth breaking the frame over.
  }
  return r.crt;
}

// --- the beam ---------------------------------------------------------------

/**
 * Stroke whatever is in the current path as a lit vector line. Up to three
 * passes, additively blended: a wide faint halo, a mid glow, then the bright
 * core. `ctx.stroke()` does not consume the path, so this costs one path build
 * and N rasterisations rather than N of each.
 *
 * `passes` exists because this is where the frame goes — measured, the beam is
 * 84% of it, and the outermost halo alone is 40%, because blended area grows
 * with the SQUARE of line width. Two passes is barely distinguishable on
 * something already drawn faint, so the two highest-area, lowest-salience path
 * sets — the well and the particle spray — ask for 2 and everything the player
 * actually aims at keeps 3.
 */
function beam(ctx, color, width, alpha = 1, passes = 3) {
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (passes >= 3) {
    ctx.globalAlpha = 0.13 * alpha;
    ctx.lineWidth = width * 3.2;
    ctx.stroke();
  }
  if (passes >= 2) {
    ctx.globalAlpha = 0.26 * alpha;
    ctx.lineWidth = width * 1.7;
    ctx.stroke();
  }
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

/** Passes for the two path sets that dominate fill rate. See beam(). */
const SCENERY_PASSES = 2;

// --- tube-space frames ------------------------------------------------------

/**
 * Soft knee on a frame's OUT-of-the-tube extent, in design pixels.
 *
 * `ay` is normally the same length as the half-lane vector, which keeps every
 * silhouette proportional. Lane widths still range from 35px on `flat` to
 * 66px on `bowtie`, though, and letting the depth extent track that makes a
 * claw on the widest well half again as deep as one on the narrowest. Past
 * the knee only half of any further width is passed through, so shapes stay
 * LANE-WIDTH on every well — which is correct, and is how the player reads
 * which lane a thing is in — without also getting that tall.
 */
const AY_KNEE = 18;
const AY_SLOPE = 0.5;

/**
 * A local drawing frame at (u, depth): the point itself, a half-lane-wide
 * lateral vector `ax`, and `ay` perpendicular to it pointing OUT of the tube.
 * Unit shapes drawn through this land correctly on every well shape at every
 * depth, with no per-shape special casing — which is also why the picture can
 * never disagree with the collision maths.
 *
 * `ay` is the lane's own outward NORMAL, not the radial direction away from
 * the vanishing point. On a circle the two are the same, but on any well with
 * corners they are not, and using the radial one shears every silhouette
 * against the segment it is standing on: on the plus well the claw came out
 * as a parallelogram with one leg poking past the arm's outer corner. The
 * normal keeps every shape square to its own lane on every well, and it is
 * also better behaved — the radial version needed a sampled depth derivative
 * and a special case for the far end, where there is nothing deeper to
 * difference against.
 */
function frameAt(well, u, depth, half = 0.5) {
  const p = TP(well, u, depth);
  const l = TP(well, u - half, depth);
  const r = TP(well, u + half, depth);
  const ax = { x: (r.x - l.x) / 2, y: (r.y - l.y) / 2 };
  const width = Math.hypot(ax.x, ax.y) || 1;

  // Perpendicular to the lane, flipped to face away from the vanishing point.
  let nx = -ax.y / width;
  let ny = ax.x / width;
  if (nx * (p.x - well.center.x) + ny * (p.y - well.center.y) < 0) {
    nx = -nx;
    ny = -ny;
  }

  const out = width <= AY_KNEE ? width : AY_KNEE + (width - AY_KNEE) * AY_SLOPE;
  return { p, ax, ay: { x: nx * out, y: ny * out } };
}

/** Path a unit-space polyline through a frame. */
function pathShape(ctx, f, pts, scale = 1) {
  for (let i = 0; i < pts.length; i++) {
    const x = f.p.x + (pts[i][0] * f.ax.x + pts[i][1] * f.ay.x) * scale;
    const y = f.p.y + (pts[i][0] * f.ax.y + pts[i][1] * f.ay.y) * scale;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

function pathShapes(ctx, f, shape, scale = 1) {
  for (const poly of shape) pathShape(ctx, f, poly, scale);
}

// --- entity silhouettes -----------------------------------------------------
// Unit space: x across the lane (-1..1 = full lane width), y out of the tube.

const STAR = (() => {
  const poly = [];
  for (let i = 0; i <= 12; i++) {
    const a = (Math.PI * 2 * i) / 12;
    const r = i % 2 === 0 ? 0.95 : 0.36;
    poly.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return [poly];
})();

export const ENEMY_SHAPE = {
  // The flipper's bowtie: two wings meeting at the lane centre. When it
  // tumbles, the whole frame rotates with `u`, so the wings swing over the
  // lane boundary exactly as the arcade's does.
  flipper: [
    [[-1, -0.8], [0, 0], [1, -0.8]],
    [[-1, 0.8], [0, 0], [1, 0.8]],
    [[-1, -0.8], [-1, 0.8]],
    [[1, -0.8], [1, 0.8]],
  ],
  tanker: [
    [[0, -0.85], [0.9, 0], [0, 0.85], [-0.9, 0], [0, -0.85]],
    [[-0.45, 0], [0.45, 0]],
  ],
  spiker: [
    [[0, -0.95], [0.62, -0.5], [-0.62, -0.05], [0.62, 0.4], [0, 0.9]],
  ],
  fuseball: STAR,
  pulsar: [
    [[-0.75, -0.9], [-0.75, 0.9]],
    [[0.75, -0.9], [0.75, 0.9]],
    [[-0.75, -0.45], [0.75, -0.45]],
    [[-0.75, 0.15], [0.75, 0.15]],
    [[-0.75, 0.75], [0.75, 0.75]],
  ],
  bossSegment: [
    [[-1, 0.55], [0, -0.6], [1, 0.55]],
    [[-0.55, 0.75], [0, 0], [0.55, 0.75]],
  ],
};

/** The magenta core marking a tanker that is carrying a capsule. */
const TANKER_CARGO_SHAPE = [
  [[0, -0.4], [0.42, 0], [0, 0.4], [-0.42, 0], [0, -0.4]],
];

const SHOT_SHAPE = [
  [[-0.32, 0], [0.32, 0]],
  [[0, -0.3], [0, 0.3]],
];

const ENEMY_SHOT_SHAPE = [
  [[-0.28, -0.28], [0.28, 0.28]],
  [[0.28, -0.28], [-0.28, 0.28]],
];

const CAPSULE_SHAPE = (() => {
  const poly = [];
  for (let i = 0; i <= 8; i++) {
    const a = (Math.PI * 2 * i) / 8 + Math.PI / 8;
    poly.push([Math.cos(a) * 0.62, Math.sin(a) * 0.62]);
  }
  return [poly];
})();

// --- the starfield ----------------------------------------------------------

/**
 * Eight planes of stars flying at the camera, and most of the reason the
 * arcade's transition reads as travel rather than as a zoom. The tube alone
 * is a shape getting bigger; the stars are the only thing in the picture that
 * says you are moving THROUGH somewhere.
 *
 * Faithful to the original in the two details that matter:
 *  - It lights up mid-DROP, not at the punch-through — the original starts it
 *    once the claw passes depth 0.286, so the stars appear while you are still
 *    inside the well you are leaving.
 *  - Each plane is drawn with the eye PINNED at its play position rather than
 *    at the flying camera, so stars close at a constant world speed no matter
 *    what the camera is doing. That is what stops them from being just more
 *    tube.
 */
const STAR_PLANES = 8;
const STAR_SPEED = 0.854; // tube-lengths per second
const STAR_DOTS = 7;

function makeStarPatterns(rng) {
  return Array.from({ length: 4 }, () => (
    Array.from({ length: STAR_DOTS }, () => {
      // Rejection-sample an annulus: dots too near the vanishing point never
      // visibly move, and dots outside the rim are off-screen for most of a
      // plane's life.
      let x = 0;
      let y = 0;
      let d = 0;
      do {
        x = rng() * 2 - 1;
        y = rng() * 2 - 1;
        d = Math.hypot(x, y);
      } while (d < 0.25 || d > 1);
      return [x, y];
    })
  ));
}

export function createStars(seed = 0x571a25) {
  const rng = mulberry32(seed);
  return { patterns: makeStarPatterns(rng), planes: [], spawn: 0, rng };
}

function updateStars(r, game, dt) {
  const s = r.stars;
  const flying = game.phase === 'warp' || game.phase === 'levelIn';
  // Mid-drop ignition, exactly as the original: the claw has to be 0.286 down
  // the tube before the first plane appears.
  const lit = (game.phase === 'warp' && game.player.depth > 0.286)
    || (game.phase === 'levelIn' && game.cam < -CAM_BACK * 0.34);

  if (!flying) {
    s.planes.length = 0;
    s.spawn = 0;
    return;
  }
  for (let i = s.planes.length - 1; i >= 0; i--) {
    const pl = s.planes[i];
    pl.depth -= STAR_SPEED * dt;
    if (pl.depth <= 0.06) s.planes.splice(i, 1);
  }
  if (!lit) return;
  s.spawn -= dt;
  if (s.spawn <= 0 && s.planes.length < STAR_PLANES) {
    s.spawn = 0.12 / STAR_SPEED;
    s.planes.push({ depth: 1, pattern: Math.floor(s.rng() * 4) % 4 });
  }
}

function drawStars(ctx, r, game) {
  const s = r.stars;
  if (!s.planes.length) return;
  ctx.beginPath();
  for (const pl of s.planes) {
    // depthScale, NOT the flying camera — see the note above.
    const k = depthScale(pl.depth) * WELL_R;
    for (const [dx, dy] of s.patterns[pl.pattern]) {
      const x = WELL_CX + dx * k;
      const y = WELL_CY + dy * k;
      // Drawn as a short radial streak rather than a dot: length grows as the
      // plane closes, which is free motion blur and reads as speed.
      const len = 1 + 7 * (1 - pl.depth) ** 2;
      const m = Math.hypot(dx, dy) || 1;
      ctx.moveTo(x, y);
      ctx.lineTo(x + (dx / m) * len, y + (dy / m) * len);
    }
  }
  beam(ctx, '#bcd8ff', 1.1, 0.85, SCENERY_PASSES);
}

// --- the frame --------------------------------------------------------------

/**
 * @param {object} r renderer
 * @param {object} game
 * @param {number} alpha unused interpolation factor, kept for the loop's shape
 * @param {number} simDt simulation seconds this frame actually advanced. The
 *   effect layer ages by THIS, not by a fixed step, so particles and shake
 *   run at the same speed on a 60Hz and a 144Hz display — and freeze along
 *   with everything else when it is 0.
 */
export function render(r, game, alpha, simDt) {
  const ctx = r.ctx;
  const cw = r.canvas.width;
  const ch = r.canvas.height;
  r.time += simDt;

  consumeFx(r, game);
  updateParticles(r.particles, simDt);
  updateStars(r, game, simDt);
  if (r.shake > 0) r.shake = Math.max(0, r.shake - SHAKE_DECAY * simDt);

  const scale = Math.min(cw / VIEW_W, ch / VIEW_H);
  const offX = (cw - VIEW_W * scale) / 2;
  const offY = (ch - VIEW_H * scale) / 2;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (r.crt) {
    // Phosphor persistence: an incomplete clear leaves a decaying ghost of the
    // last frame, which is what a real X-Y monitor's long-persistence tube
    // does. It is also the cheapest motion blur ever invented.
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
  } else {
    ctx.fillStyle = '#000';
  }
  ctx.fillRect(0, 0, cw, ch);

  let sx = 0;
  let sy = 0;
  if (r.shake > 0) {
    // Deterministic wobble from the renderer clock: no Math.random in the
    // draw path, so a recorded frame is reproducible.
    const m = Math.min(SHAKE_MAX, r.shake);
    sx = Math.sin(r.time * 61) * m;
    sy = Math.cos(r.time * 47) * m;
  }
  ctx.setTransform(scale, 0, 0, scale, offX + sx * scale, offY + sy * scale);

  drawWorld(ctx, r, game);

  ctx.setTransform(scale, 0, 0, scale, offX, offY);
  drawOverlays(ctx, r, game);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (r.crt) drawCrt(ctx, r, cw, ch);
}

/** Turn this frame's visual events into particles and shake, then clear them. */
function consumeFx(r, game) {
  for (const fx of game.fx) {
    const spec = FX_TABLE[fx.kind];
    if (!spec) continue;
    emit(r.particles, spec.burst, fx.u, fx.depth, fxColor(fx.kind, game));
    if (spec.shake > r.shake) r.shake = spec.shake;
  }
  game.fx.length = 0;
}

function fxColor(kind, game) {
  if (kind === 'playerBoom') return ENTITY_COLORS.player;
  if (kind === 'bossDown' || kind === 'bossPhase') return ENTITY_COLORS.boss;
  if (kind === 'pickup') return ENTITY_COLORS.capsule;
  if (kind === 'shield') return '#8fe6ff';
  if (kind === 'warp') return game.spec.color;
  return '#ffd9a0';
}

// --- the world --------------------------------------------------------------

/**
 * Where the eye is, for this frame. Set once at the top of drawWorld and read
 * by TP() below; every projection in the renderer goes through that one
 * function, so the camera cannot be applied to some things and not others.
 *
 * The whole between-wave sequence is this one number moving:
 *   warp     0 -> 1, welded to the claw, accelerating
 *   levelIn  -CAM_BACK -> 0, at CONSTANT velocity
 * Everything dramatic comes from the reciprocal projection in geometry.js,
 * not from any easing applied here. That is the entire lesson of the arcade
 * original: the camera moves are trivially simple and the divide supplies all
 * the drama. A canvas scale() cannot do it — a uniform scale is not a camera
 * translation, and the earlier attempt to fake one that way was wrong.
 */
let camDepth = 0;

/** Project through the active camera. The renderer's only projection call. */
function TP(well, u, depth) {
  return tubePointAt(well, u, depth, camDepth);
}

/** Nearest depth still in front of the camera; geometry behind it is dropped. */
function nearLimit() {
  return camDepth <= 0 ? 0 : Math.max(0, camDepth - 1 / WARP_K + 0.004);
}

function drawWorld(ctx, r, game) {
  camDepth = cameraDepth(game);
  // How lit the well is: dimmed while it is arriving, full once it has.
  const zoom = game.phase === 'warp' ? 1 : levelInProgress(game);

  drawStars(ctx, r, game);
  drawWell(ctx, game, zoom);
  if (game.phase === 'warp') drawWarpLane(ctx, game);
  drawSpikes(ctx, game);
  drawCapsules(ctx, game);
  drawEnemies(ctx, r, game);
  if (game.boss) drawBoss(ctx, r, game);
  drawShots(ctx, game);
  drawParticles(ctx, r, game);
  if (shouldDrawPlayer(game)) drawPlayer(ctx, r, game);
}

function shouldDrawPlayer(game) {
  if (game.phase === 'attract' || game.phase === 'gameOver' || game.phase === 'enterScore') {
    return false;
  }
  if (game.player.alive) return true;
  // A flipper capture drags the claw down the tube before it detonates, so it
  // stays on screen for the whole drag — that IS the death animation. Every
  // other death blows up where it stands and the claw goes with it.
  return game.player.captor !== null && !game.player.exploded;
}

function drawWell(ctx, game, zoom) {
  const well = game.well;
  const color = game.spec.color;
  const edges = well.closed ? well.lanes : well.lanes + 1;

  // Lane lines, rim to far end. Deliberately the dimmest thing on screen:
  // the well is scenery and the things in it are not, and a bright tube on an
  // additive display drowns out an enemy sitting on top of one of its lines.
  const near = nearLimit();
  ctx.beginPath();
  for (let i = 0; i < edges; i++) {
    const a = TP(well, i, near);
    const b = TP(well, i, TUBE_END);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  beam(ctx, color, 0.9, 0.4 * (0.4 + 0.6 * zoom), SCENERY_PASSES);

  // The far end, and then the rim on top of it and brighter — the rim is the
  // line the player actually reads their position against.
  for (const [depth, w, a] of [[TUBE_END, 1, 0.5], [near, 1.5, 0.72]]) {
    ctx.beginPath();
    for (let i = 0; i <= edges; i++) {
      const p = TP(well, i, depth);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    if (well.closed) ctx.closePath();
    beam(ctx, color, w, a * (0.4 + 0.6 * zoom), SCENERY_PASSES);
  }

  // A pulsar electrifies its entire lane, from the far end to the rim. Drawn
  // with the well rather than with the enemy because that is what it is: a
  // property of the lane, lethal at every depth, not a thing at a position.
  for (const e of game.enemies) {
    if (!isPulsing(e)) continue;
    const lane = laneOfU(well, e.u);
    ctx.beginPath();
    for (const side of [lane, lane + 1]) {
      const a = TP(well, side, 0);
      const b = TP(well, side, TUBE_END);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    beam(ctx, ENTITY_COLORS.pulsar, 2.2, 0.9);
  }
}

function drawSpikes(ctx, game) {
  const well = game.well;
  const steps = 6;
  for (let lane = 0; lane < well.lanes; lane++) {
    const h = game.spikes[lane] ?? 0;
    if (h < SPIKE_MIN) continue;
    const tip = spikeTip(h);
    if (warpCulled(1, camDepth)) continue;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const d = Math.max(nearLimit(), 1 - (1 - tip) * (i / steps));
      const p = TP(well, lane + 0.5, d);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    // Barbs, so a spike reads as a hazard rather than as a stray lane line.
    for (let i = 1; i <= steps; i++) {
      const d = 1 - (1 - tip) * (i / steps);
      const f = frameAt(well, lane + 0.5, d);
      const k = i / steps <= 0.5 ? 0.16 : 0.24;
      ctx.moveTo(f.p.x - f.ax.x * k, f.p.y - f.ax.y * k);
      ctx.lineTo(f.p.x + f.ax.x * k, f.p.y + f.ax.y * k);
    }
    beam(ctx, ENTITY_COLORS.spike, 1.3, 0.95);
  }
}

function drawEnemies(ctx, r, game) {
  const well = game.well;
  for (const e of game.enemies) {
    const shape = ENEMY_SHAPE[e.type];
    if (!shape) continue;
    const f = frameAt(well, e.u, e.depth);
    let color = ENTITY_COLORS[e.type] ?? '#ffffff';
    let width = 1.5;
    let alpha = 1;

    if (e.type === 'fuseball') {
      // In transit it cannot be shot, so it must not LOOK shootable: it
      // flickers between its two colours while it crosses.
      if (e.transit) {
        color = Math.floor(r.time * 30) % 2 ? '#b46bff' : '#2bff6a';
        alpha = 0.85;
      }
    } else if (e.type === 'pulsar') {
      const charge = pulseCharge(e);
      alpha = 0.45 + 0.55 * charge;
      width = 1.4 + 1.4 * charge;
      if (isPulsing(e)) color = '#ffffff';
    }

    ctx.beginPath();
    pathShapes(ctx, f, shape, 0.9);
    beam(ctx, color, width + 0.3, alpha);

    // A tanker carrying a capsule keeps its own purple and gets a magenta
    // core, rather than being recoloured wholesale — drawn entirely in the
    // pickup colour it read as a loose capsule, i.e. a threat disguised as a
    // reward.
    if (e.type === 'tanker' && e.carriesCapsule) {
      ctx.beginPath();
      pathShapes(ctx, f, TANKER_CARGO_SHAPE, 0.9);
      beam(ctx, ENTITY_COLORS.capsule, 1.2, alpha);
    }
  }
}

function drawBoss(ctx, r, game) {
  const b = game.boss;
  const well = game.well;
  const dying = b.dying > 0;

  // The spine linking live segments, so the ring reads as one creature.
  const live = b.segments.filter(s => s.alive);
  if (live.length > 1 && !dying) {
    ctx.beginPath();
    for (let i = 0; i < live.length; i++) {
      const p = TP(well, segmentU(game, live[i]), b.depth);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    if (well.closed && live.length === SEGMENTS) ctx.closePath();
    beam(ctx, ENTITY_COLORS.boss, 0.9, 0.35);
  }

  for (const s of b.segments) {
    if (!s.alive) continue;
    const f = frameAt(well, segmentU(game, s), b.depth, 0.55);
    const hurt = s.maxHp > 1 ? s.hp / s.maxHp : 1;
    const color = s.flash > 0 ? '#ffffff' : ENTITY_COLORS.boss;
    ctx.beginPath();
    pathShapes(ctx, f, ENEMY_SHAPE.bossSegment, 1);
    beam(ctx, color, 1.4 + 1.2 * hurt, dying ? 0.4 : 1);
  }

  if (dying) {
    // A collapsing halo over the whole band while the payout beat runs.
    const t = 1 - b.dying / 0.9;
    ctx.beginPath();
    const edges = well.closed ? well.lanes : well.lanes + 1;
    for (let i = 0; i <= edges; i++) {
      const p = TP(well, i, Math.min(1, b.depth + BOSS_HALF * (1 - t)));
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    beam(ctx, '#ffffff', 2 + 4 * (1 - t), 1 - t);
  }
}

function drawShots(ctx, game) {
  const well = game.well;
  if (game.shots.length) {
    ctx.beginPath();
    for (const s of game.shots) {
      const f = frameAt(well, s.lane + 0.5, s.depth, 0.5);
      pathShapes(ctx, f, SHOT_SHAPE, 1);
    }
    beam(ctx, ENTITY_COLORS.shot, 1.6);
  }
  if (game.enemyShots.length) {
    ctx.beginPath();
    for (const s of game.enemyShots) {
      const f = frameAt(well, s.lane + 0.5, s.depth, 0.5);
      pathShapes(ctx, f, ENEMY_SHOT_SHAPE, 1);
    }
    beam(ctx, ENTITY_COLORS.enemyShot, 1.5);
  }
}

function drawCapsules(ctx, game) {
  const well = game.well;
  for (const c of game.capsules) {
    const f = frameAt(well, c.lane + 0.5, c.depth, 0.5);
    ctx.beginPath();
    pathShapes(ctx, f, CAPSULE_SHAPE, 1);
    beam(ctx, ENTITY_COLORS.capsule, 1.4);

    const letter = POWERUP_LETTER[c.type];
    const size = Math.hypot(f.ax.x, f.ax.y);
    if (letter && size > 9) {
      const s = size / 9;
      ctx.beginPath();
      pathText(ctx, letter, f.p.x, f.p.y - 3 * s, s, 'center');
      beam(ctx, '#ffffff', 1.1);
    }
  }
}

function drawPlayer(ctx, r, game) {
  const p = game.player;
  const f = frameAt(game.well, p.lane + 0.5, p.depth, 0.5);
  const shielded = game.powerup?.type === 'shield';

  // No special case for the warp any more. The camera flies to `player.depth`
  // (see cameraScale), so a claw drawn at that depth lands back on the rim at
  // full size automatically — the tube rushes past it instead of it shrinking
  // away down the tube. It only needs scaling back up during a CAPTURE, where
  // the camera stays put and the claw really is being dragged away.
  const captured = p.captor !== null;
  const scale = captured ? Math.max(1, 0.55 / depthScale(p.depth)) : 1;

  // The same silhouette hud.js draws for the life counter. One definition, so
  // the icon can never drift from the ship it stands for.
  ctx.beginPath();
  pathShape(ctx, f, CLAW_PATH, scale);
  // A captured claw strobes as it is hauled down, so the drag reads as
  // something happening TO you rather than as flying.
  const flash = captured && Math.floor(r.time * 18) % 2 === 0;
  beam(ctx, flash ? '#ffffff' : ENTITY_COLORS.player, captured ? 2.4 : 2);

  if (shielded) {
    ctx.beginPath();
    pathShape(ctx, f, [
      [-1.15, 0.95], [-1.15, -0.2], [0, -0.85], [1.15, -0.2], [1.15, 0.95],
    ], scale);
    beam(ctx, '#8fe6ff', 1.3, 0.55 + 0.35 * Math.sin(r.time * 9));
  }
}

/**
 * Light up the lane the player is riding down during the warp. Without it the
 * phase is a coin flip rather than the lane-picking puzzle it is meant to be:
 * the claw is small and far away, the spikes it must miss are full-length and
 * a near-identical green, and there is otherwise nothing on screen saying
 * which lane is yours.
 */
function drawWarpLane(ctx, game) {
  const well = game.well;
  const lane = game.player.lane;
  ctx.beginPath();
  for (const side of [lane, lane + 1]) {
    const a = TP(well, side, nearLimit());
    const b = TP(well, side, TUBE_END);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  beam(ctx, ENTITY_COLORS.player, 1.4, 0.5);
}

function drawParticles(ctx, r, game) {
  const items = r.particles.items;
  if (!items.length) return;
  const well = game.well;
  // Grouped by colour so a burst is one path and three strokes, not thirty.
  const byColor = new Map();
  for (const q of items) {
    if (!byColor.has(q.color)) byColor.set(q.color, []);
    byColor.get(q.color).push(q);
  }
  for (const [color, group] of byColor) {
    ctx.beginPath();
    for (const q of group) {
      const p = TP(well, wrapLanePos(well, q.u), Math.max(0, Math.min(1, q.depth)));
      // Shrink with age rather than dimming: one path per colour stays one
      // path, and on an additive display a shortening streak reads as a
      // cooling ember more convincingly than a fading one does.
      const s = q.size * fade(q) * (0.4 + 0.6 * depthScale(q.depth));
      ctx.moveTo(p.x - s, p.y);
      ctx.lineTo(p.x + s, p.y);
    }
    beam(ctx, color, 1.2, 0.85, SCENERY_PASSES);
  }
}

// --- overlays ---------------------------------------------------------------

function drawOverlays(ctx, r, game) {
  const view = { w: VIEW_W, h: VIEW_H };
  const B = (color, width, alpha) => beam(ctx, color, width, alpha);

  if (game.zapFlash > 0) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = Math.min(0.5, game.zapFlash * 0.9);
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  switch (game.phase) {
    case 'attract': drawAttract(ctx, r, game, view, B); return;
    case 'enterScore': drawEnterScore(ctx, game, view, B); return;
    case 'gameOver': drawGameOver(ctx, game, view, B); break;
    default: break;
  }

  drawHUD(ctx, game, B, view);

  const arriving = levelInProgress(game);
  if (game.levelFlash > 0 && game.phase === 'levelIn' && arriving > 0.45) {
    ctx.beginPath();
    pathText(ctx, `LEVEL ${game.level}`, VIEW_W / 2, VIEW_H / 2 - 40, 3, 'center');
    B(game.spec.color, 2, Math.min(1, game.levelFlash));
    if (game.spec.boss) {
      ctx.beginPath();
      pathText(ctx, 'HYDRA', VIEW_W / 2, VIEW_H / 2 - 12, 2.2, 'center');
      B(ENTITY_COLORS.boss, 1.8, Math.min(1, game.levelFlash));
    }
  }

  // The punch-through: a hard white flash over the first moments of levelIn,
  // covering the instant the camera is thrown clear behind the next well.
  // Without it the camera appears to rewind; with it, you came out the other
  // side of something.
  if (game.phase === 'levelIn' && arriving < 0.12) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.8 * (1 - arriving / 0.12);
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  if (game.paused) {
    dim(ctx, 0.55);
    ctx.beginPath();
    pathText(ctx, 'PAUSED', VIEW_W / 2, VIEW_H / 2 - 20, 3.2, 'center');
    B('#ffffff', 2);
    ctx.beginPath();
    pathText(ctx, 'P TO RESUME', VIEW_W / 2, VIEW_H / 2 + 20, 1.3, 'center');
    B('#7f8fb0', 1);
  }
}

/**
 * Has a real finger touched the screen? input.js marks <body> on the first
 * touchstart. Read here rather than plumbed through `game` because it is a
 * fact about the display, not about the simulation.
 */
function isTouch() {
  try {
    return document.body.classList.contains('touch');
  } catch {
    return false;
  }
}

function dim(ctx, a) {
  ctx.fillStyle = `rgba(0,0,0,${a})`;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
}

function drawAttract(ctx, r, game, view, B) {
  dim(ctx, 0.55);

  const bob = Math.sin(r.time * 1.6) * 2;
  ctx.beginPath();
  pathText(ctx, 'TEMPEST', VIEW_W / 2, 44 + bob, 5.5, 'center');
  B('#25e0ff', 2.6);
  ctx.beginPath();
  pathText(ctx, 'RETRO-MOD', VIEW_W / 2, 84 + bob, 1.6, 'center');
  B('#ff45d8', 1.3);

  // Mode select.
  const y = 118;
  for (let i = 0; i < MODES.length; i++) {
    const m = MODES[i];
    const x = VIEW_W / 2 + (i - (MODES.length - 1) / 2) * 128;
    const on = i === game.modeIndex;
    ctx.beginPath();
    pathText(ctx, m.label, x, y, on ? 2 : 1.5, 'center');
    B(on ? '#ffe23a' : '#5d6b8c', on ? 1.6 : 1);
    ctx.beginPath();
    pathText(ctx, `WAVE ${m.level}`, x, y + (on ? 16 : 13), 1, 'center');
    B(on ? '#ffffff' : '#41506e', 1);
    if (on) {
      ctx.beginPath();
      const w = textWidth(m.label, 2) / 2 + 12;
      pathText(ctx, '>', x - w - 6, y + 1, 1.6, 'center');
      pathText(ctx, '<', x + w + 6, y + 1, 1.6, 'center');
      B('#ffe23a', 1.4);
    }
  }

  const touch = isTouch();
  ctx.beginPath();
  pathText(
    ctx,
    touch ? 'TAP LEFT OR RIGHT TO SELECT   FIRE TO START' : 'LEFT / RIGHT SELECT   FIRE TO START',
    VIEW_W / 2, 152, 1.1, 'center',
  );
  B('#7f8fb0', 1);

  // High score table.
  ctx.beginPath();
  pathText(ctx, 'HIGH SCORES', VIEW_W / 2, 182, 1.4, 'center');
  B('#25e0ff', 1.1);
  const rows = (game.highScores ?? []).slice(0, 6);
  for (let i = 0; i < rows.length; i++) {
    const e = rows[i];
    const ry = 200 + i * 14;
    ctx.beginPath();
    pathText(ctx, e.initials, VIEW_W / 2 - 74, ry, 1.3, 'left');
    pathText(ctx, formatScore(e.score), VIEW_W / 2 - 10, ry, 1.3, 'left');
    pathText(ctx, `L${e.level}`, VIEW_W / 2 + 78, ry, 1.3, 'left');
    B(i === 0 ? '#ffe23a' : '#8fa0c4', 1.05);
  }

  // The key list is useless on a phone, where there is no keyboard to press
  // any of it on. input.js flags a real touchstart on <body>.
  ctx.beginPath();
  if (touch) {
    pathText(ctx, 'HOLD BOTTOM LEFT TO SPIN', VIEW_W / 2, 300, 1, 'center');
    pathText(ctx, 'FIRE AND ZAP AT THE RIGHT', VIEW_W / 2, 314, 1, 'center');
  } else {
    pathText(ctx, 'ARROWS SPIN   SPACE FIRE   SHIFT SUPERZAPPER', VIEW_W / 2, 300, 1, 'center');
    pathText(ctx, 'P PAUSE   R RESTART   M MUTE   C CRT', VIEW_W / 2, 314, 1, 'center');
  }
  B('#5d6b8c', 0.9);

  ctx.beginPath();
  pathText(ctx, 'AFTER TEMPEST, ATARI 1981', VIEW_W / 2, 338, 0.9, 'center');
  B('#41506e', 0.9);
}

function drawEnterScore(ctx, game, view, B) {
  dim(ctx, 0.72);
  ctx.beginPath();
  pathText(ctx, 'HIGH SCORE', VIEW_W / 2, 70, 3, 'center');
  B('#ffe23a', 2);
  ctx.beginPath();
  pathText(ctx, formatScore(game.score), VIEW_W / 2, 108, 2.2, 'center');
  B('#ffffff', 1.6);
  ctx.beginPath();
  pathText(ctx, `REACHED WAVE ${game.level}`, VIEW_W / 2, 138, 1.2, 'center');
  B('#7f8fb0', 1);

  const scale = 4.5;
  const step = 34;
  const left = VIEW_W / 2 - (step * (INITIALS_LEN - 1)) / 2;
  for (let i = 0; i < INITIALS_LEN; i++) {
    const x = left + i * step;
    const sel = i === game.initialIndex;
    ctx.beginPath();
    pathText(ctx, game.initials[i], x, 180, scale, 'center');
    B(sel ? '#ffffff' : '#8fa0c4', sel ? 2 : 1.3);
    if (sel) {
      ctx.beginPath();
      ctx.moveTo(x - 12, 212);
      ctx.lineTo(x + 12, 212);
      B('#ffe23a', 1.6);
    }
  }

  ctx.beginPath();
  pathText(ctx, 'UP / DOWN LETTER   LEFT / RIGHT SLOT', VIEW_W / 2, 246, 1.1, 'center');
  pathText(ctx, 'FIRE TO CONFIRM', VIEW_W / 2, 262, 1.1, 'center');
  B('#7f8fb0', 1);
}

function drawGameOver(ctx, game, view, B) {
  dim(ctx, 0.6);
  ctx.beginPath();
  pathText(ctx, 'GAME OVER', VIEW_W / 2, 110, 4, 'center');
  B('#ff2b2b', 2.2);
  ctx.beginPath();
  pathText(ctx, formatScore(game.score), VIEW_W / 2, 156, 2.4, 'center');
  B('#ffffff', 1.8);
  ctx.beginPath();
  pathText(ctx, `WAVE ${game.level}    WAVES CLEARED ${game.stats.waves}`, VIEW_W / 2, 190, 1.2, 'center');
  pathText(ctx, `BEST CHAIN X${game.combo.best}`, VIEW_W / 2, 206, 1.2, 'center');
  B('#7f8fb0', 1);
}

// --- CRT --------------------------------------------------------------------

/**
 * Scanlines and a vignette, cached to an offscreen canvas and rebuilt only
 * when the display size changes. Drawn in SCREEN space so a scanline is one
 * real device row — draw it inside the design-space transform and it becomes a
 * fat zebra stripe at any scale above 1.
 */
function drawCrt(ctx, r, cw, ch) {
  if (!r.overlay || r.overlayW !== cw || r.overlayH !== ch) {
    const c = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(cw, ch)
      : Object.assign(document.createElement('canvas'), { width: cw, height: ch });
    c.width = cw;
    c.height = ch;
    const o = c.getContext('2d');
    o.clearRect(0, 0, cw, ch);
    o.fillStyle = 'rgba(0,0,0,0.20)';
    for (let y = 0; y < ch; y += 2) o.fillRect(0, y, cw, 1);

    const g = o.createRadialGradient(
      cw / 2, ch / 2, Math.min(cw, ch) * 0.32,
      cw / 2, ch / 2, Math.max(cw, ch) * 0.72,
    );
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.55)');
    o.fillStyle = g;
    o.fillRect(0, 0, cw, ch);

    r.overlay = c;
    r.overlayW = cw;
    r.overlayH = ch;
  }
  ctx.drawImage(r.overlay, 0, 0);
}
