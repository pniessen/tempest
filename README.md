# Tempest — Retro-Mod

A vector-arcade tube shooter in vanilla JavaScript. Faithful to the 1981 Atari
original's core loop, with a mod layer bolted on: a chain multiplier, capsule
power-ups, a stage boss, particles and hit-stop.

**Zero dependencies, zero build step, no binary assets.** Every shape in the
game is a polyline in code, every sound is synthesized at runtime, and the font
is strokes. Open `index.html` and it runs.

## Play

| | Keyboard | Touch |
|---|---|---|
| Spin | ← / → or A / D | hold the bottom-left, either side of the hairline |
| Fire | Space, X or J | FIRE |
| Superzapper | Shift, Z or K | ZAP |
| Pause | P | — |
| Restart | R | — |
| Mute / music / SFX | M / N / B | — |
| CRT effect | C | — |

Pick a start wave on the title screen — **ROOKIE** (1), **VETERAN** (5) or
**EXPERT** (9). Starting higher pays a flat bonus: you are buying difficulty,
not skipping content.

## The tube

You fly a claw around the rim of a well and shoot down it. Sixteen well shapes
cycle — some closed, so you can wrap all the way round; some open ribbons with
two ends you can be cornered against.

**Flippers** climb the tube and tumble lane to lane to reach you.
**Tankers** ignore you entirely, then split into two of something worse.
**Spikers** never come close, but leave a spike that will kill you at the end
of the wave. **Fuseballs** ride the lane boundaries and cannot be shot while
crossing between them. **Pulsars** electrify their whole lane on a beat you
have to learn.

The superzapper's first charge each wave clears the tube; every charge after
that kills exactly one enemy. That rule is the arcade's, and it is kept
deliberately — it is what stops the button from being the whole game.

Clear a wave and you ride the tube down to the next one. Any spike you did not
shoot out is still standing, and you have to pick a lane around it.

Every fifth wave is the **Hydra**: a formation of armoured segments that sweeps
the well and shoots down whichever lanes it covers. It never reaches the rim,
so it can only kill you with its shots and its escorts.

## Build and test

There is nothing to build.

```sh
node --test tests/*.test.js     # 222 tests
npx http-server -c-1            # then open the printed URL
```

The simulation is DOM-free and driven entirely from Node in the test suite,
including a reachability suite that flies an autopilot at every enemy type on
every well shape. See [docs/BUILD-LOG.md](docs/BUILD-LOG.md) for the
architecture invariants and what they exist to prevent.

## Credits

After **Tempest**, Atari 1981, designed by Dave Theurer. This is an original
implementation and a homage; no code, art or data from the original is used or
reproduced here.
