# Current status

_Last updated: 2026-10-18 (session 1)._

## Working route in the browser

Load the original files, then show level 1 ("Virgin Soldiers"): the terrain at the original's
level-start scroll position (208, 924), with the level palette after the gamma table and the
fade from black. Arrow keys move the view in 16 px steps. This is a **debug binding**, not
the original's scrolling.

Not yet in the browser: sprites (units, forts, buildings, objects), HUD panels, cursor, the
simulation, input semantics, audio, menus.

## Ported game code (verified headlessly)

| area | original | status | evidence |
|---|---|---|---|
| archives, sprites, maps, levels, options, LE image | file formats | done | routine/segment tests, all entries |
| palette (gamma table + 15-step fade) | FUN_00024856, 0008259c, 0009cb2a/cdf7 | done | byte-equal to the DAC on 2 captures |
| RNG (main and secondary streams, debug ring) | FUN_0006f215 / 0006f178 | done | byte-exact inside the spawn capture |
| level-start unit spawning | FUN_0004f7c0 chain, create_robot 0x50582 | done | routine capture `spawn_units` byte-exact (+ negative control) |
| level load / level start init | 0x5637a, 0x56018..0x14741 | in progress (separate agent) | captures `level_load`, `level_start` |
| playfield rendering | main-loop draw subsystems | in progress (separate agent) | tick captures run C |
| per-pass simulation | main loop 0x14741..0x17d93 | started: pass segmentation capture | `local/captures/passes/p200` |

## Supported build

`ZED.EXE` sha256 `5d614611…36979b` with CD volume `Z_280796`. All hashes are in
`docs/evidence/assets.json`.

## Environment contract (identified so far)

- 70 Hz timer callback: counters advanced per tick.
- Main-loop passes: CPU-bound pace, min 1 tick. "Ticks per pass" is an explicit input
  (4 in the reference runs).
- RNG seed = `clock()` at `main` (0x00c0 in the reference runs).
- DPMI allocation addresses (pool at 0x40a000).
- Keyboard scancodes are drained between subsystems.
- Mouse: INT 33h position and event callback.

Details: `docs/re/NOTES.md`.

## Verification commands

| Command | Level | What it checks |
|---|---|---|
| `npm test` | routine/segment | formats, palette, terrain cells vs frames, LE image vs live code, RNG, spawn routine capture, file layer uniqueness, CD hashes |
| `npm run test:browser` | browser acceptance | boot, palette = DAC, terrain cells = capture (524), keyboard reaches the view |
| `npm run verify` | all + asset hashes | strict: non-zero exit on any failure, skip or zero-test run |

## Known limitations / approximations

- The terrain comparison counts exact cells. The remaining cells contain unported sprites
  and overlays.
- Fade timing: one step per animation frame. The real rate is one step per main-loop pass.
- The initial scroll is the observed value; the level init that derives it is being ported.
- The user-import path (static build) is not covered by the automated browser test yet.

## Next milestone

Playable slice: start level 1 from the original files alone (ported init), then draw the
playfield with units and forts. Then select a squad, order a move, robots walk (do_robots
and pathfinder), and a flag capture changes territory, all in the browser.
