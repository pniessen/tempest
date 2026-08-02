import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeWell, resample, depthScale, wrapLane, wrapLanePos, laneDelta, laneEdges,
  rimAt, project, tubePoint, laneCenter, laneWidth,
  SHAPE_NAMES, FAR_SCALE, WELL_CX, WELL_CY, WELL_R,
} from '../js/geometry.js';

/** Distance from the vanishing point to a lane's centre at the rim. */
function laneRadius(well, lane) {
  const p = laneCenter(well, lane, 0);
  return Math.hypot(p.x - WELL_CX, p.y - WELL_CY);
}

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('depthScale is 1 at the rim and FAR_SCALE at the far end', () => {
  assert.ok(near(depthScale(0), 1));
  assert.ok(near(depthScale(1), FAR_SCALE));
});

test('depthScale is strictly decreasing and clamps outside [0,1]', () => {
  let prev = depthScale(0);
  for (let d = 0.05; d <= 1.0001; d += 0.05) {
    const s = depthScale(d);
    assert.ok(s < prev, `expected decreasing at d=${d}`);
    prev = s;
  }
  assert.equal(depthScale(-3), depthScale(0));
  assert.equal(depthScale(9), depthScale(1));
});

test('perspective accelerates rather than running linearly', () => {
  // Two claims, both design decisions rather than arbitrary numbers.
  // Non-linear: the last quarter of the approach grows an enemy by half
  // again, which is what makes something arriving at the rim feel like it is
  // rushing you. Not TOO non-linear: at the halfway mark an enemy is still
  // over a third of full size, so the middle of the tube stays readable
  // instead of collapsing into a knot of specks around the vanishing point.
  assert.ok(depthScale(0) / depthScale(0.25) > 1.5, 'perspective too flat');
  assert.ok(depthScale(0.25) / depthScale(0.5) > 1.4);
  assert.ok(depthScale(0.5) > 0.33, `midpoint size ${depthScale(0.5)} too small to read`);
});

test('every named shape builds a well with the right rim vertex count', () => {
  for (const name of SHAPE_NAMES) {
    const w = makeWell(name);
    assert.equal(w.shape, name);
    assert.equal(w.rim.length, w.closed ? w.lanes : w.lanes + 1, `${name} rim length`);
    assert.ok(w.lanes >= 12, `${name} lane count`);
    for (const p of w.rim) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `${name} finite rim`);
    }
  }
});

test('unknown shape falls back to the circle rather than throwing', () => {
  const w = makeWell('not-a-shape');
  assert.equal(w.shape, 'circle');
  assert.equal(w.lanes, 16);
});

test('no well has a sliver lane', () => {
  // resample() equalises ARC length, which is the thing the player's thumb
  // feels. Chord length — what this measures — is shorter for a lane that
  // straddles a sharp vertex, so a corner-heavy outline like `plus` shows a
  // legitimate ~1.41x spread (a 90-degree corner at a lane's midpoint costs
  // exactly sqrt(2)). The assertion that matters is the absolute floor: every
  // lane must be a comfortably clickable target at the rim.
  for (const name of SHAPE_NAMES) {
    const w = makeWell(name);
    const lens = [];
    for (let l = 0; l < w.lanes; l++) {
      const [a, b] = laneEdges(w, l);
      lens.push(Math.hypot(b.x - a.x, b.y - a.y));
    }
    const min = Math.min(...lens);
    const max = Math.max(...lens);
    assert.ok(min > 15, `${name}: narrowest lane only ${min.toFixed(1)}px`);
    assert.ok(max / min < 1.5, `${name}: lane spread ${max / min}`);
  }
});

test('every lane has room to show depth', () => {
  // The constraint the lane-WIDTH check above cannot see, and the one that
  // matters more. Depth is drawn along the radius from the vanishing point, so
  // a lane whose centre sits near that point has almost nothing to draw along:
  // an enemy coming down it never appears to move, and a player standing in it
  // gets no warning of anything.
  //
  // The original `bowtie` failed this badly — its waist passed 19px from the
  // centre, giving two lanes 16px of depth travel against the circle's 118px —
  // while passing the width check with a comfortable 66px. It could not be
  // reshaped without ceasing to be a bowtie and was replaced by `pentagon`.
  // `steps` and `trapezoid` were reshaped; `heart`, at 65px, is the tightest
  // that survives, and its notch is the reason.
  for (const name of SHAPE_NAMES) {
    const w = makeWell(name);
    const radii = [];
    for (let l = 0; l < w.lanes; l++) radii.push(laneRadius(w, l));
    const min = Math.min(...radii);
    const max = Math.max(...radii);
    assert.ok(min >= 60, `${name}: innermost lane only ${min.toFixed(0)}px from the centre`);
    assert.ok(max / min <= 3.2, `${name}: lane depth varies ${(max / min).toFixed(2)}x across the well`);
  }
});

test('resample of a unit square walks the perimeter once', () => {
  const pts = resample([[0, 0], [1, 0], [1, 1], [0, 1]], 4, true);
  assert.equal(pts.length, 4);
  assert.deepEqual(pts.map(p => p.map(v => Math.round(v))), [[0, 0], [1, 0], [1, 1], [0, 1]]);
});

test('resample of an open polyline yields count+1 points ending at the far end', () => {
  const pts = resample([[0, 0], [10, 0]], 5, false);
  assert.equal(pts.length, 6);
  assert.ok(near(pts[0][0], 0));
  assert.ok(near(pts[5][0], 10));
  assert.ok(near(pts[2][0], 4));
});

test('closed wells wrap lanes, open wells clamp them', () => {
  const closed = makeWell('circle');
  const open = makeWell('flat');
  const cn = closed.lanes;
  const on = open.lanes;
  assert.equal(wrapLane(closed, cn), 0);
  assert.equal(wrapLane(closed, -1), cn - 1);
  assert.equal(wrapLane(open, -4), 0);
  assert.equal(wrapLane(open, 99), on - 1);
  assert.ok(near(wrapLanePos(closed, cn + 0.25), 0.25));
  assert.ok(near(wrapLanePos(closed, -0.5), cn - 0.5));
  assert.equal(wrapLanePos(open, -2), 0);
  assert.equal(wrapLanePos(open, 40), on - 1);
});

test('laneDelta takes the short way round a closed well', () => {
  const w = makeWell('circle');
  assert.equal(laneDelta(w, 0, 1), 1);
  assert.equal(laneDelta(w, 0, 15), -1);
  assert.equal(laneDelta(w, 15, 0), 1);
  assert.equal(Math.abs(laneDelta(w, 0, 8)), 8);
});

test('laneDelta on an open well never wraps', () => {
  const w = makeWell('flat');
  assert.equal(laneDelta(w, 0, 15), 15);
  assert.equal(laneDelta(w, 15, 0), -15);
});

test('rimAt interpolates along the rim and matches the vertices at integers', () => {
  const w = makeWell('square');
  for (let i = 0; i < w.lanes; i++) {
    const p = rimAt(w, i);
    assert.ok(near(p.x, w.rim[i].x, 1e-9) && near(p.y, w.rim[i].y, 1e-9));
  }
  const mid = rimAt(w, 0.5);
  assert.ok(near(mid.x, (w.rim[0].x + w.rim[1].x) / 2, 1e-9));
});

test('rimAt wraps past the last vertex on a closed well', () => {
  const w = makeWell('circle');
  const a = rimAt(w, w.lanes);
  assert.ok(near(a.x, w.rim[0].x, 1e-9) && near(a.y, w.rim[0].y, 1e-9));
});

test('rimAt clamps at both ends of an open well', () => {
  const w = makeWell('vee');
  const last = w.rim[w.rim.length - 1];
  assert.deepEqual(rimAt(w, 999), { x: last.x, y: last.y });
  assert.deepEqual(rimAt(w, -5), { x: w.rim[0].x, y: w.rim[0].y });
});

test('project collapses toward the vanishing point as depth grows', () => {
  const w = makeWell('circle');
  const rim = w.rim[0];
  const p0 = project(w, rim, 0);
  const p1 = project(w, rim, 1);
  assert.ok(near(p0.x, rim.x) && near(p0.y, rim.y));
  const d0 = Math.hypot(p0.x - WELL_CX, p0.y - WELL_CY);
  const d1 = Math.hypot(p1.x - WELL_CX, p1.y - WELL_CY);
  assert.ok(near(d1 / d0, FAR_SCALE, 1e-6));
});

test('tubePoint and laneCenter agree on the lane centre line', () => {
  const w = makeWell('star');
  for (const d of [0, 0.3, 0.77, 1]) {
    const a = laneCenter(w, 3, d);
    const b = tubePoint(w, 3.5, d);
    assert.ok(near(a.x, b.x, 1e-9) && near(a.y, b.y, 1e-9));
  }
});

test('laneWidth shrinks with depth by exactly the depth scale', () => {
  const w = makeWell('circle');
  const near0 = laneWidth(w, 2, 0);
  const far = laneWidth(w, 2, 1);
  assert.ok(near(far / near0, FAR_SCALE, 1e-9));
  assert.ok(near0 > 20, 'rim lanes should be comfortably wide');
});

test('the rim fits on screen with room for the HUD', () => {
  for (const name of SHAPE_NAMES) {
    const w = makeWell(name);
    for (const p of w.rim) {
      assert.ok(p.x >= 0 && p.x <= 480, `${name} x=${p.x}`);
      assert.ok(p.y >= 34 && p.y <= 360, `${name} y=${p.y}`);
    }
  }
});

test('the well is centred on the declared vanishing point', () => {
  const w = makeWell('circle');
  assert.deepEqual(w.center, { x: WELL_CX, y: WELL_CY });
  const r = Math.hypot(w.rim[0].x - WELL_CX, w.rim[0].y - WELL_CY);
  assert.ok(near(r, WELL_R, 1e-6));
});

// --- corner preservation ----------------------------------------------------

test('hard corners survive resampling as rim vertices', () => {
  // The plus well has twelve 90-degree corners at unit coords (+/-1, +/-1/3)
  // and (+/-1/3, +/-1). If resample() walked arc length blindly, a lane
  // straddling one would cut it off and the well would stop being a plus.
  const w = makeWell('plus');
  const corners = [];
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      corners.push([sx * 1, (sy * 1) / 3], [(sx * 1) / 3, sy * 1]);
    }
  }
  for (const [ux, uy] of corners) {
    const px = WELL_CX + ux * WELL_R;
    const py = WELL_CY + uy * WELL_R;
    const hit = w.rim.some(p => Math.hypot(p.x - px, p.y - py) < 0.5);
    assert.ok(hit, `no rim vertex at plus corner (${ux.toFixed(2)}, ${uy.toFixed(2)})`);
  }
});

test('an open well keeps both of its ends', () => {
  // Symmetry rather than hard-coded coordinates: every open outline here is
  // left-right symmetric, so the two ends must mirror about the vanishing
  // point. That stays true when a shape is reproportioned.
  for (const name of SHAPE_NAMES) {
    const w = makeWell(name);
    if (w.closed) continue;
    const first = w.rim[0];
    const last = w.rim[w.rim.length - 1];
    assert.ok(near(first.x - WELL_CX, -(last.x - WELL_CX), 1e-6), `${name} ends not mirrored`);
    assert.ok(near(first.y, last.y, 1e-6), `${name} ends at different heights`);
  }
});

test('lane allocation is exact for wells proportioned to their lane count', () => {
  // bowtie (2u:1u:2u:3u edges, 16 lanes), uwell (2:2:8:2:2) and steps
  // (2:1 treads and risers, 14 lanes) are all built so every lane comes out
  // the same width. They are the regression test for the allocator: an
  // earlier version rounded each run's share independently and collapsed
  // bowtie to a flat two-lanes-per-edge, a 3x spread.
  for (const name of ['bowtie', 'uwell', 'steps', 'square', 'plus', 'hex']) {
    const w = makeWell(name);
    const lens = [];
    for (let l = 0; l < w.lanes; l++) {
      const [a, b] = laneEdges(w, l);
      lens.push(Math.hypot(b.x - a.x, b.y - a.y));
    }
    const min = Math.min(...lens);
    const max = Math.max(...lens);
    // Tolerance, not equality: `bowtie`'s vertices are written to four
    // decimals, so its diagonals miss an exact 2u by ~4 thousandths of a
    // pixel. Anything the allocator gets wrong is off by a whole lane.
    assert.ok(max - min < 0.02, `${name}: lanes differ by ${max - min}`);
  }
});

test('resample never returns the wrong vertex count, whatever the outline', () => {
  const outlines = [
    [[0, 0], [1, 0], [1, 1], [0, 1]],
    [[0, 0], [10, 0], [10, 0.2]],
    [[0, 0], [1, 0]],
    [[0, 0], [0.01, 0], [0, 0.01]],
  ];
  for (const o of outlines) {
    for (const count of [3, 12, 16, 31]) {
      assert.equal(resample(o, count, true).length, count);
      assert.equal(resample(o, count, false).length, count + 1);
    }
  }
});
