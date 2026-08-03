# Tempest Retro-Mod — Build Log & Session Handoff

**Written 2026-08-02.** The durable record of how this was built, its
architecture invariants, and its testing conventions. Read this before making
changes.

## What this is

A retro-mod remake of **Tempest** (Atari, 1981) in vanilla JavaScript — a
faithful core loop plus a mod layer (chain multiplier, capsule power-ups, a
stage boss, particles, hit-stop). Zero dependencies, zero build step, no binary
assets: every shape is a polyline in code, all audio is WebAudio synthesis, and
the font is strokes.

- **Repo:** https://github.com/pniessen/tempest
- **Sibling project:** https://github.com/pniessen/lunar-rover — a Moon Patrol
  remake sharing this project's conventions (pure/presentation split, two
  signal channels, entropy boundary, `node --test`). It is a **pixel-art**
  game; this one is **vector**, and several deliberate divergences follow from
  that. Do not copy its canvas scaling or its `image-rendering: pixelated`.

## Architecture invariants (do not break these)

- **Pure/presentation split.** `geometry.js`, `levels.js`, `state.js`,
  `player.js`, `enemies.js`, `shots.js`, `spikes.js`, `boss.js`, `combo.js`,
  `score.js`, `powerups.js`, `particles.js`, `rng.js` are DOM/canvas/audio-free
  and Node-testable. Presentation: `main.js`, `input.js`, `render.js`,
  `hud.js`, `audio.js`, plus `index.html`/`css`.
- **Geometry is the single source of truth.** `geometry.js` is the only module
  that knows what a well looks like. The simulation and `render.js` call the
  same `tubePoint`/`laneCenter`/`depthScale`, so the picture and the collision
  maths cannot drift apart. Never compute a position for drawing that the sim
  does not also use.
- **Two one-way signal channels.** `game.events` = strings for **audio**,
  cleared once per rendered frame in `main.js`. `game.fx` = positioned
  `{kind, u, depth}` records for **visuals**, consumed and cleared by the
  renderer. Never merge them; never clear them anywhere else. `fx` carries TUBE
  coordinates, not screen pixels — the well changes shape every level.
- **Entropy boundary.** `Date.now`/`Math.random` live only in presentation
  (`main.js` passes a seed in; `audio.js` fills noise buffers; the particle
  pool has its own seeded mulberry32). Pure modules use `game.runRng` /
  `game.waveRng` only. `tests/state.test.js` enforces this by making both throw
  for the length of a 4000-step run.
- **Scoring choke point.** All points flow through `award(game, base, tag)` in
  `score.js`; the combo multiplier is applied there and nowhere else. Tags in
  `NO_COMBO` (`levelBonus`, `spikeBonus`) are exempt. No side-channel
  `game.score +=`.
- **Combo has no inference.** Kill sites call `comboHit()` directly, exactly
  once. The sibling project inferred combo actions by scanning the event log
  with cursors and shipped two bugs doing it; there is deliberately nothing to
  keep in sync here.
- **`setPhase()` zeroes `game.freeze`.** Hit-stop that must survive a
  transition is applied *after* the setPhase call. Same trap as the sibling
  project's.
- **Spikes survive death.** `startLevel(game, level, fresh)` — `fresh: false`
  on a retry keeps them. They are the standing consequence of every spiker you
  failed to kill, and wiping them on death would make dying a way to tidy up.

## Reachability: the invariant that matters

**Every enemy must be killable from the player's gun along the path it actually
flies.** Not "killable by a shot hand-placed inside its hitbox" — that proves
nothing about whether a shot can ever get there. The sibling project shipped a
boss that was mathematically unhittable with a full green suite saying
otherwise.

`tests/reachability.test.js` drives an autopilot through the real input
surface: walk to the target's lane, hold fire, assert it dies. It found two
distinct unwinnable-boss bugs during this build, and both were invisible to
unit tests:

1. **Clamped formation.** The Hydra was a rotating ring, which only makes sense
   on a closed well. Level 5 is `vee` — an open ribbon — and `wrapLanePos`
   *clamps* rather than wraps there, so three segments piled into the last lane
   where a player standing anywhere else could never reach them. Fixed by
   giving open wells a sliding bar that bounces off both ends.
2. **Windowed coverage.** With the bar fixed, each *individual* segment still
   only visited the lanes in `[offset, offset + maxU0]`. A full formation
   covers every lane between its ends, but shoot out the middle and the
   survivors' windows share no lane with wherever the player is standing — the
   fight stalls with the boss alive. Fixed by `respaceSegments()`: live
   segments re-pack onto contiguous offsets on every death, so the span shrinks
   and the travel grows to match.

The aggregate check ("the formation covers every lane") passes while (2) fails.
`tests/boss.test.js` now checks the precise property exhaustively: at every
stage of attrition, on every boss well, from any lane, at least one live
segment is reachable.

The Hydra also **never reaches the rim** and so can never touch the player. It
kills only through its shots and its escorts, both of which you can dodge.

## Divergences from the sibling project (all deliberate)

- **The canvas is not a fixed low-res buffer.** Vectors have no native
  resolution, so the backing store tracks the displayed size at device pixel
  ratio (capped at 2) and a transform maps the 480x360 design space onto it.
  No `image-rendering: pixelated`; lines want normal smoothing.
- **Nothing is filled.** Quadrascan was an X-Y monitor — the beam is steered
  point to point, and a filled shape is not a thing it can draw. `beam()`
  strokes each path up to three times (wide/faint, mid, bright core) in
  `lighter` blend. `ctx.stroke()` does not consume the path, so that is one
  path build and N rasterisations. The well and the particle spray take two
  passes rather than three; see the performance note at the end.
- **Phosphor persistence** comes from an incomplete clear
  (`rgba(0,0,0,0.42)`), which is both authentic to a long-persistence tube and
  the cheapest motion blur ever invented. Hard clear when the CRT toggle is
  off.

## Tuning decisions made by looking at the picture

Screenshots were taken through a headless browser at each step. Three things
were wrong on the first render and are worth not re-breaking:

- **Perspective was over-compressed.** `DEPTH_K` at 2.6 put an enemy at 30% of
  full size by the halfway mark, and the middle third of every approach was an
  illegible knot of specks around the vanishing point. Now 1.5 / `FAR_SCALE`
  0.14: 39% at the halfway mark, still 2.6x growth over the second half.
- **Lane widths ranged 26px to 93px** across the wells, because lane counts had
  been picked purely to divide each outline's corner structure. They now also
  have to land in a 35-70px band — see the note on the `SHAPES` table. `plus`
  went 12 -> 24, `hex` 12 -> 18, `square` 16 -> 20, `flat`/`vee`/`trapezoid`
  16 -> 12. A THIRD constraint was added in the review pass below: lane
  radius, which lane width cannot see.
- **Silhouettes were sheared.** A drawing frame's outward axis was the radial
  direction from the vanishing point; on any well with corners that is not
  perpendicular to the lane, and the claw came out as a parallelogram with one
  leg poking past the plus well's arm. It is now the lane's own outward normal
  — simpler, and it removed a sampled depth derivative and its far-end special
  case.

**Colour is not a matter of taste here.** Entity colours are fixed (reading an
enemy's threat off its hue is muscle memory), and the well palette is chosen
*around* them, confined to the blue-teal band the entity colours leave free.
`tests/presentation.test.js` measures the RGB separation rather than trusting
the eye — the first pass had a well cyan identical to the pulsar's and a rose
within a few points of the enemy-shot red. Boss waves override the cycle with a
fixed indigo, both to guarantee contrast with the amber Hydra and to flag the
wave before the ring appears.

## Testing conventions

- Run with `node --test tests/*.test.js`. **244 tests, all green.**
- `tests/helpers.js` is shared scaffolding and deliberately not named
  `*.test.js`. `mkGame()` gives a level parked in `playing` with the tube
  emptied and both signal channels drained, so a test counting cues counts its
  own and not the fixture's.
- **Use `stepUntil`, not a fixed frame count, whenever a phase timer is
  involved.** Hit-stop suspends the phase timer along with everything else, so
  `DYING_TIME / DT + 2` steps is short by however long the freeze ran — and a
  test written that way fails for a reason unrelated to what it checks. Four
  tests were written that way first.
- Presentation modules touch the DOM only *inside* functions, so `render.js`,
  `hud.js` and `audio.js` all import cleanly under `node --test`. That is
  enough to check the thing most worth checking about a presentation layer:
  that its lookup tables cover what the simulation actually emits. A missing
  `FX_TABLE` entry is a silent no-op, not a crash — which is how an explosion
  stops exploding without anyone noticing. Those tests play real waves and
  collect what lands on the channels rather than enumerating by hand.
- `audio.js`'s handler map is null-prototype on purpose: an event named
  `constructor` or `toString` would otherwise find a function on
  `Object.prototype` and call it with the wrong arguments.

## Key constants

480x360 design space, `HUD_H` 34, `WELL_CY` 180, `WELL_R` 140, `DT` 1/60,
`FAR_SCALE` 0.14, `DEPTH_K` 1.5, `SHOT_SPEED` 1.9 depth/s, `ENEMY_SHOT_SPEED`
0.82, `LANE_SPEED` 9.5 lanes/s, `HIT_DEPTH` 0.055, `MAX_SPIKE` 0.86,
`ZAP_CHARGES` 2/wave, `SEGMENTS` 8, boss depth band 0.42-0.8, boss every 5
waves, extra life every 25,000 (the arcade's is 10,000 — the combo multiplier
inflates scores well past arcade rates), combo window 2.4s to a x8 cap,
`SCORE_LOG_LIMIT` 512, start waves 1/6/11.

## Open threads

- **Depth sorting.** Entities are drawn in array order, not back to front.
  Additive blending hides it — everything glows through everything — but a
  future opaque element would need sorting.
- **No music, by design.** The audio bed is a pulsing drone whose rate and
  pitch track the nearest enemy's depth. The arcade has no melody either; if
  one is ever wanted it belongs in `updateBed`, not in a new module.
- The `slow` power-up scales enemies and enemy shots but not the boss's spin.
  Arguably it should.

---

## Review pass (2026-08-02, after the first push)

An independent review of the shipped build found bugs that the test suite,
including the reachability suite, did not. Every one of them lived in a place
the existing invariants did not reach. Recorded here because the *pattern* is
the lesson, not the individual fixes.

### Two verification failures of my own

**The touch UI could never activate, and the check that said it worked forced
the thing that was broken.** `#touch-ui` is `display: none` until `body.touch`
exists, and the only code adding that class ran from `touchstart` handlers
bound to elements *inside* that hidden container. A `display:none` subtree does
not hit-test, so those handlers could never fire — the game was unplayable on
every phone. The mobile screenshot check that "verified" the layout did
`document.body.classList.add('touch')` before measuring: it proved the layout
and never touched the activation. That is the same failure as testing a boss
hitbox by hand-placing a shot inside it, one layer up in the stack. The listener
is now on the WINDOW, and `tests/` cannot cover it — the browser check no longer
forces the class, which is the only reason it would catch a regression.

**The test named "a long run stays bounded" missed the only array that grew.**
It asserted caps on four collections by name; `game.scoreEvents` was not among
them and reached ~4,300 records / 279 KB after half an hour of an endless game.
It now enumerates every array on the game object and fails on any that has no
declared cap, so the next one cannot be forgotten the same way.

### The other findings

- **Lane WIDTH was constrained; lane RADIUS was not.** Depth is drawn along the
  radius from the vanishing point, so a lane sitting near that point has almost
  no depth to draw along. `bowtie`'s waist passed 19px from the centre — 16px of
  travel against the circle's 118px — while passing the width check at a
  comfortable 66px. See geometry.js; `bowtie` was replaced, `steps` and
  `trapezoid` reshaped, and the constraint is now a test.
- **The boss death beat was an infinite score/life loop.** The 0.9s between the
  last segment dying and the payout was still phase `playing`, with the boss's
  shots and escorts live. Dying in it paid the bounty *and* rebuilt a
  full-health Hydra. The payout now lands on the killing hit and
  `game.bossDefeated` stops the rebuild.
- **Dying during the warp silently revived you.** `updatePlaying` had a
  belt-and-braces `if (!alive)`; `updateWarp` had none, so a death from any
  source but its own spike check completed the warp, paid the bonus and
  advanced the level for free.
- **`shot` and `fuseball` were both `#ffffff`.** The colour-separation test
  measured well-vs-entity and never entity-vs-entity. Of everything on screen
  the fuseball is the worst one to lose, because it is the only enemy with an
  invulnerability window. Both matrices are now measured.
- **VETERAN started on wave 5, which is a boss wave.** Now 6, and a test pins
  that no start mode lands on one.
- **Initials entry was unfinishable on touch** — no up/down exists there, so a
  phone player could only ever submit AAA. ZAP now doubles as the letter key.
- **`fire()` carried a guard for a state the game cannot produce.** `MAX_SPIKE`
  is 0.86, so a spike can never reach the rim — and must not be able to, or a
  lane you cannot fire into would be a lane you cannot clear. The dead branch is
  gone; the reason it must stay impossible is now the test.

### Death now has an animation, because it had almost none

`shouldDrawPlayer` carried a comment promising a blink-out and then returned
`false`, so the claw vanished on the exact frame of death — total feedback was
one flipper-sized particle burst over a 1.5s phase that was otherwise a static,
silent, empty tube, with the life counter not moving until the very end.

Fixed by implementing the arcade's **flipper capture**: a flipper that reaches
you seizes the claw and hauls it the length of the tube, strobing, before it
detonates. It is the original's most recognisable death and it is exactly the
missing second and a half. Lives are also decremented at `beginDying` now, so
the HUD reacts on the frame you die.

### Other authenticity gaps closed

Spikers graduate into tankers after three passes; fuseballs pay 250/500/750 by
how near the rim you take them; the second superzapper charge takes a random
enemy rather than the nearest, which was strictly stronger than the arcade and
contradicted the comment above it. Still deliberately divergent, and now
recorded as such: **extra life every 25,000 rather than the arcade's 10,000**,
because the combo multiplier inflates scores well past arcade rates.

### Performance

Measured (software-rasterised, so ratios not absolutes): `beam()` was 84% of
the frame, and its widest halo pass alone 40%, because blended area grows with
the SQUARE of line width. The single biggest consumer was the well — explicitly
the dimmest thing on screen. `beam()` now takes a `passes` argument and the two
highest-area, lowest-salience path sets (the well, the particle spray) draw two
passes instead of three. Everything the player aims at keeps all three.

---

## The between-wave warp, rebuilt from the original source (2026-08-02)

The transition was underwhelming next to the arcade's, and researching it
turned up the **original 1981 Atari source** (Dave Theurer; `ALWELG.MAC`,
`ALDIS2.MAC`, `ALSOUN.MAC`, mirrored at github.com/mwenge/tempest). Almost
everything below is read off that rather than inferred.

### What was wrong

Not the total duration — 3.85s against the arcade's 3.55-4.06s was fine. Three
other things were:

1. **No camera at all.** The well was drawn with the play transform for the
   whole warp; only `player.depth` animated. Nothing conveyed travel.
2. **The motion decelerated.** Depth advanced linearly and `depthScale` is
   compressive, so screen-space speed is the projection's derivative:
   `-2.5/(1 + 1.5d)^2`, i.e. **-2.5 at the rim falling to -0.4 at the far
   end.** You slowed to a sixth of your starting speed. A warp should do the
   opposite.
3. **The arrival used `easeOut`.** Decelerating into place is the exact
   inverse of the arcade curve, and was the single biggest cause of the
   flatness — ahead of the missing camera.

### What the arcade actually does

**The zoom is RECIPROCAL — not linear, and not exponential either.** Both
halves are `scale = 1/(a - bt)`, and all of the drama comes from the
perspective divide rather than from any easing:

- **Drop** (47 frames at level 1 down to 33 by level 13, so 1.72s -> 1.21s):
  the camera is *welded to the claw* and uniformly accelerated. Normalised,
  `d = 0.35t + 0.65t^2` — it ends 4-6x faster than it starts. Because the
  camera rides the claw, the claw holds constant size and screen position for
  the whole drop while the tube streams past it, and the far end grows to
  exactly rim size at the instant you punch through.
- **Punch-through**, one frame: the eye is thrown to **-6.75 tube-lengths**
  behind the next well.
- **Fly-in** (63 frames, 2.30s): the camera returns at **constant velocity**.
  Through a 1/z divide that produces the arrival — the well is at 10% size
  with a quarter of a second left, and 90% of the growth happens in the last
  0.55s. It slams; it does not zoom.

**`depthScale` cannot be used for this.** Expanded it is
`(1 - 0.65d)/(1 + 1.5d)` — a Mobius map whose numerator depends on `d`. A
camera translation is only the substitution `d -> d - cam` under a *pure*
divide. Scaling the whole picture by `1/depthScale(cam)` looks plausible, was
the first thing tried here, and is geometrically wrong. `warpScale(d, cam)` in
geometry.js is a true 1/z divide with `WARP_K = 6.143`, chosen so it agrees
with `depthScale` at both ends of the tube and is merely steeper in between.

**The starfield is most of the travel sensation**, and it was missing
entirely. Eight planes of dots closing at a constant world speed, drawn with
the eye pinned at its *play* position rather than at the flying camera — which
is what stops them being more tube. It lights up **mid-drop**, once the claw
passes depth 0.286, so the stars appear while you are still inside the well
you are leaving.

**The well does not rotate.** There is no rotation code anywhere in the 1981
game; that is a Tempest 2000 invention. `ROTDIS` is a dirty flag for "rebuild
well". Worth recording because it is a natural thing to add and it would be
wrong.

### The sound

Two POKEYs; both warp sounds sit on the same channel so the second cleanly
replaces the first. Both are reciprocal sweeps, **in opposite directions**:

- **Drop** — a raspy 5-bit-poly buzz whose pitch rises as
  `f = 27000/(193 - 123t)`: 140Hz, still only 465Hz at 1.1s, then away to
  inaudible right as the drop ends.
- **Punch-through** — hard cut, no fade.
- **Fly-in** — white noise whose clock *falls* as `54000/(17 + 22.4t)`, 3.2kHz
  down to 794Hz over 2.86s, deliberately outlasting the 2.3s arrival.

The old version swept a tone *and* a noise band upward simultaneously over one
1.6s span, so the arrival's sound actively fought its picture. Both sweeps are
now stepped by hand with `setValueAtTime`:
`exponentialRampToValueAtTime` gives constant semitones per second, but the
arcade's is constant *period* change per second, which accelerates far harder
at the top.

The drone is also silenced for the whole transition, so the cut at
punch-through lands in near-silence.

### Confirmed as already correct, and left alone

Total duration; the player keeping steering through both halves; the spike
collision model (per-frame check of the claw's own lane against the tip);
spikes surviving death; `FAR_SCALE` 0.14 against the arcade's 0.152; and the
`warp`/`levelIn` split as two sim phases, which is exactly the original's
`CDROP` -> `CNEWV2` structure.

One divergence kept deliberately: the arcade adds a **1.1s "AVOID SPIKES"
pause** before the drop when spikes are alive and the level is 7 or below.
Not implemented — the warp lane is highlighted instead, which serves the same
purpose without stopping the game dead.

Unresolved: the arcade's exact frame rate during the transition. The main
loop's floor is 36.6ms, but `ALCOMN.MAC` declares 20 frames/second, so every
duration could be up to 1.37x longer on real hardware. The *ratios* and curve
shapes are unaffected, and those are what carry the feel.
