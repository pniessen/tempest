// score.js — the scoring choke point and the persistent high-score table.
//
// Pure logic apart from the localStorage helpers at the bottom, which are
// wrapped so this module still imports cleanly under `node --test`.
//
// EVERY point in the game goes through award(). Nothing anywhere does
// `game.score += n`. That is what makes the combo multiplier a single line
// instead of a rule every call site has to remember, and it is why
// game.scoreEvents is a complete, trustworthy log of a run.

const STORAGE_KEY = 'tempest-scores';
export const INITIALS_LEN = 3;
export const HIGH_SCORE_SLOTS = 8;

/** Base values, before the combo multiplier. */
export const POINTS = {
  flipper: 150,
  tanker: 100,
  spiker: 50,
  fuseball: 250,
  pulsar: 200,
  enemyShot: 25,
  capsule: 150,
  bossSegment: 500,
  boss: 5000,
  // A spike shot down during the wave. Small on its own; the level-clear
  // sweep is where clearing the well actually pays.
  spike: 10,
};

/** A life every EXTRA_LIFE_EVERY points, forever. */
export const EXTRA_LIFE_EVERY = 25000;
export const MAX_LIVES = 6;

/**
 * Add points. `base` is the pre-multiplier value; the combo multiplier held
 * coming into this frame is applied here and nowhere else.
 *
 * `tag` names the source and is logged. Tags in NO_COMBO are exempt from the
 * multiplier: end-of-level tallies are not a display of skill and letting
 * them ride an x8 turns the bonus screen into the whole game.
 *
 * @returns {number} the points actually added.
 */
const NO_COMBO = new Set(['levelBonus', 'spikeBonus', 'lifeBonus']);

/**
 * How many score records to keep. The log is a debugging and testing aid,
 * nothing reads it at runtime, and the game is endless — left uncapped it
 * reached 4,300 records / 279 KB after half an hour and kept climbing. Old
 * entries are dropped from the front.
 */
export const SCORE_LOG_LIMIT = 512;

export function award(game, base, tag) {
  const mult = NO_COMBO.has(tag) ? 1 : (game.combo?.mult ?? 1);
  const gained = Math.round(base * mult);
  game.score += gained;
  game.scoreEvents.push({ tag, base, mult, gained, score: game.score });
  if (game.scoreEvents.length > SCORE_LOG_LIMIT) game.scoreEvents.shift();
  checkExtraLife(game);
  return gained;
}

/**
 * Award lives for crossing EXTRA_LIFE_EVERY boundaries. Driven off a counter
 * of thresholds already granted rather than off `score % EXTRA_LIFE_EVERY`,
 * so a single award that vaults two boundaries at once — entirely possible
 * with an x8 boss kill — grants both lives instead of one.
 */
export function checkExtraLife(game) {
  const earned = Math.floor(game.score / EXTRA_LIFE_EVERY);
  while (game.livesGranted < earned) {
    game.livesGranted += 1;
    if (game.lives < MAX_LIVES) {
      game.lives += 1;
      game.events.push('extraLife');
    }
  }
}

// --- high score table -------------------------------------------------------

function safeStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null; // Safari private mode throws on access, not just on write.
  }
}

function sanitizeEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const score = Number(e.score);
  if (!Number.isFinite(score) || score < 0) return null;
  const initials = String(e.initials ?? 'AAA')
    .toUpperCase()
    .replace(/[^A-Z .]/g, '')
    .slice(0, INITIALS_LEN)
    .padEnd(INITIALS_LEN, ' ');
  const level = Number(e.level);
  return {
    initials,
    score: Math.floor(score),
    level: Number.isFinite(level) && level > 0 ? Math.floor(level) : 1,
  };
}

export const DEFAULT_SCORES = [
  { initials: 'AJC', score: 30000, level: 9 },
  { initials: 'DTS', score: 22000, level: 7 },
  { initials: 'ROM', score: 16000, level: 6 },
  { initials: 'VEC', score: 11000, level: 5 },
  { initials: 'TUB', score: 7000, level: 4 },
  { initials: 'ZAP', score: 4500, level: 3 },
  { initials: 'FLP', score: 2500, level: 2 },
  { initials: 'AAA', score: 1000, level: 1 },
];

export function loadScores() {
  const store = safeStorage();
  if (!store) return DEFAULT_SCORES.map(e => ({ ...e }));
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SCORES.map(e => ({ ...e }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_SCORES.map(e => ({ ...e }));
    const clean = parsed.map(sanitizeEntry).filter(Boolean);
    if (!clean.length) return DEFAULT_SCORES.map(e => ({ ...e }));
    return clean.sort((a, b) => b.score - a.score).slice(0, HIGH_SCORE_SLOTS);
  } catch {
    return DEFAULT_SCORES.map(e => ({ ...e }));
  }
}

export function saveScores(list) {
  const store = safeStorage();
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, HIGH_SCORE_SLOTS)));
  } catch {
    // Quota or private mode. A lost high score is not worth a broken game.
  }
}

/** Would `score` earn a place on the table? */
export function isHighScore(score, list = loadScores()) {
  if (score <= 0) return false;
  if (list.length < HIGH_SCORE_SLOTS) return true;
  return score > list[list.length - 1].score;
}

/** Insert and persist. Returns the new table. */
export function recordScore(initials, score, level, list = loadScores()) {
  const entry = sanitizeEntry({ initials, score, level }) || { initials: 'AAA', score: 0, level: 1 };
  const next = list.concat([entry]).sort((a, b) => b.score - a.score).slice(0, HIGH_SCORE_SLOTS);
  saveScores(next);
  return next;
}
