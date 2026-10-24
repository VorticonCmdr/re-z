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

## Next level (src/game/levelend.js, src/game/bootlevel.js nextLevelFrames)

The end of a level by the game, 0x1a3a5 (entered from do_fort_sequence's last step 0x126d8:
ESP = [0xf4034], [0x1d5b05] = 1), single-player branches [static]:
- common: [0x1d5f4c] = 0, music fade FUN_0002340e(0, 2), samples stopped FUN_000229b5,
  FUN_000485ad(3), the pointer save-under CALL [0xf433c] (AX = the channel count, as at
  FUN_00017ee0), FUN_00069f5b;
- [0xfe933] = [0xfe91d] + 1 (own fort): the defeat film and the mission report FUN_0008967a:
  **gated** at 0x1a432;
- otherwise (0x1a4f7): fade out, [0x1d6300] = -1; below level 20 the film between levels
  FUN_0008a630 (planet change: EAX 0 / ECX 3, else EAX = [0x1dfc85] + 1 & 3 / ECX 1; EBX = the
  old planet), [0x10cdd5] + 1 when a level was replayed; music 3; the results screen
  FUN_000894d8; fade out; level 20: the end films (1, 2, 3) and (3, 3, 3), code 0x2f, JMP
  0x13ae4; [0x10d40e] or no [0xff381]: code 0x30, JMP 0x13ae4; else [0xf3d63] + 1, the second
  film (same planet: EAX = (level - 1) & 3, ECX 2; else EAX 1, ECX 3) and JMP 0x55cec (New Game:
  sound restart, SVGA, then CALL 0x5637a / 0x56018 as at the first start). The demo branch
  (0x1a717) and multiplayer (0x1a3ec) are gated.
- The results screen FUN_000894d8: VGA (FUN_00056359, FUN_00081c84), the score FUN_0008a2d6
  (level * 1000 + max(kills - losses, 0) * ((par << 8) / max(time, 1)) >> 8, par
  [0x140200 + level * 4]) into [0xd6a5a], the planet's results picture FUN_00088c12, the rank
  FUN_0008a252 ([0x115e60] += 100 (kills - losses) / kills + 100 (par - time) / par, clamped
  0..100; the name [0x141184 + rank * 4]), the title (quirk: REP STOSB fills 0x13d772 with the
  low byte of 0xf0 * level instead of copying the level name), the lines 0x1410f0 and numbers
  0x11901c in the big font FUN_00089d65 (special characters FUN_0005def5), the time "h:mm:ss"
  FUN_00089a2f, swap, fade in, then a loop until a key or a mouse button (FUN_00048d64, inkey,
  FUN_0006edff) without a frame wait (the port yields one host frame per iteration), OPTIONS.CFG,
  the best result per level in \hiscore\hisc.dat (FUN_0008a5cc, written back when better).
- Films are skipped with Scenes Off ([0x1402ac] = 0, the reference state); with Scenes On they
  are the ported JV player (not covered by the comparison: the oracle's film clock needs ticks).

Test `tests/unit/nextlevel.test.js` [oracle]: from the first loop head of levels 1, 4 (planet
change), 12 (planet change), 19 and 20 (set up as above) with [0xfe933] = 2, Enter at the third
iteration of the results screen's wait; the port (nextLevelFrames) and the oracle
(tools/oracle/emu_m2.py --entry 1a3a5 --ingame --swapticks 4, fixtures
`local/captures/oracle/nextlevel/NN.emu.bin` with sha256 in meta.json) end at the next level's
main-loop head (level 20: the new-game loop head 0x13ae4 with code 0x2f) with **0** differing
bytes over live 0x21f000..0x860000 outside these classes (counts asserted per level): the 10 LE
selector fixup words, the retrace word, INT 33h function 3's position (level 20), Watcom stdio /
heap data (0x143c00..0x143d40, 0x1fc600..0x1fca20, 0x1fe14c..), Miles (driver state, XMIDI / TIMB
copy 0x1fe380..0x1fe5b0, the C heap 0x402000..0x40a000, the heap segment 0x84c000..0x855000), the
stack below [0xf4034], the DPMI block header. Negative controls: the kill count, a replayed level
([0x10cdd5]) and the RNG word.

Found by the comparison: the level start's CALL 0x43e70 gets EBX = the radar builder's XLAT
base with BX replaced by the y of the last unit FUN_0009c10d handles (written to [0xf41bc] when
the speech state [0x129d8c] is set, as after a level); src/game/levelstart.js models it.

Oracle setup (tools/oracle/emu_m2.py, new options): `--swapticks N` is the port's in-game tick
model (N ticks at the swap wait 0x816dc, one per wait-loop iteration at 0x816f7; the VGA swap
wait 0x817e9 sets [0xfe96a] = AL + 1 without ticks; no ticks by instructions or polls) and
`@ADDR#N` script events are delivered at that hit. Start state: tools/dev/level_run.mjs NN 0 1 0
DUMP; then
`emu_m2.py --image IMAGE --start-mem DUMP --lo 21f000 --entry 1a3a5 --esp 4015ac --ingame
--swapticks 4 --tickins 2000000 --poke fe933=2,1d5b05=1 --script "@89617#3:make:0x1c;@89617#3:brk:0x9c"
--stop 14741 --out NN` (`--stop 13ae4` for level 20).

## Play (tests/unit/levelplay.test.js)

From each level's first main-loop head (set up as above; tools/dev/level_run.mjs NN 0 1 0 DUMP)
the port runs N passes strictly (Session, no input, 4 ticks per pass at the swap wait) and its
whole memory (live 0x21f000..0x860000) is compared with the in-game oracle after the same N
passes (tools/oracle/emu_m2.py --start-mem DUMP --lo 21f000 --entry 14741 --ingame --swapticks 4
--tickins 2000000 --stop 14741#(N+1); fixtures `local/captures/oracle/play/NN_pN.emu.bin`, sha256
in meta.json) [oracle]. 0 differing bytes outside the classes of tests/unit/levels.js
INGAME_CLASSES (selector fixups, retrace, mouse, Watcom stdio/heap, Miles, stack, DPMI header,
displayed-frame pixels, ISR return address, mixer statics and the game's sample-channel bytes,
the BIOS byte, saved ESPs); the counts are asserted per level. Negative controls: the RNG word (level 5) and a unit x (level 4) at the start; for the gate
paths, one byte each undone after the pass that ran it (level 2 pass 55: the gun soldier's
+0x9d; level 5 pass 536: the new leader's copied +0x50; level 17 pass 233: the split unit's CPU
record +0x11) and the gathering's place table 0x1395aa (level 13). N is the pass before the first untranslated path in strict
play (docs/STATUS.md). Dev tools: tools/dev/level_pass_cmp.mjs, level_bisect.mjs (with
emu_m2 --headsnaps), unitdiff.mjs, watchwrite.mjs.

Sound card answers (environment): the oracle stubs the Miles API (AIL_allocate_sample_handle = the constant 0x84c100,
AIL_sample_status = 0), so the game's free-channel test (status == 2) never holds there and the channel bytes of the looped
ambient samples (0x11d630 / 0x11d730, 0x11d737 / 0x11d738, pan 0x13c96e) differ from the port's as soon as two samples overlap
(level 5 pass 2373 on). The play fixtures are therefore made with `emu_m2.py --ail-returns NN_pN.ail.json`: the answers the
port's ported sample library gave the game's own calls (tools/dev/ail_script.mjs; when a sample is done is the DMA clock, environment);
the game's channel logic then runs on both sides from the same answers. Levels 2..20 equal at their strict stops (passes in
docs/STATUS.md, all stops the economy gate 0x42078); extra fixtures: `scen_losing_commentary` (level 3 after 1000 passes with the level
clock poked: tools/dev/poke_dump.mjs). Tools: tools/dev/ring_cmp.mjs (RNG caller ring of port and oracle), level_bisect.mjs, neg_try.mjs
(is a perturbation detected), cov_lines.mjs (which lines a comparison covered), untranslated.mjs (functions the oracle ran that src/
does not mention: `emu_m2.py --blocks`).

Found by these comparisons:
- the object death timer 0x4a0a4 calls FUN_000838df (object damage), not the explosion [level 3 pass 2961];
- the vehicle move start (0x7ad19) leaves the vehicle's driving state in BL, which the unit
  update calls as the handler in the same pass (the port called state 2) [level 7 pass 104];
- the sprite converter FUN_0003c5e1 (on-demand loads FUN_000438ed from the sprite cores 0x3cf67
  and 0x466bd) uses the rotozoom scratch 0x1e6898 as its buffer [level 10 pass 33].

Translated for the other levels: building handlers 0x41ded (type 1, vehicle factory, production
completion gated), 0x403fe (type 0, repair facility; the repair step 0x40587 and the vehicle's
dispatch 0x40629 gated), the factory 0x4106f in view, RET types; unit states 4, 9/0xa, 0x32,
0x34..0x37 (gun and vehicle wrappers), the idle animation states 0x1a, 0x1b, 0x1c, 0x1d, 0x1f,
0x2b, 0x2d; the vehicle gun cycle FUN_00057b2e (firing gated at 0x57c01); the tracks
FUN_0007d56c of the other vehicle types; on-demand sprite loading in the simulation.
Then, up to the next path owned by other work (docs/STATUS.md): a soldier manning a gun
(0x79690), the CPU flag pickup split FUN_00075bdb (0x98b8c), new group leaders FUN_00076143,
FUN_000982f3, the idle group gathering FUN_0005fb8d / FUN_000629e8 with its walk end 0x7951e and
state 0x19 FUN_000619a9, state 0x45 FUN_000618ee, unit kind 0x24 (0x77cc6, state 0x3b
FUN_0002515f). Mixer flags 0x144f74 joined the mixer class (level 19 pass 146: 0x50 in the port,
0x10 in the oracle, whose Miles is stubbed).

## Rendering of the other levels' buildings

The handlers 0x41ded, 0x403fe and 0x4106f mix drawing with state updates after the draw. The
simulation's draw (src/game/subsys/draw.js, exact against the oracle) records their sprite and
colour calls per building and pass (g.buildingDraws); the renderer (src/render/playfield.js
drawBuildings) replays them in place of a state-based translation, so the counters are those of
the draw. Before the first pass nothing is recorded and these buildings are not drawn [approx].
Frames of every level in both video modes are compared with the oracle's framebuffer models at every pass of the strict runs (docs/evidence/video-long.md, docs/evidence/playfield.md "SVGA model", docs/evidence/vga.md).

## Win and lose (tests/unit/endgame.test.js, tests/unit/endgame.js)

Start states [oracle]: level 1's first loop head (tests/unit/levels.js), one poke each, run by the
port (Session, strict, 4 ticks per pass) and by tools/oracle/emu_m2.py --entry 14741 --ingame
--swapticks 4 --tickins 2000000 (`--headsnaps` at the compared loop heads; `--script
"@89617#3:make:0x1c;@89617#3:brk:0x9c" --stop 14741#N` = Enter at the results screen's 3rd poll;
`@89850#3:make:0x13` = R in the mission report, 0x10 = Q; `--stop 13ae4` for the quit exit):

| name | poke | what runs | compared |
|---|---|---|---|
| win1 | unit 0 at fort 2's cell (496, 192) | capture, 168 sequence passes, level end, results, level 2 | loop heads 81, 168 + the next level's head |
| cm1 | team 1's four leaders inactive | check_movable gives fort 2 to team 4, rock / object / building blasts | heads 125, 168 + next head |
| lose1 | unit 10 (team 1) at fort 1 (496, 1104), unit 9 (the gun) inactive | boo, unit orders, defeat film (off), mission report (R), level 1 again | heads 40, 168 + retry head |
| quit1 | sequence slot at step 0xa8, owner 1, fort 1 | the mission report (Q): code 0x2e at 0x13ae4 | end |
| flag1 | territory 6 owned by team 0, unit 10 on its flag (192, 1040) | FUN_00078390 capture + the local loss message | heads 1, 6 |

0 differing bytes outside INGAME_CLASSES in every comparison (counts asserted). Negative controls:
no poke (no level end in 170 passes), the RNG word, the used-phrases mask 0x10d2b1, no territory poke.
Found by the comparisons: the fort capture's fort-ground and visibility writes, the FUN_00044505
spawner pointer [0x1330b8], the FUN_0007b224 ESI of FUN_00073324, the end-of-report pointer register
(FUN_0002340e's EAX).

More win / lose and CPU scenarios in the same test (same method; `--script "@ADDR#N:poke:ADDR=HEX[:SIZE],..."` writes memory at a code hit,
the port's `g.markHook` does it at the CPU turn's marker):

| name | poke | what runs | compared |
|---|---|---|---|
| cpu1 | planning forced at pass 0, territory 1 flags 0xc0 | FUN_00097ac6 -> FUN_00078d2a | heads 1, 3 |
| nt1 | planning forced, the CPU's only territory given to team 0 | territory -1 (low memory reads) | heads 2, 6 |
| rf1 | planning forced, unit 0 in neutral territory 4 (+0xa = 0x40), target list entry poked at the call | FUN_0009b6c2, 9b88c, 9b8ec, 9b721, 9b7d9 | heads 1, 3 |
| score4 | level 4, last sequence step, 9 kills / 3 losses / 500 s | results screen score 0xfa8, rank 50 | the next level's start |


## Economy (tests/unit/economy.test.js)

Production, the computer player's item choice and gun placement, the repair facility, destroyed / damaged / rebuilt buildings, wrecks and barrels
(docs/re/NOTES.md "Economy"). Fixtures (local/captures/oracle/eco, sha256 in eco/meta.json; never committed): oracle loop-head dumps continued by the oracle
for N passes (tools/oracle/emu_m2.py --start-mem DUMP --lo 21f000 --entry 14741 --ingame --swapticks 4 --tickins 2000000 --headsnaps N), starts from
play/NN_pN.emu.bin; one function called with registers (--entry FUNC --regs .. --retaddr 60000); scenarios with poked bytes (a damaged building, units moved
into a footprint, a vehicle on a repair bay, a destroyed building with its rebuild counter, a destroyed vehicle with another unit under it): the pokes are applied to
the dump both runs start from (tests/unit/economy.test.js lists them). Method as "Play" above: 0 differing bytes outside INGAME_CLASSES and two classes of the
test (speechStub: the looped ambient channel bytes 0x11d730..0x11d73b, the speech countdown 0x11d630 and the atmosphere counters 0x13c96e, which follow the
sample status the oracle's Miles stub never changes; scratchEsi: [0x136354] = ESI at FUN_0004fb02, the sprite blitter's leftover for a building drawn
that pass), the counts asserted. The ten level runs end one pass before the port's first combat gate: levels 2, 6, 7, 8, 10, 13, 14, 15, 16, 18 equal the oracle for
4258, 5159, 3280, 3947, 4400, 4605, 4870, 3455, 2841, 4683 passes from the level start (the run starts at the play fixture of the level and the continuation is
the oracle's own). Negative controls: the group record the vehicle production leaves, the candidate list of the later choice, the placed gun's +0x81, a map
byte under a destroyed building and a killed unit made alive again are detected.
Found by these comparisons: the wreck object (FUN_00060901) takes the position FUN_0006096f leaves snapped in AX / BX; the later-choice region share reads
[region + 0x19] through a live pointer.


## Poke scenarios and the late-level runs (tests/unit/poke.test.js, tests/unit/pokescen.js, tools/dev/mkpoke.mjs)

A path that the compared games do not reach (or reach only late) is forced from a loop-head dump of the port or of the oracle, and the port's strict run is compared with the oracle's loop head after the same N
passes, the whole of live 0x21f000..0x860000, 0 differing bytes outside INGAME_CLASSES and two more classes (speechStub: the sample channel bytes of the oracle's stubbed Miles, 0x11d630, 0x11d730..0x11d73b,
0x13c96e; scratchEsi: [0x136354]) [oracle]. Fixtures (never committed): local/captures/oracle/poke (`base_NAME.bin` the start dumps, `SCENARIO.emu.bin` the oracle's end states, sha256 in meta.json), made by
`ORACLE_PY=VENV/bin/python ORACLE_IMAGE=IMAGE node tools/dev/mkpoke.mjs [SCENARIO ...]` (the bases: `l1_0`, `l1_4290` are the port's loop heads of level 1 (tools/dev/level_run.mjs 1 N 1 N OUT), `lL_P` with `oracle: true` the
oracle's own loop head after P passes of level L). A scenario is `{ name, start, passes, pokes, at, call, cover, what }`: `pokes` change bytes at the start, `at: [[pass, pokes]]` at the loop head before that pass (the oracle: the
script event `@14741#(pass + 1):poke:ADDR=VALUE:SIZE`), `call` calls the original function with registers on the start (`--entry FUNC --regs .. --retaddr 60000`; the port calls its translation; the passes then continue from
the function's end state), `cover` lists the coverage marks (src/game/cover.js: `cover('name')` in the simulation code, a test aid outside the game state) the scenario must reach. Negative controls: a target 20 pixels off and a
missing order are detected (first scenario). Dev: `node tools/dev/poke_run.mjs NAME` runs a scenario in the port only (coverage, first stop; POKE_NOCHECK=1 skips the fixture checksums), tools/dev/dump_run.mjs DUMP N runs any dump.

| scenario | start | passes | what it covers |
|---|---|---|---|
| gun-pos-direct, -blocked, -range, -objbox, -boxrec, -edge1, -edge2 | level 1 start | 80 | the fort gun (unit 9) ordered to shoot at ground (order 2 poked): FUN_00074a95's position branch 0x74ab9, FUN_0007509f |
| gun-own-unit, gun-own-group | level 1 start | 80 | a gun whose target is of its own team (0x74fc2, 0x74d7f) |
| veh-pos, veh-pos-moving | level 1 pass 4290 | 150 | the jeep (unit 5) shooting at a ground position (the stat record's target poked) |
| blast-vehicle, blast-soldier | level 1 pass 4290 | 80 | FUN_00085003 called next to the jeep with 1 hit point (vehicle destroyed by a blast 0x850e9) / next to a soldier (FUN_0008479d) |
| building-damage-t8, -t4 | level 1 start | 400 | FUN_0003f7cb on level 1's power station (type 8) / factory (type 4) with 200 hit points: destroyed (FUN_0003ea87), the rebuild (0x3f1bd) |
| bridge-half, bridge-destroyed, bridge-destroyed-v | level 9 pass 4340 (oracle head) | 60 / 200 / 200 | FUN_00085003 on a bridge cell: FUN_0002aa42 half damage, destroyed (horizontal, vertical) |
| l11-takeover | level 11 pass 3414 (oracle head) | 954 | to the level end: a squad takes over the 0x1435 object (0x791a0 ...), states 0x3d / 0x3e, the vehicle of type 0x20, state 0x38 |
| l12-flame41, l13-fire47 | levels 12 / 13 at their former stops | 976 / 1430 | to the level end: states 0x41 / 0x47, the blast flag damage |
| l14-unit24dies, l15-unit24dies | levels 14 / 15 at their former stops | 1400 / 3000 | death of a type 0x24 unit (0x60a9d) |
| l17-takeover | level 17 pass 3922 | 3000 | three takeovers, state 0x47 |
| tank-crew, tank-dies | level 17 pass 3922 + a soldier moved next to vehicle 28 at pass 400 | 600 | the crew's fire of the type-0x20 vehicle (FUN_0001f5c1), its death with the crew (FUN_00060c14) |
| random-remark-a, -b | level 1 start | 40 | FUN_00042fbc called with two RNG words, the overlay animation (FUN_00042cb7) |
| veh-aim-record | level 1 pass 4290 | 150 | the jeep with +0x62 bit 3 and a ground point in its record, no attack order: 0x577de (FUN_00074a95), the turret turn |
| veh-aim-unit, -unit-far, -group, -group-far, -own-unit, -own-group, -gone-group, -dead-unit | level 1 pass 4290 | 150 | the jeep with +0x62 bit 3 and a unit (0xef1f) / group (0xfb2e) word in its record: FUN_00074a95's unit and group branches (the shot, the approach, own team, empty group, dead unit), then 0x577fb |
| state3c-idle, state3c-burst, state3c-order-end, state3c-damaged | level 1 pass 4290 | 40 / 3 | enemy unit 10 made a kind 0x26 unit in state 0x3c (FUN_000258a8): the update, the burst with two beams in flight, the order end on an undamaged building record, a damaged one; the beams' impact is gated |
| endmark24-in, -out, -wrecked, -type8, endmark22-in | level 1 pass 4290 | call | FUN_0004d424 (the order end marker) with the jeep as kind 0x24 / 0x22 and building 3 made an alive / wrecked type-0 / type-8 building: the repair marker 0xacb inside the footprint of a repair bay |
| boarded-group-order, boarded-issue, -issue-134, -issue-team1, -issue-cpu, -issue-cpu-134 | level 1 pass 4290 | call | command 5 for a boarded unit (class 2: the guns u9 / u19): FUN_00046a75 (player and computer player copies) past 0x46b88, FUN_0007586c (0x7587c, 0x7b467 in FUN_0007b3b5) |
| list-death-next, -nearest, -unselected | level 1 pass 4290 | 3 | the enemy soldier unit 1 kills the player's soldier unit 4 (its group in a poked selection list): FUN_00075f1c, the next / nearest leader selected |
| join-walk-end | level 13 pass 4600 (oracle head) | 200 | soldier 8 walking with +0x5b = 1, +0x36 = -2: 0x7955b, FUN_000629ac, +0x7d from FUN_0006f2ec with the step's CX (0x629dd) |
| danger-notice-expiry | level 13 pass 4600 | 20 | mood 8, countdown 1, the attack notice not given: the notice and the expiry in one pass (0x45c97: AL = [0xd6a5c] + 0xa) |
| particle-life-near, -far, -out, -sprite, -sprite-slot1, -sprite-blood | level 1 pass 4290 (-sprite*: level 7 pass 3280) | 1 | pixel / sprite particle, fort debris and barrel piece records poked into free slots: the life expiry callbacks 0x6b734 / 0x6b87f with the previous iteration's AX / BX (view scrolled to the corner / not; the particle before leaving through the out-of-range exit; a sprite particle: BX = 0xe008 after the blitter). Which branch the original took: `--blocks` and the registers at the callback entry (docs/re/NOTES.md) |
| melee-hit, melee-kill | level 1 pass 4290 | 60 | soldier 4 in state 3 (FUN_00060835) with an enemy soldier 12 pixels in front: the blow, the kill (FUN_00060a52 with the attacker as EBP) |
| idle-states-a, -b, idle-state-16, -16-stay, -16-robot-stay, -16-robot-leave | level 1 pass 4290 | 160 / 40 | group members poked into the idle animation states 0x1e 0x24 0x27 0x28 0x2c 0x30 0x10 0x11 6 0x12; the parked vehicle's state 0x16 (FUN_000608f0, FUN_000570f1, FUN_00057150) |
| tank-burst | level 17 pass 3922 + pokes at pass 400 | 520 | the type-0x20 vehicle 28 (taken over) with +0x67 bit 5 and an order point: the crew's burst at the ground (FUN_0001f6b8) |
| building-damage-t5, -t6, -t7 | level 1 start | 200 | the factory's type poked to 5 / 6 / 7, 200 hit points, 255 damage: the destroy routines of the types 5 / 6 (RET) and 7 (FUN_000400a6) |
| kind24-leave, -leave-object, -leave-cpu, -stop-selected | level 14 pass 5090 (oracle head) | 60 | a type-0x24 worker at the stop cell with +0x83 = 0xff, +0x96 = 1: it leaves a taken box record (team 0, FUN_00077f57 0x77f85), a free object record (0x77ffc), the computer player's worker (command queue FUN_000965f4), the selected worker's release (0x77f47) |
| order3-walk, order3-there | level 1 start | 160 / 40 | order 3 (FUN_0007b1e1) of squad 0's leader: walk to unit 5 / to itself (FUN_0007a04e CF, FUN_0007b3b5) |
| order7-noop, orderE-noop | level 1 start | 30 | the POP EBX / RET order handlers 7 and 0xe |
| passenger-spot | level 1 start | 60 | a member in a vehicle slot ends its walk with an empty path (0x794af: FUN_000773d5 gives AX = BX = 0) |
| fire26-object, -offset, -none, -building | level 1 pass 4290 | 0 (the call) | FUN_00058255 called for the jeep made a type 0x26 (target 0x2084, an object near the ground target / beside it / none, or a damaged building): 0x74b38, FUN_0007533e, FUN_0005968b |
| ptr26-damaged, -undamaged, -object, -ground | level 1 pass 4290 (view and pointer poked) | 0 (the call) | FUN_000192e2 called with the jeep made a selected type 0x26: the pointer over an own damaged / undamaged building (the power station made the player's), an object, plain ground (0x19659) |
| click26-building, -object, -ground | level 1 pass 4290 | 0 (the call) | FUN_00067d9a (the left click) for the same: the building as the target, the object target 0x2084, the move order |

Found by these comparisons: the weapon range of a soldier kind without a stat record reads the byte at linear 4 (the vector table: DOSBox 0xf4); FUN_00063c30 clears the WORD +0x36 of the members (not +0x8a); the message bar's text
pointer of FUN_00012564 is a relocated immediate; FUN_0004bd84's carry is ignored by the route planner for its first and last waypoint.

Late-level strict runs (tools/dev/level_run.mjs, docs/STATUS.md levels table): every level 1..20 now reaches its level end in strict mode (port only beyond the passes of the levelplay / economy / poke tests).

## Level 1 whole games (tests/unit/level1play.test.js; tools/dev/strat.mjs, strat_ctx.mjs, strategies.mjs)

Whole games of level 1 with a scripted player, from the first main-loop head (set up as above) to the level end and the next level's (or the retry's) first loop head. The port
runs strictly in a Session (boot environment, 4 ticks per pass); the player is a strategy (tools/dev/strategies.mjs) delivering INT 33h events (pointer jumps with the button down,
radar clicks to scroll, orders by clicking; the event script is in docs/evidence/scenarios/level1/NAME.script, the oracle's syntax). The oracle runs the original code from the same start state
with the same events and the sound card's answers the port's Miles model gave (--ail-returns), and writes its memory at the listed loop heads and at the end [oracle]. Fixtures
(never committed): local/captures/oracle/level1/NAME.head_N.bin, NAME.emu.bin, NAME.ail.json, sha256 in meta.json.

| name | strategy | what runs | compared |
|---|---|---|---|
| idle | none | the computer player takes the own fort (pass 5631): boo, defeat film (Scenes off), mission report (R), level 1 again | heads 2000, 5600, 5631 + the retry's head |
| rush | `rush` | unit 0's squad ordered to the enemy fort by clicks (radar scroll, select, order): fights, the defeat at pass 6498 | heads 2000, 5000, 6498 + the retry's head |
| allin | `allin` | every squad sent to the fort, flags on the way (grenades), a neutral tank boarded (hulk object 0x1f), pointer shapes of grenade squads: the defeat at 6434 | heads 1000, 3000, 6000, 6433 + retry |
| micro | `micro` (GX=500 GY=600 R=400 WAIT2=300) | flags, two tanks gather, attack clicks on the nearest enemy, moves to the fort: 6365 passes, the game goes on | heads 1500, 3000, 4500, 6000 + head 6365 |
| win1 | `phased` | flags (grenades), two tanks boarded, the tanks clear the way to a staging point south of the fort, the soldiers follow, everything attacks the fort gun, then the fort gate: the fort capture, the fort sequence, **the win at pass 4313**, the results screen (Enter), level 2's first loop head | heads 1000, 2000, 3000, 4000, 4313 + level 2's head |
| win2 / win3 | `phased` PG=2600 / TY=230 PG=2400 | the same with other timings: wins at 4996 / 5199 | heads 1500, 3500, last + level 2's head |
| hover | `hover` on a start with the +0x95 of units 0..5 poked | select a grenade squad, the pointer over twelve targets (own fort, enemy fort, gate cell, buildings, flag, hulk, rock, plain ground, own gun, own unit): the shapes | heads 149 .. 699 |

0 differing bytes outside INGAME_CLASSES in every comparison (counts in tests/unit/level1play.counts.json), plus one more class: scratchEsi (the 4 bytes of [0x136354], win1 head 3000:
3 bytes, the economy test's approximation). Negative controls: the RNG word flipped, the last order dropped from the script, a unit's x one pixel off: all detected at the first compared head.

Regenerating a fixture: `node tools/dev/strat.mjs STRATEGY N` with `JUMP=1 OUT=file` writes the script; `SCRIPT="$(cat file)" node tools/dev/ail_script.mjs 1 N+50 NAME.ail.json DUMP` records the
answers (DUMP: `node tools/dev/level_run.mjs 1 0 1 0 DUMP`); `tools/oracle/emu_m2.py --image IMAGE --start-mem DUMP --lo 21f000 --entry 14741 --ingame --swapticks 4 --tickins 2000000
--stop 14741#(N+1) --ail-returns NAME.ail.json --headsnaps h1,h2,.. --script "$(cat file);KEYS"` with KEYS = `@89850#3:make:0x13;@89850#3:brk:0x93` (R in the report) or
`@89617#3:make:0x1c;@89617#3:brk:0x9c` (Enter at the results); long runs need `--maxins 400000000000`. `node tools/dev/strat.mjs script N` with `SCRIPTFILE=file COMPARE=PREFIX HEADS=h1,h2
START=DUMP` compares a port run with the oracle's heads; a divergence is bisected by restarting the oracle from its own head dump with the script shifted (`START=NAME.head_N.bin`).

Found by these comparisons: FUN_0007483c's carry for tanks (the led aim point returned with CLC at 0x74f0f; micro pass 2904). Strict stops measured: idle level 1 5416 (0x45c97) before, the level
end at 5631 after; the idle strict stops of the other levels moved (docs/STATUS.md levels table).
