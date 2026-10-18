# Current status

_Last updated: 2026-10-18._

## Working route in the browser

Load the original files, then show level 1 ("Virgin Soldiers"): the terrain at the original's
level-start scroll position (208, 924), with the level palette after the gamma table and the
fade from black. Arrow keys move the view in 16 px steps. This is a **debug binding**, not
the original's scrolling.

Playfield renderer (`src/render/playfield.js`, not yet wired into the browser route): draws
the 544×368 viewport (terrain, markers, forts, buildings, objects, the sprite list with
units, the mouse pointer) from a game state in memory, pixel-exact against DOSBox
captures (`docs/evidence/playfield.md`). Untranslated drawers (combat effects, selection
UI, messages) are gated with `unsupported`.

Not yet ported: HUD panels, the simulation, input semantics, audio, menus.

## Supported build

`ZED.EXE` sha256 `5d614611…36979b` with CD volume `Z_280796`. All hashes are in
`docs/evidence/assets.json`.

## Verification commands

| Command | Level | What it checks |
|---|---|---|
| `npm test` | routine/segment | LZSS/JMP2 (every archive entry), the LEVELS/MAP parsers (all 36 maps), OPTIONS gamma, fade-from-black of gamma(PAL) equal to the captured VGA DAC (2 captures), terrain cells vs DOSBox frames (exact counts + negative controls), playfield viewport vs DOSBox loop-head frames (0 mismatching pixels on 6 full-palette passes + negative controls), CD file hashes |
| `npm run test:browser` | browser acceptance | Vite dev server + Chromium: boots without errors, the browser palette equals the DAC, the canvas terrain matches the capture (524/782 exact cells, the same count as the unit test), keyboard input reaches the view |
| `npm run verify` | all of the above + asset hashes | exits non-zero on any failure, skip or zero-test run |

## Verified scenarios

- `docs/evidence/scenarios/level1_start.json`: level 1 at the scroll the game set itself
  (208, 924).
- `docs/evidence/scenarios/level1_topleft.json`: level 1 with the scroll **injected** to
  (0, 0) (conditional evidence: view position only).

## Known limitations / approximations

- The terrain comparison counts exact 16×16 cells. The remaining cells contain unported
  sprites and overlays, so the expected counts will rise as those are ported.
- Fade timing: one step per `requestAnimationFrame`. The original steps once per main-loop
  pass, and the main-loop rate is not yet measured.
- Initial scroll (208, 924) is an observed value, not yet derived from the level data.
- The map's runtime-modified cells (645 bytes differ from the file after about 95 s of play)
  are not modelled.
- The user-import path (static build) is implemented but not yet covered by the automated
  browser test.

## Next milestone

Sprites: decode SPRITES.RSC and draw forts, buildings, objects and units at their level-start
positions, until the whole viewport matches the capture. After that: the unit table
(0x162e54, 0xB8-byte records), selection and move orders, territory capture.
