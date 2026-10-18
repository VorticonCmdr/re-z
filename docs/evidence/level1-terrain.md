# Evidence: level 1 terrain, palette and initial view

- Build: see `docs/evidence/assets.json`.
- Scenario manifests: `scenarios/level1_start.json`, `scenarios/level1_topleft.json`.

## Recreating the captures

1. `mcp__dosbox__bridge_start` (one live session, one owner).
2. `python3 tools/dosbox/boot.py level1`. It makes a fresh working copy in `local/dosrun`,
   mounts the CD image, sets `core=normal` and `cycles fixed 60000`, starts `Z`, skips the
   intros, chooses New Game and skips the cutscenes.
3. Capture with `zdos.capture_frame()`, `zdos.read_dac()` and
   `zdos.mem(live(0xf68f0), 0x8020)` while paused.
   - level1_topleft also writes 0 to the scroll words 0xf3f60/0xf3f64 first. That is an
     injection.

Captures land in `local/captures/<name>/`, and the manifests hold their sha256.

## Claims

| claim | evidence | level |
|---|---|---|
| tile = plane0 \| (plane1 & 0x80) << 1, BLK 16×16 tiles | 524 and 605 exact cells in the two frames; every mismatching cell overlaps a visible sprite/overlay | regression-validated (segment) |
| DAC = fade15(gamma2(DESERT.PAL)) from black | byte-equal on 2 captures; gamma 3 and no-fade both fail | regression-validated (segment) |
| level-start scroll (208, 924) | read from memory, not injected | observed |
| map cells change at runtime (645 bytes differ after about 95 s) | live dump vs file | observed, cause unknown |

## Tool limitations found

- With the dynamic CPU core, execute breakpoints are accepted and listed as active but never
  fire, and no trap byte is written. Use `core=normal`.
- MCP `debug_breakpoint_add` / `debug_disassemble` cap `offset` at 0xFFFF. The REST API
  accepts 32-bit offsets (`zdos.bp_add`).
- `/wait for=frames` returns early with `emulator_stopped` while paused at a breakpoint.
  `zdos.wait_frames` re-checks the frame counter.
- `debug_map_auto` assumes a .COM-style layout and does not apply to this LE executable.
- There is no full machine checkpoint, so every scenario replays from boot. A game save would
  only be a partial restore.
