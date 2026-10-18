# Routine-level evidence (segment comparisons)

Each routine capture records the original's registers and memory (live 0x2ce000..0x480000:
obj3 data and heap) at one call's entry and at its return. The return is caught by an
execute breakpoint at `[ESP]` conditioned on `ESP == entry ESP + 4`, so recursion is safe.

- Recreate: MCP `bridge_start`, then `python3 tools/dosbox/capture_call.py NAME FUNC`.
- Scenario: fresh working copy, Scenes Off, New Game, level 1, no other input.
- Artifacts are in `local/captures/calls/NAME/` (sha256 in each `callN.json`).
- Test harness: `tests/unit/calls.js`. It builds the port's memory from the user's ZED.EXE,
  loads the entry memory, runs the JS routine and diffs against the exit memory.

| routine | capture | result | exclusions | test |
|---|---|---|---|---|
| FUN_0005637a level load (single player) | level_load/call0 | 0 bytes outside exclusions | stack, ISR timing, AIL state, Watcom heap (tests/unit/level-exclusions.js) | tests/unit/level.test.js |
| 0x56018..0x14741 level start | level_start/call0 | 0 bytes outside exclusions | as above | tests/unit/level.test.js |
| chain load -> start | level_load in -> level_start out | 0 bytes outside exclusions | as above + 24 run-to-run bytes | tests/unit/level.test.js (+ negative controls) |
| FUN_0004f7c0 level-start spawn (20 units, groups, stat slots, RNG + RNG debug ring) | spawn_units/call0 | byte-exact | stack below entry ESP | tests/unit/spawn.test.js (+ negative control) |

Level: **routine/segment comparison**. The routine's inputs (rosters, ROBOTS.DAT in the
heap, per-level tables) come from the captured entry state, not from the port's own
level init.

Playfield rendering is verified against main-loop-head frames instead of single calls:
`docs/evidence/playfield.md` (tests/unit/playfield.test.js, 0 mismatching pixels on
l1s_runC passes 60/61/200/201/400/401).
