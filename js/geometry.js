// geometry.js — the well (tube) shapes and the perspective projection that
// turns a (lane, depth) simulation coordinate into a view-space point.
//
// Pure logic: no DOM/canvas/audio imports, Node-testable in isolation. This
// is deliberately the ONLY place that knows what a well looks like — both
// the simulation (collision, flipping, spikes) and render.js call the same
// project()/laneCenter() functions, so the picture and the maths can never
// drift apart. That was the single biggest bug class in the sibling project
// (see docs/BUILD-LOG.md, "reachability"): an enemy that renders in one
// place and collides in another is unhittable and nobody notices.
//
// COORDINATES
//   lane   integer 0..lanes-1. A lane is the strip between rim vertex L and
//          rim vertex L+1; its centre line is at vertex-space u = L + 0.5.
//   u      continuous position along the rim in *vertex* units. Integers sit
//          on lane boundaries (where fuseballs travel), halves on lane
//          centres (where everything else travels).
//   depth  0 = the rim, right under the player's claw. 1 = the far end of
//          the tube. Enemies spawn at 1 and come at you.

export const VIEW_W = 480;
export const VIEW_H = 360;
export const HUD_H = 34;

/** Vanishing point. Sits above centre so open wells have room below it. */
export const WELL_CX = 240;
export const WELL_CY = 180;
/** Rim "radius": unit outline coordinates are multiplied by this. */
export const WELL_R = 140;

/**
 * The far end of the tube is drawn at FAR_SCALE of rim size rather than
 * collapsing to a point — real Tempest's tube bottoms out in a small
 * visible copy of the shape, and enemies need somewhere to *be* at depth 1.
 *
 * DEPTH_K bends the depth->size curve so an enemy accelerates visually as it
 * closes, which is the whole feel of the game. Both numbers were set by
 * looking at the picture: at K=2.6 an enemy is down to 30% size by the
 * halfway mark and the middle third of every approach is an illegible knot of
 * specks around the vanishing point. At 1.5 it is 39% at the halfway mark and
 * still grows 2.6x over the second half — the rush is intact, the tube is
 * readable.
 */
export const FAR_SCALE = 0.14;
export const DEPTH_K = 1.5;

export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Size multiplier of the well cross-section at `depth`. 1 at the rim. */
export function depthScale(depth) {
  const d = clamp01(depth);
  return FAR_SCALE + (1 - FAR_SCALE) * ((1 - d) / (1 + DEPTH_K * d));
}

/**
 * The warp projection: a TRUE 1/z perspective divide, with the camera at
 * `cam` (in tube-lengths; 0 is the rim, negative is behind the well).
 *
 * `depthScale` above cannot be used for this, and the reason is worth stating
 * because it is not obvious. Expanded, depthScale is (1 - 0.65d)/(1 + 1.5d) —
 * a Mobius map whose NUMERATOR depends on d. A camera translation is only a
 * substitution d -> d - cam under a pure divide; under that map it gives
 * geometrically wrong results. Scaling the whole picture by 1/depthScale(cam)
 * looks plausible and is not the same thing.
 *
 * WARP_K is the arcade's: the original divides by (depth - eye) with the eye
 * 16 units in front of the rim and 224 units to the far end, giving a ratio
 * between 5.1 and 8.6 depending on the well. 6.143 is picked so that
 * warpScale(1, 0) lands exactly on FAR_SCALE, i.e. the warp projection agrees
 * with the play projection at both ends of the tube and is merely steeper in
 * between — which is what makes a camera move through it dramatic.
 *
 * The near clamp is the original's too (CHKDEP): without it, geometry level
 * with the camera divides by zero.
 */
export const WARP_K = 6.143;
const WARP_NEAR_CLAMP = 0.375;

export function warpScale(depth, cam) {
  return 1 / Math.max(WARP_NEAR_CLAMP, 1 + WARP_K * (depth - cam));
}

/** Is this depth behind the camera, and so to be dropped entirely? */
export function warpCulled(depth, cam) {
  return depth < cam - 1 / WARP_K;
}

/**
 * Project through whichever divide applies. `cam === 0` is ordinary play and
 * uses depthScale, so nothing about the game outside the warp changes.
 */
export function tubePointAt(well, u, depth, cam = 0) {
  const s = cam === 0 ? depthScale(depth) : warpScale(depth, cam);
  const p = rimAt(well, u);
  return {
    x: well.center.x + (p.x - well.center.x) * s,
    y: well.center.y + (p.y - well.center.y) * s,
  };
}

// --- shape outlines ---------------------------------------------------------
// Unit space: x right, y DOWN (screen convention), roughly within [-1, 1].
// Outlines are polygons (closed) or polylines (open); makeWell resamples them
// to equal-arc-length lanes, so the vertex count here is free — it only has
// to describe the silhouette.

function circleOutline(n = 64, from = -Math.PI / 2, span = Math.PI * 2, closed = true) {
  const pts = [];
  const steps = closed ? n : n - 1;
  for (let i = 0; i < n; i++) {
    const a = from + span * (i / steps);
    pts.push([Math.cos(a), Math.sin(a)]);
  }
  return pts;
}

function polarOutline(rOf, n = 144) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (Math.PI * 2 * i) / n;
    const r = rOf(a);
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

function heartOutline(n = 144) {
  const raw = [];
  let max = 0;
  for (let i = 0; i < n; i++) {
    const t = (Math.PI * 2 * i) / n;
    const x = 16 * Math.sin(t) ** 3;
    // Negated: the textbook heart has +y up, our view space has +y down.
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    max = Math.max(max, Math.abs(x), Math.abs(y));
    raw.push([x, y]);
  }
  return raw.map(([x, y]) => [x / max, y / max]);
}

const P = 1 / 3; // plus arm half-width — see the `plus` entry below

/**
 * The sixteen wells. Sixteen is not an arbitrary number: the arcade original
 * ships sixteen distinct well shapes and cycles them, so the shape you are
 * looking at tells you where you are in the loop.
 *
 * `lanes` varies per well, under two constraints that between them fix every
 * count here:
 *
 *  1. For a hard-cornered outline the count must divide the corner structure,
 *     so corners land on lane boundaries and every lane comes out exactly the
 *     same width. resample() preserves the corners either way; this is what
 *     also makes the lanes equal. See each entry's arithmetic.
 *  2. The resulting lane must land in roughly a 35-70px band at the rim.
 *     That is not fussiness — a lane is how wide the player's claw is, and
 *     everything in the tube is drawn to lane width. `plus` at 12 lanes and
 *     `hex` at 12 are both legal under (1) and give 93px and 70px lanes; the
 *     claw becomes a smear twice the size of the one on any other well.
 *
 * Within that band the count still varies (12 to 24), and how far a flipper
 * has to travel to reach you is a real difficulty knob.
 *
 * There is a third constraint, and it is on the OUTLINE rather than the lane
 * count: every lane's centre must sit at least ~60px from the vanishing
 * point. Depth is drawn along that radius, so a lane close to the centre has
 * almost no depth to draw along — an enemy approaching down it never appears
 * to move, and the player standing in it has no warning of anything. It is
 * invisible to the lane-WIDTH check, because a lane can be a comfortable
 * 66px wide and still sit 19px from the centre. That is what the original
 * `bowtie` did: its waist passed within 19px of the vanishing point, giving
 * two of its sixteen lanes 16px of depth travel against the circle's 118px.
 * A bowtie cannot be fixed — the pinch through the middle IS the shape — so
 * it was replaced by `pentagon`.
 */
const SHAPES = {
  circle: { closed: true, lanes: 16, outline: circleOutline(96) },
  // 4 sides x 5 lanes.
  square: { closed: true, lanes: 20, outline: [[-1, -1], [1, -1], [1, 1], [-1, 1]] },
  // Arm half-width 1/3 makes all twelve edges exactly 2/3 long (an arm's
  // short edge is 2*(1/3), its long edge 1 - 1/3), so 24 lanes map two to
  // each. Twelve would map one to one and is the obvious choice, but it gives
  // 93px lanes — see the note on the SHAPES table. This is the long way
  // round: more lanes than any other well, and the claw takes real time to
  // cross it.
  plus: {
    closed: true,
    lanes: 24,
    outline: [
      [-P, -1], [P, -1], [P, -P], [1, -P],
      [1, P], [P, P], [P, 1], [-P, 1],
      [-P, P], [-1, P], [-1, -P], [-P, -P],
    ],
  },
  heart: { closed: true, lanes: 16, outline: heartOutline() },
  // A smooth six-lobe rosette rather than a hard-cornered star: a sharp tip
  // makes the two lanes straddling it read as half-width slivers on screen
  // even though resample() gives them the same arc length as everything else.
  star: { closed: true, lanes: 16, outline: polarOutline(a => 0.78 + 0.22 * Math.cos(6 * a)) },
  // Four cusps (where the |cos| kinks), four lanes each.
  clover: { closed: true, lanes: 16, outline: polarOutline(a => 0.62 + 0.38 * Math.abs(Math.cos(2 * a))) },
  // Two cusps, eight lanes each.
  peanut: { closed: true, lanes: 16, outline: polarOutline(a => 0.6 + 0.4 * Math.abs(Math.cos(a))) },
  // 5 sides x 4 lanes. The only five-fold silhouette in the set, and the one
  // that replaced `bowtie` — see the third constraint above.
  pentagon: { closed: true, lanes: 20, outline: circleOutline(5) },
  // 3 near-equilateral sides x 5 lanes.
  triangle: { closed: true, lanes: 15, outline: [[0, -1], [0.94, 0.62], [-0.94, 0.62]] },
  // 6 sides x 3 lanes.
  hex: { closed: true, lanes: 18, outline: circleOutline(6) },

  // Open wells. These are ribbons, not tubes: the player cannot wrap past
  // either end, and neither can anything else. Their outlines sit low in
  // unit space so the rim lands near the bottom of the screen and the tube
  // recedes upward toward the vanishing point.
  //
  // They also run WIDER than unit — out to ~1.45 — because an open well
  // spends its lanes on one pass instead of a full circuit. At unit width a
  // 16-lane flat well gives 17px lanes; stretched to the screen edges it
  // gives 26px, which is what the closed wells feel like.
  flat: { closed: false, lanes: 12, outline: [[-1.5, 0.72], [1.5, 0.72]] },
  // 2 equal arms x 6 lanes.
  vee: { closed: false, lanes: 12, outline: [[-1.4, 0.02], [0, 0.95], [1.4, 0.02]] },
  // Edges 2u/2u/8u/2u/2u where u = 0.26 unit — 16u, hence 16 equal lanes.
  uwell: {
    closed: false,
    lanes: 16,
    outline: [
      [-1.4077, -0.038], [-1.4077, 0.482], [-1.04, 0.85],
      [1.04, 0.85], [1.4077, 0.482], [1.4077, -0.038],
    ],
  },
  // Five 2u treads and four 1u risers, u = 0.26 unit — 14u, 14 equal lanes.
  // The whole staircase sits lower than it first did (top tread y 0.53, not
  // 0.29) so even its innermost lane clears the vanishing point.
  steps: {
    closed: false,
    lanes: 14,
    outline: [
      [-1.3, 1.05], [-0.78, 1.05], [-0.78, 0.79], [-0.26, 0.79], [-0.26, 0.53],
      [0.26, 0.53], [0.26, 0.79], [0.78, 0.79], [0.78, 1.05], [1.3, 1.05],
    ],
  },
  // Three edges of near-identical length; 12 lanes split 4/4/4. The top edge
  // sits at y = 0.55 rather than the -0.12 it started at: above the vanishing
  // point, its centre lanes were 30px from it with 26px of depth to draw in,
  // and shots in the middle lanes travelled UP the screen while shots in the
  // outer lanes travelled down.
  trapezoid: {
    closed: false,
    lanes: 12,
    outline: [[-1.45, 0.95], [-0.55, 0.55], [0.55, 0.55], [1.45, 0.95]],
  },
  fan: { closed: false, lanes: 16, outline: circleOutline(96, Math.PI * 0.75, Math.PI * 1.5, false) },
};

export const SHAPE_NAMES = Object.keys(SHAPES);

/**
 * Resample a polyline into `count` equal-arc-length spans, returning the
 * `count + 1` points that bound them (both endpoints included).
 *
 * Equal arc length is what makes every lane the same width to the player's
 * thumb regardless of silhouette: a plus-shaped well resampled by vertex
 * index would give you four huge lanes and twelve slivers.
 */
function resampleRun(pts, count) {
  const cum = [0];
  for (let i = 0; i + 1 < pts.length; i++) {
    cum.push(cum[i] + Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
  }
  const total = cum[cum.length - 1];
  const out = [];
  let seg = 0;
  for (let k = 0; k <= count; k++) {
    const target = Math.min(total, (total * k) / count);
    while (seg + 2 < pts.length && cum[seg + 1] < target) seg++;
    const segLen = cum[seg + 1] - cum[seg];
    const f = segLen > 1e-9 ? (target - cum[seg]) / segLen : 0;
    out.push([
      pts[seg][0] + (pts[seg + 1][0] - pts[seg][0]) * f,
      pts[seg][1] + (pts[seg + 1][1] - pts[seg][1]) * f,
    ]);
  }
  return out;
}

/** Cosine of the smallest turn that counts as a corner worth keeping. */
const CORNER_COS = Math.cos((35 * Math.PI) / 180);

/**
 * Indices of outline vertices where the path turns hard enough that dropping
 * the vertex would visibly change the silhouette. Open polylines always keep
 * both endpoints — they are the ends of the ribbon, not decoration.
 */
function cornerIndices(outline, closed) {
  const n = outline.length;
  const out = [];
  const lo = closed ? 0 : 1;
  const hi = closed ? n : n - 1;
  for (let i = lo; i < hi; i++) {
    const p = outline[i];
    const a = outline[(i - 1 + n) % n];
    const b = outline[(i + 1) % n];
    const ux = p[0] - a[0], uy = p[1] - a[1];
    const vx = b[0] - p[0], vy = b[1] - p[1];
    const ul = Math.hypot(ux, uy), vl = Math.hypot(vx, vy);
    if (ul < 1e-9 || vl < 1e-9) continue;
    if ((ux * vx + uy * vy) / (ul * vl) < CORNER_COS) out.push(i);
  }
  return out;
}

/** Sum of the segment lengths of a polyline. */
function runLength(pts) {
  let t = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    t += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  }
  return t;
}

/**
 * Hand out `count` lanes across `lens` runs, proportional to run length, with
 * largest-remainder rounding so the total lands exactly on `count` and every
 * run keeps at least one lane (a run is a corner-to-corner stretch of
 * silhouette; losing it would round the corner off).
 *
 * The proportion is taken against the FULL count, not against the leftover
 * after reserving one lane per run. That distinction is the whole ballgame:
 * reserving first perturbs the ratios, so a well proportioned as 2:2:8:2:2 —
 * which is how `uwell` is built — comes out 2:2:7:3:2 and grows a lane 70%
 * wider than its neighbour. Against the full count it lands on 2:2:8:2:2.
 */
function allocateLanes(lens, count) {
  const total = lens.reduce((a, b) => a + b, 0) || 1;

  // Rounded CUMULATIVE shares, differenced — not each run's own share floored
  // and the remainders handed out afterwards. Flooring individual shares is
  // not robust here: these outlines are proportioned so their shares land
  // exactly on integers, and a share that computes as 1.9999999 instead of
  // 2.0000001 floors to 1. When that happens to every run at once the
  // remainder pass hands out one lane each and the allocation collapses to a
  // flat count/runs — which is how `bowtie` ended up with a 3x lane spread.
  // Differencing rounded cumulative totals is exact at the boundaries and
  // sums to `count` by construction.
  const alloc = [];
  let cum = 0;
  let prev = 0;
  for (let i = 0; i < lens.length; i++) {
    cum += lens[i];
    const upTo = i === lens.length - 1 ? count : Math.round((cum / total) * count);
    alloc.push(upTo - prev);
    prev = upTo;
  }

  // Every run must keep at least one lane or its corner disappears. Borrow
  // from the run that can most afford it. Reachable only when a run is
  // shorter than half a lane; resample() has already guaranteed there are no
  // more runs than lanes, so this always terminates with a valid split.
  for (let i = 0; i < alloc.length; i++) {
    while (alloc[i] < 1) {
      let donor = -1;
      for (let j = 0; j < alloc.length; j++) {
        if (alloc[j] > 1 && (donor < 0 || alloc[j] > alloc[donor])) donor = j;
      }
      if (donor < 0) break;
      alloc[donor] -= 1;
      alloc[i] += 1;
    }
  }
  return alloc;
}

/**
 * Resample an outline into rim vertices: `count` for a closed well, `count+1`
 * for an open one (a ribbon with N lanes has N+1 edges).
 *
 * Corners are preserved. A plain equal-arc-length walk would cut the tips off
 * `plus` and round out the waist of `bowtie` whenever a lane happened to
 * straddle a vertex, and the well would no longer be the shape it claims to
 * be. So the outline is split at its hard turns and each corner-to-corner run
 * is resampled on its own; lanes are shared out between runs by length. Where
 * the lane count divides the corner structure — which is how the SHAPES table
 * picks its lane counts — this lands on exactly equal lanes anyway.
 *
 * Falls back to a single uniform walk when the outline has no corners (every
 * smooth well) or more corners than lanes to spend on them.
 */
export function resample(outline, count, closed) {
  const corners = cornerIndices(outline, closed);
  const n = outline.length;

  if (corners.length === 0 || corners.length > count) {
    const pts = closed ? outline.concat([outline[0]]) : outline;
    const walk = resampleRun(pts, count);
    return closed ? walk.slice(0, count) : walk;
  }

  // Runs: corner -> next corner for a closed outline (wrapping, so a single
  // corner yields one run all the way round); the natural spans between the
  // endpoints and any interior corners for an open one.
  const bounds = closed ? corners : [0, ...corners, n - 1];
  const runs = [];
  const limit = closed ? bounds.length : bounds.length - 1;
  for (let k = 0; k < limit; k++) {
    const from = bounds[k];
    const to = bounds[(k + 1) % bounds.length];
    const pts = [outline[from]];
    let i = from;
    do {
      i = (i + 1) % n;
      pts.push(outline[i]);
    } while (i !== to);
    runs.push(pts);
  }

  const alloc = allocateLanes(runs.map(runLength), count);
  const out = [];
  for (let r = 0; r < runs.length; r++) {
    const pts = resampleRun(runs[r], alloc[r]);
    // Drop each run's final point: it is the next run's first. The open
    // outline's very last point is re-appended below.
    for (let k = 0; k < alloc[r]; k++) out.push(pts[k]);
  }
  if (!closed) out.push(outline[n - 1].slice());
  return out;
}

/**
 * Build the well for a shape name. The returned object is plain data and is
 * never mutated by the sim — levels.js hands one to state.js per wave.
 *
 * @returns {{shape:string, lanes:number, closed:boolean,
 *            rim:{x:number,y:number}[], center:{x:number,y:number}}}
 *   `rim` has `lanes` entries for a closed well and `lanes + 1` for an open one.
 */
export function makeWell(shape) {
  const spec = SHAPES[shape] || SHAPES.circle;
  const unit = resample(spec.outline, spec.lanes, spec.closed);
  return {
    shape: SHAPES[shape] ? shape : 'circle',
    lanes: spec.lanes,
    closed: spec.closed,
    rim: unit.map(([x, y]) => ({ x: WELL_CX + x * WELL_R, y: WELL_CY + y * WELL_R })),
    center: { x: WELL_CX, y: WELL_CY },
  };
}

// --- lane arithmetic --------------------------------------------------------

/** Normalise an integer lane: wrap on a closed well, clamp on an open one. */
export function wrapLane(well, lane) {
  const n = well.lanes;
  if (!well.closed) return Math.max(0, Math.min(n - 1, Math.round(lane)));
  const r = Math.round(lane) % n;
  return r < 0 ? r + n : r;
}

/** Same, for a continuous lane position (the player's analog spinner). */
export function wrapLanePos(well, pos) {
  const n = well.lanes;
  if (!well.closed) return Math.max(0, Math.min(n - 1, pos));
  const r = pos % n;
  return r < 0 ? r + n : r;
}

/**
 * Shortest signed lane distance from `from` to `to` — the direction a flipper
 * should flip to reach you. Wraps the short way round a closed well; on an
 * open well there is only one way round, so it is a plain difference.
 */
export function laneDelta(well, from, to) {
  const n = well.lanes;
  if (!well.closed) return to - from;
  let d = (to - from) % n;
  if (d > n / 2) d -= n;
  if (d < -n / 2) d += n;
  return d;
}

/** The two rim vertices bounding a lane. */
export function laneEdges(well, lane) {
  const n = well.lanes;
  const l = wrapLane(well, lane);
  const a = well.rim[l];
  const b = well.closed ? well.rim[(l + 1) % n] : well.rim[l + 1];
  return [a, b];
}

/** Rim point at continuous vertex position `u`. */
export function rimAt(well, u) {
  const n = well.lanes;
  let t = u;
  if (well.closed) {
    t %= n;
    if (t < 0) t += n;
  } else {
    t = Math.max(0, Math.min(n, t));
  }
  const i = Math.floor(t);
  const f = t - i;
  const a = well.rim[well.closed ? i % n : Math.min(i, n)];
  const b = well.rim[well.closed ? (i + 1) % n : Math.min(i + 1, n)];
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/** Project a rim-plane point down the tube to `depth`. */
export function project(well, pt, depth) {
  const s = depthScale(depth);
  return {
    x: well.center.x + (pt.x - well.center.x) * s,
    y: well.center.y + (pt.y - well.center.y) * s,
  };
}

/** Point at continuous vertex position `u`, `depth` down the tube. */
export function tubePoint(well, u, depth) {
  return project(well, rimAt(well, u), depth);
}

/** Centre line of a lane at `depth` — where enemies and shots actually sit. */
export function laneCenter(well, lane, depth) {
  return tubePoint(well, wrapLane(well, lane) + 0.5, depth);
}

/** On-screen width of a lane at `depth`; sprites scale off this. */
export function laneWidth(well, lane, depth) {
  const [a, b] = laneEdges(well, lane);
  const s = depthScale(depth);
  return Math.hypot(b.x - a.x, b.y - a.y) * s;
}

/**
 * Which lane a continuous vertex position falls in. `u` = 3.0 and `u` = 3.99
 * are both lane 3; a fuseball sitting exactly on a boundary is counted as
 * being in the lane it is entering.
 */
export function laneOfU(well, u) {
  const n = well.lanes;
  let t = u;
  if (well.closed) {
    t %= n;
    if (t < 0) t += n;
  } else {
    t = Math.max(0, Math.min(n - 1e-9, t));
  }
  return Math.min(n - 1, Math.floor(t));
}
