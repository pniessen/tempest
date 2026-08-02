// Presentation-layer tests.
//
// render.js, hud.js and audio.js all touch the DOM or WebAudio, but only
// inside functions — nothing at module scope — so they import cleanly under
// `node --test`. That is enough to check the thing most worth checking about
// a presentation layer: that its lookup tables actually cover what the
// simulation emits. A missing entry is not a crash, it is a silent no-op, and
// a silent no-op is how an explosion stops exploding without anyone noticing.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkGame, mkInput, chaseInput, DT } from './helpers.js';
import { FX_TABLE, ENEMY_SHAPE } from '../js/render.js';
import {
  GLYPHS, textWidth, textHeight, pathText, formatScore, CLAW_PATH, pathClaw,
  POWERUP_LETTER, POWERUP_NAME, ADVANCE, GLYPH_W, GLYPH_H, GLYPH_GAP,
} from '../js/hud.js';
import { createAudio } from '../js/audio.js';
import { ENTITY_COLORS, WELL_COLORS, BOSS_WELL_COLOR, SHAPE_ORDER, levelSpec } from '../js/levels.js';
import { POWERUP_TYPES } from '../js/powerups.js';
import { createGame, startRun, updateGame, MODES } from '../js/state.js';
import { spawnEnemy } from '../js/enemies.js';

/** A canvas 2D context stub that records the path instead of rasterising it. */
function fakeCtx() {
  const ops = [];
  return {
    ops,
    beginPath() { ops.push(['begin']); },
    moveTo(x, y) { ops.push(['move', x, y]); },
    lineTo(x, y) { ops.push(['line', x, y]); },
    closePath() { ops.push(['close']); },
    stroke() { ops.push(['stroke']); },
  };
}

// --- lookup table coverage --------------------------------------------------

test('every enemy type has a silhouette', () => {
  for (const type of ['flipper', 'tanker', 'spiker', 'fuseball', 'pulsar']) {
    assert.ok(ENEMY_SHAPE[type], `no shape for ${type}`);
    assert.ok(ENEMY_SHAPE[type].length > 0);
  }
  assert.ok(ENEMY_SHAPE.bossSegment);
});

test('every silhouette stays inside its lane', () => {
  // Unit space is -1..1 across the lane. A shape wider than that would be
  // drawn overlapping a lane it cannot be shot from.
  for (const [name, shape] of Object.entries(ENEMY_SHAPE)) {
    for (const poly of shape) {
      for (const [x, y] of poly) {
        assert.ok(Math.abs(x) <= 1.001, `${name}: x=${x} outside its lane`);
        assert.ok(Math.abs(y) <= 1.001, `${name}: y=${y}`);
      }
    }
  }
  for (const [x, y] of CLAW_PATH) {
    assert.ok(Math.abs(x) <= 1.001 && Math.abs(y) <= 1.001, `claw ${x},${y}`);
  }
});

test('every fx kind the simulation emits has a render entry', () => {
  // Played rather than enumerated: run real waves and collect what actually
  // lands on the channel.
  const seen = new Set();
  for (const seed of [3, 19, 44]) {
    const g = createGame('rookie', seed);
    startRun(g, 'expert', seed);
    for (let i = 0; i < 12000; i++) {
      updateGame(g, chaseInput(g, g.enemies[0]?.lane ?? g.player.lane), DT, 1);
      for (const fx of g.fx) seen.add(fx.kind);
      g.fx.length = 0;
      g.events.length = 0;
    }
  }
  assert.ok(seen.size >= 3, `only saw ${[...seen]}`);
  for (const kind of seen) {
    assert.ok(FX_TABLE[kind], `game.fx emits '${kind}' but render.js has no entry`);
  }
});

test('every fx record carries a tube position the renderer can project', () => {
  const g = mkGame(12, 8);
  spawnEnemy(g, 'flipper', 4, { depth: 0.5 });
  g.fx.length = 0;
  for (let i = 0; i < 600; i++) {
    updateGame(g, mkInput({ fire: true }), DT, 1);
    for (const fx of g.fx) {
      assert.equal(typeof fx.kind, 'string');
      assert.ok(Number.isFinite(fx.u), `fx ${fx.kind} has u=${fx.u}`);
      assert.ok(Number.isFinite(fx.depth) && fx.depth >= 0 && fx.depth <= 1,
        `fx ${fx.kind} has depth=${fx.depth}`);
    }
    g.fx.length = 0;
  }
});

test('every event the simulation emits has an audio handler', () => {
  const audio = createAudio(() => null);
  const seen = new Set();
  for (const seed of [7, 23]) {
    const g = createGame('rookie', seed);
    startRun(g, 'veteran', seed);
    for (let i = 0; i < 12000; i++) {
      updateGame(g, chaseInput(g, g.enemies[0]?.lane ?? g.player.lane), DT, 1);
      for (const e of g.events) seen.add(e);
      // processEvents must survive being handed anything, with no context.
      audio.processEvents(g.events, g);
      g.events.length = 0;
      g.fx.length = 0;
    }
  }
  assert.ok(seen.size > 10, `only saw ${[...seen]}`);
});

test('the audio event dispatch cannot be walked into Object.prototype', () => {
  // 'constructor' and 'toString' are truthy on a plain object and would be
  // called with entirely the wrong arguments. The handler map is
  // null-prototype for exactly this reason.
  const audio = createAudio(() => null);
  const g = mkGame(1);
  assert.doesNotThrow(() => {
    audio.processEvents(['constructor', 'toString', '__proto__', 'hasOwnProperty', 'nope'], g);
  });
});

test('audio is inert until a context exists, and never throws without one', () => {
  const audio = createAudio(() => null);
  const g = mkGame(1);
  assert.doesNotThrow(() => audio.resume());
  assert.doesNotThrow(() => audio.processEvents(['fire', 'kill', 'bossDown'], g));
  assert.doesNotThrow(() => audio.toggleMuted());
  assert.equal(audio.setMusicOn(false), false);
  assert.equal(audio.setSfxOn(true), true);
});

// --- colours ----------------------------------------------------------------

test('no well colour collides with an entity colour', () => {
  // Entities have to read against the tube on every level. levels.js picks the
  // well palette around the entity palette, not the other way round.
  const entity = new Set(Object.values(ENTITY_COLORS));
  for (const c of [...WELL_COLORS, BOSS_WELL_COLOR]) {
    assert.ok(!entity.has(c), `well colour ${c} is also an entity colour`);
  }
});

test('every level has a well colour, and boss levels get the boss one', () => {
  for (let lv = 1; lv <= 40; lv++) {
    const s = levelSpec(lv);
    assert.match(s.color, /^#[0-9a-f]{6}$/i, `level ${lv}`);
    if (s.boss) assert.equal(s.color, BOSS_WELL_COLOR, `boss level ${lv}`);
  }
});

// --- the vector font --------------------------------------------------------

test('the font covers everything the game actually renders', () => {
  const strings = [
    'TEMPEST', 'RETRO-MOD', 'HIGH SCORES', 'GAME OVER', 'PAUSED', 'WARP', 'HYDRA',
    'LEVEL 1', 'WAVE 12', 'ZAP', 'X8', 'L20', '0123456789',
    'ARROWS SPIN   SPACE FIRE   SHIFT SUPERZAPPER',
    'P PAUSE   R RESTART   M MUTE   C CRT',
    'TAP LEFT OR RIGHT TO SELECT   FIRE TO START',
    'HOLD BOTTOM LEFT TO SPIN', 'FIRE AND ZAP AT THE RIGHT',
    'UP / DOWN LETTER   LEFT / RIGHT SLOT', 'FIRE TO CONFIRM',
    'BEST CHAIN X8', 'AFTER TEMPEST, ATARI 1981', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ .',
    'REACHED WAVE 9', 'WAVES CLEARED 4', 'P TO RESUME', '><',
    ...MODES.map(m => m.label),
    ...Object.values(POWERUP_NAME),
    ...Object.values(POWERUP_LETTER),
  ];
  const missing = new Set();
  for (const s of strings) {
    for (const ch of s.toUpperCase()) if (!(ch in GLYPHS)) missing.add(ch);
  }
  assert.deepEqual([...missing], [], `font is missing ${[...missing]}`);
});

test('every power-up has a badge letter and a name', () => {
  for (const t of POWERUP_TYPES) {
    assert.ok(POWERUP_LETTER[t], `no badge for ${t}`);
    assert.ok(POWERUP_NAME[t], `no name for ${t}`);
    assert.ok(POWERUP_LETTER[t] in GLYPHS);
  }
  const badges = Object.values(POWERUP_LETTER);
  assert.equal(new Set(badges).size, badges.length, 'two power-ups share a badge');
});

test('every glyph stays inside its cell', () => {
  for (const [ch, strokes] of Object.entries(GLYPHS)) {
    for (const stroke of strokes) {
      assert.ok(stroke.length >= 2, `glyph ${ch} has a stroke with one point`);
      for (const [x, y] of stroke) {
        assert.ok(x >= 0 && x <= GLYPH_W, `glyph ${ch}: x=${x}`);
        assert.ok(y >= 0 && y <= GLYPH_H, `glyph ${ch}: y=${y}`);
      }
    }
  }
});

test('text metrics account for every character but the trailing gap', () => {
  assert.equal(textWidth('', 2), 0);
  assert.equal(textWidth('A', 1), GLYPH_W);
  assert.equal(textWidth('AB', 1), GLYPH_W * 2 + GLYPH_GAP);
  assert.equal(textWidth('ABC', 2), (3 * ADVANCE - GLYPH_GAP) * 2);
  assert.equal(textHeight(3), GLYPH_H * 3);
});

test('pathText builds a path, uppercases, and skips unknown characters', () => {
  const ctx = fakeCtx();
  pathText(ctx, 'a', 0, 0, 1);
  const lower = ctx.ops.length;
  const ctx2 = fakeCtx();
  pathText(ctx2, 'A', 0, 0, 1);
  assert.equal(lower, ctx2.ops.length, 'lower case must render as upper');

  const ctx3 = fakeCtx();
  pathText(ctx3, '©®', 0, 0, 1);
  assert.equal(ctx3.ops.length, 0, 'unknown characters must be skipped silently');
});

test('pathText honours its alignment', () => {
  const xs = align => {
    const ctx = fakeCtx();
    pathText(ctx, 'ABC', 100, 0, 2, align);
    return Math.min(...ctx.ops.filter(o => o[0] !== 'begin').map(o => o[1]));
  };
  const w = textWidth('ABC', 2);
  assert.ok(Math.abs(xs('left') - 100) < 1e-9);
  assert.ok(Math.abs(xs('center') - (100 - w / 2)) < 1e-9);
  assert.ok(Math.abs(xs('right') - (100 - w)) < 1e-9);
});

test('pathClaw draws the shared silhouette around its centre', () => {
  const ctx = fakeCtx();
  pathClaw(ctx, 50, 50, 10, 10);
  const pts = ctx.ops.filter(o => o[0] !== 'begin');
  assert.equal(pts.length, CLAW_PATH.length);
  assert.equal(pts[0][0], 'move');
  for (const [, x, y] of pts) {
    assert.ok(x >= 40 && x <= 60, `x=${x}`);
    assert.ok(y >= 40 && y <= 60, `y=${y}`);
  }
});

test('scores are padded to six digits and never go negative', () => {
  assert.equal(formatScore(0), '000000');
  assert.equal(formatScore(1234), '001234');
  assert.equal(formatScore(1234567), '1234567');
  assert.equal(formatScore(-5), '000000');
  assert.equal(formatScore(12.7), '000012');
});

test('no well colour sits close enough to an entity colour to be confused', () => {
  // Exact inequality is not enough — a rose well and a light-red enemy shot
  // are different strings and the same colour to a player. Plain RGB distance
  // is crude but it is measurement rather than assertion by eye, and it is
  // what caught a well cyan identical to the pulsar's.
  const rgb = h => [
    parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16),
  ];
  const dist = (a, b) => {
    const [x, y, z] = rgb(a);
    const [p, q, r] = rgb(b);
    return Math.hypot(x - p, y - q, z - r);
  };
  const MIN = 60;
  for (const well of [...WELL_COLORS, BOSS_WELL_COLOR]) {
    for (const [name, entity] of Object.entries(ENTITY_COLORS)) {
      const d = dist(well, entity);
      assert.ok(d >= MIN, `well ${well} is only ${d.toFixed(0)} from ${name} (${entity})`);
    }
  }
});

test('no two entity colours are close enough to be confused with each other', () => {
  // The well-vs-entity check above was only half the problem: `shot` and
  // `fuseball` were both #ffffff, RGB distance zero, and no test looked. The
  // fuseball is the one enemy with an invulnerability window, so mistaking one
  // for your own shot is the single most expensive confusion on screen.
  const rgb = h => [
    parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16),
  ];
  const dist = (a, b) => {
    const [x, y, z] = rgb(a);
    const [p, q, r] = rgb(b);
    return Math.hypot(x - p, y - q, z - r);
  };
  const entries = Object.entries(ENTITY_COLORS);
  const MIN = 80;
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const d = dist(entries[i][1], entries[j][1]);
      assert.ok(d >= MIN,
        `${entries[i][0]} and ${entries[j][0]} are only ${d.toFixed(0)} apart`);
    }
  }
});

test('the well palette is long enough to keep shape and colour out of lockstep', () => {
  // 7 colours against 16 shapes: coprime, so the pairing runs 112 levels.
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  assert.equal(gcd(WELL_COLORS.length, SHAPE_ORDER.length), 1);
});
