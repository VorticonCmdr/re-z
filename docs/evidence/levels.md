# All campaign levels: set-up (FUN_0005637a, 0x56018 .. 0x14741)

Test: `tests/unit/levels.test.js` (helpers `tests/unit/levels.js`). Dev comparison:
`tools/dev/level_cmp.mjs`.

## Scope: levels 1..20

LEVELS.DAT has 51 records (0 = "Test", 1..40 named, 41..50 empty). The single-player campaign is
levels 1..20 [static]:
- the Replay Level list (FUN_00093062 with [0x1156a0] = 1) moves the cursor down only to 0x14
  (FUN_0008f5f4) and scrolls to 0x11 (four rows: 17..20);
- the victory branch of 0x1a3a5 plays the two end films after level 20 (code 0x2f) instead of
  advancing.
Levels 21..40 (names like "City 1", "Demo - Desert", several without wall files) are not reached
from the single-player menus; they are out of scope.

Planets (LEVELS.DAT +0x6e, the tile/sprite set index used as `[0xd2402 + level * 0xf0]`):

| levels | planet byte | set |
|---|---|---|
| 1..4 | 0 | desert |
| 5..8 | 3 | volcanic |
| 9..12 | 1 | arctic |
| 13..16 | 4 | jungle |
| 17..20 | 2 | city |

## Method [oracle]

Start state (synthetic): the DOSBox level_load capture's entry (level 1 after New Game,
`local/captures/calls/level_load/call0.in.bin`) with only [0xf3d63] (the level number the New
Game / Replay path sets before CALL 0x5637a) changed. The Unicorn oracle runs the original code
from there through FUN_0005637a and 0x56018 to the main-loop head 0x14741; the port runs
`loadLevel` + `startLevel` (strict) from the same state. All of live 0x2ce000..0x860000 is
compared.

Oracle fixtures (`local/captures/oracle/levels/NN.emu.bin` = live 0x2ce000..0x860000,
`NN.full.bin` = 0x21f000..0x860000 incl. the code object; sha256 in `meta.json`):

    python3 -m venv VENV && VENV/bin/pip install unicorn capstone numpy
    node tools/oracle/build_image.mjs OUT/image.bin
    cd OUT && Z_DATA_ROOT=<checkout> VENV/bin/python <checkout>/tools/oracle/emu_call.py level_load 14741 \
        --tick 857142 --image OUT/image.bin --poke f3d63=<level hex> --full --out NN

(about 20 s per level; `--blocks` adds the executed basic blocks to NN.emu.json.)

## Results

Every level: **0** differing bytes outside the classes below; the hidden bytes are asserted per
class and level (`EXPECTED` in the test). Negative controls: the port's level 3 against the
oracle's level 2 (> 1000 bytes), the RNG word flipped before level 12's set-up, one byte of
FUN_0004039f's stamp pattern flipped for level 17.

| class | bytes per level | reason |
|---|---|---|
| exclusion | 3708..3741 | tests/unit/level-exclusions.js 'chain' (ISR timing, AIL driver state, Watcom heap, run-to-run bytes) as in the DOSBox chain test |
| retrace | 1 | [0xf3d8d]: the oracle measures its own port-0x3da model (0x1c), the port takes DOSBox's 0x10 |
| ailHandle | 3 | [0x1e0fc4] sequence handle: the oracle stubs the Miles API (0x8e8000), the port allocates 0x404040 as Miles did |
| videoDetect | 10 | SVGA library detection strings 0x1e643c/0x1e64b8/0x1e651d/0x1e6890 (no VBE BIOS strings in the oracle) |
| ailTimb | 0 (desert, arctic), 6 (jungle), 7 (volcanic, city) | TIMB chunk copy of AIL_init_sequence at 0x1fe3b0: the oracle stubs Miles; these planets' music has longer TIMB lists than level 1's, so bytes past the DOSBox exclusion 0x1fe3e9 differ |
| dpmiHeader | 6..8 | DOS/4GW bookkeeping at the freed DPMI block 0x855000 |

## What the other levels needed

Executed-block comparison (oracle `--blocks`, every level against level 1): the new code is
inside functions the port already translated from the listing, except the building
initialisers called through the type table 0xd6120 (+0x36, 0x4a bytes per type) by
FUN_0003f612:

| type | init | levels | port |
|---|---|---|---|
| 0 | FUN_0004039f: stamp 0x1328e4 (no 0x20 row offset), [+0x41] = 5, [+0x11] = (rand & 0x33) + 0x88 (main RNG, caller 0x403cd), animations 0x132d00 | 11..20 | translated |
| 1 | FUN_00041d9e: stamp 0x13292c, animations 0x132e2e | 2..20 | translated |
| 2 | FUN_0004104e (fort) | all | (before) |
| 3, 5, 6 | 0x69ae2 RET | | translated |
| 4 | FUN_00040ff3 | | (before) |
| 7 | FUN_00042611 RET | | translated |
| 8 | FUN_00040b4e | | (before) |
