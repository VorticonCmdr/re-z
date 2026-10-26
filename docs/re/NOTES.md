# Reverse-engineering notes (ZED.EXE)

All addresses are **static LE addresses** in the flattened image (`tools/le_flatten.py`;
obj1 at 0x10000, obj2 at 0xC0000, obj3 at 0xD0000). The Ghidra program `ZED.flat` uses the
same addresses.

Evidence tags: **[obs]** observed in DOSBox, **[static]** inferred from code,
**[reg]** covered by a regression test, **[approx]** approximation, **[?]** unknown,
**[oracle]** the original run under the Unicorn oracle (tools/oracle, see "In-game oracle runs").

**How to read this file.** It is an append-only log: a section records what was known when it was written, so a "gated" / "still gated" / "not translated" statement is true of its own section only
(many carry a "[Closed since: ...]" note, added in the 2026-10-26 audit). The current list of what is untranslated, [static]-only or uncompared is docs/STATUS.md "Remaining gaps"; the current gates are
`grep "unsupported(" src/game src/render`.

## Executable and runtime

- MZ stub plus a DOS/4GW LE image. The game code is 32-bit flat protected mode, built with
  the Watcom C/C++32 run-time. The C parts use the Watcom register convention (EAX, EDX, EBX,
  ECX) with cdecl-style pushes for variadic library calls. Most game code is hand-written
  assembly that returns status in CF (CLC/STC). [static]
- Runtime layout, validated by masked-signature scans (`tools/dosbox/zdos.py locate()`), the
  same on every launch so far [obs]:
  - live = static + 0x20F000 for obj1.
  - live = static + 0x1FE000 for obj3.
  - CS/DS base is 0.
- Embedded profiling names in the main loop: `MOV EDX,<name>` followed by
  `MOV EAX,<fn>; SUB EAX,0x1001f` before each call. They give 103 function names
  (`local/le/named_functions.json`, applied in Ghidra). [static]

## Files

- `*.PAC` = JMP2 archives: an LZSS stream per entry, then a directory of 24-byte entries
  (name[16], offset, size), then `count` and `"JMP2"`. LZSS uses a 4 KB ring with writes
  starting at 1, MSB-first flags where 1 = literal, and references `w>>4` (ring position,
  0 = end) and `(w&15)+2` (length). FUN_0006ce4d. [reg: all entries, no unwritten ring reads]
- Loader FUN_00043bea tries main.pac, then the language wardata.pac, then the loose file.
  [static] [obs: open trace]
- LEVELS.DAT holds 0xF0-byte records (filenames for map/robots/cpuplr/objects/mult/build/
  bridge). FUN_0004ec28. [reg]
- LEVELxx.MAP: the version byte is 0xF7 for all shipped levels, followed by fixed sections.
  FUN_0007257c. The map block lands at 0xf68f0 and holds the tileset names, width and height
  words, then two 128×128 planes. tile = plane0 | (plane1&0x80)<<1. [reg: pixel-exact
  terrain cells]
- <SET>.BLK has 512 tiles of 16×16 bytes. <SET>.PAL is a 6-bit VGA palette. [reg]
- OPTIONS.CFG is 202 bytes, read field by field (FUN_0001efea). The gamma level is the dword
  at offset 173 (→ 0x115eaa); the SVGA flag is at 196 (→ 0xff352). [static] [reg]

## Palette pipeline

- The gamma table (FUN_00024856, 0x1e509c) is `trunc(f32(pow(i/63, e)) * 63)`, with
  e ∈ {1.5, 1.25, 1.0, 0.75, 0.5}. [static; only e=1.0 is regression-validated]
- FUN_0008259c applies gamma and then starts a mode-1 fade with 15 steps: 9.7 fixed point,
  delta = trunc((t<<7 − cur)/15), 2 wait steps, DAC = cur>>7. The fade leaves most values
  one below target. That is an original quirk, preserved. [reg: DAC equal on 2 captures]
- DOSBox expands DAC values to RGB with round(v*255/63). [obs]

## Input

- Mouse: INT 33h. The range is set to 0..0x9f8 × 0..0x638 with a 2:2 mickey ratio
  (FUN_0006ec4c). Position = driver/8, doubled in SVGA mode, so in game it is driver/4.
  [static] [obs]

## Memory (selected globals)

| addr | meaning | tag |
|---|---|---|
| 0xf3f60 / 0xf3f64 | view scroll x/y (pixels, word) | [obs] |
| 0xf3d63 | current level number | [obs] |
| 0x162e54 | unit table, 0xB8-byte records, +0x2c x, +0x2e y | [static] |
| 0x1b37f0 | working palette (768 bytes) | [static] |
| 0x1fb7dc | fade state, 256 × 12 bytes | [static] |
| 0xd2394 | LEVELS.DAT copy | [obs] |

## Timing (environment contract)

- The PIT runs at divisor 0x4295, i.e. 70.0 Hz (FUN_0006e821).
- The game's 70 Hz callback is at 0x6e84c (the chained BIOS ISR stub is at 0x6e980). On every
  tick it:
  - decrements the wait counter 0x10d4c6 (FUN_0006e83d waits on it);
  - increments 0xfe96a (ticks since the last frame), 0xf3f13, 0x129db3, 0x129df4, 0x10cbfa,
    0x1d59f0 and the word counters 0x1f242c..0x1f2432;
  - advances 0x115667 modulo 32;
  - advances the level clock 0xd6a5c by one every 70 ticks (seconds, capped at 0x8c9f).
  [static]
- Main loop: head at 0x14741, tail at 0x17d8e. Each pass is one simulation step:
  `do_robots` processes all 240 unit slots once per pass. [static]
- `swap_wait` (SVGA: 0x816a4 via the pointer at 0xf4348) presents the frame, then waits until
  0xfe96a > max(1, AL), AL = the caller's EAX = [0xfe96c] (loaded at 0x17641). With
  [0xfe96c] = 3 a pass takes at least 4 ticks (70/4 = 17.5 passes/s), which explains the
  4 ticks per pass of the reference runs. The elapsed count is stored at 0xfe96d, which is
  never read. [static] [obs: EAX = 3, ECX = 0 at 0x176b5 in p200/p400/select_move]
  (Corrected; an earlier version said max(1, [0xfe974]).)
- Port contract: "ticks per pass" is an explicit environment input. Timer-driven state is
  advanced per tick, and simulation state per pass. In DOSBox with `cycles fixed 60000` the
  measured rate is 4 ticks per pass for the first level-1 passes. [obs: tick dumps, fe96d = 4]

## RNG

- FUN_0006f215: a 16-bit state word at 0xf3cdf, stepped by an RCR/XOR/RCL sequence
  (`src/game/rng.js`, a bit-exact translation including CF). [reg: tick-to-tick state
  transitions reached in exactly the observed number of steps]
- FUN_0006f178: a second stream using the state at 0xf3ec1 (swapped in for one call).
- Each call appends a 16-byte record (pass counter 0xf3f78, caller address − 0x1001f, 0xfe934,
  current profile function 0x11d530) to a debug ring at 0x13a1e2 (64 entries, write index at
  0x1d5afa). This is a built-in trace of RNG call sites per pass. [static] [obs]

## Determinism of the original (scenario: scenes off, New Game, no input)

- Two fresh DOSBox runs, compared at main-loop passes 0 and 5: obj3 differs in only 36–37
  bytes. The differences are the ISR counters (phase offset of one tick: 0x10d4c6, 0x115667,
  0x129db3, 0x1f242c..), the sound driver state (0x1e0f68..), 0x1fe14c, the stack area
  0x2031c6 and 0xf4000. RNG state, units and map are identical. [obs: local/captures/l1s_runA,
  l1s_runB]

## Level loading (FUN_0004e93b)

The level files are raw images of memory, read to fixed addresses. The checksums computed
after loading (FUN_0004903f, for network sync) confirm the destinations:

| file | static address | size |
|---|---|---|
| OBJECTnn.DAT | 0xd5364 | 1500 (150 × 10-byte records) |
| BUILDnn.DAT | 0x17c0d8 | 2800 (modified by init) |
| BRIDGEnn.DAT | 0xff3d4 | 312 |
| MULT.DAT | 0x143418 | 628 |
| CPUPLRnn.DAT | 0x17de88 | 2217 (modified by init) |
| ROBOTS.DAT | heap (live 0x40b000) | 25000 |

[obs: tick-0 memory byte-equal for OBJECT, BRIDGE and MULT]

## Units

- Table at 0x162e54: 240 records of 0xB8 bytes (+1 spare, ends at 0x16dad4). +0x31 bit 2 =
  active, bits 0–1 = team. +0x2c/+0x2e = x/y. +0x5c = 0xff for a squad leader, 1/2 for the
  members. +0x24 = 0x12345678 marker.
- create_robot at 0x50582 (not found by auto-analysis):
  - finds a free slot (FUN_0004fab8), zeroes it, and copies stats from the ROBOTS.DAT
    record selected by 0xff202;
  - draws one RNG value into +0xb0 (rand & 15);
  - takes x/y from AX/BX and the team from 0xff20a.
- The level-start spawn chain is 0x560f8 → 0x4f7c0 (both teams) → FUN_0004fad4, which walks
  the roster bytes at 0xfe98b (0xff = empty) → 0x4fb5b (a squad of 3 via 0x504bf) or
  0x4ffdb (a vehicle). Level 1 spawns 20 units. [obs: execute breakpoint trace]
- The code contains self-modifying displacements (`[ESI+0x12345678]` placeholders patched at
  runtime). The flat image is therefore not the executing code for those routines.

## Allocator (environment input)

The DPMI INT 31h/0501h allocations from boot to the level-1 main loop
(tools/dosbox/trace_dpmi.py, local/traces/dpmi.json) [obs]:

| size | linear address | site | use |
|---|---|---|---|
| 0x1000 | 0x0019f000 | 0xb40dd (Watcom rt) | |
| 0x8000 | 0x00402000 | 0xb40dd | |
| 0x441300 | 0x0040a000 | 0x6e266 | **game heap pool**, sub-allocated by the game (ROBOTS.DAT at 0x40b000, map buffer 0x41ee90, ...) |
| 0x9000 | 0x0084c000 | 0xb40dd | |
| 0x1400 / 0x4000 / 0x10d00 | 0x001a0000 / 0x00855000 | 0x6dd0b (FUN_0006dce8) | temporary file buffers, freed after each load |

The port's Memory covers 0..0x880000 and places the pool at the same address, so stored
heap pointers equal the original's.

## Playfield drawing (details: docs/evidence/playfield.md)

- Video driver table: the active entries 0xf42ec.. are copied from the SVGA set at
  0xf442c. [0xf42ec]/[0xf42f0]/[0xf42fc] = sprite draw 0x3cf5a (AX x, BX y, CX sprite, all
  16-bit, sign-extended); [0xf4304] = 0x3d424 (silhouette); [0xf4308] = 0x466a8 (rotozoom);
  [0xf4314] = do_scr 0x3c257; [0xf436c]/[0xf435c]/[0xf4368] = 0x69ae2 (RET). [static]
- Sprite rows: the per-row byte of a sprite entry selects the span mode: 0 opaque,
  2 colour 0 transparent, 4 remapped through the 256-byte table 0xd0008 (all pixels),
  6 remapped with colour 0 transparent. 0xff324 = 1 draws every non-zero pixel as colour
  255 and is cleared after the draw. Left clipping sets x to 0 (not to the clip minimum).
  [reg: playfield pixel-exact]
- Team colours: colour slot n (table 0xf44dc) writes remap[0x10..0x1f] = base + i with
  base 0x10/0x20/0x30/0x40 (n = 0..3) or 0x50 (n = 8); slots 4..7 (0x5f42d) set the
  silhouette flag instead. set_team_colours 0x438d0 selects slot [0xfe948] after all
  playfield draws (0x17038, 0x17326), so the next pass's markers use the player colour.
  [reg]
- Sprite list: 8-byte entries 0xf4978..[0xf4010] (x, y, sprite, word: low byte colour slot
  or bit 7 = keep colour, high byte signed y offset; 0xffff = chain of 16-byte records at
  0xf55fa + [+4]). Reset at 0x14b5b after the loop head, sorted in place (0x7bf86) and
  drawn by do_sprite_list, so at a loop head it is the list just drawn. [reg]
- Double buffering: swap_wait (0x816a4) flips the pages (0x3c416), then draws the mouse
  pointer onto the now visible page (0x80f5c; save-under 0x812b7). The displayed frame
  therefore contains the pointer drawn with the loop-head pointer state. [reg]
- Draw routines that update their own counters after drawing: markers (+5), type-8
  building parts (+0x11/+0x12/+0x13), the fort factory production counter (+0x22), track
  lives; background_animation (0x1a96b) changes map cells after do_scr. The fort
  factory clock draws remaining = [+0x22] / rate / 17 s as "M:SS" (0x421ae keeps the
  minutes/seconds in 0x13d78f/0x13d793). [static] [reg: l1s_runC 61/201/401 need the
  part-counter inversion]
- 0xfe91b is toggled once per pass by `animation` (0x1a900) before any drawing; 0xf3d07
  advances on its odd passes. [static] [obs: alternates between captured passes]
- The timer "digits" of buildings/bridges (0x3f37b, 0x2a566) only format numbers with
  0x69c7e into 0xff397; nothing is drawn. [static]

## Effects, critters, weapons, sound (details: docs/evidence/subsys-effects.md)

- RNG call forms: FUN_0006f2ec is `CALL 0x6f215` falling through into FUN_0006f2f1 (map AX
  into [BX, CX] with two 16-bit DIVs), so the ring logs 0x6f2f1 as the caller.
  [reg: p200 start_random] FUN_0006f329 = FUN_0006f178 + FUN_0006f2f1, & 0xffff. [static]
  FUN_0006f215 returns EAX with the high word of [0x11d530] (its last 32-bit load). [static]
- Main-loop markers: 44 of them are a single store to 0x11d530 (no 0x10cbe9), made only when
  [0xfe91e] = 0; the name copy is unconditional (e.g. before draw_bridges 0x14de2..0x14df1).
  Modelled by SINGLE_MARKER in src/game/pass.js. [static: listing scan] [reg: p200 0x14d8f]
- background_animation (0x1a96b): table 0x15eed4, 16-byte entries (+0 animation pointer,
  +4/+5/+6/+7 countdowns/frame/reload, +8 cell index, +0xa/+0xb neighbour flags, +0xc start
  delay), [0xf3f4c] entries; only rows within the view +-2 rows advance. Frame tiles are
  written to plane0/plane1; FUN_00082d00 writes the screen x 0x13c96e before its y test.
  [reg: p200]
- Sample layer (Watcom C): FUN_00022780 play sample id (table 0x1e1028, 0x30-byte entries;
  channel table 0x1e47ac, 12 bytes: HSAMPLE, priority; [0x11de82] channels, 2 in the
  reference setup), FUN_000226e9 channel choice, FUN_00022b1e free test (AIL_sample_status
  == 2), FUN_00022930 stop, FUN_00022bd0 pan = x/2, FUN_000456fe pan from 0x13c96e. The AIL_*
  wrappers 0xa0e8d.. are identified by their debug format strings (0x147ead..). [static]
  [obs: p200 0x1e47ac = 0x84c038 prio 5 on channel 0]
- Critters: 0x182f54, 100 x 0x40 (do_animals 0x872db); critter spawn FUN_00085c8b (type
  table 0x13cc15, 16 bytes per type); stationary effects 0x181334, 150 x 0x30 (FUN_0002c3ab,
  do_stationary_effects 0x2be21); birds 0x184a48, 32 x 0x3c (do_birds runs only at detail
  level 0xff36d = 3); explosions 0x16f3c4, 50 x 10; exhaust 0x17a9e0, 20 x 6; sand spurts
  0x177ed4, 20 x 8; missile trails 0x16e424, 400 x 10; bullets 0x17fd54, 200 x 0x1c;
  projectiles 0x16db8c, 50 x 0x2c; particles 0x149714, [0x1c5414] x 0x2c (free = 0xfc18);
  shwing slots 0x1c4104, 64 x 0x18; fort effects 4 x 50 x 0x12 at 0x16f5b8; fort sequences
  0x10d4d4, 4 x 0x14. [static] [reg: p200 for critters]
- Effect records hold live code pointers called with `CALL [reg+off]` (critter +0x12,
  stationary +0xc, particle +0x14 and the spawn init [0xf409c]). [static]
- Several spawn sites pass EDI/ESI = 0 (or the tileset number 0..4) as the colour-word
  pointer, so the original reads the real-mode IVT at linear 0; reference value 0x1060.
  [obs: l1s_runA/B/C tick0.mem] [static: 0x86d3e, 0x8664f, 0x880a1]
- do_birds' soldier test stores the random number, not the bird x, at 0x88871 (code-object
  bytes used as variables) and compares soldiers against it. [static]
- do_missile_trails reads the caller's EBP+0x18 for trails with bit 0 of +7. [static]
- Draw calls in these subsystems (particles, trails, bullets, shwing parts) go straight to
  the screen; their draw-time state lives in game memory (bank 0x1e6652 of FUN_00037bb1,
  remap 0xd0008/0xff324, rotozoom scratch 0x1e6898). Modelled since for the bullet 2x2 dot
  and the particle plots/sprites (see "Combat orders" below); trails, the rotated bullet
  and shwing parts are still gated. [static]
  [Closed since: every draw goes through the SVGA / VGA models at draw time ("Video: the oracle's SVGA and VGA models", "Combat completion"); trails, rotated bullets and shwing parts are drawn and equal the oracle's frames; the draw-boundary gate only guards an unknown driver entry.]
- Unit sprite-list producer (tail of FUN_0005f92f at 0x7b8cc): every active unit without
  +0x67 bit 6 appends its entry after its update; units on certain terrain classes get a
  chain record clipped at a building (0x28e6e) or fort (0x7c77f) edge; wading units
  (+0x93 = depth, following table 0x10742c) a height-clipped record and an RNG call per
  pass (0x6f2ec). [reg: p200, docs/evidence/unitsprites.md]
- SVGA bank switching (0x37bb1, VESA chipset 0x1b): current bank 0x1e6652, window
  position 0x1e649c = (bank << 6) / granularity ([0x1e6656] >> 16). [reg]

## Vehicle state 0x33 / 4 (guns)

`src/game/subsys/vehicles.js`, test `tests/unit/vehicles.test.js`.

- State 0x33 handler FUN_00027b24 sets +0x35 = 4, calls the state-4 handler FUN_0007674c,
  and if the unit is still in state 4 restores 0x33 and sets +0x32 = (+0x78 == 0x64 -
  [[+0x08]+0x20]), the value the firing code (0x76939) stores into +0x78. Of table 0x1391f4
  entries 0..0x4f, only states 4 and 0x33 point to these. [static] [reg]
- Level 1's two guns (units 9 and 19, +0x79 = 2, +0x30 = 0x16) are in state 0x33 with +0x08
  pointing to 0x2c-byte records at 0x177f74/0x177fa0: +0x12 = allowed facing mask (0xff),
  +0x20 = 0x61, +0x0e/+0x10 a target position written by the order code 0x7b361 (from
  +0x50/+0x52, which also sets +0x31 bit 4). [obs: p200] [static]
- FUN_0007674c, idle path (+0x81 = 0xffff, +0x67 bits 5/7, +0x31 bit 4, +0x62 bit 3 clear):
  - 0xfe91b != 0 (odd passes): +0x3d counts down to 0; +0x3c counts down, and when it goes
    negative the gun turns to the next facing (+0x39 + 1) if the mask allows another one,
    then +0x3c = 0x0f (a disallowed facing returns with +0x3c negative, so it turns again
    on the next odd pass) [static for masks != 0xff]; with +0x3d = 0 it scans for enemy
    units in its facing (FUN_00077515, AL = 0). [reg: p200; l1s_runC loop heads 2..400]
  - 0xfe91b = 0 (even passes): +0x74 = (+0x74 + 1) & 7 and the scan runs with +0x39
    temporarily replaced by +0x74 (XCHG), so a gun sweeps all 8 directions every 16 passes
    without turning. [reg: select_move seg_200]
  - A hit in range (2*DL <= +0x04; 8-bit ADD on odd passes, 32-bit SHL on even ones) that is
    still an active enemy (FUN_0009a349) continues at 0x76888 (aim + fire). [static]
  - No RNG calls on these paths. [static] [reg: ring index/state unchanged per call]
  - The l1s_runC check is field-level (the handler run alone, once per pass, on loop-head
    memory from ticks 2/61/201 up to 60/200/400): 12 facing turns per gun, at the do_robots
    of passes 62, 94, 126, ... (every 32 passes, both guns together). [obs]
- 0x76757: while +0x81 != 0xffff it is incremented and the handler returns until it reaches
  7 (then 0xffff); the CMP [0xfe91b] before the INC is dead. [static]
- Who sets the gate bits [static, by grep of local/le/zed.asm for the writes]:
  - +0x81 = 0: 0x472f8 and 0x9c653, right after creating a unit (0x4fb02), on the unit at
    [0x13635c] (presumably the new one [?]); such a gun then waits 7 passes (0x76757).
  - +0x67 bit 5: 0x57466 (called from other unit code, e.g. 0x1f590 which sets state 9,
    and 0x2512b..0x258ac) and 0x7ab06.
  - +0x31 bit 4: 0x7b361 (copies the order target +0x50/+0x52 into [+0x08]+0x0e/+0x10),
    called from 0x7b2a3.
  - +0x62 bit 3 / +0x67 bit 7: 0x75635 (called by this routine's firing path 0x768a0),
    0x74020, 0x74a95, 0x735f3, 0x7ae1d, 0x7b2a3.
  - 0x7ab06 / 0x7b2a3 look like order handlers; whether they are reached from the order
    step 0x7a5c4 (gated for +0x5a > 0 in robots.js) is not checked [?].
- Gated: 0x76757 is translated; gated are 0x767bf (+0x67 bit 5 with +0x78 = 0: turn to the
  record position and fire, 0x6373b / 0x7698b), 0x76af4 (+0x31 bit 4, +0x62 bit 3 or +0x67
  bit 7), 0x76888 (target in range: 0x9c181, 0x75635, 0x7483c, 0x63764, 0x74020, shot
  creation 0x7698b).
## Walking (unit states 2 and 7; src/game/subsys/walk.js)

- State 2 (FUN_00078f98) and state 7 (FUN_000763c7) move a unit with one stepper call per
  pass: table 0x139320 indexed by +0x7e (0 = 0x79e06 right/x-major, 2 = 0x79e7b right/
  y-major, 4 = 0x79ef0 left/x-major, 6 = 0x79f65 left/y-major; odd kinds skip the step in
  state 2). Bresenham over +0x48 (remaining), +0x4a/+0x4c/+0x4e (error terms), y sign byte
  +0x40, at most +0x60 pixels per pass (0 = no step). The position is in the globals
  0xf3dbb/0xf3dbd, copied back to +0x2c/+0x2e by the caller. [static] [reg: p200]
- The terrain callback [0xf3fd8] (0x63517; robots in state 7 use 0x788d9) runs **once per
  pass after the steps**, with DL/DH = signed x/y pixels moved. It looks up plane-1 map
  cells (0xfa910) through the terrain table +0x1c (XLAT of cell & 0x7f, negative = blocked)
  after FUN_00064174 swapped +0x1c to a direction variant (+0x154 for facing 3/4/5, +0x2a8
  for 7/0/1, only for the 15 base tables 0x1066b6..). The table bytes at [+0x1c] + +0x61
  (the unit's own class) + {0, 0x2d, 0x35, 0x36, 0x37} are zeroed for the check and then set
  to 0xff (not restored). FUN_00056cb5 is a constant CLC, so the failure branch 0x635eb is dead.
  [static] [reg: p200 exercises the remap and the right/left/up/down and diagonal checks]
- On a blocked step (0x79901) FUN_000634d5 retries when the blocking cell (0xf40d8 / 0xf40dc)
  is one height class (+0x18 table vs +0x61) above or below. [static]
- At +0x48 = 0, 0x79855 sets state 0 (soldiers) and FUN_0007b3b5 checks order completion;
  state 2 then continues at 0x793f8 (path, regroup, formation spot), state 7 restores its
  walk frame +0x32 / counter +0x3c around the step and the regroup, so it stays in state 7
  until the walk counter is 0 and the group is no longer moving (FUN_000775fd -> state 1).
  [static] [reg: p200 units 11/12 reach +0x48 = 0 inside the state-7 step]
- Regression evidence (tests/unit/walk.test.js): p200 do_robots with all units in states
  1/2/7, the waypoint pool, groups and RNG byte-exact (21 remaining bytes from the unported
  state-0x33 units, classified); select_move segmented passes 200 (walking units, pool,
  groups, RNG) and 205 (walking units, incl. leader 10 with +0x5a = -1). [reg]
- 0x790aa writes dword [0x11d530] = 1 (the profiling slot) on both continuations; it shows
  up in the RNG ring records of later units. [reg: p200 ring]
- Leaders in state 2 with group order 1 check the group target (FUN_00063987): inside an
  object listed in 0x10746f (FUN_00029255 with [0x11d769] = 1) or within 8 px of a marker
  record at 0x17fbd4 (FUN_0002b70a, loop counter in the global 0xf4140, hit in 0xd6a48).
  [reg: p200 (marker scan, no hit)]
  Quirk: when the target is inside an object whose 0x10746f flag is 0, the marker probe
  uses the object record's +0x2c/+0x2e (ESI was overwritten at 0x639d2), i.e. the next
  record's type pointer words, not the group target. [static]
- An object found in range by a walking unit goes through FUN_000771af / FUN_00060508
  (walk into a vehicle, gun or building door by object type word; other types set +0x34 =
  0xff). [reg: p200 unit 7, object 28 of type 0x1753 -> rejected]
- Exploratory whole-pass comparisons (tools/dev/tick_units.mjs: do_robots on a loop-head
  dump after the `animation` toggle of 0xfe91b/0xf3d07, compared with the next loop head)
  show the state-2/7 units of l1s_runC 200 and 400 (unit 6 arrives: state 2 -> 0) and of
  select_move 199..201 equal except +0x87 bit 7, which a later subsystem sets. [obs, not a
  regression test: other subsystems of the pass are not run]
- Gated (g.unsupported): robot paths (0x79896, 0x79a35, callback 0x788d9; since ported, see
  "Driving vehicles" below), FUN_00063190
  beyond its member exit (0x631aa: ported since, see "Pathfinder" below), leader boarding (0x79185),
  order-2 target reached (0x7a568), FUN_0007b492 / 0x7b546 / 0x69da3 order checks, 0x793f8
  inside a vehicle / parked / +0x34 / +0x62 bit 5, entering a vehicle or building at the end
  of the walk (0x795d0, +0x5b 1/3), +0x36 = 0xffff / 0xfffe (0x7951e / 0x7955b), enemy units
  in range (0x6304b, 0x9a349, 0x747ca), a pending order after the walk back (0x7765c). The
  blocked step, the boarding end and object types 0x15e/0x15f are ported, see "Blocked
  steps, boarding end, flags and crates" below.

## Pathfinder (FUN_0004b426 coroutine, FUN_00063190; src/game/subsys/pathfind.js)

- FUN_00063190 (blocked leader, or any unit while [0x135210] = 1): kinds 0/0xf/0x10 need
  +0x5c <= 0 and, without +0x95, a group member with +0x95 (FUN_00073a58: the member's +0x95
  moves to the leader, [0x1d5f49] = 1); states 0x22/0x24/0x26 and 0x20 (unless +0x8b = 3)
  return CLC; the blocking cell ([0xf40d8], else [0xf40dc]) must have a non-zero byte in
  0x107320 (class 0x11 excluded with [0x1d5f49]); for most units the cell (x - 8) must lie
  within 64 px of the target point (FUN_0004b57b, its CF ignored: 0, 0 without one). Then
  [0xf4048] = unit, order 0xc at the cell centre + (rand & 0xf) - 8 on y (first draw, ret
  0x63314) and x (ret 0x63322), issued at once (FUN_00046a75 with [0x1436c4] = [0x134e88] =
  1); STC. [static] [reg: replayfight.test.js, pass 255 and 269 = watch.json 0x631aa hits]
- FUN_0004b426 (step 0x15817) is a coroutine: [0xf3fbc] = live resume address (-1 idle),
  [0xf3f90] = the routed unit (the idle branch takes the next unit with +0x31 bit 6, round
  robin, resume 0x4a150, [0xff338] = 0x7f). The wrapper writes the unit's height table +0x18
  / +0x19 = 0xff, +0x18 + team = 0, +0x1c = 0xff (0 for kinds 1/3 outside states 0x20/0x22/
  0x24/0x26), copies the word +0x18 of the table into [+0x1c]+0x18 for the call (restored
  after), loads EAX..EBP from 0x1351f4..0x13520f, CALLs [0xf3fbc] and stores the registers
  back: every yield leaves the body's registers in memory (incidental values included), so the
  port tracks x86 registers with partial-register semantics. [static] [reg: loop heads 258
  (0x4a18d), 268 (idle), 278 (0x4a286) of fight700 byte-exact incl. 0x1351f4..]
- Body (soldiers): 0x4a150 start cell [0x134f5c] = +0x10 (robots alternate +0xae, FUN_0004a310)
  and the scratch plane [0xf3f8c] (0x4000 bytes) cleared in three passes (FUN_0004b555, 0x800
  bytes each); the four trace records 0x135060 + k * 0x64 = 0xff (FUN_0004b569). 0x4a1a7
  (robots: 0x4a388, gated): FUN_0004b699 marks the straight line to the target point with 0xff
  in the scratch plane (walker FUN_0004b870 / steppers 0x4b94a, 0x4b92b in 16-px steps; the
  walker globals 0xf3e49..0xf3e4f, [0xf3fcc], [0xf3dc1] are not restored), plus the cells
  across it; [0xff30b] = 2 / [0xff30c] = [0xff30d] = [0xff338] suppress marks at the start and
  after blocked cells (table byte 0xff, class 0x1e free); table byte +0x42 = 0 while marking
  for +0xb1 bit 0. Then four wall-follow searches, up (-0x80, FUN_0004a4bd), down (0x80,
  0x4a5fd), right (1, 0x4abde), left (-1, 0x4ac36): the first cell is the free side of the
  blocking cell (+0x56 x / +0x58 y, FUN_0004ab70, FUN_0004a65d / 0x4a6ef), then FUN_0004ac8e
  follows the wall, 0x28 steps per pass, at most 0x13 passes ([0xff329] = 0x14) and a budget
  [0xf3e79] = 0x4b per pass; scratch cells get the step count AH (XCHG), and a step onto a
  0xff cell (the line) ends the search with the trace count negated. FUN_0004b1e1 appends a
  cell (back onto the last cell: AH - 1; onto the one before: drop, AH - 2; 0x30 cells: shorten
  first). [static] [reg: fight700 loop heads 268, 278]
- FUN_0004a7f1: the finished trace with the fewest steps (later on a tie); FUN_0004aaf5 adds
  the target cell when its 8 neighbours (offsets 0x134f60) are free; FUN_0004b256 drops a cell
  whenever the spare unit 0x16dad4 (FUN_0004b2eb: the routed unit's tables, group, facing and
  team, state 2 / robots 9) walks straight from the next cell to the previous one through the
  real walk code (FUN_0007868f, 0x7a04e, 0x7a269 until state 0 / 0xf), 5 budget each;
  FUN_0004bb2b compares the trace's terrain cost (FUN_00027b7c) with the route planner's
  (FUN_0004b9a2 on 0x139394 with [0x135211] = 1, [0x10cbe3] = 1) when it exceeds 0x1e. The
  trace becomes the secondary chain +0xc (order pool from 0xe10db, +0x31 bit 5, +0x98 &= 0x7d,
  +0x66 = 0x64, leader: group +8 = 0xff) or the route the path +0x14 (0x4a932). Without a
  trace: one retry with [0xff338] = 1 (0x4a130), then FUN_0004c55d (state 0xf: FUN_00063190
  with [0x135210] = 1), FUN_0004aa31, the cell-alignment waypoint (0x4a97c / 0x4a9c5), else
  FUN_0004a2ba. fight700 runs two soldier searches that both succeed (9 spare-unit walks,
  no route used); the retry, FUN_0004c55d, FUN_0004aa31, the alignment waypoint and 0x4a932
  are translated [static] only; FUN_0004a2ba (the registers 0x7a326 / 0x775fd leave are
  stored) and the robot body 0x4a388..0x4a4bc are gated.
- State 0xf (FUN_00076e64, waiting for a path): +0x32 = [0xfe92e] >> 2; with +0x31 bit 6
  clear the unit follows the path (FUN_0007a2d3; +0x62 bit 3: state 8) or becomes idle
  (FUN_00076e31). [static] [reg: fight700 passes 256..]
- fight700 has no fight between units: the order at screen (450, 360) became the group target
  (646, 1236) (group 0 +0x2c/+0x2e at loop head 208), away from team 1; the nearest team-0 and
  team-1 units are 661 px apart over all 70 dumps. The shots (0x7a95f at 341, 483, 611, 637;
  shooters 5/3, 13/14) hit critters. Damage subtracts from unit +0x3a (0x85344 / 0x853bf;
  0x1e for every level-1 unit) and the stat record's word +8 (0x8539a; 0x32): both unchanged in
  every dump, no unit dies. Unit damage (0x852b8 / 0x85086), death and state 0x42 remain
  unobserved. [obs: dumps] [reg: replayfight.test.js] They are observed in the combat captures,
  see "Unit combat" at the end.

## Drawing and HUD subsystems: state effects (src/game/subsys/draw.js, hud.js, present.js)

Ported as memory effects only. Each drawing call goes through `Draw` (Playfield +
`commitDrawState()`), so the sprite core's code-object locals, the SVGA bank 0x1e6652 /
0x1e649c / 0x1e6494, the remap 0xd0008, 0xff324, the clip ymin/ymax and the rotozoom
scratch end up as the original leaves them. The video driver pointer is checked on every
call (0x3cf5a and its thunks for sprites, 0x3d673/0x3d70d for lines, 0x69ae2 = RET).
- VESA REGS struct 0x1e6490: after a bank switch the int386 output (0x9ef70 -> 0xaa5c2) is
  EAX = 0x014f (AH = 1: DOSBox has no window B, from the window-1 call) and cflag (+0x18) =
  0; EBX..EDI are echoed. Written by commitDrawState as an environment constant. [obs: all
  p200 segments after a switch; reg]
- do_scr 0x3c257: writes the row-drawer pointers 0x132455..0x132461 (relocated immediates,
  four variants by scroll x & 0xc) and the tile scratch 0x131361 (left by the last row
  drawer). Only the straddle drawers switch banks: after the dword that ends at tile
  boundary 16k (k = 1..[0x131359]) in every variant; the bank-straddling row comes from
  table 0x131911 (by screen row). [static: raw bytes 0x3bfe5.., the listing is misaligned
  there; reg: x phase 0 (p200), x phase 4 (select_move 205, exploratory)]
- Line drawers [0xf432c] = 0x3d673 (horizontal) / [0xf4330] = 0x3d70d (vertical): bank of
  the first pixel from the row tables 0x131cd1 (window offset) and 0x131371 (bank) plus the
  carry of offset + x; straddling rows (0x131551) and vertical carries switch on the wrap.
  The horizontal drawer rejects y < 0 (unsigned compare with [0xf4108]). [reg: print_lock
  on select_move 200]
- draw_buildings 0x3f0a3 is building simulation as much as drawing: armed-unit counts per
  team 0xfe934.. (0x56bb0), the production bonus 0x133001..4 from owned regions (0x41d6b),
  the destroyed/damaged lists 0x1ebce8 / 0x1ebd74, the +0x34 countdown, the handlers'
  production step (rate into 0xf4138, the wobble word +0xa, +0x22 -= rate unless the unit
  limit 0x17e730 / 7 free slots / 4 guns per region block it: 0x2776f, 0x276bf, 0x27748),
  the fort-factory hit points from the fort globals (0x41cd1), the factory clock text even
  for buildings off screen (0x40ba5 is called before the view test of 0x4106f; the sprite
  core clips it), the building top as a sprite-list entry (0x40eb6) and the damage effect
  records (0x82b15: list entries, 0x13c952, a secondary random number for sprite 0x6f6).
  [reg: p200 and select_move 200]
  Quirk: 0x413ca finds its fort with FUN_000127ce but the CMP that follows overwrites the
  CF of the search, so a miss reads the owner flag 0x10d43d + 4. [static]
- draw_flags 0x2b772 and draw_objects 0x49b5e produce sprite-list entries (flags as entry
  pairs, burning objects as five entries); draw_objects also advances object frames
  (+0x12 += +0x22, stops at 0 or 4) on passes with 0xfe91b clear, the countdown +0x1f and
  the death timer +0x23. [reg: p200]
- set_radar_list 0x4c891: radar dots (0x1851c8, 6 bytes, count 0xff36b), units in range of
  the player's radar buildings (type 8; range 0x50 * min(rate, 0x19), 16-bit IMUL squares),
  all own units; listed units get +0x87 bit 7 (the bit the walking notes see set "by a later
  subsystem"). [reg: p200]
- draw_cursor_type 0x192e2 is the pointer logic: pointer copies 0xf3e9b/0x11d6ec (screen) and
  0x11d6f7/0x11d6e8 (map), object under the pointer 0x1dfc91 (0x291d1), unit under the
  pointer 0x1dfc89/0x1dfc8d (0x78db3 with the per-kind box table 0x13b65c via 0x1394e8),
  pointer shape 0xf3db7/0xf3d5d/0xf3d5f/0xf3d61 and 0xfe974. [reg: p200 (nothing pointed),
  select_move 200 (own unit pointed, before and after the selection)]
- show_selected_name 0x19059 counts 0x11d6e0 every pass (no selection needed) and shows the
  selected unit's name for 0x22 passes through draw_pointed_name 0x19098: small font
  0x5bd14 (font base 0x138dcc, end 0x138dd0, count 0x138de5, last position 0x138de1/3,
  0x1cce99/0x1d59bd cleared per char by 0x5c439), the squad record in 0xf40c0. Quirk: a
  unit named "Flamer" is renamed "Pyros" in place in its name record. [reg: select_move 200]
- print_lock 0x5eb6a: corner brackets per unit of the selected squad (group table 0x18e804,
  0xf4 bytes per group, 0x6dae1), box from the per-kind table 0x13963b ([0xf404c]), then
  the unit's colour slot. [reg: select_move 200]
- print_made_guns_list 0x274a6 resets the icon hotspot table 0x1e5108 (0x1a4 dwords) every
  pass while the player owns a fort and writes 0xf3e93 per player building. [reg: p200]
- show_current_order 0x4d149 clears the conf-cursor sprite 0x13527c every pass. [reg]
- swap_wait drawing half 0x816a4..0x816db (presentFrame, present.js): page swap
  0x131365/0x131369, display start 4F07 (0x1e6494 = 0, 0x1e6498 = start % 640, 0x1e649c =
  start / 640; chipset 0x1b), the pointer save-under 0x812b7 twice (EAX = 0, EBX = -700:
  restores the old save-under and saves at (0, 0); then at the pointer from 0x80f5c), the
  pointer animation 0x1d59ea, shape 0x1d59eb (high word = caller ECX on the plain shapes),
  remap slots saved/restored through 0x138eb2. The save-under buffer [0x1a4200] + 0x12 holds
  16 x 16 screen pixels: an explicit input (g.env.video.framePixels). The wait loop after it
  waits while AL >= [0xfe96a], AL = the caller's EAX = [0xfe96c] (0x17641), not [0xfe974].
  The vertical-retrace loops (0x3c439/0x3c43e) only read port 0x3da. [static; exploratory
  check: p200, select_move 200/205 segment 123 byte-exact with the buffer given as input]
- Gated (g.unsupported) here: radar/scroll none; building rebuild (0x25682, 0x3f715),
  production completion (0x41710, 0x41aa6, the next item after it) and the computer
  player's later item choice (0x9c478 / 0x9c41e; the first choice is translated, see the
  last section), 0x4106f in view (its drawing calls the RNG), building damage effect
  spawns (0x82e0c, 0x2c251), animated objects wrapping (0x49f6f), object death (0x838df),
  bridge destruction (0x2a881), sprite > 0x1c2a in a puff (fatal error), small-font special
  characters and fonts 0x12ea/0x1aeb, the pointer over a unit with other selection states,
  the other pointer shapes with a selection (0x19579, 0x19659, 0x1977b, 0x19d0c, 0x19d6e, 0x19b4f;
  the move pointer and path preview are ported, see below), drawing the current order path
  (0x4d1f7), the gun placement grid (0x4d639), the held object (0x4d79b), names
  of objects, the drag box, the building panel (0x25974), the waypoint debug display, the
  debug value displays (0x1aeea, 0x2bce2, 0xff376 bars, display_sprmem), show_resource (VGA).
  [Closed since: every item is translated or is unreachable dead code except the small-font special characters (0x5c44d, 0x5be6a) and the followed unit's lock marker 0x5ebf9; the debug value displays, the waypoint display
  (flag 0x11d633) and display_sprmem (0xff30f) are behind flags that only dead key-handler blocks write [static, docs/STATUS.md "Frames"]; show_resource (VGA) is translated; docs/STATUS.md "Remaining gaps".]
## Player input, selection and orders (src/game/input.js, subsys/control.js, orders.js, unitorders.js, route.js)

- Mouse callback 0x11ec3 (INT 33h function 0Ch): with [0x10d361] = 0 it stores AX/BX/CX/DX
  as words at 0xf3ef5/0xf3ef7/0xf3ef9/0xf3efb and runs FUN_0006ee6f. That routine doubles CX/DX
  in SVGA mode ([0xff352] = 2, [0xff355] = 0), and only for a move event (AX bit 0) divides them
  by 8 into the cursor 0xf3cdb/0xf3cdd (clamped while a drag box 0xff37c or building box
  0x11ed81 is open, 0x6ef21/0x6ef93). It then sets 0xfe968 = BL and clears the latches 0xfe97d
  (left), 0xfe97e (right) and 0xff35b (middle) of released buttons. Double click (0x6f02d): a
  release stores the position (doubled driver units on a pure button event) in 0x1d5a22/24 and
  zeroes the 70 Hz counter 0x1d59f0. A press within 0x14 ticks and 8 units records the cursor in
  0x1d5a00/02 and the pass in 0x1d59fc. Every press sets 0x1d5a2b = 1 and 0x1d5a22/24 = 0xfc18.
  The listing misdecodes 0x6effc (CMP DX,[0x10d564]; JLE 0x6f00c from the raw bytes).
  [static] [reg: select_move press passes 200/205 byte-exact incl. the loop head; releases
  201/206 against tick202/tick207, where 0x1d59f0 = [0xfe96d], the pass's ticks]
- Host contract: `g.env.input.takeMouseEvents()` returns pending driver events `{ax, bx, cx, dx}`.
  runPass applies them in order before the loop-head code, matching capture_scenario.py, which
  delivers them while paused at 0x14741. [reg]
- check_hotspots 0x69ae3: table 0x1b10b8, 20-byte entries (x0, y0, x1, y1 signed; live
  pointers hover, left, right; x0 = -1 ends it). Left is edge-triggered by 0xfe97d, so the second
  playfield entry gets its hover 0x69bbc on a press pass. The playfield left handler is
  FUN_00067d9a. [static] [reg: p200, p400, seg_200, seg_205]
- Click on a unit (FUN_00078e69/78db3 hit box: table [0xf404c] = 0x13b65c + 4 * [0x1394e8 +
  type], signed bytes): FUN_00069200 selects the group leader. This sets 0xf3ce1/0xf3deb,
  0x11d648, 0xf41a8, 0xfe92b and group +9 bit 1, and gives a spoken acknowledgement
  (FUN_00045e73: phrase from 0x1157bb by a random unused bit of mask 0x10d2a7, FUN_00046086,
  randAlt). Then command 0xf8 goes through FUN_00046a75. In single player with [0xf3f39] = 1
  and [0x1436c4] = 1 that is 0x46bd3: free the CPU-queue entries of the group (FUN_00096779),
  then FUN_00046e55 immediately. Quirk: there EBP = dword [0xf4048] after only its low word was
  set to the unit index, so the group byte is read at 0x36005d. Command 0xf8 = FUN_000693f1:
  leader state 0x2a (FUN_000628b1, unless on water/bridge cells), members in interruptible
  states (table 0x139837) stand (FUN_000775fd, two RNG draws each). [reg: seg_200 check_hotspots]
- Click on ground with a selection (0x68032 -> 0x6827b -> FUN_00073008): the target is the
  cursor map position (no object, building, fort entrance or blocked corner +-7 in the unit's
  terrain table +0x18). It is stored at 0x19ccc4, then command 1 (+0x5a = 1, +0x50/+0x52 target,
  group +0x3a/+0x2c..). Then come the marker 0xfe958 (FUN_000732a5; target_aquired draws it
  0x17 passes), the order acknowledgement (FUN_00045f7d, mask 0x10d2a9, phrases 0x1157c7) and
  the deselection (FUN_00067945). FUN_00028cce is called there with AX = the terrain class value
  and BX = cursor y & 0xfff0, which FUN_00019e97 leaves behind. [reg: seg_205 check_hotspots,
  except the speech sample start, see below]
- Unit side (pass after the order): order step FUN_0007a5c4 -> handler table 0x13b994 [+0x5a]
  -> 1 = FUN_0007ab60. It drops the chains, reuses a free waypoint record for the target, runs
  the route planner FUN_0004b9a2, sets +0x14, follows the path (FUN_0007a2d3: state 2) and
  negates +0x5a. Route planner: moves of >= 120 px snap both ends to roads (plane-1 classes
  7/0x33/0x17, FUN_0004bec2 with 8 rays and FUN_0004c3ab centring). Both ends in the same region
  of [0xf40a8] (0x88-byte records) means no route (the select_move case: region 12). [reg:
  seg_205 do_robots] The region chain (FUN_0004bd1d/0004bd84) is translated but not exercised by
  a capture [static]; the 0x4bde7 shortcut (> 5 links) and the 0x4bc51 smoothing are
  translated since (see "Combat orders" and "Idle level 1 up to pass 177").
- States started by selection/orders: 0x2a FUN_0006151b (turn one step per pass to +0x86, then
  state +0x85 = 0x25), 0x25 FUN_000620eb (acknowledge frames on even passes, then
  FUN_000775fd), 0 FUN_00076e10 (stand up; with +0x31 bit 6 state 0xf). [reg: seg_200, seg_205,
  seg_230 do_robots byte-exact]
- call_command_select (FUN_0004d074): dashed range circle of the selected unit (radius
  [[+8]+5] * 8 in 0xf3df9; one octant set every 23 Bresenham steps, phase 0xfe988). The 2x2 dots
  only change the SVGA bank state (FUN_0003d5d9: bank = [0x131371 + y] + [0x131365] + carry of
  the 16-bit x add). [reg: seg_200]
- Sound in these segments: from the order acknowledgement on (seg_205), the Miles driver's
  service writes its mixing buffer (live 0x402000..0x404000), state 0x144c38..0x144c50 /
  0x144f78.. and the playing HSAMPLE (0x84c000..). It does this inside segments of routines
  without Miles calls, e.g. cancel_goto_or_attack. These bytes are counted exactly per case
  (tests/unit/control.test.js), not excluded. The speech sample start itself (FUN_0002ce3d ->
  FUN_0002375e) is ported and byte-exact, see "Miles sample API" below. [reg]
- speechStart reads the tick counter 0xf3f13. In seg_200 the ISR advanced it inside the
  check_hotspots segment before the read, so that case runs with the segment-end timer
  counters. [obs]
- Gun placement (src/game/subsys/gunplace.js; tests/unit/gunplace.test.js). [oracle: gp1, gph,
  gpf, from r260 loop head 100 with --poke 17c30f=a,17c32a=20,17c32b=0]
  - A finished item whose weapon class has [0x132faa + class] set is a gun (FUN_00041aa6 ->
    FUN_000424eb): a computer team's (team 1, single player) goes to FUN_0009c4ab (gated
    0x42503); the player's enters the factory queue +0x4b..+0x4e (FUN_00042579, newest first)
    with the "Gun Manufactured" bar ([0x11eab8] = 0xdd, [0x11eabc] = 0x11edb3 when the bar is
    below 0x88) and computer voice 3.
  - Ok in the factory panel with a queued gun (0x26888 -> FUN_000268a4): command 0xf7
    (FUN_00047383) takes the first queued gun: [0xff37d + team] = item, [0x1ee584 + team * 4] =
    the factory, [0x11eac4 + team * 4] = its territory record; [0x11ed93] = 2, the panel closes.
  - draw_cursor_object 0x4d79b: the gun sprite [0x11ead8 + class * 4] on the pointer's 16-pixel
    cell (class 2: +4, +4); outside the fort's box (0x90 x 0xa0) FUN_0004db9f + FUN_0004de84 +
    FUN_000690d3 decide, else the fort slot under the pointer (FUN_0004db5e, offsets
    0x135244 + slot * 4, class 4/5/6 adjustments 0x13bdc0/0x13bde0/0x13be00) with the territory,
    FUN_0004dda6 (guns) and FUN_00029137 (objects 0x1b188c). Invalid: a red cross (sprite 8),
    [0x13529b] = 0xffff. FUN_0004db9f: territory of the cell = [0x11eac4 + team * 4]; inside the
    fort's 0x90 x 0x90 box only in multiplayer ([0x1437cf], gated 0x4dcd8); buildings, guns, a
    marker (FUN_0002b70a), objects, impassable terrain (table 0x10582d).
  - [approx] 0x4dafc calls FUN_0004db9f with DL / CX as the sprite blitter [0xf42ec] left them
    (the oracle: CX = 0x260, DL = 0 after the 32-pixel gun sprite); the port passes the class
    and sprite. Only [0x13529a] / [0x135298] differ; both are written again (0x4d8da / 0x4d8e0)
    before any single-player use.
  - A click while holding (0x6872b): on a valid cell command 0xfc with (x, y + 4 unless class
    2/4/5), team | class << 8; FUN_000472f8 creates the gun through FUN_0004fb02 with
    [0x1396e4] = [0xff37b] = 1 (FUN_0004ffdb; the vehicle leads a new group, FUN_00076278 at
    0x500ea) and clears the held item and the grid flag. On an invalid cell [0x11ed93] counts
    down; at 0 the grid flag [0x13529f] = 0x20 and [0x11ed93] = 2.
  - FUN_0004d639 (grid): while [0x13529f] and [0xfe92e] < 4, outside the fort's box, sprite
    0x4e7 on each cell of the 4 x 4 block around the pointer that FUN_0004db9f accepts (and
    not a fort slot). Both drawers are recorded during the pass (Draw.log, g.drawn.cursorObject /
    gunGrid) and replayed by the renderer at their steps (render/playfield.js).
## Level initialisation (docs/evidence/level-init.md)

- FUN_0005637a (load) and 0x56018..0x14741 (start) are translated; both captures are
  reproduced with 0 differing bytes outside the documented exclusions (ISR timing, AIL driver
  state, Watcom heap). [reg]
- Directory indices of FUN_00011cb3: 0/8 home (C:\Z), 1 \stats, 2 \hiscore, 3 CD (D:\z), 4 the
  level directory (D:\z\levelNN, path built at 0x1dea5c), 5 \audio, 6 none, 7 \patch (tried
  first for every open with dir >= 3). [static] [reg]
- FUN_00043bea loads level files loose from the CD level directory when they exist there
  ([0xff31e] = 1 checks first), otherwise from main.pac, then wardata.pac. [static] [reg]
- JMP2 reader FUN_0006ce4d: the 4 KB LZSS ring at 0x1ef180 is never cleared between files (its
  contents persist and are compared); 8 KB read buffer 0x1f0180, pointers 0x139908/0x13990c,
  DOS handle in 0x139910 (7 in the reference run). [static] [reg]
- FUN_0006dce8 zeroes the DPMI block it allocates; FUN_0007257c (map) uses 0x1052 paragraphs,
  FUN_00055c08 (loading picture) 0x10d0, the sprite loader 0x140; blocks > 0x4000 bytes land
  at 0x855000. After 0502h DOS/4GW leaves 00 00 00 00 00 ab 07 00 at the block start. [obs] [reg]
- Watcom open/close keep a mode dword per handle at [0x143f4c] = 0x143efc (0x4041 open,
  0x4000 closed); raw INT 21h/3Eh closes leave it. [static] [reg]
- CPUPLRnn.DAT at 0x17de88: 64 territory records of 0x1e bytes (+0..+6 cell rectangle,
  +8 owner, +0x12/+0x13 flag cell, +0x18 flags: bits 0-3 start territory of players 1-4,
  0x10 holds a building/flag, 0x40 enclosed). FUN_0009c206 is a flood fill keeping its stack
  on the CPU stack (entry ESP saved at 0x1fb138). [static] [reg]
- FUN_00096867 returns v ± v·r/128 with r from the main RNG temporarily seeded with v; both
  draws are logged in the RNG debug ring. [static] [reg]
- Sprite cache: SPRITES.RSC = word + dword offsets (sprite i at file offset i*4+2), pointers
  at 0x19cd68 (-1 = not loaded), group-loaded flags 0x162d54, conversion flags 0x1dccf0
  (0 to convert, 1 done, 0xff never). During loading [0xf4370] = FUN_00069ae2 (RET);
  FUN_0001abf0 installs FUN_0003c5e1 and FUN_00081b25 then splits every loaded sprite into
  its 4 VGA planes in place. [static] [reg]
- Sound module: own allocator over [0x11de68] (live 0x5bff00, 0x161800 bytes) with the block
  table 0x1e3efc (0x116 entries); sequence records 0x1e0fbc (8 x 12 bytes), sample records
  0x1e101c (250 x 0x30). Effect lists *FX.LST are parsed with "%d %s %d %c %d %d %d". The
  music file name's first letter is 'A' + AIL MDI driver type (2 = OPL3 -> 'C'). [static] [reg]
- [0xf4350] = FUN_00082445 (VGA retrace wait), [0xf430c] = FUN_0005b809 (radar images from
  map plane 1 into [0xf4098]) in VGA mode. [obs] [static] [reg]
- FUN_00088eb2 (loading screen) switches to VGA ([0xff352] = 0) and restores the flag on
  return; [0x140059] cycles through the 4 loading pictures of the level's set. [static] [reg]
- The level_load and level_start captures come from two runs; level_load's exit and
  level_start's entry differ in 5330 bytes (ISR counters, AIL driver state, the AIL mixing
  area at static 0x42c210..0x42d6bb, and 0xf4000, 0x1d59ea, 0x1fe14c). [obs]
- obj2 (the 16-bit object) is based at live 0x19d000 and copied by FUN_0006e490 to
  conventional memory ([0xf40f4] = 0xdad0); [0xf4158] = copy - obj2 base. [obs]
## All campaign levels (docs/evidence/levels.md; tests/unit/levels.test.js)

- Campaign = levels 1..20: the Replay Level list stops the cursor at 0x14 (FUN_0008f5f4) and
  scrolls to 0x11; after level 20 the victory branch of 0x1a3a5 plays the end films (code 0x2f).
  LEVELS.DAT's records 21..40 are not reachable from the single-player menus. [static]
- Planet / set byte LEVELS.DAT +0x6e ([0xd2402 + level * 0xf0]): 0 desert (1..4), 3 volcanic
  (5..8), 1 arctic (9..12), 4 jungle (13..16), 2 city (17..20). [static: LEVELS.DAT]
- Building types (0xd6120, 0x4a bytes; +0x36 init, +0x3a per-pass handler): 0 FUN_0004039f /
  0x403fe, 1 FUN_00041d9e / 0x41ded, 2 fort FUN_0004104e / 0x413ca, 3/5/6 RET 0x69ae2, 4
  FUN_00040ff3 / 0x4106f, 7 RET 0x42611 / 0x42612, 8 FUN_00040b4e / 0x40c02. FUN_0004039f
  draws the main RNG (caller 0x403cd) for [+0x11]; FUN_0003f786 skips the 0x20 row offset for
  the patterns 0x1328f8, 0x132a2c, 0x1328e4. [static]
- The set-up of every level 1..20 equals the oracle's run of the original from the same
  synthetic start state (level_load capture entry, [0xf3d63] = level) in every byte of live
  0x2ce000..0x860000 outside six classified environment classes, counted per level. [oracle]
  [reg]
- Unit table entry 4 (FUN_0007674c, the gun body of state 0x33) is a state of its own for the
  guns of +0x30 = 5 that levels 2+ place in state 4; state 0x34 (FUN_00027b4f, guns of +0x30 =
  0x17) is FUN_0007674c wrapped as 0x33 is; 0x35 / 0x36 / 0x37 (0x25143 / 0x25151 / 0x25135)
  run the vehicle update FUN_00057466 in state 9 and restore their state, 0x3a (FUN_00025124)
  without setting 9 first. [static: table 0x1391f4]
- Level end and the next level (src/game/levelend.js, docs/evidence/levels.md "Next level"):
  0x1a3a5's victory branch, the results screen FUN_000894d8 (score, rank, best result in
  \hiscore\hisc.dat), the level advance and JMP 0x55cec; the defeat branch (FUN_0008967a), the
  demo and multiplayer branches gated. From the first loop head of levels 1, 4, 12, 19, 20 the
  port equals the oracle at the next level's loop head (level 20: 0x13ae4, code 0x2f) outside
  classified environment bytes. [oracle] [reg: tests/unit/nextlevel.test.js] The fort
  sequence's jump to it (0x126d8) stays gated in src/game/subsys/fort.js; nextLevelFrames is
  the entry (src/game/bootlevel.js).
- Vehicle move start 0x7ad0b..0x7ad63: MOV EBX,2, then for vehicles MOV BL = the driving state;
  the unit update 0x5fa73 calls [EBX*4 + 0x1391f4] with it in the same pass (the vehicle
  wrapper, not the walk state 2). [static] [oracle: level 7 pass 104]
- FUN_000438ed (sprite load on demand, called by the sprite cores at 0x3cf67 / 0x466bd) runs
  the converter FUN_0003c5e1, whose temporary buffer is the rotozoom scratch 0x1e6898. [static]
  [oracle: level 10 pass 33]
- Whole passes of levels 2..19 equal the oracle from each level's first loop head up to the
  first untranslated path (docs/STATUS.md "Campaign levels"). [oracle] [reg:
  tests/unit/levelplay.test.js]
- The level start's CALL 0x43e70 receives EBX = 0x1073a6 (the radar builder's XLAT base) with BX
  = the y of the last unit FUN_0009c10d handles; it reaches [0xf41bc] when the speech state
  [0x129d8c] is set (after a level). [oracle] [reg]
- Soldier mans a gun object (0x79690, src/game/subsys/board.js enterGun; object types 5,
  0x15, 0x16, 0x17 at the end of a walk with +0x5b = 1): FUN_00096779 drops the queued CPU
  order of group [0xf3f84] (the global, not the unit's group), FUN_00062fba makes the unit the
  gun (state 0x32 / 0x33 / 0x34 or 4, +0x9d, +0x79 = 2), +0x39 = 6, FUN_0007a326, FUN_00075d85
  with +0x5d restored from the saved AL afterwards, FUN_00076278, FUN_0009bfab, speech 0x833
  (FUN_00046428), +0x5b = 0. [static] [oracle: level 2 pass 55 (unit 18), level 5 pass 536]
  [reg: levelplay.test.js negative control]
- CPU flag pickup 0x98b77 (src/game/subsys/cpuplan.js fn98a90): FUN_00075bdb(EAX = the
  leader's group, CL = 1) splits units off the group (CMP CL,[+0x12] signed: CF when CL >= the
  count); each takes the last member slot (FUN_000764e4, +0x27 down to +0x14), drops its chains,
  leaves (FUN_00075d85, +0x5d restored), the first leads a new group (FUN_00076278 with
  [0x13ad30] = 1, FUN_0009bfab; [0x1f219c] / [0x1f2194]), the others join it (FUN_00076588's
  non-empty path, group +0x3f = 4); the EBP pushed at 0x75bfc is the leader in every iteration.
  The split unit (the leader itself on CF) gets command 1 to the flag object ([0x1fb13c]) via
  FUN_00046a75, then its CPU record +0x10 |= 4, +0x11 = 5, +4 = FUN_0009c1c5 of its position
  (CF not checked: TERR_END is stored), +0x10 |= 0x18; the routine returns CF (ignored by
  FUN_00097b88). FUN_0009a641's -1 there would write through EAX = -1: gated (0x98bd5).
  [static] [oracle: level 5 pass 228 (the CF case), level 17 pass 233 (unit 24 into group 131)]
  The joining path of FUN_00076588 (CL > 1) is [static] only.
- New group leader FUN_00076143 (from FUN_00075d85 when the leader leaves a group that keeps
  members): the first used slot +0x14.. (REPE SCASB) becomes +0x13; FUN_00076213 moves the
  selected ([0xf3ce1] / [0xf3deb]), pointed ([0xf3de9]) and speech ([0xf4174]) references; the
  old leader's path +0x14 goes to the new one (FUN_0001b130 after FUN_0007a326), with +0x5a,
  +0x5f and the words +0x50 / +0x52 / +0x54; a new leader in state 7 becomes idle
  (FUN_00076e31). No member left (0x761e1, then 0x75e2c) and a boarded new leader with order 5 /
  0xfb (FUN_00075882) are gated. [static] [oracle: level 5 pass 536 (unit 17, group 121)]
- FUN_000982f3 (a unit freed from +0x87 bit 2 by the flag handler, 0x7851b): unless busy
  (FUN_00098205) it drops its chains and, as a member (+0x5c > 0 signed), walks back to its
  formation spot (FUN_000773d5 with the group's +9 bit 0 set for the call). [static] [oracle:
  level 17 pass 321]
- Idle group gathering FUN_0005fb8d (starter of table 0x1395eb, src/game/subsys/idle.js): rand
  & 3 = 0 joins a gathering instead (FUN_000629e8: walk to 10 px above a group member in state
  0x19, 26 px for place 3; +0x5b = 1, +0x36 = -2). Else, off water (cell classes 9, 0x26, 0x27,
  0x2a) and not a leader: a point near the leader ((x & 0xfff0) + (rand & 0x7f) - 0x40, same
  for y), [0x139550] = FUN_0006f2ec(1, 3) * 9 | 0x40, member count FUN_0006f2ec(1, 3), first place
  rand & 3; up to that many members in state 1 (FUN_0005fe15: random slot 0..15 of +0x13
  without repetition, marks 0x1395ba, count [0x1395ca]) join a ring through +0x24 (the last
  points back to the first, which gets +0x7b bit 4); each walks (FUN_0007a04e) to its place
  (table 0x1395aa) if the 2x2 cells are class 0 / 0x16 and no object (FUN_000291d1) or unit
  (FUN_00078dfc, [0xf404c] = 0x13b65c) is there (FUN_0005fea9); state 0x19, +0x7b = 0xf,
  +0x7f = place, +0x84 = [0x139550], +0x5b = 1, +0x36 = -1. Any failure resets the units listed
  at 0x139534 (state 1, +0x24 = 0x87654321). [static] [oracle: level 13 pass 79 (units 11..13),
  levels 18 and 19 (failures)] [reg: levelplay.test.js negative control on 0x1395aa]
- Gathering walk end 0x7951e (+0x36 = -1): +0x7d = 2, state 0x19, +0x5b = 0, +0x7b bit 3
  cleared, +0x32 = the place's byte of table 0x1395e3 (also [0xf3e99]); with +0x24 = 0x87654321
  the original jumps into the fatal register dump 0x646b7: gated. The join walk end 0x7955b
  (+0x36 = -2, FUN_000629ac) is gated at 0x629dd: its MOV AX,0x14 is overwritten by the RNG
  inside FUN_0006f2ec, so the range is BX = 0x28 and the CX the walk code left (not modelled).
  [static] [oracle: level 13]
- State 0x19 FUN_000619a9 (src/game/subsys/idle.js stateGather): blocked (FUN_0006149e):
  particles FUN_00061b42 / FUN_000834bb (ECX & 0xf particles of init 0x6bdf4 through
  FUN_0006bdd1, which clears [0xff33a] around the spawn; expiry 0x6be52 spawns smoke), the ring
  stands (FUN_00061b73: state 1, +0x32, +0x3d, +0x3c = rand & 3, +0x7a = rand, +0x39, +0x41,
  +0x5b, +0x36, each written over the whole ring by FUN_00061de7 / FUN_00061e26), joiners in
  state 0x2c stand (FUN_00062ad5). Otherwise, unless ended (+0x7b bit 7, +0x24 = itself, on
  water: 0x61afe = FUN_00061b73, FUN_000623ab (AX = 0 after FUN_00061b73), the partner's
  FUN_000624b8 when FUN_0006f2ec(0, 4) = 4, FUN_00062ad5): first the ring check FUN_00061cc6
  (an open ring is dissolved by FUN_00061d2c), +0x7b = 0x40 and +0x32 = 0 over the ring, the
  frames (FUN_00061db2), +0x7b |= 0x10, +0x7d = 2; then every pass FUN_00061d72 (all in 0x19),
  a sprite-list entry (FUN_00061bf1: image 0x9b7 + shade, table 0x1395cb offsets), +0x7d
  countdown, the frame up to the place's byte + 5, then +0x84 & 0x3f counts down over the ring
  and the turn passes to the partner (+0x7b bit 4, +0x7d = (rand & 0x3f) + 2). The ring walks
  with MOV CX,4 / LOOP count with the caller's ECX high word: an exhausted count is gated.
  [static] [oracle: level 13 passes 80..321: the blocked end, particles, sprite entries,
  FUN_00061d72 / FUN_00061cc6 without dissolving] The end path 0x61afe, the dissolution
  FUN_00061d2c, FUN_000623ab / FUN_000624b8 are [static] only.
- State 0x45 FUN_000618ee (levelunits.js): with +0x7d = 0 the frame counts to 4, then a
  particle FUN_0006bd38 (image 0xdd1, life 0x226, routine 0x6c05a) and FUN_000775fd; else the
  frame toggles while +0x7d counts down (6: FUN_00086179 at (x + 0x10, y + 0x38), ECX = 0; 0:
  frame 2). [static] [oracle: level 10 pass 89 (unit 25: the FUN_0006149e stop only)]
- Unit kind 0x24 (+0x30) map position 0x77cc6 (src/game/units.js kind24) and state 0x3b
  FUN_0002515f (src/game/subsys/kind24.js): with +0x87 bit 6 the record +0x28 is a box record
  of 0xff3d4 (FUN_0002acb0) and the unit must stand in it; entry / stop cell classes 0x2f / 0x32
  (box) or 0x38 / 0x3a ([0x13b621] / [0x13b620]); the stop sets the record's bit 3, +0xab,
  +0x83 = 0 and +0x8e / +0x90 (FUN_00077f57's leaving paths clobber EAX via FUN_00046a75:
  gated). State 0x3b: the overlay FUN_000256c0 while +0x83 runs (frame tables 0x11ded8 /
  [0x11def4 + 4 +0xab], sprite parts in view, sample 0xc near the view), the +0x92 nibbles by
  the secondary RNG FUN_0006f178 (three calls; the high nibble kept unshifted when the first
  draw is < 4), FUN_00057466 in state 9, stat +0x15 = facing + 4 & 7, the +0x96 counter; the
  trip end 0x2549b and the loading 0x252fa (FUN_00025954, FUN_0002ae01 bridge cells) are
  gated. [static] [oracle: level 14 passes 71..167 (+0x83 = 0xff, +0x96 = 0 only)]
- The mixer's flags dword 0x144f74 is a last-call static of the Miles mixer like 0x144f78..:
  the port's mixer leaves 0x50 (volume scaling | signed) at level 19 pass 146 where the oracle's
  stubbed Miles keeps the DMA-copy flags 0x10; it joins the in-game mixer class. [oracle]

## Music mood, control panel, small steps (src/game/subsys/music.js, misc2.js, panel.js)

- Listing caveat: `local/le/zed.asm` collapses long runs of identical instructions (it shows
  17 lines and skips the rest), e.g. 0x2ff28..0x30078 is 336 MOVSD followed by `JMP 0x300ce`
  and 0x3007a 84 MOVSD, but the listing jumps from 0x2ff38 to 0x3007a. Unrolled copies were
  read from the raw bytes (capstone over `local/le/ZED.flat`). [static]
- FUN_0004591d (step 0x16ef9) chooses the music mood: a team-0 unit within sqrt([0x13447b +
  level*4]) of fort 0 (+0x50, +0x50) gives mood 7, a team-1 unit near fort 1 mood 8 (first
  time: FUN_00045469 notice), else the level-progress mood from [0xd6a58] (tables 0x1343f8..
  0x134448, 16 tracks each). Same mood: [0x115ea6] counts down (0xff per new track);
  [0x11d767] (with [0x134469]) delays the next check. The squared distance is left in
  [0xf40c0] for every unit tested. A new track goes to FUN_000231a8: queued in 0x1e489a /
  0x11de7c, or (with [0x13454c]) straight to the Miles driver FUN_000a3d39 (gated). Quirk:
  when the countdown of mood 7/8 runs out (0x45c8f entered from 0x45ab9/0x45b46) AL is the
  low byte of the last distance and ESI the caller's register (gated). Danger tracks use all
  of EAX of FUN_0006f178 (randAltEax). [static] [reg: p200, select_move 200/205/230]
- [0xf436c] (step 0x17032) = 0x69ae2 (RET) in p200 and select_move; the bytes that change
  in that segment are all sound-ISR bytes. [obs] [reg]
- draw_fort_overlays 0x12cc2 draws nothing: it appends one sprite-list entry per enemy fort
  via FUN_0007b882 (sprite 0x69b, or 0x699 + [0xfe92e]/4 while the fort flag is set).
  FUN_0007b882 stores the caller's return address into code byte 0x6592c for sprites >
  0x1c2a (gated). [static] [reg]
- FUN_00013614: FUN_00056c33 rebuilds the vehicle list 0x17cbc8 (20-byte records, units with
  +0x79 = 1, count [0xff358]) every pass; level 1 has none. [reg]
- fly_fade 0x82629 = FUN_0009cdf7 step + [0xff30a] + DAC upload (FUN_00082640: [0xf4350] =
  0x82476 retrace wait, port reads only). The fader state 0x1fb7dc..0x1fc3e6 lies inside the
  harness STACK_RANGE (live 0x3f0000..0x401630), so segment diffs do not check it. [static]
- do_replay 0x95d54 when not replaying ([0x1a4709] < 2): FUN_0009600f clears the 0x80 x 8
  byte table 0x1cceac and sets [0x1cd2ac] = its live address, every pass. [reg]
- The sound driver also writes 0x144c40..0x144c4c, 0x144f79 and live 0x402038.. (outside
  SOUND_ISR_RANGES) periodically while a sample plays: in select_move seg_205 in every fifth
  segment (after check_CPU_queue, draw_flags, do_explosions, do_animals, 0x42bbf, ...). [obs]
- Control panel FUN_00036b19 (step 0x170a2), into heap panel buffers [0x129f10] (main) and
  [0x129f14] (lower), graphics directory [0x129f20] (8-byte entries, +4 offset): [static] [reg:
  p200, select_move 205/230]
  - 0x10cc02 -= ticks since the last pass (70 Hz counter 0x10cbfa, kept in 0x10cbfe).
  - Buttons (0x3332f) and counters (0x32b56: gun slots of the live buildings per team,
    FUN_00027985, + 0xfe934/5, capped at 50) are dirty-checked: a cache dword per item, the
    image is copied only when it changes, and a copy flag 0x12e9e6..0x12e9ee is set to 3.
  - Radar 0x3514b, redrawn every pass: buildings into the layers [0x129f2c]/[0x129f40]/
    [0x129f24] (0x35706), a blink every 4th pass (0x3549a, 0x12a020), then compose (0x33c05):
    terrain [0x129f30] through the colour table 0x12a97c, overlaid by the non-zero pixels of
    [0x129f40]; markers 0x1851c8 (colour 0x3f is kept), the hover map [0x129f28] (cleared to
    0xff), the view rectangle (0x35a80, clipped to [0x12ea02] x [0x12ea06]).
  - Copies to the screen (0x2e5df: strips of the main panel by flag, 0x2e746: lower panel)
    only change game memory through the SVGA bank (0x37bb1 -> 0x1e6652, 0x1e649c, 0x1e6494):
    a row ending on a bank start or a carry out of DI selects the next bank.
  - Talking face / speech scope (speech states 3 and 4, 0x2cfc4): face parts composed into
    [0x11f8a8] when the expression word 0x129dc3 changes (0x2d514, 0x2d31f), two timers on
    the 70 Hz counter 0xf3f13, and 0x4a scope rows (0x2c532) with 16-bit LCGs
    (x * 0x5e5 + 0x29) at 0x120a24..0x120a2c. [reg: select_move 205/230]
- Gated in the panel: the selected-unit panel redraw 0x2ea06 (reached in select_move
  seg_200), selection kinds other than 0 and 4, the radar renderers other than 0x33c05, the
  radar hover tooltip 0x35b51, production rings of own type-8 buildings (0x4cb2f), the
  low-res panel copy 0x2dc69, multiplayer parts.
  [Closed since: see "Panels on the screen" and the note at the second copy of this list below.]

## Boot: main to the start-level call (src/game/boot-main.js, jv.js, frontend.js; docs/evidence/boot.md)

- Front end entry 0x5130d (JMP from the new-game loop head): ESP reset to [0xf4034], gamma
  table, save-slot flags of the 10 slots (FUN_0008f8cd -> 0x140eca/0x140ed4), menu sprite groups
  0x115e4d (FUN_00069f2a, only while [0x1d633e] = 0), sound restart at rate 0x5622 with the menu
  sample list and tune 1, two randAlt draws into 0x1dfc81/0x1dfc85, then the menu screen
  FUN_00055edf. [static] [reg]
- Menu loop 0x5159c, one pass per frame: buttons FUN_0005408f, options panel FUN_00050ddb,
  hot spots FUN_00069ae3 over table 0x13825c (11 entries: New Game 35,58..100,69 left 0x54307;
  Scenes Off 261,110..276,120 left 0x51225; ...), inkey, fly_fade, swap [0xf4348](3). A button
  state 2 in 0x136395/96/97/98/9c leaves the loop; [0xff312] (0xff = off) is the demo time-out.
  [static] [reg]
- After a key the loop compares AL with 0x2e (quick start), but AL is EAX of `MOV EAX,3;
  CALL [0xf4348]`: the VGA swap wait FUN_00081712 keeps EAX (PUSHAD/POPAD), so in the menus'
  VGA mode the branch never starts the game; only [0x1a4709] = 0 remains. [static]
- FUN_0005665f draws menu text from AX,BX: font [0x13d789] (0 or 0x54), special characters
  through the compare chains FUN_0005cb88/FUN_0005d2d7 (generated into src/game/boot-tables.js
  by tools/gen_boot_tables.py), advance from the width table 0x10cc84 only while AL (x, signed
  byte) < 0x7f. The last x stays in 0x10cdb6 (game-visible). [static] [reg]
- New Game FUN_00055cec: 60 retrace waits, fade the music, sound restart at 0x2b11, SVGA
  switch FUN_00081dbe (or VGA FUN_00081c84), FUN_00049358(2), the briefing film only with
  Scenes on and level 1, then 0xfe948/0xfe950 = 0x03020100, CALL 0x5637a. [static] [reg]
- The click samples (0x2b/0x2c, 0x39/0x3a, panned 0 and 0xff) are released again by the sound
  shutdown of New Game: the channel table 0x1e47ac is zero at the start-level call. [obs]
- FUN_00022c51 is the Miles end-of-buffer callback of the film sound: it counts loads in
  0x11de8a, loads the next 0x4000 bytes of the ring into buffer [0x1e4870] and toggles it. The
  mixer FUN_000bd1d0 calls [HSAMPLE+0x84c] when a buffer has played (0xbd3dd). [obs: 0x11de8a
  = 9 in the boot capture] FUN_00022f7b (stream position) adds 0x1e4880 to AIL_sample_position
  (FUN_000aef50: +0x18 of the buffer playing). [static] [reg]
- Miles start-up and drivers: AIL_startup (no AIL_DEBUG variable) sets 19 default preferences
  (FUN_000ad4ef), clears the driver list 0x1fe158 and starts the timer service FUN_000ac564
  (tables cleared except the user data 0x14420c, slot 15 = BIOS chain at 0xd68d us, old INT 8
  vectors at 0x14424c). AIL_install_DIG_INI then registers the DIG service 0xadd10 at
  1e6 / pref 0 = 5000 us (slot 0), AIL_install_MDI_INI the XMIDI service 0xb0cc0 at 1e6 / pref 11
  = 8333 us (slot 1), the game its callback 0x6e84c at 70 Hz (slot 2 = handle 8); the PIT runs
  at the shortest period, divisor 5000 * 10000 / 0x20bc = 0x174e. AIL_register_timer returns
  the slot offset (slot * 4). AIL_delay(n) waits n vertical retraces (port 0x3da bit 3). The
  DIG shutdown callback 0xae4c0 stops a running DMA and waits AIL_delay(10). [static] [obs:
  boot call0.out timer table] [reg]
- The JV buffers in the sound region depend only on how many frames were read: with the E_intro
  key read in frame 85 ([0x1e0f98] = 0x55 in the capture) the region 0x40a000..0x84c000 equals
  the capture byte for byte. Two oracle runs with another key timing (frame 23) agree with each
  other, so the region is not run-to-run noise. [obs] [reg]
- DOSBox's mouse: a host position of 68*8 arrives as driver x 0x224 (+4), y exact. [obs]
- 0x854ffc = 0xffffffff at the start-level call: the end sentinel of the Watcom heap segment at
  live 0x84c000 (0x9000 bytes, grown for Miles); zero at the main entry. [obs]
- After the boot the current directory of D: is \z (last FUN_00011cb3 switch), not D:\ as the
  level comparisons' DOS profile assumes; no level code depends on it (the chain matches). [reg]
- Module graph caveat: screen.js imports level.js, and level-ext.js reads screen.js exports at
  evaluation. A module graph entered through screen.js (or screen-vesa.js) fails with a TDZ
  error; entries import level.js first (bootlevel.js does). [static]

## Front end on the screen: VGA model, menus, films (src/game/vga.js, jvdec.js, frontend.js, src/host/frontend.js)

- Video modes of the front end [static]: the films run in mode 13h (INT 10h AX=0013h in
  FUN_0006dc26: chain-4, linear 320x200 at 0xa0000); the menus and pictures in "mode X":
  FUN_00082737 sets mode 13h, then chain-4 off (sequencer 4 AND 0xf7 OR 4), odd/even off
  (graphics 5 AND 0xef, 6 AND 0xfd), byte addressing (CRTC 0x14 AND 0xbf, 0x17 OR 0x40);
  FUN_0008226a sets CRTC offset 0x29 (0x822a5: a row is 82 bytes = 328 pixels) and the pages
  0xa001/0xa402 (linear 0xa0010 / 0xa4020, 0x4010 bytes = 200 rows each). FUN_00081804 (the
  flip) writes CRTC 0xc = (word & 0xff0) >> 4, 0xd = ((word & 0xf) << 4) + ([0xf3d41] & 0x18) >> 3,
  i.e. the start address is the page's plane offset; FUN_00081712 sets attribute 0x13 (pel
  panning) to [0xf3d41] * 2 (0 while the word [0xf3d3f] is 0). The VGA model (src/game/vga.js:
  four 64 KB planes, latches, map mask, write modes 0/1, read map, CRTC start/offset, pel panning)
  is environment: g.env.video.vga; without it the translated code only reproduces its
  game-memory effects (the headless tests, the replays). Unmodelled register combinations throw.
- Writers of video memory and the VGA ports, complete list from an oracle run from main to menu
  pass 40 (tools/oracle/emu_m2.py --vga: a planar model on Unicorn's memory hooks, every writing
  PC logged in OUT.vga.json), all translated [oracle] [static]: the sprite core FUN_0005a9cd
  (planar: four passes from the plane of x & 3, per row a type byte indexing 0xf44cc: 0 copy
  (REP MOVSW), 2 transparent, 4/6 the same through the remap 0xd0008 unless [0x138db6]; row
  stride 0x52; clipping to [0xf40fc..0xf4104) x [0xf4100..0xf4108) in 8-pixel units with the skip
  counts 0xf3fd0 per plane and 0xf3fd4 per row; other row types are gated), FUN_0005ace1 (16 px
  wide, transparent, remapped, no clipping: falls back to [0xf42ec]), the IFF rows of FUN_0007f630
  (PBM: the map mask cycles per pixel; ILBM: 8 bit planes of 40 bytes -> one byte per pixel, plane
  7 the top bit), the page fill FUN_0008185e (colour 3), the latch page copy FUN_00081649, the
  pointer save-under FUN_00081056 (16 rows of 5 bytes at 0xa8030, write mode 1),
  FUN_0008153d / FUN_000815b4 (graphics controller 5, 1, 3, 8 and the map mask saved to
  0xfe96f..0xfe975, the latches stored at and reloaded from 0xa0000), FUN_00081513 (write mode 0,
  set/reset off, bit mask 0xff), the attribute and CRTC writes above, the DAC uploads, the video
  speed probe CALLF 0xbec25 (REP MOVSD of 200 dwords of page 2 onto themselves), and the film
  code below. Outside that run, translated from the code [static]: the loading picture's corner
  save FUN_0008081c / FUN_0008099e (13 rows of 20 bytes to 0xa8080 / 0xa9080) and its restore in
  the 70 Hz callback (FUN_00080a62 / FUN_000808e0 by bit 4 of 0x115667).
- Evidence [obs] [reg: tests/unit/frontend.test.js]: the port's first menu (pass 40, no menu
  input, pointer at the mouse set-up's 0x98,0x5c) equals the DOSBox screenshot
  local/captures/menu.png in all 64000 pixels through DOSBox's DAC expansion round(v * 255 / 63);
  negative controls: the fading menu (pass 2), one mouse move (only the pointer's area changes),
  a hovered button. The oracle's own VGA model gives the same picture [oracle]. With the model the
  register bytes 0xfe96f..0xfe975 at the start-level call are 40 00 00 ff 08 .. 40 as in boot
  call0.out (without it the port writes 0; boot-exclusions class `isr`); nothing else in game
  memory changes with the model [reg].
- The High Score screen and the Replay Level list dialog (each 40 loop passes after the click)
  and E_logo / E_intro frames equal the oracle's VGA pictures and DAC: 0 differing pixels and DAC
  bytes [oracle: tools/dev/hiscore_frame.mjs, tools/dev/jv_frames.mjs].
- JV pictures (src/game/jvdec.js) [static] [oracle] [reg: tests/unit/jv.test.js]: FUN_00021b65
  writes the dword 0x12345678 to 0xa0000 and compares (-> [0x11de50] = 1: dword moves), then two
  zero words; the picture is cleared to colour 0 (FUN_00021b93, width * height of the header).
  Frame types (index entry +0xe): 0 = the raw picture (FUN_00021bba, [0x11de38] * [0x11de3c]
  bytes, read-only static data 0x140 x 0xc8) followed by block data, 1 = block data
  (FUN_00021bd8: only for 320x200; 25 x 40 blocks of 8x8), 2 = one colour (FUN_00021b93).
  Block codec (bit stream MSB first, DL = bit mask; a byte is read at the current bit offset by
  FUN_00021139, ESI + 1): 2-bit code 0 keep, 1 fill (one byte), 2 two colours (a word: BL, BH)
  with a 64-bit mask (two dwords; rows 0..3 from the second, 4..7 from the first, top bit = left
  pixel), 3 four 4x4 quadrants (TL, TR, BL, BR), each again 0 keep / 1 fill / 2 two colours with
  a 16-bit mask (rows from bits 15..12) / 3 four 2x2 (0 keep / 1 fill / 2 two colours with a 4-bit
  mask: 8 TL 4 TR 2 BL 1 BR / 3 four raw pixels). FUN_0002166d (the word-move variant for
  [0x11de50] = 0) writes the same pixels. FUN_000210f8 uploads the DAC after a retrace and sets the
  overscan colour (attribute 0x11) to 0. Oracle comparison: E_logo after 9/39/79/139 frames,
  E_intro after 20/100/200/400 frames: 0 differing pixels and DAC bytes.
- Film sound: the stream sample (rate from header +0x5c, double-buffered through FUN_00022c51)
  is mixed by the ported Miles mixer into the DMA halves the browser's sound output plays; the
  film clock (FUN_0001fe81) is the stream position, so the pictures follow the sound. [static]
  [reg: boot capture JV buffers; tests/unit/jv.test.js: while 60 frames of E_logo play the sound
  output gets DMA halves with non-silent PCM, none during the publisher picture]
- Frame stepping (src/game/flow.js) [host]: the publisher picture's wait, the fades of the front
  end, the films (one yield per film frame), the menu passes, New Game's 60 retrace waits, the
  High Score loop, the list dialog and the Quit tick wait are generators that yield before each
  frame wait; drive() runs them without stopping (the headless boot, all comparisons: unchanged
  results). The level load (loading screen) and the teardown (src/game/subsys/leave.js) still run
  in one go: the browser shows their last picture only [approx, host].
- Host input in the front end (src/host/frontend.js) [host]: each frame wait of the translated
  code is one 70 Hz tick of host time (the original's retrace and timer are asynchronous)
  [approx]; queued INT 33h events go to the game's callback only after it was installed (INT 33h
  function 0Ch), at driver position canvas pixel * 4, clamped to the range of functions 7/8 (so
  menu pixel = driver / 8 = canvas / 2; DOSBox's +4 in x is not added); keys wait for the INT 9
  handler. A Start click (user gesture for the audio) precedes the boot [host]. The front-end
  films (E_LOGO, E_INTRO, E_INTRO2.JV, about 36 MB) are preloaded whole.
- Main menu buttons (hot spot table 0x13825c: hover, left; right = RET) [static] [reg:
  tests/unit/menu.test.js]: New Game 0x54223/0x54307; Load Game 0x54247/0x5436e (nothing while
  [0x1d6304] = 0xff, i.e. no used save slot: the reference install has ten empty SAVEn.Z);
  Replay Level 0x54275/0x543d8; Multi-Player 0x54299/0x54438; High Score 0x542b4/0x5449f;
  SVGA On/Off 0x510f7/0x510ff/0x51164 (only with an SVGA card [0x115e6a]: [0x115e6b]/[0x115e6c]);
  Scenes On/Off 0x511c9/0x511d1/0x51225 ([0x1402ac]); the gamma bar 0x51279/0x51281 (level =
  ((x - [0x1d5ba7] - 0x23) / 12) & 3 into [0x115eaa], gamma table FUN_00024856, the corrected
  palette into the DAC and the fade state FUN_0008269d); Quit to Dos 0x542ea/0x5450c. Each click
  plays its two panned samples. OPTIONS.CFG is written (write overlay) at the new-game loop head
  and when quitting.
- Quit to Dos: the click sets [0x13639b] = 2; the loop (0x51608) counts it up once per pass
  without hot spots; at 0x14 FUN_0005450c sets [0xff352] from the SVGA choice, waits 20 ticks
  (FUN_000203e7) and jumps to 0x69542: [0x1e02b3] = 0, the current directory copied around
  OPTIONS.CFG (FUN_00011885 / FUN_0001eae4 / FUN_000118ae), then FUN_0006e3e6 (the shutdown:
  vectors, DPMI, video mode, sound) and the return to the C run-time's exit. The port ends the
  front end there ('quit'; the host shows the end) [approx: FUN_0006e3e6 and the exit are not
  translated]. Alt+X (FUN_00054598) is the same without the sound. [static] [reg]
- High Score (0x5175e) [static] [oracle]: fade out, the picture 0x10cd8d, the Exit button
  FUN_00052a3b, the table FUN_0008a33e (20 entries in two columns: place, name [0x141184 +
  [0x14017f + i*4] * 4], score, mm ss, through FUN_0005682e), fade in, hot spots 0x13885c (Exit
  0x54832/0x5484c), until Esc / Q or the Exit button's count [0x1363c6] reaches 8 (FUN_00050c94
  counts pressed buttons up), then JMP 0x5130d (the front end from its start).
- Load Game / Replay Level: FUN_000911f6(0x70, 0x10) moves the dialog's rectangles, then the list
  dialog FUN_00093062 [static] [reg]: [0x1156a0] = 0 the ten save slots (FUN_0008f8cd flags
  0x140eca, levels 0x140ed4, names [0x141134 + i*4]; the first used slot FUN_00092ff0, none: the
  dialog returns cancelled), 1 the levels (names from the LEVELS.DAT records 0xd2394 + level *
  0xf0; levels not reached ([0x115737 + level] != 0) are marked and skipped). Per frame: the
  chosen name to 0x140cc8 (FUN_0008f827), the menu buttons, the frame and OK/Cancel
  (FUN_000935b5: a pressed button counts up to 10), the list of four rows (FUN_0009321e: scroll
  thumb and arrows, highlighted row, "n." / "Lnn" via the character routine FUN_0005b9e0 and the
  row font [0xf3e99], the name), Esc cancels, Enter = OK, cursor up/down (FUN_0008f50e /
  FUN_0008f5f4), hot spots 0x1407d4 (arrows, scroll bar, rows, OK, Cancel), swap with AL = 0.
  Quirk kept: cursor up without a used slot above writes the old list position into both the
  position and the choice (0x8f56c). Cancelled: the corners FUN_0005195c, a swap (AL = 1),
  FUN_00091400 takes the offsets off, the menu's hot spots, back into the menu loop. Chosen:
  Replay sets [0x10cdd5] = level and the front end starts it (New Game path); Load sets
  [0x13898e] = 1, [0x13898f] = slot, [0x1a4709] = 2, and the level load stops at the loading
  screen's 0x88ee1 (FUN_000892cf with [0x13898e] = 1: gated). The replay scroll bar's table index
  uses EAX - 0x75 with EAX's high word taken as 0 [static: not traced].
- Gated in the front end (strict, each at its own address): Multi-Player 0x519b1 (the link
  set-up screen), loading a saved game 0x88ee1, the in-game VGA mode after SVGA Off (the level is
  set up; its first pass stops at 0x14bf3, the VGA terrain step 0x7e544), the demo time-out
  0x55e20, the intro film of [0xf3e63] 0x55f45, the multiplayer menu.
  [Closed since: loading a saved game (0x88ee1) and the in-game VGA mode are translated ("Front end on the screen"); the demo time-out 0x55e20, the intro film of [0xf3e63] 0x55f45 and the multiplayer menu are still gated.]
## First passes of level 1: route-graph router, face switch, fort-factory item choice

- multi_frame_router 0x943b0 builds the **next-hop table of the route graph** [0xf40a8]
  over several passes. 0x60 nodes of 0x88 bytes: +0..+6 a rectangle (x0, y0, x1, y1 words;
  +0 = 0: unused), +8 the centre cell (y*128 + x), +0xa neighbour indices (0xff-terminated),
  +0x19 neighbour distances, +0x28 the next hop to each node (0xff = none). [static]
  - [0x1f21bc] = 1 (level start 0x13e75, bridge/building changes 0x2a881, 0x2ae01, 0x2b0d5,
    play_shwing, 0x1dd41): copy the graph into the work buffer [0x1f2408] (0x3310 bytes),
    clear the hops (0x94878), relink (0x946b7: touching rectangles by FUN_00094797, distance
    = byte [[0xf4028] + min((dx/2)^2 + (dy/2)^2, 0x3ff)] of the centre cells), state 2.
  - State 2: one row per pass ([0x1f2400] row, [0x1f2404] its node): FUN_000944dd per target.
    The first call of a row runs, per neighbour of the row node, the depth-first relaxation
    FUN_0009463d, which uses the CPU stack as its work list (12 bytes per entry, entry ESP
    saved in 0x1f23fc = [0xf4034] - 0x1c); distances 0x1f21fc, first hops 0x1f237c; then
    [0x1f21ba] = 1 and the other targets read the first-hop table. Quirks: target distance
    initialised to 0xffffff (so the -1 test after a search never fires); equal or unused nodes
    return the stale low byte of [0x1f23f4]. After row 0x5f the buffer is copied back,
    [0x1f21bc] = 0, [0x1f21bd] = 1 (pass 97 in level 1). [static]
  - The router globals 0x1f21b8..0x1f2410 lie inside the harness STACK_RANGE.
  [reg: tests/unit/router.test.js: 14 loop-head pass pairs of l1s_runA/B/C (start, rows 0..4,
  row 0x3b, idle) incl. globals; full recompute from loop head 0 with wiped links equals the
  graph of loop head 200; p000 (start) and p001 (row 0) segments 0x15ad2 byte-exact incl. the
  globals]
- Face frame drawer states 1 / 2 (0x2d2d3 / 0x2d230): the scope switching on / off. t =
  [0xf3f13] - [0x129dac] (16-bit) into 0x129d98; three runs of flat rows from the table
  0x1210a6 (SVGA 0x1210d6, 16 entries summing to 0x26 / 0x4c rows): blank, colour 0x50 +
  min(t, 15) (off: 0x5f - min(t, 15)), blank; entry t & 15 (off: 15 - t, 0 when negative).
  EBX of FUN_0002c532 is the run's remaining count (only an unused phase). FUN_0002cebe then
  sets state 3 at t >= 0x10 (on) or state 0 at t >= 0x11 (off) and restarts 0x129dac.
  Level 1 runs state 1 in pass 0 (t = 0x107 from the level-start value), state 3 in pass 1,
  where monitor_speech sets state 2 before the panel; state 2 from pass 1 on. [static]
  [reg: tests/unit/face.test.js: passes 2..4 of runs A/B exact (scope rows, speech block,
  LCGs, no other writes); pass 0 exact with the counter taken from loop head 1's 0x129dac
  (circular for the clock, the rows still check t); p000: the drawer alone on the state before
  0x170a2 with the real counter gives the segment's face regions (state 1 -> 3); p001 segment
  0x170a2 byte-exact]
  The 2 -> 0 completion (t >= 0x11, around passes 6..8) is not covered by any capture.
  The tickpairs regions "static 0x5a2000.." (live 0x79ff00..0x7a1900, the tool subtracts
  0x1fe000 from a heap address) were these scope rows in the main panel buffer [0x129f10]
  (+0xfc2, 0x4c rows of 0x60): after the port, tickpairs l1s_runA 1-2/2-3/3-4/4-5 went from
  2870/6291/5546/3881 to 22/2/289/0 differing bytes (the rest: computer player turn and group
  timer gates of other agents). [obs]
- draw_buildings, a factory without an item (0x4145a fort / 0x411a9 factory): single-player
  team 1 asks the computer player (fort FUN_0009c451, factory FUN_0009c3f7 after clearing
  [0x1fb7d8]); other teams take the item [0xf3d79] the first time (FUN_00026ace is CLC; RET,
  so it always accepts; [0x1ebe00] = 4), or with +6 bit 0 already set keep 0xff. Then
  FUN_00041710 (+0x26 = value * 0xdd (32-bit) / [0xf3d81], +0x22 = |+0x26 - +0x2a| or 1,
  +0xa = 0; item 0xff uses 0x11111111), +6 |= 1, [0x1ebe00] = 5, and production continues in
  the same pass (0x414c8 -> 0x4151e). [static] [reg: tests/unit/factory.test.js: loop heads
  of runs A/B/C; p000 segment 0x14f24 byte-exact incl. the RNG ring and 0x1fb390]
  p000 has one extra executed call site, 0x14808 (133 segments), not in p001. [obs]
  - Computer player first choice (+6 bit 1 clear, then set): FUN_00096c38 + FUN_000964ac
    (team strength sums 0xd6a60 / 0xd6a64; 0x143858 = 100 * ((t1 - t0) / 2) / t1 when
    t1 > t0), candidates FUN_0009c896 into 0x1fb390 (items 0..31 whose tier byte +0x4b
    (fort) / +0x4a (factory) * 1000 runs up to the building's +0xc, first unit's weapon class
    in the list 0x1437de / 0x1437d1; FUN_0009c940 swaps the last two by value after each
    append), fort only: full bubble sort by value (FUN_0009c991, values at 0x1a4208); pick
    index n * t1 / (t0 + t1), + itself / 4, clamped to n - 1. [static]
  - FUN_00097028 item value: per unit kind of the item, the weighted attribute average of
    the kind (weights 0x143380[class]) plus the weapon's weighted average (weights
    0x1433cc[class]) times weight +0xa, DIV before MUL (unlike FUN_0009693c), low 32 bits;
    globals 0x1dc5b8 / 0x1dc5bc / 0x1dc5c0 / 0x14368c. [static]
  - Level 1 pass 0: team 1 fort chooses item 0x0b (candidates 02 0b, t0 = t1 = 0x12ee), team
    0 item 2 ([0xf3d79]); +0x26 = 0x6be9 / 0x5bae. [obs: l1s_runA/B/C loop head 1; reg]
  - Gated: the computer player's later choice (+6 bit 1 set, +0xc > 1000: FUN_00097f41,
    FUN_00027779, FUN_00027748, list 0x1437ea / FUN_0009c791), production completion
    (0x41710 + 0x41aa6 unit creation, unchanged gate). [static]
  [Closed since: "Economy".]
## Computer player turn (FUN_00099740; src/game/subsys/cpuplayer.js, cpuplan.js, cpuorders.js)

Evidence tag **[oracle]**: the Unicorn development oracle (tools/oracle, run on a pass-capture
state at the 0x15692 CALL) agrees with the port byte for byte; not a DOSBox capture.

- Frequency: the turn runs when `animation` left 0xfe91b = 0, i.e. every second pass (single
  player, [0xf3f39] = 1, [0xfe91e] = 0). It runs in p001 and select_move seg_200/seg_205, not in
  p200, p400, seg_230. [obs] [reg]
- Countdown [0x14382c]: reloaded by FUN_0009bc5c to (0x7f - [0x1f94b0]) * 2 = 0x90 in level 1
  (0x1f94b0 = 0x37), decremented once per turn; the planning block 0x99885.. runs when the DEC
  goes negative, i.e. every 0x91 turns = 290 passes. First firing at loop-head pass 289 (loop
  head with [0x14382c] = 0 and 0xfe91b = 0xff). Consistent with l1s_runC: tick201 -> tick400
  [0x14382c] 0x2c -> 0x59, [0x143b86] 1 -> 0 (toggled once per planning), [0x1f94ac] 0x90 -> 0.
  No existing capture contains a planning pass (select_move ends at 260). [obs]
- Every turn: FUN_0009bb0f (per active CPU record 0x17e734: +0 = the territory of its team-1
  leader, -1 without one, unchanged outside every territory; +0x10 bit 3 = leader not boarded),
  FUN_000975e2 (flag territories, FUN_00097625 / FUN_00098019), FUN_00099d72 (+0x13 countdown;
  a leader within 0x80 px of a foreign territory's flag cell walks there, FUN_0007a04e), and
  with [0x1437ce] FUN_00099f59 (radar range marks +0x1d bit 0), 96c38, 96d00.
  [reg: p001 (bb0f writes records 120..122), seg_200/205 (rewrites; overwrite controls)]
- Planning block: FUN_00096509 (difficulty-weighted strength of the 0x80-flagged territories),
  964ac (team totals 0xd6a60/4, lead percent 0x143858), 99bd5 (attack budget), 972b4 (list of
  target territories by value / distance weight table [0xf4028], attack launch when the
  nearest idle records reach 2*strength+value, reinforcement of threatened CPU territories,
  regroup, give-up, building attack with command 5, flag-object fetching with an RNG coin
  flip for territories outside radar), then 9aae9..9b671 (engineer jobs, intruder defence,
  retreats, vehicle repair, releases). 9a372 returning CF skips the rest. [oracle: seg_200,
  seg_205, seg_230 (0xfe91b forced 0), p001 with [0x14382c] forced 0, and ~45 perturbed record
  and territory states; final 0x67193 marker equal]
- CPU record states (+0x11): 0xff idle, 0 attack, 1/3 moving to the target, 2 gather, 4
  reinforce, 5 fetch a flag object, 6 attack a building, 7/9 engineer jobs, 8 sent home,
  0xa defend, 0xb repair. [static]
- Quirks [static unless noted]:
  - Soldiers have unit +8 = -1, so FUN_0007a04e (0x7a0a3) and FUN_0007a326 (0x7a341) write
    linear 0x16 (+8 + 0x17 wrapping). The port wraps these addresses. [oracle]
  - FUN_00099f59 steps the 0x50-byte building table by 0x1e and only handles entries whose
    offset is a multiple of 0x50 (DIV DL remainder).
  - FUN_00098682 calls FUN_00078d2a with a stale EBP (gated, 0x9870d).
  - FUN_00098583 loops ECX = count times starting from DEC to 0: count 0 would run 2^32 times
    (never reached: callers check the count).
  - FUN_0009a372 tests [EBP+0x5c] with the EBP FUN_0009aa4e leaves (end of the CPU record
    table, 0x17fc30 = 0xff in level 1). [oracle]
  - 9b0ba, 9b3a5, 9a164, 9a101, 9748e and 982a9 ignore the CF of FUN_0009c1c5 and use
    TERR_END (0x17e608) as a territory.
  - FUN_0009af0a's four cell-0x2b probes 0x9af79..0x9afd4 are dead (PUSHAD/POPAD, both
    outcomes reach 0x9afd9). 0x9ad71 writes [EAX+0x11] = 8 even when FUN_0009a641 failed
    (EAX = -1: linear 0x10, then a DIV overflow).
  - FUN_0009b1df passes AX = 1 into FUN_0009b988 (0xf3e13 = 1); other callers pass 0.
  - FUN_00046a75: 0x46b88 calls FUN_00075882 and falls through; with [0x134e88] or
    [0x1436c4] set the group's queued order is dropped and the command executes at once
    (0x46bd3); otherwise team-1 commands are queued (FUN_000965f4).
- 0x98bd5 (the flag pickup's unit without a CPU record, FUN_0009a641 = -1): the original's writes through
  EAX = -1 are modelled literally in low memory (0xf, 0x10, 0x3 dword) [static].
- Planning gates ported later [oracle: tests/unit/endgame.test.js cpu1, nt1, rf1]:
  - 0x97aeb: FUN_00097ac6's FUN_00078d2a takes its EBP argument (the unit), CF when the group sum is 0.
  - 0x9870d: FUN_00098682's FUN_00078d2a runs with the EBP both callers (0x976ed, 0x983bd's caller chain) leave:
    the spare unit record 0x16dad4 [oracle: level 1, planning at pass 1; one state].
  - 0x9b2ec / 0x9a153: FUN_0009b988 towards territory -1 (a CPU group without an own territory) reads
    [-1 + 0x12 / 0x13 / 0x18] = low memory 0x11 / 0x12 / 0x17 (DOSBox IVT bytes, extended table in
    src/game/dos.js DOSBOX_IVT_LOW, identical in the three full RAM dumps).
  - 0x9b6b7: FUN_0009b6c2 (reinforce a territory) with 9b88c / 9b8ec (spare strength of the CPU groups of a
    neighbour), 9b798 (order), 9b721 (loops over EDI and never advances EBP: only CPU record 0 is
    looked at, 0xf0 times), 9b7d9 (passes the group pointer as the team in DL to FUN_0009b48f). The list
    0x1fb3b0 holds the enemies the CPU leaders saw (FUN_0009c181, reset at every do_robots), so the
    oracle test pokes it at the call ('@9b671#1:poke:', port g.markHook); 9b721 and 9b7d9 run equal, 9b798 /
    9b988 [static] only.
  - 0x9b1bf (a leader in a vehicle, JMP 0x646f2) stays gated: it is the coroutine switch of the pathfinder [Closed since: a typed crash outcome, "Crashes of the original".]
    (movement's).
- Gated: 0x98b8c (flag pickup splits the group, FUN_00075bdb), 0x9b1bf (leader in a vehicle: JMP 0x646f2 coroutine switch).
  Translated but not oracle-executed (static only): parts of 9bb7a (0x9bc06), state-2
  gathering and regroupAttack (0x97c1d, 0x97cd9), defence reinforcement 0x976eb, 972f1/973a7
  (front defence), 98d5d building attack, 978db/98483, 97720 timeout.
- FUN_00099efd (records over the attack budget in FUN_00099bd5 are recalled to [0x143850])
  is translated (was gated at 0x99d40). [oracle: states K2, G]
- Exploratory oracle runs on real dumps (planning forced): select_move tick260 and l1s_runC
  tick401 (about 110 passes after the real planning at pass 289; [0x143b86] = 0 phase), the
  latter also with the countdown not forced: 0 differing bytes, no gate reached. [oracle]
- Capture wanted: idle level 1 (scenes off, New Game, no input), the pass whose loop head has
  [0x14382c] = 0 and [0xfe91b] = 0xff ([0xf3f78] = 0x121) segmented, plus loop-head dumps of
  that pass and the next; optionally the second planning ([0xf3f78] = 0x243, other phase of
  [0x143b86], read by FUN_00096d00).
- Gated in the panel: selection kinds other than 0 and 4, the radar renderers other than 0x33c05, the
  radar hover tooltip 0x35b51, production rings of own type-8 buildings (0x4cb2f), the
  low-res panel copy 0x2dc69, multiplayer parts.
  [Closed since: the tooltip, the production rings, the selection panels of every kind and the VGA (low-res) panel copy FUN_0002dc69 are translated; the radar renderers other than 0x33c05 and multiplayer parts stay gated: docs/STATUS.md "Remaining gaps".]
## Miles sample API, speech start, pointer with a selection (src/game/ail.js, subsys/speech.js, hud.js)

- The AIL API is linked into ZED.EXE: one wrapper per AIL_* name (0x9f74f..0xa4000; +1/-1 on
  the nesting counter 0x1fc5e4, a trace line only with 0x1fc5d4 set) calling the library at
  0xad9f0..0xaf1ee. The sample functions only touch memory: allocate 0xaed10 (first HSAMPLE
  with status +4 = 1 among [dig+0x60] records of 0x894 bytes from [dig+0x5c], then
  AIL_init_sample through its wrapper; none free: "Out of sample handles\n" (0x148c30, 23
  bytes) to the AIL error text 0x1fe198 and 0), release 0xaed80 (+4 = 1), init 0xaed90 (status
  2, volume [0x1fe2c8] = 0x64, rate 0x2b11, pan 0 or 0x40 by the driver format [dig+0x18],
  loop count 1, +0x2c = -2), status 0xaee60, address 0xaee70, type 0xaeea0, rate 0xaeee0,
  volume 0xaef00, pan 0xaef30, loop count 0xaefb0, start 0xaefc0 (status 4; with [dig+0x54] = 0
  the .DIG driver is called with function 0x401 through INT 66h, FUN_000ac9fb), end 0xaf0c0,
  master volume 0xaf1b0 (writes [dig+0x68], rebuilds every non-free sample). [static] [reg]
- FUN_000ad9f0 builds the scale tables of a sample: t = vol * [dig+0x68] / 127 (0..0x7f; +1
  when not 0 for 8-bit data), +0x48 / +0x448 = 256 dwords ((c >> 7) * pan[0x7f - p] >> 7 and
  ... * pan[p] >> 7) from c = -t * 0x8000 in steps of t << 8 (with flag bit 0 the first 128
  entries start at 0); one table on the mono path; 16-bit types store one dword each. The
  pan table 0x144c84 is 0, 2, .., 124, 128, 128, ... [static] [obs: seg_205 tables] [reg]
- HDIGDRIVER ([0x1e4888] = 0x19f1b8) lies in the Watcom DPMI block 0x19f000 that no capture
  covers, so its fields are environment facts (installDigDriver): sample pool 0x84c038 x 16
  (the 16 records carry the driver pointer at +0, the next one does not) [obs: seg_205 entry];
  format 2 (both pan tables written for a mono sample; 3 would behave the same here) [obs];
  master volume 0x28 = [0x13446f] & 0x7f, which the game itself sets at level start
  (FUN_0004589b), and the only value that reproduces the tables (old sample: volume 0x0a ->
  step 8 = 2 * (10 * M / 127 + 1) * 128 >> 7; new: volume 0x7f -> step 0x52) [obs]; DMA
  state +0x54: not observable in captured memory, 1 assumed [?].
- Speech start FUN_0002ce3d -> FUN_0002375e (EAX = 0, EDX = [0x129dbf]): unless cached
  ([0x1e1028] != 0, [0x11de70] = EAX, [0x11de74] = EDX; the only relocated references to
  these two are the reads in FUN_0002375e [static: tools/xref.py], both -1 in seg_205, so the
  cache never hits unless something unrelocated writes them [?]) slot 0 is released and defined from "rob%2.2i.raw"
  (0x14693c; [0x10d44b] - 2 = 0..3 selects fob/gob/sob/iob, jump table 0x237c3) with priority
  0xff, mono, rate 0x2b11, volume 0x7f; then sample 0 is played. The return value is 0 even
  when FUN_00022780 fails (its channel is discarded), or the FUN_00022282 error; AL goes to
  0x129e12 and clears the playing flags 0x11d73b/0x11d631/0x11d630/0x11d737 whose channel
  byte equals it. [static] [reg]
- select_move seg_205: speech 19 ("rob19") is already loaded as slot 146 by the level's
  sample list, so FUN_00022282 shares its data (slot 0 +0x10 = 1); no file is read in this
  capture (the file branch is the level-init loader, verified there). Channel 0's HSAMPLE
  0x84c038 (status 2, done) is ended, released and allocated again. [obs] [reg: control.test
  check_hotspots byte-exact, negative controls master volume / format / channel busy]
- show_current_order 0x4d149 with a selection and [0x135281]: point list from 0x1a43fc
  downwards (dword pairs, -1 -1 first), the chain +0x14 (or +0xc with +0x31 bit 5, then
  [0x115670] = 1); empty in seg_205 (+0x14 = 0). Drawing the path (0x804c2, 0x80516,
  0x4d424) is gated at 0x4d1f7. [reg]
- draw_cursor_type with a selection, pointer over open ground (0x1952b -> 0x19a2b -> 0x19b09
  -> 0x19bcd -> 0x19d9f -> 0x19dda): group sum FUN_00078d2a = 0, no marker (0x1bf29 with the
  dword scroll sums), no enemy unit, no object, corners not blocked (FUN_00068fff leaves ECX =
  7: the dx of its last probe), not in the own fort area, no type-0 building (0x28cce, CL =
  7 never equals a team): move pointer 3 with the path preview FUN_0005eefa: route planner on
  the preview records 0x139394 (0x1e records of -1; [0x10cbe3] = 1 lets FUN_0004bd84 continue
  past the order pool up to 0x139484; [0x1d5bb5] = 1 around the call), point list 0xf41ec
  (unit, route, -1 -1), [0xf41d0] = CL + 4 with CL as FUN_000676b2 leaves it (((+0x62 & 3) <<
  4) + 0x14). [obs: Unicorn oracle path trace on seg_205] [reg: seg_205 0x1512a]
- Whole pass select_move 205: with the computer player turn skipped (non-strict) everything is
  reproduced except 0x14382c (written by that turn, FUN_00099740) and five Miles mixer bytes
  0x144f78..0x144f7f, provided the tick of the check_hotspots segment is delivered before that
  step: the ISR fired before the speech start copied 0xf3f13 into 0x129dac (the same fact as
  the segment case's end timers). Delivering it before the next step instead changes 0x129dac
  and, through the face timers, the face buffer. [reg: fullpass.test.js]
- Idle level-1 pass 0 (p000): random_atmosphere (step 0x16942, armed by the loop head because
  [0xf3f78] = [0x11d76a] = 0) starts an ambient sample on channel 0 / HSAMPLE 0x84c038 with
  the same library path; byte-exact with REFERENCE_DIG. Its sample volume does not separate
  master volumes 0x27 and 0x28 (seg_205 does). No sample starts in p001. [reg: control.test]
- Control panel, now translated (src/game/subsys/panel.js) [reg: select_move seg_200 0x170a2
  byte-exact, negative controls; whole pass 200 below]:
  - 0x2ea06 selected-unit panel: layout record [0xf3d6c] * 4 + 0x12ed70 (SVGA) / 0x12ee60,
    strip FUN_0002e8c2 (source image 0x73 / 0x72 up to width +2, middle image +1 for width +3,
    rest up to 0x4e / 0x27, second image +0 at [0x129e7e]; widths from the word tables
    0x12ef2c / 0x12efe6 in dwords and 0x12eeb0 / 0x12efa8 in bytes), background image 6 (20 x
    24 / 10 x 12 bytes), then the number [0xf3d67] in colour 0x57. Quirk: when [0x10cbf7] !=
    [0xf3d67] the stored kind 0x10cbf6 is 4 (AL still holds the selection kind), not
    [0xf3d6c] | 0x80. [static]
  - Digit glyphs FUN_00030155 = FUN_000314e2 (identical bytes): image digit + 0x34, 16 rows x
    12 pixels (VGA 8 x 6), colour 0 -> BL except the last pixel of a row (transparent),
    destination stride 0x60 / 0x30 only when ECX is exactly that, else 0x220 / 0x110. The
    listing collapses them; decoded from the raw bytes with capstone. FUN_000300ee: tens, then
    units 10 / 5 px right with the glyph source shifted by one byte unless the digit is 4;
    FUN_00030124: units only. Used by the clock (0x32b56) and the gun counters. [static]
  - Speech states 1/2 (0x2d2d3 / 0x2d230): phrase end, t = 16-bit ticks since 0x129dac into
    0x129d98, three bands of flat scope rows (colour 0, 0x50 + min(t, 15) resp. 0x5f -
    min(t, 15), colour 0) with row counts from 0x1210d6 / 0x1210a6 (3 bytes per step t & 0xf,
    resp. 15 - t); state 3 after t >= 0x10, state 0 after t >= 0x11. [static] [reg]
- Whole pass select_move 200 with the computer player turn skipped (non-strict, early
  check_hotspots tick): only 0x14382c differs. [reg: fullpass.test.js]
- p000 / p001 (non-strict) still reach: factory next item 0x4151e, the multi-frame router
  0x943bf / 0x94419, portrait clear 0x300e1, selection panel clear 0x2e9c5, the gun counter
  bar 0x32c82 / 0x32d37 and (p001) the computer player turn. [obs] (Superseded: the panel
  clears and the bar are ported, see "Panel clears and gun bar" below; p000 and p001 are
  exact whole passes.)

## Panel clears and gun bar (src/game/subsys/panel.js)

- The listing collapses the unrolled MOVSD / REP MOVSB runs; decoded from the raw bytes of
  ZED.flat with capstone (file offset = static - 0x10000). [static]
- FUN_0002ec99 (portrait clear, 0x300e1): image 0x2d of [0x129f20] copied as one block to
  [0x129f10] + [0x129e86]: 336 dwords SVGA (0x2ecc9..0x2ee19, JMP 0x2ee6f) / 84 (0x2ee1b).
  Same as the portrait images of FUN_0002fe7c. No PUSHAD. [static] [reg: p000]
- 0x2e9c5 (selection panel clear, kind 0 after a non-zero kind with 0x12e9e8 set):
  FUN_0002f047 (PUSHAD/POPAD) image 0x73 to [0x129f10] + [0x129e82], 1872 dwords SVGA
  (0x2f076..0x2f7c6) / 468 (0x2f7cb..0x2f99f), one contiguous block; then FUN_0002ee70 image
  0x2e to [0x129f10] + [0x129e7e], 336 / 84 dwords. [static] [reg: p000]
- FUN_0003286f (gun counter bar, called at 0x32cd0 / 0x32d85 after the digits): EAX image of
  the filled part (0x45 team 0, 0x46 team 1), EBX image of the rest (0x47), ECX filled length
  = byte table [count + 0x12ea12] SVGA / [+ 0x12ea45] low-res (multiplayer 0x12eba4 /
  0x12ea78), EBP width 0x50 / 0x28, EDI = [0x129e8a] / [0x129e8e] + [0x129f14] (lower panel).
  Filled part: columns 0..ECX-1 of image EAX; rest: columns ECX..EBP-1 of image EBX (source
  and destination both offset by ECX); each part skipped when its length is 0. One REP
  MOVSB per row, destination stride 0x220 / 0x110. Source rows (units of EBP), SVGA 16 rows:
  filled 0, 1, 2 x 12, 4, 4; rest 0, 1, 2 x 12, 3, 5 (0x3296b + 0x329c4 add EBP twice to
  ESI; 0x32add + 0x32b36 add it once to EDX, once to ESI; then EDX += 2 EBP). Low-res 8 rows:
  0, 1 x 6, 2 for both parts. The odd SVGA rows are confirmed on p000: a perturbed byte of
  image 0x45 row 4 / image 0x47 row 5 shows in two destination rows, image 0x45 row 3 / image
  0x47 row 4 in none. [static] [reg: segments.test.js p000 controls]
- p000 panel segment (0x170a2): the first update after the level load takes all four paths
  (portrait cache 0x12e9b2 -1 -> -2, 0x12e9e8 = 1 with 0x10cbf6 = 0xff, gun caches -1 -> 4):
  0 differing bytes; a no-op differs in 27129. The whole pass p000 (strict runPass) is now
  byte-exact. [reg: segments.test.js, fullpass.test.js]
  bar 0x32c82 / 0x32d37 and (p001) the computer player turn. [obs]

## Blocked steps, boarding end, flags and crates (src/game/subsys/walk.js, flags.js, units.js)

Evidence kinds here: [static] listing; [oracle] tools/oracle/emu_call.py running the original
routine from a loop-head dump (an idle_long dump or a port dump, optionally patched) compared
byte for byte with the port's function on the same input (stack excluded); not a test.
[reg] tests/unit/flags.test.js on idle_long loop-head pairs.

- Headless non-strict level 1 from its start (tools/dev/headless.mjs) before this work:
  0x7993a first at pass 109 (unit 7, a member, blocked on its walk back, ~200 hits), 0x60601
  at 422 (crate object 7, type word 0x15f), 0x79516 at 478 (unit 11, +0x5b = 3 at vehicle
  object 11 / unit 12, +0x5b = 5 at object 0 type 0x1e0), 0x77eb7 at 605 (class 0x6a = map
  cell 0x23, the flag; ~4900 hits). After: none of these; new first gates are 0x795d0 (470,
  vehicle entry) and, from the captures it now performs, the CPU side 0x98b8c (579). [obs]
- Blocked step 0x7993a (FUN_000634d5 returned CF clear; CL = blocked axes, SI = pixels
  stepped): EBP = 0x16dad4 or [0xff359] != 0 -> restore [0xf3dbb]/[0xf3dbd] from +0x2c/+0x2e
  and arrive (0x79855). FUN_00063190 is CLC at once for members with [0x135210] = 0 (else
  gated). +0x62 bit 6: clear it, restore, arrive. Leaders, +0x5c = 0, +0x31 bit 3 or +0x87 bit
  3 give up (0x799e7). Otherwise a member slides: the blocked axes keep the snapped
  coordinate, +0x48 -= SI (0: FUN_0007a326 + arrival), else +0x64 += 1. At +0x64 = 8
  (0x79b31): +0x64 = 0; with +0x87 bit 2 give up; [0xf415c] = +0x18; leader within 0x60 px
  on both axes and the line to it free (FUN_0004b870 + loop 0x79bc2: cell-aligned ends +8,
  16-pixel steps through the Bresenham callbacks 0x4b94a / 0x4b92b, every cell incl. the last
  tested with XLAT in [0xf415c]) -> FUN_0007a326, restore, arrive; line blocked -> give up;
  leader farther -> FUN_0007a326 + regroup FUN_00077331 (members), then give up. Give up
  0x799e7: with group +0x3f = 0: FUN_0007a356, +0x31 |= 0x40, +0x56/+0x58 = blocking cells
  as plane-1 offsets (0 stays 0), state 0xf, leader clears group +9 bit 0; then restore and
  arrive, and the arrival sets state 0 again for soldiers (state 0 then turns into 0xf via
  +0x31 bit 6 in FUN_00076e10). The walker's globals 0xf3e49..0xf3e4f, 0xf3dc1, 0xf3fcc are
  pushed and popped around the line test (no net change). [static] [oracle: port dump of
  pass 109, unit 7: slide; +0x64 = 8 with the line free / blocked (patched cell) / leader
  moved away: all byte-exact]
- Walk end with +0x5b != 0 (0x79516): +0x36 word 0xffff / 0xfffe gated; object +0x1f != 0:
  nothing; distance^2 (16-bit IMUL pairs, 32-bit sum) > 0x190: continue with the path
  (0x79467); +0x5b 4: unless +0x31 bits 5/6, FUN_0007a2d3 and on CF leave the slot, state
  0x10; 5: FUN_0007977b (object +0xd bit 0 and unit +0x31 bit 3 cleared, object +0x1f =
  0x55); then +0x31 bit 3 cleared; 2: state 6 (+0x39 4, +0x3c 3, +0x5b 0); 1/3: vehicle /
  building entry 0x795d0 (unit becomes the vehicle: FUN_00075d85 leaves the group, 0x7979d,
  messages 0x833/0x834) gated. [static] [oracle: 5, 2, 4 and the far case byte-exact]
- Object types 0x15e/0x15f in FUN_00060508: FUN_00078d2a sums +0x95 of the group's 0x15
  member slots; non-zero, or +0x79 not in {0, 0xf, 0x10}: refuse (+0x34 = 0xff); else walk to
  the object position itself (AX = BX = 0, +0x5b unchanged). [static] [oracle: tick85, unit
  14 and crate 7]
- Terrain handler table 0x13b624 (FUN_00077c48, classes 0x64..0x70 from 0x1057ea: cells
  0x14 0x15 0x1a 0x1b 0x21..0x25 0x28 0x29 0x3c 0x3d): +0x67 bit 2 cleared, handler called,
  then the speed code continues at 0x77e19 with AL = 0 (SUB AL,AL in the handlers). Ported:
  0x78390 (class 0x6a, cell 0x23, flag) and 0x780d9 (class 0x6b, cell 0x24, crate); others
  gated at 0x77ede. Robots (+0x79 = 1) covering a flag cell with any of their 2x2 cells run
  0x78390 first (FUN_00077eea). [static]
- Flag FUN_00078390: +0x67 |= 4; FUN_000784bb (same-team units with +0x87 bit 2 in the same
  territory lose the bit; FUN_000982f3 gated); territory FUN_0009c1c5 of the position; +0x16
  > 0x1d3 (signed) or owner = team: done ([0x10cc46] = old owner). Capture 0x783da:
  [0x11d5d2] = 1; FUN_000279e0 (owner set; queued items FUN_00027985 before/after; over the
  limit [0x17e730] (0x63 with [0xfe91e]) the queues +0x4b..+0x4e of the team's buildings in
  the territory shift; idle buildings there start items [0xf3d7b] (kind 1, FUN_000416a1) /
  [0xf3d79] (kinds 2/4, FUN_00041710; both routines are identical)); local player's capture:
  speech 4/0x831 (FUN_00046324); else [0x1fb12e] = 1 and the local player's loss
  (FUN_00046364 -> 0x463b2 sample) is gated; +0x16 = 0x1fe; FUN_00098003 (CPU records with
  +0x11 = 1 targeting it: +0x11 = 0), FUN_0009bb0f, FUN_0002b533 (in game 0x1e58ed = 1: no new
  flag objects), FUN_0002b263, FUN_000368cc (zone maps; [0x12a960] = 0 copies them back
  first), FUN_00099e45 (objects of 12 listed types in the territory: +0x1a bit 0 cleared),
  FUN_00062350 (salute: not on cells 9/0x26/0x27/0x2a; a leader passes it to its first
  member in state 0/1; kinds 0/3/0xf..0x12: state 0x2a towards 4 then 0x21), and with +0x5b =
  5 FUN_0007977b. [static] [oracle: tick604 with territory 0 made neutral (unit 10, team 1:
  705 bytes) and with unit 0 (local team 0) moved onto that flag (1248 bytes, speech
  start): byte-exact]
- State 0x21 FUN_00061fae (salute): nothing while [0xfe91b] != 0; FUN_0006149e (with [0x115728] = 1)
  CF -> FUN_000775fd and, for members, regroup with [0x13b5dd] = 1; else frame +0x32 + 1 & 3,
  at 0 the rounds +0x7b & 7 count down. FUN_0006149e stores DX of FUN_00077515 in [0xf3e99];
  no hit gives DH 0xff, DL 0x7f; on the scan's early exits DL is the caller's (unknown),
  gated at 0x614f1. [static] [oracle: port dump of pass 570, leader / member, continuing,
  round count, end: byte-exact]
- Crate FUN_000780d9: soldiers within 16 px (robots 24 from position - 8; signed compare of
  the absolute 16-bit difference) of an object with +0xd bit 7 and type 0xd5a55 / 0xd5a6e
  (type word 0x15e / 0x15f) take it if FUN_00078d2a = 0: FUN_0007819e shares 10 (0xd5a6e: 20)
  / group size +0x12 into +0x95 of each member slot, the remainder to the first slot (clamp
  0x7f), speech 0x835 (FUN_000464a8); map cell (plane 1) = object +0x14, object x = 0xffff.
  Quirk: EDI (the distance limit) is overwritten with the type pointer of the first object in
  range, later objects compare with its low word. In idle_long the original's group 121 holds
  8/6/6 at tick 421 after crate 7 vanished (20 / 3). [static] [obs] [oracle: tick421 with
  unit 14 moved next to crate 15 and the group's +0x95 cleared]
- idle_long loop-head pairs 580-582, 604-607: units 10 (soldier) and 11/15 (vehicles, state
  0x3a gated elsewhere) stand on captured flags; with the handler the unit table,
  territories, waypoints and groups differ only in five / two bytes of units 11 and 15 left by
  the state 0x3a gate. Before: +0x20/+0x60/+0xa6/+0xb2 of units 10, 11, 15 differed. [reg]
- FUN_00079145 (leader on the way to its group target, state 2 and the move-order check):
  past the object/marker test, 0x79185 continues only for an object of type word 0x1435;
  otherwise CLC. Level 1's case (pass 259 of the headless run: leader 10 heading for vehicle
  object 11, type word 0x145e) is the CLC exit. The 0x1435 takeover (0x791a0: FUN_00079749,
  0x63f27 direction search, FUN_00057379, FUN_000792ed) is gated. [static] [oracle: port
  state of pass 259, byte-exact]
- Vehicle entry 0x795d0 (+0x5b = 3 or 1, within 20 px): (type pointer - 0xd5974) DIV 0x19,
  AX (quotient and remainder) in [0xf3e93]; object gone or [0x10746f + type] = 0: +0x5b = 0.
  Else the unit moves to the object position + word table 0x13b6c0[[0xf3e93]] (+2 for y),
  FUN_00078d78, FUN_00077c48, object x = 0xffff, +0x8a = old +0x30, +0x30 = type index. +0x5b
  = 3 (FUN_0007979d): FUN_00062c6e (stat slot FUN_00062f31 filled from the object record,
  class set-up by type: 0x21 -> FUN_00062e81 = state 0x3a, +0x30 0x22, kind 1), +0x39 = 6,
  slot +0x15 = 6, [0x1d5bb4] = 0, FUN_00075d85 (leave the group; member path translated:
  FUN_000760f9, slot, group list/count, +9 |= 0x40; last unit 0x75e2c and leader 0x75e1c
  gated), FUN_00076278 (lead a free group: the team's block of 0x78 groups with [0x10d567 +
  group] = 0, then all groups; FUN_00076588, FUN_0009bfab, +0x3f = 4, group +0 = a free
  0x52-byte record at 0x189b24 with 13 words from table 0x13ad36 / 0x13ae6e; quirk: [0xf4138]
  is read from group 0xff, i.e. 0x1857a4 + 0x47b8), FUN_0009bfab, then [0xf3f84] = the new
  group, FUN_00069da3, +0x5a = 0, FUN_0007a326, speech 0x834, +0x5b = 0. +0x5b = 1 with a
  building/gun type (5, 0x15..0x17) is gated (0x79690). [static] [oracle: port state of pass
  368, unit 11 into vehicle object 11: the unit update FUN_0005f92f byte-exact, 180 bytes]
  Strict play from the level start then stops at pass 368 in the vehicle proximity loop
  0x13628; non-strict reaches state 0x3a (0x25124) next. [obs]
- The original captured territories 0, 1, 2 (team 1) between ticks 177 and 421; unit 11 had
  become vehicle type 0x22 by 421 and unit 15 between 421 and 477 (+0x5b = 3 at object 0x14).
  [obs: idle_long dumps]

## Idle level 1 up to pass 177: idle animations, route-graph order step, queued CPU orders (src/game/subsys/idle.js, unitorders.js, upkeep.js, route.js)

Evidence: scenario idle_long (51 loop-head dumps, docs/evidence/scenarios/idle_long.json).
`tools/dev/scenpairs.mjs` runs whole passes between consecutive dumps (non-strict, recoveries
listed). Run from the level start (`call0.out.bin`), the port's unit table, groups, RNG word and
waypoint pool equal the original's at every dump from 85 to 177; 4341..5545 other bytes differ
(mostly static 0x64e4xx..0x64eexx = live 0x84c4xx.., the HSAMPLE pool, and heap 0x7d5700 /
0x7d6800), not classified. A strict session started from loop head 85 runs to pass 258 and
stops at pass 259 at 0x79185. [obs]

- Idle animation (FUN_0005fa8e -> table 0x1395eb, 5 rows of 4 starters, row = group +0x41,
  column = rand & 3): every level-1 squad has +0x41 = 2, so only row 2 runs (0x6288d / 0x628dd).
  The starters check FUN_000622c6 (feet on a water / bridge cell: plane-1 classes 9, 0x26, 0x27,
  0x2a; shared with the select salute), then mostly start state 0x2a (turn to facing 4) with
  +0x85 = the animation state: 0x6288d -> 0x22, 0x628dd -> 0x26 (+0x7d = rand in [0x64, 0x96]),
  0x623f8 -> 0x2d, 0x62803 -> 0x1d, 0x62568 -> 0x1c, 0x6252c -> 0x1b, 0x624e4 -> 0x1a; 0x6284b
  starts state 0x1f directly, 0x62979 state 0x2b (if FUN_0006149e allows). Quirk: the `JS
  0x625bc` in 0x62568 follows `AND AX,0xff` and is dead (the 0x1e variant never starts there).
  [reg: idle_long pass 86 whole pass] [static: rows 0, 3, 4; follow-up states 0x1a..0x1f, 0x2b,
  0x2d not translated (generic state-handler gate); 0x5fb8d (row 1, group gathering, state
  0x19) gated]
- State 0x22 FUN_0006200e (FUN_00062047 = state 0x23 has the same bytes): on passes with
  0xfe91b = 0, frame +0x32 toggles 0/1; each full cycle counts +0x7b bits 0-2 down, at 0 the
  unit stands (FUN_000775fd). State 0x26 FUN_00062116: frame up to 3, held for +0x7d passes.
  Both stop at once when FUN_0006149e returns CF. [reg: passes 88, 89]
- FUN_0006149e: CF for leaders / units without a group, group +9 bit 0, +0x3d, +0x3a (unless
  [0x115728]), +0x10 with members, or an enemy unit (FUN_00077515, AL = 0) within twice +4. It
  stores DX of FUN_00077515 at 0xf3e99 (0xff7f with no enemy) [static: the word is rewritten
  later in the same pass (0x248 / 0x24a at loop heads 89 / 90), so the store is not observable
  in loop-head pairs]. On FUN_00077515's early exits DL is the caller's register: gated
  (0x614f1). [reg: pass 89 runs the scan; units / RNG byte-exact]
- Order step FUN_0007a5c4 without a new order, with [0x1f21bd] set (the pass the route graph
  rebuild completes, cleared by do_robots): FUN_0007b659 (leader takes the group order +0x3a),
  then the whole step again if +0x5a > 0 (0x7a652 JG 0x7a5c4). FUN_0007b659 also runs after the
  state handler when +0x67 bit 5 was set (0x5fa84). [reg: pass 98: all 20 units, no order
  pending; negative control with a pending group order]
- check_CPU_queue FUN_00096693 / FUN_000966c1: a due entry (dword +0 < 0) runs command +0xe for
  the leader of group +4 with x/y dword +8 -> [0xf3e0f] and FUN_00046e55 directly. The copy at
  0xd0c74 must match (+0xe, +4, +8) and the leader must be on team 1, else FUN_000967d5 ->
  FUN_000648c9 (stack switch out of the main loop; gated). Quirk: `MOV AX,[ESI+c]; MOV
  AX,[EDI+c]; JZ` tests the flags of the +8 comparison, so the +0xc check is dead and
  [0xf3e13] is the copy's word. [reg: pass 144 (command 1), copy/main perturbation controls]
- Route smoothing FUN_0004bc51 (end of the route planner unless [0x135211]): point list at
  0x134f90 (unit, waypoints, -1); cost FUN_00027b7c (sum over segments of FUN_00027bce, total
  0x1e5880) of the route against the straight line unit -> target. Straight line cost <= route
  cost: the chain is freed and the first record is the only waypoint (FUN_0004bd84); else +0x98
  bit 7 (outside the path preview). Level 5: >= 2 cells of class 0x34 / 0x28 on the line ->
  0xfffffff. FUN_00027bce: 3D Bresenham over cells (FUN_00027cd9 set-up, z always 0 here, start
  = lower-x end, steps 0x27e59 / 0x27ed3 / 0x27f4d through [0xf4070]), cost byte [[0xf41e8] +
  class] per cell before the end, from 0xa on halved after another such cell ([0x1e5884]);
  a negative coordinate returns the stale [0x1e587c]. [reg: pass 144; control [0x135211] = 1]
- Translated, not yet seen in the original's captured passes [static]:
  - FUN_00068f92 (state 1 look-around 0x7702d, a critter within range): order 0xc at the
    critter's position issued at once ([0x1436c4] = [0x134e88] = 1: FUN_00046a75 -> 0x46bd3,
    release the group's CPU queue entry, FUN_00046e55; 0x1d5abb stays 0), then +0x98 bit 3.
    Order handler 0xc FUN_0007ab06: type-4 units (all level-1 squads) go to 0x7a95f (members
    turn to the target, FUN_0007a9f7: states 0x14 / 0x42, FUN_00059cd8, FUN_00078d2a; translated
    since, see "Combat orders");
    others set +0x67 bit 5 and FUN_0007b3b5 clears the order.
  - Move order with nothing to follow (0x7acfe): FUN_00079145 (now returns CF; STC with +0x87
    bit 4), on CLC FUN_0007b3b5; +0x5a stays positive.
- Next blocker in the headless run from the level start (non-strict): 0x79185 (leader boarding
  the vehicle at the group target, FUN_00079145) at pass 259, then the walk/terrain gates of
  the movement port. No dump between 177 and 421 exists, so whether the original takes 0x79185
  at pass 259 is not verified. [obs: port run]

## Combat orders: group fire 0x7a95f, rifle state 0x14, bullets (src/game/subsys/unitorders.js, combat.js)

Evidence kinds: [oracle] = tools/oracle/emu_call.py running the original main-loop subsystem
(do_robots 0x5f8ad from site 0x15634, do_bullets 0x59f76 from 0x15e3f, ...) on the port's
memory right before that call in a headless non-strict level-1 run (range 0x19f000..0x860000,
so the DIG block 0x19f1b8 and the code object are inputs; the sample library runs for real,
the driver call 0x9fe91 is stubbed), compared byte for byte with the port's result.

- Unit update dispatch: 0x5fa5f loads BL = +0x35 before the order step FUN_0007a5c4 and
  0x5fa73 calls the state handler [EBX*4 + 0x1391f4] afterwards. The order handlers POP EBX
  (the state loaded before the step) except the move start (0x7ad0b: BL = 2, or the vehicle
  state) and 0x7a95f/0x7a834/0x7a86d/0x7a8a6 (MOV BL,[EBP+0x35]: the state the group order
  just set). `orderStep` returns that value. [static] [reg: existing do_robots cases]
- Order 0xc for type-4 units (0x7a95f): +0x5a = 0, each group slot (+0x13.., leader first)
  runs FUN_0007a9f7 until [0x13b9d0] is set. FUN_0007a9f7 skips inactive units and states
  0x17 0x2e 0x19..0x1f 0x22 0x26 0x29, stores the target in +0x68/+0x6a, faces it
  (FUN_00059cd8) and, when the group's +0x95 sum (FUN_00078d2a) is non-zero, runs
  FUN_0007aacb (state 0x42 with own +0x95, the loop stops; without, the old facing returns);
  else state 0x14, frame 3, +0x3c = 1 (+0x5c odd: 2). +0x98 bit 3 (FUN_00068f92's critter
  order) clears itself and forces the 0x14 path ([0x1396e5] = 1). +0x79 = 3 / 0xf / 0x10
  (other loops 0x7a8df / 0x7a780 / 0x7a6cc) are gated. [static] [oracle: pass 391 of the
  headless run, units 3/4 -> state 0x14, unit 5 (state 0x26) skipped]
- State 0x14 FUN_00075884: +0x3c - 1, at 0: +0x3c = 3, frame +0x32 + 1; > 4: stand
  (FUN_000775fd); = 4: with +0x78 != 0 back to 3 (wait), else the shot (FUN_00075910; +0x79
  0xf / 0x10 use 0x75980 / 0x75abe, gated) and +0x78 = 0x64 - +0x75 (reload, counted down by
  the unit update). [oracle: pass 392 shots of units 3 and 4]
- FUN_00075910: near the view (FUN_00082d00) and [0x107dc9] = 0: sample 0x1b, pan, [0x107dc9]
  = 1; aim spread FUN_00063764 (distance byte FUN_000600ce > 6: two RNG calls, offset =
  table [0xf4038] words * (rand / (0xffff / DI)) >> 10; soldiers pass DI = 1, so the offset is
  0 unless rand = 0xffff); bullet FUN_0005a611 from (x+2, y+2) with +0x76 as +0xc.
- FUN_0005a611: STC for a zero-length shot or ESI = 0; FUN_0005a66c (unit at the target by
  FUN_00078dfc with box table 0x139673; another team's unit -> [0xfe980] = shooter index,
  FUN_00074020 target reaction: gated); FUN_0005a6e5: [0xf3e93] = (+0x62 & 3) << 4 | team,
  first free record (FUN_0005a6b1), +0/+6 x, +2/+8 y, +0xa = +0x63, +0xb = +0x71, +0xc,
  +0xd = [0xfe980] (the do_robots loop counter = shooter), +4, Bresenham set-up (+0xe sign,
  +0xf kind 0/2/4/6, +0x10/+0x12 major, +0x14 major/2, +0x16 minor); [0x138d9d] set (angle
  via FUN_00012131) is gated; +5 = table 0x10714b[class of the cell [+0x10]] + 1. [oracle:
  pass 392 bullet records byte-exact]
- Bullet plot (0x5a1cd, CALL [0xf4378] = SVGA 0x3d646): a 2x2 dot through FUN_0003d5d9;
  only the bank switch (0x1e6652, 0x1e649c, 0x1e6494) is game memory. [oracle: do_bullets
  passes 393..397 byte-exact; residue 0x1e6491 = AH of the INT 10h REGS, 1 in DOSBox, 0 in
  the oracle's BIOS model]
- The original fires the same way: idle_long dumps 477/579/682 hold two freed bullet
  records (x = 0xffff, other fields kept) with shooters 3 and 4, origins (0x192, 0x462) and
  (0x18c, 0x44a), +0xa/+0xb/+0xc = 5/0xf/0xf, height 1 — the port's bullets of pass 392
  except the target. Dumps 421..424 hold none, so the original's shot lies between loop heads
  424 and 477 (the port's at 392: the runs differ after pass 177). [obs]
- Group move complete (0x7b44e, in FUN_0007b3b5): a leader at the group target (+0x2c/+0x2e
  + 8 = group +0x2c/+0x2e with group order 1) clears +0xb1 bit 0, sets the order word
  (FUN_00069da3: 0xabb, or 0xacb with +0xb1 bit 0, into +0xa3 of the leader and its listed
  members) and clears group +0x3a. [oracle: do_robots pass 477 of the headless run, byte-exact
  with the state-0x3a handler stubbed on both sides]
- Route shortcut FUN_0004bde7 (more than 5 links, signed byte [0xff34f]): for the chain list
  0x134f90 (record pointers, end [0xf40e8]) entries 0..2 and then end-0x10..end-8, the line
  between the outer two (FUN_0006c89c: FUN_0006caef 3D line set-up in cells, [0xf3e9f] steps
  of [0xf4070], every cell ((y << 7) + x) & 0xffff of plane 1 a road class 7 / 0x33 / 0x17)
  drops the middle record: outer.next = third, middle x/y and next = -1, [0xff34f] - 1. A
  zero-length line would LOOP 2^32 times (gated). [oracle: do_robots pass 1074 of the
  pre-combat headless run (6 links, both lines blocked) and the same state with plane-1
  cells x = 49, y = 32..54 made road (second record dropped): byte-exact]
- Oracle method: with the state-0x3a handler (another agent's gate) stubbed by RET in the
  oracle (--stub 25124) the do_robots comparisons above have no residue; without it the
  residue is written under 0x25130 (writers 0x7d62b, 0x7d689, 0x82d27, 0x6f1ad), checked
  with --watch.
- A shot critter (FUN_00087143 / FUN_00085fce, already ported) leaves burning debris
  (FUN_0006b2b7); its expiry 0x6b2fa runs the blast FUN_00085003 with DL = 0xa ([0x13c967] =
  1), then on water a splash explosion (FUN_00082e0c with DL = 0), else 4..7 debris
  particles (rand & 3 + 4); the particle is freed. (src/game/subsys/blast.js)
- FUN_00085003: [0x13c968] = DL, explosion with [0x13c940] = 1, critters within 0x18 of
  (x - 0xa, y - 5) die, units in (x - 0xa .. + 0x40, y - 5 .. + 0x2e) (FUN_0006381d) are
  damaged (0x85086 vehicle / 0x852b8 soldier: gated), [0x13c96a] = [0x13c96b] = 0.
- FUN_00082e0c (explosion, translated where level 1 reached it): returns outside the map
  (CMP AX,-0x20; JS and [0xf3d17]/[0xf3d19] <= x/y, signed); [0xf3e99] = DL, [0xf3e97] = 0;
  sample from the 8-entry ring 0x13c970 ([0x13c96d]) when near the view and [0x107dc8],
  [0x13c96c], [0x13c964] are clear and sound is on ([0x107dc8] = 1); objects at four corners
  (FUN_000838df: FUN_000291d1 probes, [0xf4134] = record or table end; hit gated), live
  building (FUN_0003f7cb, [0x13ad0c] = 1 around FUN_00028e6e; hit gated), forts
  (FUN_0008363d: team-0 box [0xf3d1b] - 0x10 .. + 0xc0 and the 0xa0 square of the fort of the
  other team than EBP+0x1e; hits gated), trees (FUN_00028aa3: 50 records at 0x184854, d^2 <=
  0x40; hit gated); smoke (FUN_0006bf68/0x6bf93 when DL != 0: 12 / 6 / 3 + rand & 7 puffs by
  detail [0xff36d]); the ground (cell (x + 0xc, y + 0x20) and its four neighbours: bridge,
  tree/rock, road gated; grass -> FUN_00083deb crater: 16 crater tiles in 0x10782a, class
  table 0x107625; writing a crater tile (FUN_0004443a) and joining craters (FUN_00083f23)
  gated); [0x13c940] = 0 (explosion record 0x83207..) gated. EBP is the caller's record:
  for the debris expiry the particle, so FUN_0008363d reads the particle's +0x1e. [oracle:
  do_pixel_fx pass 472 of the headless run (blast of the critter's debris: critter 8 dies,
  new burning debris, smoke, 7 debris, grass cell without crater) byte-exact]
- Particle draws in do_pixel_fx (src/game/subsys/particles.js), state effects: pixel
  drivers [0xf4324] = FUN_0003d5d9, [0xf4328] = 0x3d646 (2x2), [0xf4384] = FUN_000801c0
  (shaded 2x2: tileset colours [0x105e32 + [0x1078bc] * 4] + DL * 4 into 0x13c6fb..0x13c6fd)
  change only the SVGA bank; sprite particles: colour slot +0x1b & 3, sprite or rotozoom
  (+0x18 bit 3 at detail > 1; zoom [0xd052c] = -(+4) >> 3, angle +0x1e += +0x20 at detail
  > 2) through draw.js Draw, then frame +0x19 + 1 wrapping after +0x1a (signed) unless +0x10;
  sprite 0xfa particles advance +0x19 & 3. All skipped draws with [[0xf4158] + 0xc00ea].
  [oracle: pass 472, incl. the sprite core locals 0x3cf46.. and the bank]
- Target scans (src/game/subsys/targeting.js; units 0x778d4, objects 0x77781, critters
  0x77ad6): the distance code after the cone test (0x7793d / 0x777cf / 0x77b3d: AND
  EAX,0xffff; SAR AX,3; IMUL AL) squares the AX the cone code left, not the raw dx: the
  cones A and B (NEG CX / |AX|) measure |dx| and D (NEG AX) -dx; SAR rounds negative values
  down, so e.g. dx = -9 gives 1 instead of 4. Fixed (the port measured the raw dx; the same
  fix landed independently on main as 7cf27ac, whose targeting.js was kept at the merge). [oracle:
  do_robots pass 403 of the headless run, an object scan whose candidates had negative dx:
  the port ran four extra line-of-sight checks]
- Explosion with [0x13c940] = 0 (the debris splash on water, 0x6b2fa): 0x83207 ([0x13c966] =
  0, [0x13c942] set and EBP +0x21 bit 6: shell at a building, gated) -> 0x832a4: a record of
  do_explosions (FUN_000827ec, first free of 50) at (x, y), size DL, spared team / attacker
  EBP +0x1e & 3 / +0x20 (0xff 0xff with [0x13c967]); the class of the last probed ground
  cell [0x13c954] (quirk: after a full probe that is the cell below) decides: water (0x1d 0x2a
  9 0x27 0x26 0x28) flag 1 and splash drops (FUN_0006ba7e twice with sprites [0x133072] and
  [0x133080], FUN_0006bc4e with 0xdd1 when the level's byte 0xd2402 is 0; 2/4/6/8 drops by
  detail; drops expire into a colour-9 smoke puff), else flags 0 (4 and frame 0xb for
  [0xf3e97] = 0x2a; [0x13c96b] sets +6 = [0x134f58]). [oracle: do_pixel_fx pass 690 of the
  headless run (splash) byte-exact; the non-water record path is static only]
- Craters (FUN_00083deb, src/game/subsys/blast.js): a grass cell whose class table entry
  (0x107625) is 0..2 gets one of the 8 tiles 0x10782a + class * 16 + (rand & 7) * 2 (plane 0
  = low byte, plane-1 bit 7 = high byte, plane-1 class 0x16) and sparks (FUN_0004443a:
  position (x * 16 - 0xa0, y * 16 - 0x5c) in the dwords 0x1330b0/0x1330b4, 2/4/8/16 sparks
  FUN_0006aa11 by detail, sprite [0x13308a] or [0x13308c] by the sign of rand). FUN_00083f23:
  with crater tiles on the three other cells of a 2x2 square (order right/up, down/right,
  down/left, left/up) FUN_0008404c lays a big crater (class [0xf3e99] != 2: 4 tiles 0x10785a
  + class * 16 + (rand & 1) * 8, plane-1 class bits | 0x16) with sparks at the top-left cell
  each time (quirk: FUN_0004443a gets ESI = EDI for all four). [oracle: do_pixel_fx pass 537
  (crater written) and the same state with crater tiles put around the cell (big crater):
  byte-exact]
- Oracle sweep (scratch tooling, not a test): do_robots, do_bullets, do_pixel_fx,
  do_animals and do_explosions of every pass 388..1100 of the headless run, each on the port's
  state before the call, byte-exact apart from 0x1e6491 (INT 10h AH model of the oracle)
  with the state-0x3a handler stubbed on both sides (and, from pass 724, unit 11 +0x5a left
  by the vehicle move-start gate 0x7ad19).
- Run r500 (DOSBox, idle level 1, 500 passes; tests/unit/replay500.test.js): the original
  takes 0x7a95f in pass 451 (watch.json), units 3 and 4 shoot (freed bullet records 0 / 1 with
  shooters 3 / 4 at loop heads 460..500), the critter dies (burning debris and smoke,
  particles at 460). The strict replay of the merged tree runs through pass 500 and every game
  byte of the loop heads 460..500 equals the original; the remaining bytes are the speech
  clock, the panel clock at 470 (an in-step tick as at 250 / 370) and sound channel choice
  (the rifle shot, sample 0x1b, still playing in the port while in the original the critter's
  death samples 7 / 0x73 took both channels: DMA clock). [reg: replay500.test.js, exact
  counts, bullet-table control] This is the DOSBox evidence for 0x7a95f, state 0x14,
  FUN_00075910, FUN_0005a611, the bullet flight and plot, the critter kill and the
  burning-debris particle draws; the debris expiry (0x6b2fa) and the later paths fall after
  pass 500 and stay [oracle].
- Captures wanted for regression tests of this section (none of the existing captures holds
  a shot): (1) idle level 1 as idle_long, execute breakpoints (core=normal, selector 0x160,
  live = static + 0x20f000) at 0x7a95f, 0x75910, 0x87233 (bullet kills a critter), 0x6b2fa,
  0x85003, 0x83e40 (crater written), 0x7b44e and 0x4bdf4; record [0xf3f78] at each first hit
  and segment those passes (sites 0x15634 do_robots, 0x15e3f do_bullets, 0x15de1
  do_pixel_fx, 0x15b34 do_animals) with loop-head dumps before and after; (2) a deliberate
  fight: select unit 0's squad and order it next to the team-1 squad of unit 16 (about
  (450, 360)), dumps every pass for ~200 passes, segmented first hits of 0x74020, 0x5a3f4,
  0x852b8 and state 0x42 (0x7aad8).
## Trajectory replay (run capture r260, tools/dosbox/capture_run.py + tools/dev/replay_run.mjs)

- Separate DOSBox runs of the same idle scenario diverge (RNG state differs by pass 202
  between runs although every run shows 4 ticks per pass); likely the menu clicks landing on
  different emulated frames. Compare a run only with itself: capture_run.py records the run's
  own pass-0 loop head and the 70 Hz counter at every main-loop step. [obs: l1s_runC vs
  idle_202 at 200..202]
- Strict replay of r260 (260 passes from the level start): no gate; every checkpoint equal to
  the original except [obs]:
  - 0x11de8e = 1 in the original from pass ~11: set by FUN_0002314e, the XMIDI trigger
    callback the Miles MIDI driver calls asynchronously at music markers (an environment
    event the port does not deliver yet).
  - from pass ~121: the port starts a sample on channel 1 (new HSAMPLE 0x84c8cc, 0x10cc06 =
    0x1000) where the original used channel 0 (0x10cc06 = 0x10): FUN_00022780's channel
    choice reads the sample status, and in the original the previous channel-0 sample had
    finished playing. Sample completion (and the play-position fields 0x84c03c/0x84c050/
    0x84c068, so far excluded as interrupt traffic) comes from the Miles mixer interrupt:
    it needs a deterministic playback model in the environment.
## Driving vehicles: state 0x3a, robot steps, tracks, vehicle list check (src/game/subsys/vehicles.js, walk.js, misc2.js)

Evidence kinds: [reg] tests/unit/driving.test.js (idle_long whole passes 421-424, 477-480,
579-582, 604-607, 682-685, the whole captured range against the next loop head with the
standard segment exclusions; units 11 and 15 are type-0x22 vehicles, unit 15 drives in
477..479); [oracle] tools/oracle/emu_call.py running FUN_0005f92f / FUN_00013614 on the same
loop-head memory as the port's updateUnit / vehicleChecks (both parities of [0xfe91b]),
byte-exact. Coverage that selected the ported blocks: the oracle's block list of do_robots and
FUN_00013614 on all 15 idle_long vehicle passes minus the blocks of 58 runs on passes 85..177
(no vehicles). [obs]

- State 0x3a FUN_00025124: +0x98 bit 0 cleared, FUN_00057466, then state 0x3a again (also over
  the state 9 of 0x574c1). Types and states: 0x7ad19 sets the driving state by type (6 -> 9,
  0x19 -> 0x36, 0x1e -> 0x37, 0x20 -> 0x38, 0x22 -> 0x3a, 0x24 -> 0x3b, 0x26 -> 0x3c, else
  0x35); level 1 only has type 0x22. [static] [oracle: port state right before do_robots of
  non-strict pass 724, unit 11 starting a move order (route, waypoints, state): 159 bytes
  changed, byte-exact; the watch on 0x7ad19 fired]
- Exhaust FUN_0007e1fd (type 0x22, called when the track frame +0x32 wraps to 0) is not
  reachable while 0x13bb44[0x3a] = 2: the unit-update prologue resets +0x32 > 2 to 0 before
  the handler, so the INC & 3 in FUN_0007db23 never yields 0. [static] [obs: byte in tick477]
- FUN_00057466, per pass: [0x138b00] = 0; FUN_000570f1 (+0x6f bit 0: parked next to another
  vehicle, gated 0x570fb); FUN_00057abe (stat slot +4: low nibble += signed high nibble,
  clamped 0..2); FUN_00057b2e returns at once for types 0x22/0x20/0x1b/0x24/0x26 (others
  gated); FUN_00057d09 (even passes, the run-over check: soldiers of other teams from the 3x3
  sectors in the box (x-8, y-8)..(x+0x10, y+0x10) or the wider box at 0xf3eaf.. (by 0xa/6, +5
  unless the cell class [[+0x10]] & 0x7f is 7 or 0x33), [0xf4154] = the vehicle; hits gated
  0x57e4f / 0x57f0b); +0x66 counts down; then by stat slot +0x17: bit 1 (path pending, not
  seen): next waypoint loop, state 9, moving; bit 0 clear: [0x138b00] = 1 (stands); else,
  unless +0x67 bit 3, one driving step 0x574e7. [reg] [static for bit 1]
- Driving step 0x574e7: [0xf3dbb]/[0xf3dbd] = position; near the view (FUN_00082d00) the
  engine pan [0x11d732] = screen x clamped 0..0xff and, while [0xff35d] = 0, the engine kind by
  type (0x1e 1, 6/0x24 2, 0x18/0x19 3, 0x22 4, 0x26 5, 0x20 7); [0xf3fd8] = 0x788d9,
  [0x138aff] = 0, the stepper of table 0x139320; FUN_000579dc (+0x9f countdown, then a pending
  facing +0x9e); +6 = [0xff343]; position written back, FUN_00078d78, and if it changed the
  tracks FUN_0007db23. [reg] [oracle: engine sound with the view moved onto unit 15]
- Turret (odd passes): +0x3c counts down; below 0 the turret facing (stat slot +0x15) turns to
  the next allowed one (+0x12 mask, as for guns), +0x3c = 0xa. Scan FUN_00077515 with +0x39 =
  the turret facing; no unit: FUN_000775a1 (objects 0x1b188c) with the turret facing still in
  +0x39, then FUN_00057b13 (recoil restart). An object within 8 that is not in use (+0xd bit 0)
  makes a unit in state 0x12 in slot +0x170 or +0x2e0 (two and four slots on) get out at the
  vehicle and use it (FUN_00060508, +0x62 bit 5), vehicle speed nibble 1 (FUN_00057aaa)
  [static: not reached in any capture or oracle attempt]. Even passes: +0x74 cycles and is
  scanned without turning. Targets in range (0x57871 / 0x57927, firing), +0x67 bit 5 (0x5763c),
  +0x31 bit 4 / +0x62 bit 3 (0x5815b, 0x577de) are gated. At the end a standing vehicle takes
  the group order (FUN_0007b659). [reg]
- Robot terrain callback 0x788d9: FUN_00064174 remaps +0x1c and its CF is used (set for facings
  7/0/1, and for 3/4/5 without a match): then byte +0x42 of the remapped table and of table
  +0x18 is 0 when the group has a move order (+0x3a = 1) into a type-0 building (FUN_00028cce),
  else 0xff, restored after the check. Own class and 0x2d/0x35/0x36/0x37 zeroed, then 0xff (as
  for soldiers). The position (0xf3dbb and +0x2c, 0xf3dbd and +0x2e) is moved by -7/-8 around
  FUN_000789d4, a 2x2-cell variant of the soldier check (rows +0/+0x80/+0x100, columns +0..+2).
  No block and [0x138afd] = 0: +0x65 = 0. [reg: 477..479] [static: blocked cases]
- Robot arrival 0x79896: position from 0xf3dbb/0xf3dbd, +0x6f bit 6 cleared; unless parked
  (+0x6f bit 0), FUN_0007a395 AL != 0 -> FUN_0007a2d3 (next waypoint); else leader: group +9
  bit 5 cleared, +0x98 bit 2 cleared, stat slot +0x17 bit 0 cleared, FUN_0007b3b5 (parked:
  FUN_000571ac gated). [oracle: port loop head 388, unit 11 reaches its target]
- Robot blocked 0x79a35: +0x62 bit 6 -> restore and arrival; [0xff372] = 0 with [0xff359] != 0:
  restore (with [0x13b658] the back-off 0x79af1 is gated); FUN_00063190; else FUN_00063367
  gated (0x79a7b). [static]
- Tracks FUN_0007db23 (not for +0x31 bit 6 / +0x6f bit 0): with randAlt & 1 FUN_0007d6ee on the
  type's table (0x22: 0x13c2f0; 10 bytes per facing: sprite, pad, two x/y word pairs; up to two
  marks with chance 1/2 each in free records of 0x17b520 (500 x 6), +4 = randAlt & 0x80, y
  negated after the cell check FUN_0007d7f0, which drops marks on cells other than plane-1
  classes 0/8/0x16/0x23/0x24/0x2d/0x35/0x36/0x37). Frame +0x32: 0x22/0x26 cycle 0..3, at each
  wrap 0x22 with +0x32 = 0 calls FUN_0007e1fd (gated) and then FUN_0007d600 (table 0x13c2a0:
  sprite | 0x40, +4 = 0x32, chance 3/4 each; the second record's +4/+5 are written before its
  chance is drawn). Then smoke by health +8 against fifths of the maximum +0xa (gated, level 1
  vehicles are undamaged). Types other than 0x22/0x26 (FUN_0007d56c) are gated. [reg: 477..479]
- Vehicle list check 0x13628 (FUN_00013614 after FUN_00056c33): for each listed vehicle that
  stands (stat slot +0x17 bit 0 clear) and whose group has no order (+0x3a), FUN_0001375f finds
  another listed vehicle of its team within 8 pixels (dx^2 + dy^2 <= 0x40 from the listed
  positions); if that one also stands without an order and is not in a type-0 building
  (FUN_00028cce), FUN_0001368f moves it to the first of 8 spots (offset pairs 0x11c1cc, start
  rand & 0x38, [0x1dec68]) with no vehicle within 8 and passable 2x2 cells (table 0x106ab1), by
  FUN_0007a04e. [reg: no pair in idle_long] [oracle: tick477 with unit 15 moved next to unit 11
  and stopped: startMove of unit 15, byte-exact]
- Strict play from the level start now runs to pass 394 and stops at pass 395 in the order
  0xc fire path 0x7a95f (combat/orders area). Non-strict to pass 3000 reaches no vehicle gate.
  Port passes on the way: 368 unit 11 boards vehicle object 11, 369 first state 0x3a, 384 an
  object (in use) within 8 of the turret scan, 388 robot arrival. Whether the original boards
  at 368 is not verified (no dump between 177 and 421). [obs: port run]
  (Resolved, next section: both effects are modelled; r260 replays exact at all checkpoints.)

## Miles timer interrupt, sample playback and XMIDI service (src/game/miles.js, xmidi.js)

- The PIT runs at 200 Hz, not 70 Hz: the Miles timer ISR 0xac376 programs it for its
  fastest timer (divisor [0x144256] = 0x174e, period [0x14425a] = 5000 us) and keeps per
  timer slot a callback 0x1440cc, status 0x14410c (2 = on), accumulator 0x14414c, period
  0x14418c, due count 0x1441cc, argument 0x14420c. Each PIT interrupt adds 5000 to every
  running slot's accumulator; reaching the period subtracts it and makes the callback due;
  after EOI the due callbacks of slots 0..14 run (unless the API lock 0x144262 > 0), slot 15
  chains to the BIOS clock. Reference slots: 0 = DIG service 0xadd10 (5000 us, HDIGDRIVER
  0x19f1b8), 1 = XMIDI service 0xb0cc0 (8333 us, HMDIDRIVER 0x19f430), 2 = the game's 70 Hz
  callback 0x6e84c (14285 us, registered by FUN_0002345d at level start), 15 = BIOS (54925 us).
  [static] [obs: r260 start] The 70 Hz tick is a fixed subsequence of the PIT interrupts: at
  all 31 r260 checkpoints the PIT count derived from slot 1 and from slot 2 agree, and the
  XMIDI interval counter (HSEQUENCE +0x34) advanced by exactly the slot-1 count. [obs]
  [reg: tests/unit/replay.test.js]
- Port: gameTick (miles.js) delivers PIT interrupts up to the next 70 Hz callback; pass.js
  and swap_wait use it instead of the bare callback. PIT interrupts after the last tick
  before a step are not in the run schedule (between 0 and 2 at r260 loop heads); they come
  with the next tick unless env.timing.pitBefore names them. The replay takes them at
  checkpoint loop heads from the dump's slot-2 accumulator [input derived from the dump: the
  accumulators themselves are then not independent evidence, the sequence and mixer state
  are]. Negative control: without them HSEQUENCE is one 120 Hz period behind at loop head 20.
- DIG service 0xadd10 (every PIT interrupt): returns while [dig+0x54] = 0 (DMA stopped);
  reads the driver's current-half word [[dig+0x34]] into [0x1fe370]; when it differs from
  [dig+0x38] it mixes every HSAMPLE with status 4 (FUN_000bd1d0) into the build buffer
  [dig+0x50] (0x402038, 0x2000 bytes = 1024 stereo frames of dword accumulators), copies it
  into the other DMA half (FUN_000bd3eb), stores the count in [dig+0x64] / [0x1fe378], and
  after the third mix without a sample stops the DMA (driver 0x402, [dig+0x54] = 0); the next
  AIL_start_sample restarts it (0x401). [static]
- Mixer FUN_000bd1d0 (ported without the audio data): flags into [0x144f74] (bit 0 stereo out,
  1 stereo source, 3 16-bit, 4 signed, 6 volume scaling, 5 resampling); step = rate * 65536 /
  [dig+0x14] (11025), resampled when |step - 0x10000| > [0x1fe2cc] = 0x28f (so 11050 Hz plays
  1:1): fraction [0x144f88] = step << 16, integer [0x144f8c], +1 [0x144f90]; the mixer
  routine (table 0xbb5a4 by flags, e.g. 0xbcd67 for 0x61) advances the source per output frame
  by the step with the fraction restarting at 0x80000000 on every call, while source < end
  ([0x144f7c]) and build < end ([0x144f84]); position +0x18 = source - start; at the end
  loop count 0 restarts, > 1 decrements and restarts, 1 ends: the other buffer's done flag
  (+0x24 = 1 from AIL_init_sample) gives status 2. A 0x850-byte sample at 13000 Hz takes
  0x4b7 source bytes per mix [obs: p000 positions 0x4b7, 0x11f (after a loop), ...]; at rest
  [0x144f78] = start + the position where the last mix began, [0x144f74] = 0x10. [obs: r260]
  [reg]
- [0x144f94] is a Watcom heap variable (FUN_000b4196), not mixer state. [static]
- The DMA clock (which half the card plays) is environment (audio.dmaHalf, advanced by
  audio.pitInterrupt). In the breakpoint-driven DOSBox captures it follows host time, not
  emulated time: p000 shows five mixes in six consecutive PIT interrupts (nominally one half
  buffer = 1024 frames / 11025 Hz = 93 ms = 18.6 PIT periods), and at r260 checkpoint 130 the
  sample started 124 PIT periods earlier had had its 7 mixes and at least one more. [obs] So
  completion times in captures are not reproducible; the reference provider uses the nominal
  93 ms [approx], with the half word 0 at each DMA start [?] and [dig+0x38] taken from
  [0x1fe370]. [0x1fe370] / [0x1fe378] at rest therefore depend on the clock and are the only
  DIG bytes the replay excludes. In r260 all samples (passes 0, 126, 241: three-loop 0x850
  bytes at 13000 / 11025 Hz, 0x1ddc bytes at 11050 Hz) finish before the next checkpoint and
  before the next channel choice under both clocks. [reg]
- XMIDI service 0xb0cc0 (ported, xmidi.js): per 120 Hz period and playing sequence (8 records
  of 0x718 bytes from 0x404040; driver facts installed by installMdiDriver): +0x34++, tempo
  error +0x58 += tempo % (+0x48); per 100: queued note releases (+0x554 count, +0x558 channel,
  +0x5d8 key, +0x658 time), interval countdown +0x30, at <= 0 the events up to the next delay
  byte (meta 0x2f / 0x51 / 0x58, System Exclusive, channel messages through FUN_000b0350,
  note-on queueing with its varlen duration), then the beat count (+0x6c += +0x68 against
  +0x70; +0x5c beat, +0x60 measure). FUN_000b0350 logs controllers into +0xd4 (FUN_000b0180),
  handles the XMIDI controllers (0x73 indirect, 0x74/0x75 FOR/NEXT, 0x76 beat reset, 0x77
  trigger -> callback [seq+0x20](seq, channel, value), 0x6d branch) and sends the rest to the
  driver (output: audio.midiMessage). AIL_branch_index FUN_000b29c0: RBRN marker lookup,
  pointer = EVNT + 8 + offset, countdown 0, FOR counts -1 (with [0x1fe2f0] = 0). [static]
  [reg: HSEQUENCE byte-exact at all r260 checkpoints]
- Level 1's sequence: controller 119 every 480 intervals (4 s); value 0 except before each
  marker definition (controller 120 = n) where it is n (branch to the next position), and at
  the end 18 (loop back to marker 18); also 6 at 23038 and 13 at 32638. At the r260 start the
  countdown is 101 with the pointer at EVNT + 0x3d (delays 0x7f 0x7f 0x06 follow), so the
  first trigger is the 361st period: [0x11de8e] = 1 between checkpoints 10 (period 187) and 20
  (period 370), as observed. [static] [obs] [reg]
- Trigger callback FUN_0002314e (sound.js): [0x11de8e] = 1 (never read: its only relocated
  reference is this store); a branch queued by FUN_000231a8 ([0x11de7c], marker [0x1e489a]) is
  taken and the queue cleared, else a non-zero value is the marker. [static]
- Not ported (gated): the end of a sequence (AIL_stop_sequence), channel locks (controller
  0x6e), beat / prefix / end callbacks, event traps, stereo or 16-bit sample sources, sample
  callbacks, the remaining XMIDI API (init/start/stop/end/volume stay environment calls, so a
  ported level start does not yet write the HSEQUENCE record).
- Captures wanted: (1) capture_run variant that also records at every stop the dword at live
  0x342154 (slot-2 accumulator; schedule entry [tick, elapsed, acc]: tests/unit/replay.js then
  delivers the PIT interrupts before every step exactly) and, while a sample plays, the
  HSAMPLE status/position (live 0x84c03c + i*0x894, +0x14); (2) a run with DOSBox sound
  output disabled / non-adaptive mixer to test whether the DMA then follows emulated time
  (would turn the nominal DMA clock into a checked model).

## Run r500: target-scan distance, in-step ticks (src/game/subsys/targeting.js, tests/unit/replay500.test.js)

- Target scans (units 0x778d4, objects 0x77781, critters 0x77ad6): the cone tests reached
  through [0xf40ac] modify AX in place before jumping to the distance code (0x7793d / 0x777cf /
  0x77b3d): the variants at 0x7799a / 0x779af (and 0x77829 / 0x7783e, 0x77b9b / 0x77bb0) take
  |AX|, the one at 0x779d9 (0x77868, 0x77bda) negates AX; the others leave it. The distance
  squares the low byte of AX SAR 3 (rounding toward minus infinity) with the modified AX, while
  dy is reloaded from the records. So a candidate a few pixels to the left gets a smaller
  distance under the |AX| cones (e.g. dx = -4, dy = -8: (0)^2 + (-1)^2 = 1 -> sqrt table 1, the
  raw dx would give 2). The port used the unmodified dx. [static] [oracle: do_robots (whole
  step) under Unicorn on the port's state of r500 passes 186..189: pass 188 differed only in the
  LOS scratch 0xf3e93/0xf3e9f/0xf3ea9/0xf3eab of the last trace (FUN_0006c9ad, unit 0x10 /
  critter 0x13), exact after the fix] [reg: tests/unit/replay500.test.js, incl. a synthetic
  findCritter case and its control]
- With that fix r500 replays strictly to pass 449 and stops in pass 451 at the order-0xc fire path
  0x7a95f, the pass in which the original executed it (watch.json); unit 10's boarding of object 11
  by loop head 250 (divergence 3 of the earlier replay) was a consequence of the same scan
  difference. The rest of targeting.js was audited against the listing (gathers 0x776d3 /
  0x77728 / 0x77a7d, skip filters, LOS FUN_0006c935 / 0006c9ad / 0006ca27, FUN_0006cdcc,
  FUN_0005f36d, line set-up 0x6caef and the three steppers): no further difference. [static]
- Remaining r500 checkpoint differences (all classified, exact counts in the test) [reg]:
  - S(0x129dac) (speech clock, FUN_0002cebe copies [0xf3f13] at 0x2cee9) from pass 6, and
    S(0x10cbfe) at loop heads 250 / 370 (FUN_00036b19 copies [0x10cbfa] at 0x36b1f), one lower in
    the port: in passes 6, 249 and 369 a 70 Hz tick fires inside step 0x170a2 (FUN_00036b19,
    panel update; the speech start is reached from it) before those reads. The run records the
    counter only at the CALL sites, so the tick appears at 0x17114 and the port takes it after
    the step. Moving those ticks before the step makes both bytes exact; in passes 99 and 349 a
    tick also fell inside the step but after the read at 0x36b1f (moving them breaks loop heads
    100 / 350). So the position inside a step varies and is not derivable from the schedule; the
    slot-2 accumulator (recorded by newer runs) gives the PIT phase at the step start, not the
    instruction where the tick lands. [obs: r500 schedule; reg]
  - Loop heads 20, 270, 360: a sample still playing in the port (HSAMPLE status 4, position
    +0x14, mixer statics [0x144f74] / [0x144f78]) that the original had finished: the DMA clock
    (host time in the captures, see "Miles timer interrupt" above). Not the PIT placement of
    this pre-accumulator run (at most 2 PIT interrupts late): the original is ~0x2000 source
    bytes (about 7 mixes) ahead; with a DMA half period of 35 ms instead of the nominal
    92.88 ms loop heads 20 and 270 become exact, 360 still is not. [obs: replay with
    referenceAudio({dmaHalfUs})]
- Capture wanted for the in-step ticks: capture_run.py now logs watch hits as (pass, address,
  [0xfe96a], slot-2 accumulator). A run with WATCH=2cee9,36b1f (plus 7a95f, 61fae as landmarks)
  and SAMPLES=1 gives the tick count at both reads and the HSAMPLE states per stop; the port
  would then need an env.timing hook at those two reads (ticks due before the read), since
  step boundaries alone cannot place them.

## Sound output: mixer PCM, DMA copy, host playback (src/game/miles.js, src/host/sound.js, src/ui/audio.js)

- DIG service 0xadd10 per mix: FUN_000bd47e clears the build buffer ([dig+0x4c] bytes from
  [dig+0x50]: REP STOSB of n & 3, REP STOSD of n >> 2), the mixer FUN_000bd1d0 adds every
  playing HSAMPLE, then FUN_000bd3eb(dig, [0x1fe370] ^ 1) (XOR SI,1: the half the card plays
  next) copies it into the DMA half. The DIG install (0xaeb5e) and shutdown (0xae4ec, only with
  the DMA running) clear it and copy silence into both halves. [static]
- Mixer routines (table 0xbb5a4, index = mixer flags; entered with ESI = [0x144f78], EDI =
  build position, EDX = HSAMPLE + 0x48, EAX = EBX = 0, ECX = 0x80000000): loop CMP ESI,
  [0x144f7c] / JNC; AL = [ESI]; advance (INC ESI, or ADD ECX,[0x144f88] / ADC ESI,[0x144f8c]);
  add to the dword accumulators; EDI += 4 (mono out) / 8 (stereo out); CMP EDI,[0x144f84] / JC.
  The byte is read before the advance. Flag 0x40: [EDX + AL*4] into [EDI], [EDX + AL*4 + 0x400]
  into [EDI+4] (the sample's scale tables +0x48 / +0x448). Without 0x40 (sample volume 0x7f,
  master 0x7f, pan 0x40): MOVSX AX with AH = byte (XOR 0x8000 unless flag 0x10 signed), into
  both channels. Read and ported: 0x00 0xbc3e2, 0x01 0xbc403, 0x10 0xbc53e, 0x11 0xbc55a, 0x20
  0xbc65a, 0x21 0xbc686, 0x30 0xbc820, 0x31 0xbc847, 0x40 0xbc9a6, 0x41 0xbc9c2, 0x60 0xbcd40,
  0x61 0xbcd67; table entries 0x50..0x57 and 0x70..0x77 are 0 (signed 8-bit data with scaling
  goes through the tables, flag 0x10 is not set then). Stereo and 16-bit sources stay gated.
  [static]
- Copy routines (table 0xbb3a4, index = [dig+0x1c] & 0xf | 0x10 stereo out | 0x20 16-bit out |
  0x40 more than one sample mixed | 8 with driver flag 0x20; ECX = [dig+0x48] frames, ESI = the
  build buffer, EDI = [dig+0x2c + half*4]): 8-bit output byte = bits 8..15 of (acc ^ 0x8000);
  with 0x40 the accumulator is clamped to -0x8000..0x7fff first (0xbbab7 mono, 0xbbb0c stereo);
  without (0xbb7a4 mono, 0xbb7c1 stereo) it is not, so one sample never clips. Stereo stores
  the word (right << 8 | left). The DMA buffer is the driver's (DOS memory), so the bytes are
  output (audio.dmaWrite). [dig+0x48] = 0x400 assumed (frames per build buffer) [?]. [static]
- Verification [reg: tests/unit/mixer.test.js]: every mix between two segment stops of p000 (7),
  p001 (6), p400 (14) and select_move seg_205 (8) reproduced by one DIG service call on the
  earlier stop: build buffer (0x2000 bytes), all 16 HSAMPLE records, mixer statics
  0x144f74..0x144f93 and service variables 0x1fe364..0x1fe37b byte-exact at the later stop.
  Covers routine 0x61 (13000 Hz, volume 10, pan 64, three loops, loop restarts inside a mix,
  end with status 2), 0x41 at pan 0 (silent right channel) and at volume 0x7f pan 64, and the
  empty mixes after a sample. Negative controls: stale accumulators present (clear needed), a
  changed table entry, swapped tables, position + 1, rate 13001, output rate 11000, mono output
  format. Every captured mix has one sample ([0x1fe378] = 1), so accumulation of several
  samples and the clamping copies are [static] only. Capture wanted: two samples at once (e.g.
  an ambient sample plus speech: select_move-like order while random_atmosphere plays), the
  build buffer at a stop right after such a mix.
- Boot: at the start-level call the build buffer is zero in the capture; the port now clears it
  at the DIG install as the original does (before: 6323 stale UniVBE-image bytes in the heap
  exclusion class, tests/unit/bootlevel.test.js HIDDEN_LEVEL_CALL heap 20617 -> 14294). [reg]
- Host output (src/host/sound.js, not game code): the sound card plays the DMA buffer at the
  reference DMA clock's position (audio.dmaPosition: half and microseconds into it; 1024 frames
  per 92.88 ms half = 11025 Hz), silent while stopped; rendered per PIT interval in simulated
  time at the AudioContext rate, zero-order hold [approx: output stage, no DAC filter]. The
  provider wraps referenceAudio and only observes: a 130-pass r260 replay with it is identical
  to one without over the whole memory [reg: replay.test.js]. Browser: AudioContext on the
  "Enable sound" click, AudioWorklet (ScriptProcessor fallback) with a 150 ms prebuffer and a
  600 ms cap, mute toggle and mute while the tab is hidden; no host volume (the game's volumes
  are in the PCM). [reg: tests/browser/run.mjs, headless Chromium renders at 48000 Hz]
- XMIDI sequence API, now ported (src/game/xmidi.js; wrappers 0xa29bd.. in src/game/ail.js
  LIB) [static]: AIL_allocate_sequence_handle 0xb1ed0 (first record with status 1 of the
  [mdi+0x1c] records from [mdi+0x18]; status 2, reset 0xb0ba0, end callback 0; none: "Out of
  sequence handles\n"); release 0xb1f50 (stop through the wrapper, status 1); AIL_init_sequence
  0xb1f70 (status 2; FUN_000afec0 finds FORM XMID n in FORM XDIR + CAT XMID with strncmp
  0x9f5f5; chunk pointers TIMB +8, RBRN +0xc, EVNT +0x10; no EVNT or no sequence: "Invalid XMIDI
  sequence\n" and 0; callbacks 0, loop count 1, reset, volume = target = [0x1fe2e8], tempo 100,
  event pointer EVNT + 8; the TIMB chunk (at most 0x200 bytes) copied to 0x1fe3b0; with a
  timbre callback [mdi+0x1a4] (0 after the install, 0xb19dd) it would filter the list; a
  non-empty list goes to the driver's buffer and function 0x503 installs the timbres; status 0
  from the driver formats "Driver could not install timbre bank %u, patch %u\n" and returns -1);
  AIL_start_sequence 0xb2360 (stop, reset, status 4, pointer EVNT + 8); AIL_stop_sequence
  0xb23a0 (status 4 only: status 8, FUN_000b07e0 releases the queued notes through 0xb0350 and
  waits AIL_delay(3) when it released any outside the interrupt, then per channel with a
  logged value >= 0x40: sustain off, protection [mdi+0x20+ch*4] = 0, controller 0x70 off,
  AIL_release_channel for a lock (gated)); AIL_end_sequence 0xb2500 (stop, status 2, end
  callback); AIL_set_sequence_volume 0xb25c0 (target, ramp period ms * 1000 / |delta|, or at
  once, then the controller-7 values again via 0xb0c80); AIL_set_XMIDI_master_volume 0xb2690
  ([mdi+0x1b0], controller-7 refresh of every playing sequence); AIL_register_trigger_callback
  0xb2a70. The MDI install marks the 8 records free with the driver pointer (0xb19a3). The XMIDI
  service's end of the last loop (0xb0f05: loop count back to 1, stop, status 2, end callback)
  and the note queue overflow (0xb11ea: "Internal note queue overflow\n", stop, status 2, the
  service returns at once) are ported too.
- Verification: after level_load + level_start from the level_load entry capture the 8
  HSEQUENCE records equal the level_start exit except the playback progress of record 0
  (pointer, countdown, interval counter 116, beat state, controller log, note queue) that the
  original's timer interrupt had advanced; status 4, chunk pointers, trigger callback 0x2314e,
  volume/tempo state and channel map are exact [reg: level.test.js, with a negative control on
  the default volume preference]. The boot comparisons hide fewer bytes (start-level call: ail
  178 -> 150, heap 14294 -> 14248; chain: ail 186 -> 142, heap 13567 -> 12256) [reg]. With the
  API ported, a booted session plays the level music: 140 MIDI channel messages in the first 451
  strict passes of level 1 (before the known stop at the fire path 0x7a95f). The level loads
  two sequences, each with a TIMB list (driver function 0x503 twice).
- .MDI driver function 0x503 (SBPRO2.MDI 0x3f54) [static: 16-bit disassembly of the install's
  driver file]: for each (patch, bank) of the list it looks the timbre up in the GTL file the
  library named (function 0x501 opens the name at driver offset 0x2f0: SAMPLE.AD or
  SAMPLE.OPL, identical files in the install), reads 0x200 bytes at its offset and installs it
  (0x2f15); status 0 only when the file is not open. The environment answers status 1 [?: not
  observed].

## Sound output: the SBPRO2.MDI driver and the OPL3 (src/host/sbpro2.js, opl3.js, music.js)

- Choice: the music is synthesised by translating the reference setup's .MDI driver itself
  (MDI.INI: DRIVER SBPRO2.MDI, "Creative Labs Sound Blaster Pro (new version)", OPL3), read as
  data from the user's install, on an OPL3 emulation; not a General-MIDI fallback. The driver's
  tables and initial state are loaded from the user's file into a 64 KB image at the file's
  offsets (nothing copied into the repository). Driver traffic comes from the ported library:
  the MDI install's channel resets (0xb1ae0, now emitted as MIDI output by src/game/ail.js),
  AIL_init_sequence's TIMB lists (function 0x503) and the XMIDI service's channel messages.
  In the browser the boot already runs with the sound output, so the driver state (installed
  timbres, controllers) carries into the level as in the original. [static]
- SBPRO2.MDI (0x409d bytes; 16-bit code 0x2a83..0x409c, disassembled with objdump in code16
  mode; CBW at 0x362b is printed "cwtl" by objdump) [static]:
  - Dispatch 0x132: 0x300..0x306 via table 0x10a, 0x500..0x506 via 0x118. 0x305 = ports
    (0x2a83), chip reset 0x2c47 (0x105 = 1 OPL3, 0x104 = 0, registers 1..0xf5 from 0xa3d and
    0x101..0x1f5 from 0xb32), state reset 0x2fe1. 0x501 opens the GTL file named at 0x2f0. 0x502
    walks the message buffer 0x370 (System Exclusive skipped) calling 0x3b54. 0x503 (0x3f54)
    installs every TIMB entry not yet cached (0x2d8b), searching the GTL directory (6-byte
    records patch, bank, offset; end at bank 0xff -> status 0), reading 0x200 bytes to 0x5a2,
    0x2f15 caches it (0xc0 entries: flags 0x133b, bank 0x11bb, patch 0x127b, offset 0x103b,
    32-bit LRU stamps 0xd3b/0xebb from the counter 0xd37; data in 0x1a83..+0x1000, LRU eviction
    0x2de3 with compaction and slot/channel fix-ups).
  - Per MIDI channel (16 bytes each): bend range 0x18f9 (set by controller 6 directly), volume
    0x1909, pan 0x1919, bend 0x1929/0x1939, expression 0x1949, modulation 0x1959, sustain 0x1969,
    controller 0x70 0x1979 (voice protection), timbre 0x1989, bank 0x1999 (controller 0x72),
    program 0x19a9; percussion timbre per key 0x19b9 (bank 127, patch = key).
  - 20 voice slots (status 0x1485, type 0x1499: 0 = 2-op, 3 = 4-op; OPL3 channel 0x14ad,
    MIDI channel 0x14c1, note 0x14d5, key 0x14e9, transposition 0x14fd, velocity scale 0x1511 =
    table 0xc27[vel >> 3] (82..127), sustained 0x1525, update flags 0x1539, last B0 0x154d, key
    bit 0x1561, register images 0x1575..0x18e5). 18 OPL3 channels, owner 0x1a49, round robin
    from 0x1408 (0x3085); stealing 0x36f6 by priority 0x7fff (0xffff with controller 0x70 >= 64)
    minus the channel's voice count. Note on 0x3a2f: channel 10 uses the timbre's byte 2 as the
    note (transposition 0), other channels the key with byte 2 as transposition; timbre size
    0x0e -> 2-op unpack 0x38f1, 0x19 -> 4-op 0x381d (unreachable: SAMPLE.AD has 188 timbres,
    banks 0 and 127, all 2-op; every TIMB entry of every XMI of the install is in it).
  - Register update 0x3184 by flags: 0x80 reg 0x20 (vibrato forced with modulation >= 64), 0x40
    reg 0x40 (level = timbre level x vol / 127 for the operators that follow the volume: the
    carrier, both with additive connection; vol = scale(scale(volume x expression) x velocity
    scale), scale(a) = (a * b * 2 >> 8) + 1 unless 0), 0x20 regs 0x60/0x80, 0x10 0xe0, 0x08 0xc0
    (pan <= 0x1b clears bit 4, >= 0x64 clears bit 5), 0x01 frequency: pitch in 1/16 semitone =
    ((note + transposition - 12 folded into 0..95) << 8 + ((bend - 0x2000) >> 5) x range + 8)
    >> 4, folded into 0..0x5ff; F-number table 0x7fd (12 notes x 16 steps; values >= 0x8000 mean
    the next block), octave table 0x97d (minus 1), note table 0x9dd. A4 = F-number 0x244 block 4
    = 440.0 Hz.
  - Quirks kept: sustain release 0x3b1e passes the slot's note (not the key) to note off, so a
    sustained percussion note stays on; a note with a timbre of another size leaves an active
    slot without voice; all-notes-off uses the slot's note too.
- Verification: no OPL3 register recording of the original exists. tests/unit/opl.test.js
  checks the register stream of notes against values worked out by hand from the disassembly
  and SAMPLE.AD (A4 = 0xa0 0x44 / 0xb0 0x32, timbre bytes in the operator registers, volume 64
  and velocity 1 levels, bend +2 semitones, pan bits, percussion fixed note, round robin,
  sustain), with negative controls [static + reg]. Capture wanted: a DOSBox OPL capture (raw
  register log, e.g. DRO) of level 1 from the level start, with the matching run schedule: the
  driver translation could then be compared register for register.
- OPL3 emulation (src/host/opl3.js) [approx]: written after the published descriptions of the
  YMF262 (log-sine / exponent tables computed by formula, envelope generator rate/shift scheme
  with the 36-bit envelope timer, vibrato/tremolo LFOs, feedback, 2-op FM/AM, A/B outputs);
  rhythm mode and 4-op channels not modelled (the driver does not use them here); fully decayed
  keyed-off channels are skipped (the chip would output 0/-1). Checked: A4 at 440 Hz, block + 1
  = 880 Hz, peak 4084, release to silence. Output at 49716 Hz, linearly interpolated to the
  host rate; level chip / 32768 next to the digital samples [approx: SB Pro mixer balance
  unknown]. Which OPL3 output (A or B) is left on an SB Pro 2 is not known [?]: A = left.
- A booted session plays level 1's music (CA1.XMI etc. with the driver letter 'C'): 1942
  driver messages during the boot (240 install resets, front end), 3 TIMB lists, then the level
  sequence; 25.7 s of level 1 render in 0.7 s of CPU in Node (chip included). The level-1
  track is an F#1 (46 Hz) bass pulse with percussion (claves) at this point. [reg: browser test
  counts the driver traffic]

## Panels on the screen (src/render/panel.js; details: docs/evidence/playfield.md, "Panels")

- The screen outside the 544 x 368 viewport is written only by the panel copy FUN_0002e5df (end
  of the panel step FUN_00036b19) and by the mouse pointer (swap_wait). FUN_0002e6d6 copies main
  panel strip EBX of ECX rows: source [0x129f10] + [0x11fa80 + 4 EBX] (the table is EBX * 0x60),
  destination window offset [0x131cd1 + 4 EBX] + 0x220 (x = 544), bank [0x131371 + EBX] +
  [0x131365] + carry, then per row 24 MOVSD, CMP DI,0 / ADD DI,0x220 / JAE, else bank + 1 (EDI
  is 32-bit: a row running past the window would write outside video memory).
  FUN_0002e746: lower panel [0x129f14] (multiplayer with chat: [0x129f18], always), 0x20 rows of
  136 MOVSD from row [0x12ea0e] = [0xf412c] - 0x20 (set by the panel init 0x2d70e), stride 0x60.
  The listing collapses the MOVSD runs; read from the raw bytes. [static] [reg: full-frame 0 px]
- Strips (EBX, rows, flag): full 0/[0xf412c] (0x12e9ee, exclusive: no other main strip and no
  shift of the strip flags on that path), face/scope 0x2a/0x4a (0x12e9ed, set every pass by
  0x2cd6f), radar 0x120/[0x129eb6] (every pass), radar buttons 0x106/0x18 (0x12e9ec), clock and
  speed button 6/0x18 (0x12e9eb), portrait 0x7a/0xe (0x12e9ea), selection panel 0x90/0x64
  (0x12e9e7, also consumes 0x12e9e9) or the selection bar 0xd0/0xe (0x12e9e9); lower panel
  0x12e9e6. Flags are set to 3 and shifted once per copy: a changed strip is copied in two
  consecutive passes, i.e. onto both pages. [static] [reg: segmented passes and 118 loop-head
  pairs, tests/unit/panel.test.js]
- The panel init 0x2d70e (level start 0x13f75/0x143ca; 0x81d13, 0x81e67, 0x8deba, 0x93d60 from
  menu/keyboard handlers) resets the item caches to -1, sets all copy flags to 3 (0x12e9e8 to 1),
  the layout offsets (SVGA: clock 0x19a/0x1b2/0x1ca, portrait 0x2dc0, selection 0x3600/0x5580,
  radar 0x6c06 with 0x56 x 0x68, rewritten by FUN_00035244 (also called from 0x2d70e, writes
  [0x12a964] at 0x35428): 0x6f71 = row 297 x 17, 64 x 86 in
  level 1), reloads the panel graphics file and points [0x129f10] at its image 0 (the main
  panel buffer is image 0 of that file itself). [static] [obs: level 1 loop heads]
- After the copy FUN_00036b19 selects face block 0 (0x2cc10) and, while [0x11eab4] != 0 and
  that block's speech state != 0, runs the face drawer again with [0xff352] = 0 (0x36c28..):
  speech states 1/2 then write low-res scope rows into the main panel buffer at +0x3f1 (rows 10..
  of the SVGA layout), which no copy of that pass transfers. [static]
- The radar line list 0xf41ec (x, y map pairs, negative x ends; filled by 0x5eefa from
  draw_cursor_type, i.e. the move pointer's path preview) is drawn by FUN_000350d1 into the
  radar only: Bresenham lines 0x34f8f between radar points (tables 0x12a982/0x12c986) and five
  clipped dots 0x35059 in colour [0x12a978 + player] + 4 at the last point. Ported
  (src/game/subsys/panel.js radarLines): 0x34f8f draws from the left end (endpoints swapped
  when x0 > x1), the major-axis count of pixels with the error term starting at half the major
  delta (SHR), then the right end point; equal points draw only that point; colour [0xf41d0]
  (AL), no clipping. [static] [reg: re-running the radar on select_move loop head 205
  reproduces the line pass 204 drew, byte for byte (blink step off); 202/207 idempotent;
  tests/unit/panel.test.js]
- DOSBox frame grabs can be stale: select_move loop heads 201 and 206 (the passes of a mouse
  press/release) show the frame of the previous loop head byte for byte. [obs]

## Miles timer ISR and the AIL API lock; recorded DMA clock (src/game/miles.js, tests/unit/replay.js)

- ISR 0xac376 [static]: re-entered (busy [0x14425e] > 0): EOI only, the interrupt is lost (still
  gated in the port). Otherwise every running slot's accumulator advances and due counts
  0x1441cc grow; after EOI/STI `CMP [0x144262],0 / JG 0xac436`: while the AIL API lock is held
  no callback of slots 0..14 runs (the DIG service, the XMIDI service and the game's 70 Hz
  callback stay due); the BIOS chain of slot 15 is handled either way. The due counts survive
  until the next PIT interrupt without the lock, whose dispatch loop (0xac40c, `while due`) runs
  them all, so a game tick is late, never lost. The lock is FUN_000ac35c / FUN_000ac369
  (thunks 0x9fc12 / 0x9fc17: INC / DEC [0x144262], nothing else); it encloses
  AIL_allocate_sample_handle 0xaed16..0xaed72 (with AIL_init_sample and its scale tables),
  AIL_allocate_sequence_handle 0xb1ed6 and the timer API functions 0xac503..0xacce6.
- [obs: r500b pass 487] random_atmosphere starts a sample in step 0x16942 (HSAMPLE 0 status 2 ->
  4); the stop after it (0x169a3) records the slot-2 accumulator 315 after 9600 with the 70 Hz
  counter unchanged (7): one PIT interrupt fell inside the lock. The next stops keep 7 / 315
  until 0x16c09: 8 / 5315, the following interrupt (no wrap) ran the deferred callback.
- Port: pitInterrupt skips the dispatch while [0x144262] > 0; apiLock / apiUnlock (src/game/
  miles.js) model the lock pair and deliver the PIT interrupts the environment places inside it
  (env.timing.pitInLock); inside the lock only accumulators and due counts change, so the
  position within the locked section does not matter. The run replay derives them from the
  schedule: a wrap of the slot-2 accumulator between two step stops with the same 70 Hz count
  puts (acc_next + 14285 - acc) / 5000 interrupts into the earlier step's lock. [reg:
  replay500b.test.js, with a negative control and an ISR unit case]
- Recorded DMA clock (replay harness, environment): when a run records the HSAMPLE states, the
  card moves to the other half at a PIT interrupt exactly when a playing sample's state in the
  port differs from the state recorded at the stop the interrupts lead to, and keeps mixing
  idly while no sample plays (until the service stops the DMA after the third idle mix; the
  idle mixes show in the mixer flags 0x144f74 = 0x10). With it the HSAMPLE status and position
  equal the recording at all 62000 step stops of r500b, the r500b replay runs strictly through
  all 500 passes and every checkpoint is exact except the three panel-clock bytes of in-step
  ticks. [reg: replay500b.test.js; negative control: the nominal clock leaves HSAMPLE 0 playing
  at loop head 20]
- The 50 r500b checkpoint dumps hold no mixed audio: the build buffer 0x402038..0x404038 is
  zero and no sample plays at any of them, so they add no PCM check; the two-sample mix capture
  stays wanted. [obs]
## Selection HUD pixels (src/render/selection.js; docs/evidence/playfield.md "Selection drawers")

- The selection drawers' pixel output is in the renderer: print_lock (eight lines per squad
  unit, colour (team & 3) * 16 + 0x18, then colour slot team), call_command_select's dashed
  circle (2x2 dots every 23rd Bresenham step, colour CL + 4 = (team & 3) * 16 + 0x18,
  set_team_colours first), target_aquired's marker, the selected / pointed unit names (small
  font, rank icon at the last character + 2) and the select / move pointer shapes. Full frame 0
  mismatching pixels on select_move 199, 200, 202, 205, 207, 210, 220, 240, 260. [reg]
- Line drawers 0x3d673 / 0x3d70d: the horizontal one rejects EBX >= [0xf4108] unsigned (no
  ymin test) and clips x < 0 to 0; the vertical one rejects EAX >= [0xf4104] unsigned and clips
  y < 0 to 0, its bottom clip is a 16-bit SUB CX,BP. [static] [reg]
- target_aquired decrements 0xfe928 after its test and BEFORE drawing; all other writers of
  0xfe928 run earlier in a pass (order clicks under check_hotspots; level init). Every 0x17
  writer calls 0x732a5 (0xfe963 := -1), so 0xfe963 = 0 means the marker was never armed. A
  loop-head 0 is resolved by the previous loop head's value (src/host/session.js records it
  before each pass; tests derive it from the capture sequence). [static] [reg: seg_205 0x17 ->
  0x16 at the call]
- 0x1d59ea (pointer animation) is advanced only by the pointer drawer 0x80f5c before its draw,
  at swap_wait; target_aquired (and 0x4d424) read the unadvanced value. [static] [reg: frame
  207 needs it; segmented passes]
- draw_pointed_name: EAX starts as -10 / -8 and is moved with 16-bit adds, so its high word
  stays 0xffff; the small-font limit compare (0x138dd0 = EAX + 0x80) and the advances are
  32-bit. The rank icon uses the last position stored per character (0x138de1/3): an empty name
  would use a stale one (gated). [static]
- show_current_order's path drawing (0x4d1f7 ff.) runs before do_robots and keeps a phase
  counter 0x13c6fe (DEC, AND 3 after each polyline): not translated, no capture has a selected
  unit with a waypoint chain (capture request in docs/evidence/playfield.md).
- A Session started at select_move loop head 196 with the scenario's mouse events runs strictly
  through the selection and the move order to loop head 246, where do_robots reaches the
  untranslated blocked-leader path 0x631aa; the browser test does the same with real pointer
  events from the ported boot (40 passes after the order, still running). Its trajectory is not
  the capture's (frames differ from loop head 199 on: 570 px at 199, ~150k px at 205 where the
  view scroll differs); the likely cause, not verified, is the session's tick schedule (4 ticks
  per pass, all at swap_wait). [obs]
- After swap_wait, the selection drawers' inputs are written only by input-driven paths (the
  right-click deselect 0x69a31, check_rbut's drag, the keyboard commands from 0x17a01), all
  gated in the simulation; see docs/evidence/playfield.md "Loop-head timing facts". [static]
## Leaving a level, keyboard commands, back to the front end (src/game/subsys/leave.js, src/game/bootlevel.js restartLevel)

- Keyboard: the protected-mode INT 9 handler 0x6e5c7 (src/game/input.js keyEvent) keeps the
  last key word at obj2 0xc00f0 (scan << 8 | character from the one table 0xc00f2, no shift
  table) and the flags 0xc00ea Alt, 0xc00eb Ctrl, 0xc00ec/0xc00ed left/right Shift, 0xc00ee
  either Shift; a break code (or an unknown scan) sets 0xc0c3e = 0xff, the tail stores the last
  character there (Space is taken once per press: 0x17a5a). inkey FUN_0006eb1d reads and clears
  the word. The extended prefix 0xE0 is ignored, so arrows and the editing block arrive as their
  keypad codes. [static]
- The obj2 ring 0xc07ba (indices 0xc0c3a/0xc0c3c) drained by FUN_00047546 is NOT the keyboard:
  its only writer is the IRQ handler 0x4863e of the serial link (installed by FUN_00047ef8;
  16550 IIR [0x134e8e], data [0x134e8a]); the drain copies to the link buffer 0x134eac and is
  skipped unless [0x13c97c] (link type from OPTIONS.CFG) < 2. src/game/pass.js keyboardDrain is
  that serial drain (name kept). [static: tools/xref.py c07ba, 4863e]
- Host contract: key scan codes go with the mouse events into one ordered queue
  (`g.env.input.takeEvents()`), applied at the loop head (runPass) or at the start of a dialog
  frame (runModalFrame); Session.keyEvent(scan); the browser maps KeyboardEvent.code to set-1
  scan codes (src/host/keyboard.js), typematic repeats are sent as make codes. A key and its
  release in the same host frame reach the game together: Ctrl must still be down when the tail
  runs (FUN_0006ea2c reads the flag, not an event). [static]
- Bottom-bar buttons (SVGA hot spot list 0xd07cc; entries 0xd0858, 0xd08bc): FUN_0004cc8a
  (x 66..90, y 374..398) sets [0x10cbf8] = 1, the tail then runs 0x187de (control panel page,
  as F3; gated); FUN_0004cc00, the menu button (x 482..538), sets [0x12e9f7] = 1 and
  [0x1e02b1] = 3, the tail counts it down and at 1 jumps to 0x17eb4 = command 0xf9 (the in-game
  menu). Neither is a level end by the game. [static]
- Tail keyboard dispatch 0x17a01 (AL = character, AH = scan): Esc with [0x1cd2f6] -> 0x1a3a5
  (gated); replay ([0x1a4709] >= 2) ignores keys; Up/Down (AH 0x48/0x50) FUN_0004341b/43471 step
  through the message lines 0x1c4734 (6 x 0x49, [0x1c517b], [0x1c5177] = 0xaa) [ported; the
  message box drawing is a renderer gate]; [0x11587b] -> FUN_0001c1e3 (gated); Space ->
  FUN_00018de1 (select the last pointed unit [0xf3deb] via FUN_00069200; held object / deselect
  gated); Enter (no fort sequence) drops the pointed unit and sets the fort camera
  (FUN_00067a4c, FUN_00012d99) [ported]; Ctrl+R 0x1859f restart the level in place
  (confirmation, 0x5637a, 0x56018; gated), Ctrl+D 0x184c7 (gated); F1..F5 control panel pages
  0x18793/0x187ac/0x187de/0x187c5/0x187f4 (gated); A toggles 0x1d5aba (all units in the view,
  taken by FUN_00068b00 in the next pass: gated at 0x68b0d); M -> 0x17eb4 command 0xf9; L/S
  load/save 0x17f9e/0x1800e (gated); P (left button up) -> command 0xfa pause; Delete (AH 0x53)
  0x1875d (gated); F toggles 0xfe96e when [0x1deb84]. [static] [reg: tests/unit/leave.test.js]
- FUN_0006ea2c (quit keys, called by the tail at 0x1788e, inkey and FUN_00048d64): returns
  nothing while [0xd6877], [0x10d430] or [0x10d431] (set during the dialogs) is set; needs
  Ctrl; Ctrl+W toggles 0xfe96e/0x10d372/0x115e67; Ctrl+H only in multiplayer; Ctrl+Q sets
  [0x10d430] and CF. [static]
- Commands 0xf9/0xfa go through FUN_00046a75 with [0x1436c4] = 1: 0x46bd3 frees the CPU-queue
  entry of the group of unit [0xf4048] (whatever unit that is), then FUN_00046e55 -> 0x472b1
  (0xf9: FUN_00017f57, the in-game menu FUN_0008a832, gated) / 0x471e9 (0xfa: FUN_000180ed
  pause) for this player ([0xf3e0f] = [0xfe91d]; other players 0x48ade/0x48aff gated); nothing
  happens during a fort sequence ([0xf3f68] != 0). [static]
  [Closed since: F1..F5, A, Space (also with a held gun) and the middle button, Delete, M, L / S, P, Ctrl+R and Esc are translated and oracle- or replay-checked ("Leaving a level", "F-keys, panel and bottom-bar buttons ..."); Ctrl+D is a no-op outside multiplayer.]
- Ctrl+Q path 0x178a0: [0x1d5b05] = 1 (level clock stopped), [0xf3db7] = 0, FUN_00017ee0
  (stop samples FUN_000180c4, pointer off, CALL [0xf433c], SVGA: copy the displayed page to
  the draw page through the 1 KB buffer 0x1a4208 FUN_0003dc2c and centre the dialogs
  [0x140f72/76] = 0xa0/0x64), then the confirmation FUN_0008b317 with [0x10d4d2] = [0x10d431] =
  1. Confirmed (CF): [0x1d5f4c] = 0, OPTIONS.CFG written (FUN_0001eae4), [0x11598d] = 0x27,
  FUN_000892cf, JMP 0x13ae4. Cancelled: FUN_00069ab7 (the game's hot spots), flags reset
  (0x1791b), back at 0x17948. [static] [reg]
- FUN_0008b317: box FUN_0008b49a (sprite 0x18c9, two text lines [0x141044]/[0x141048] with
  FUN_0005bd14, hot spots 0x140c74: buttons 0x8ee0e cancel / 0x8edf6 confirm, 0x93de4 inside the
  box, 0x93cc7 outside), one swap, the box again, then a loop: buttons 0x18b2/0x18b3 and
  0x18b0/0x18b1 (pressed while the countdown 0x140f1e / 0x140f1f runs), fly_fade, inkey, three
  iterations without a swap ([0x10d4d3] = 3), Esc -> 0x140f1e = 5, Enter -> 0x140f1f = 5,
  check_hotspots, swap with EAX = 0 (2 ticks); confirmed when 0x140f1f has counted down to 1
  (5 frames after the key), cancelled likewise (then the in-game menu's hot spots 0x140850 are
  copied, as the menu shares this dialog). [static] [reg: frame counts]
- Register facts used: CALL [0xf433c] (0x812b7) after FUN_000180c4 gets AX = the channel count
  [0x11de82] (FUN_000229b5's loop index; EBX is preserved), so the old pointer background is
  restored unless the pointer x equals it (gated); in FUN_000892cf AX = 0x300 (FUN_000825e4 is
  PUSHAD/POPAD), never a pointer x. The dialog swaps' ECX: high word 0 (CX = the cursor x after
  check_hotspots), the pause's ECX = 0x12d8 + frame (FUN_00043518 adds to ECX). [static]
- FUN_000180ed pause (command 0xfa, key P): stop samples, pointer off, FUN_00017ee0, the sign
  0x12d8 + ([0xf3e93] >> 2) at (0x74, 0x5a) (+0x78, +0x5a in SVGA), a loop of fly_fade,
  FUN_00048d64 (after a 3-frame delay [0x115786]), swap with EAX = 3; P resumes (0x18223), Q
  asks FUN_0008b317 and leaves with [0x11598d] = 0x2b. [static] [reg]
- Dialog model: the tail is a generator; a dialog yields at each frame wait ([0xf4348] call)
  and the host resumes it once per frame (src/game/pass.js runModalFrame: input first, then the
  swap: present, the frame's ticks, the wait). The host session takes all ticks of a dialog
  frame at its swap [approx, host]; the DOSBox replays place every tick where the original took
  it (time points, below). The capture shows what that approximation moves: FUN_00017ee0's six
  retrace waits take 5 ticks and its page copy 2 more before the first dialog swap (quit120);
  in the quit path the level clock is already stopped (0x178a5), so nothing reads them, but the
  pause stops the clock only after FUN_00017ee0 (0x1811f): ticks taken at the swap are lost to
  the level clock [obs: pause120, 2 ticks; reg: negative control in
  tests/unit/quitreplay.test.js]. Each dialog frame waits 2 ticks (AL = 0), each pause frame 4
  (AL = 3) [obs]. The port does not draw the dialog boxes (the host shows a hint; g.dialog names
  the dialog).
- Exit codes [0x11598d] before JMP 0x13ae4: 0x15 FUN_00048d64 quit keys, 0x20 inkey quit keys,
  0x27 Ctrl+Q confirmed, 0x28 in-game menu quit, 0x29/0x2a after load/save, 0x2b pause + Q,
  0x2c..0x31 level end (0x1a3a5), 0x18/0x19/0x79 multiplayer/link. [static]
- FUN_000892cf (teardown): fade out (FUN_000825e4), pointer background, black DAC
  (FUN_00082682), back to VGA (FUN_00081c84), the picture [0x1d6323] = loader.lbm
  (FUN_00055c08), the animated corner's backgrounds (FUN_000807a4/807be), [0x1d632f] = 1, a
  swap, the page copy, [0x115668] = 1 and the fade in (FUN_00082505); [0xff352] (2) and the word
  [0xf4108] are restored to their entry values. While [0x115668] is set and the mode is VGA the
  70 Hz callback runs FUN_000807d8 (video memory and VGA register reads only: src/game/timer.js).
  [static] [oracle]
- 0x13ae4 (= src/game/boot-main.js mainLoopHead, the boot's new-game loop head): OPTIONS.CFG
  again, music and samples stopped, ESP reset, the sprite group flags cleared (FUN_0006a302 for
  1..0xfa), the heap pool reset [0xf400c] = [0xf4014] (this is the level's "freeing"), the boot
  sprite groups 0xd5940, FUN_00076631; [0x1e02b7] = 1 skips the logo and films; JMP 0x5130d
  front end (menu sprite groups again because [0x1d633e] = 0, sound restart at 0x5622 with the
  menu samples and tune 1). New Game: [0x138990] = 1 now, so no briefing film. Then 0x5637a,
  0x56018 as at the first start. [static] [oracle]
- Port: Session.pass() returns 'modal' while a dialog runs and 'exit' when the level was left;
  Session.restartFrames(opts) (src/game/bootlevel.js restartLevelFrames; restart() runs it to the
  end, by default with the New Game click at the first menu-ready frame) runs FUN_0001eae4,
  FUN_000892cf, mainLoopHead, the front end and the level set-up. The browser drives it with the
  player's input on the drawn menu (src/host/frontend.js; the section "Front end on the screen");
  the replay below clicks as the capture did, at the first ready menu pass. It needs the boot's
  environment (Session option env: DOS state with OPTIONS.CFG in the
  write overlay, VBE answers, Miles driver loaders). The retrace calibration [0xf3d8d] the
  teardown's switch to VGA measures is 0x34 [obs: quit120 and two earlier runs; it stays through
  the front end and level_load], the level start's 0x10 as at the first start [obs: quit120
  new0]: RETRACE.teardown / RETRACE.start.
- Evidence so far [oracle]: tools/oracle/emu_m2.py now starts inside the game (--start-mem a run
  dump --lo 21f000 --entry 14741 --ingame, raw make/break keys, --stop ADDR#N). From r260 loop
  head 100 with Ctrl+Q, Enter and the New Game click it runs the original through the dialog,
  the teardown, the front end and the level set-up to the new level's first loop head.
  tools/dev/quit_oracle_cmp.mjs runs the port with the same input (Enter in the same dialog
  frame: 9 dialog frames, so the page flips agree). Right after the teardown (0x13ae4) 1583
  bytes differ, all in timer counters, the stack, Miles state, the pixel inputs (pointer
  save-under 0xf4870, page-copy buffer 0x1a4208), the BIOS output byte 0x1e6491, the DPMI
  header 0x855000 and a selector fixup; pages, display start, bank, pointer state and every
  game variable agree. At the new level's first loop head 8684 bytes
  differ, all in timer counters, the stack, Miles state (0x143c..0x144f, 0x1fe3xx, 0x404xxx,
  0x84cxxx), the pointer save-under 0xf4870 and the page-copy buffer 0x1a45c8 (pixels: video
  memory in the oracle, the session's frame in the port), DOS handle 0x139910, the DPMI free
  header 0x855000, the heap sentinel 0x853ffc, the retrace word 0xf3d8d and one selector fixup
  in the code (0x6e4dd). At the start-level call the oracle's menu samples are missing: its
  fopen of the effects list fails (the Watcom stream list lives in DPMI block 0x19f000, outside
  the run dumps), so that comparison is not evidence for the front end. [oracle]
- Level end by the game (not reached in strict play yet: the fort sequence stops at step 3,
  0x13495 fort blast damage, and team defeat 0x1a86e first): do_fort_sequence's step 0xaa
  resets ESP and jumps to 0x1a3a5 (gate kept at 0x126d8). 0x1a3a5 [static]: [0x1d5f4c] = 0,
  music fade (FUN_0002340e), samples stopped, pointer off, FUN_00069f5b; multiplayer
  -> FUN_00088b36, code 0x2c, 0x13b1c. Own fort taken ([0xfe933] = [0xfe91d] + 1): defeat film
  (FUN_0008a630, [0x1dfc81] rotates), music 4, FUN_0008967a (mission report; CF -> code 0x2e,
  0x13ae4), else with [0x10d40e] code 0x30 -> 0x13ae4, with [0xff381] (1 in the reference
  runs) JMP 0x55cec = New Game with the same level, else code 0x2e. Enemy fort taken: level 20
  -> two end films, code 0x2f; else a film depending on whether the next level's planet
  ([0xd2402 + level * 0xf0]) changes, music 3, FUN_000894d8 (results), with [0xff381]
  [0xf3d63] + 1 and JMP 0x55cec (the next level through New Game; level init for level 2+ is
  not verified), without it code 0x30 -> 0x13ae4. [0x1cd2f6] (demo) -> 0x1a717. [static]
- DOSBox capture of the way out (tools/dosbox/capture_quit.py; local/captures/quit/quit120,
  esc120, pause120; tests/unit/quitreplay.test.js, tests/unit/quitreplay.js). Idle level 1 run
  freely to loop head 119; from there every stop is logged in order: the main-loop call sites,
  the dialog / pause / teardown / front-end / level-start sites, the frame waits (retrace waits'
  RETs, the swap waits after their loop, AIL_delay's RET), the INT 9 handler after IN AL,0x60
  (0x6e5d4: AL, pass, last site) and the INT 33h callback (0x11ec3), each with [0xfe96a],
  [0xfe96d], the slot-2 accumulator, [0xf3f13], the playing HSAMPLEs, the whole Miles timer table
  (status, accumulators, periods, due counts, PIT period) and the head of sequence record
  0x404040; dumps at loop heads 119/120, 0x8b317, the STC 0x8b47e (CLC 0x8b480 for Esc),
  0x892cf, 0x17916, 0x13ae4, 0x5130d, the first 0x5159c, 0x55e16, 0x56018 and the new level's
  loop heads 0..2 (pause: 0x180ed, 0x18223, loop heads 121..123). Keys go in while paused
  (/input/sequence {key, pressed}); the INT 9 log shows KBD_leftctrl, KBD_q, KBD_enter, KBD_esc,
  KBD_p arriving as 1d 10 / 90 9d / 1c 9c (01 81, 19 99), those of pass 120 at its loop head
  before any step [obs]. The New Game click: a move (+1 mickey after the warp: CX 0x220) at the
  first ready menu pass (fade done, menu hot spots, pointer on), the press at the next pass;
  the press alone starts the game (the menu leaves its loop after that pass's swap), the release
  arrives during level_load [obs]. Breakpoint stops freeze emulated time; with ~200 breakpoints
  the heavy debugger runs the loaders slowly, so the script waits up to 20 minutes per stop and
  removes the main-loop breakpoints between 0x892cf and 0x56018.
- The replay (tests/unit/quitreplay.js): the run's loop head 119 as the start, planned passes
  as tests/unit/replay.js (tick schedule, INT 9 deliveries at the loop head), then from the leave
  path's first time point (0x178a0 Ctrl+Q, 0x180ed pause) a cursor over the stops: every time
  point the translated code passes (src/game/timepoint.js: dialog swap calls and returns, exits,
  0x892cf, 0x17916, 0x13ae4, 0x5130d, the menu loop 0x5159c and its check_hotspots call 0x515c6,
  0x55e16, 0x56018, FUN_00081c84's level-clock stop/restart 0x81c9b/0x81d36, the pause's
  0x1811f/0x18249, the AIL wrapper entries of start/end sample and start/stop/end sequence), each
  retrace wait, swap wait and AIL_delay moves the cursor to the original's next stop there:
  the ticks between (recorded counters minus the port's), the logged key and mouse interrupts in
  order, then the PIT interrupts that make every running Miles timer's accumulator equal to the
  recorded one; when the stop shows timer callbacks still due, the last of them fell inside an
  AIL API lock between the stops (quit120 stop 779, inside the front end's sequence restart)
  [obs]. Where the code resets or reads a tick counter without a recorded stop (0x513c6,
  0x13e0b, 0x14360, 0x2cee9 / 0x36b1f inside steps) the counters at the next stop place the
  ticks; the 70 Hz timer's release (AIL_release_timer_handle) takes the ticks before it.
  AIL_start_sequence's status store 0xb2381: when the next stop's sequence head counts one
  service period less than the MIDI timer ran in the gap, the first period came before the store
  (quit120 between stops 1564 and 1565, the level music) [obs: sq +0x34]. That rule and the
  API-lock rule are steered by the next stop's recorded state (like tests/unit/replay.js
  recordedDmaClock), not predicted: where they fired is asserted (lock: before stops 779 and
  1952; status store: stop 1564). Every cursor move checks [0xfe96a] and [0xf3f13] against the
  stop (no difference in any run). The recorded sequence head differs from the port's at one
  intermediate stop: quit120 stop 1585 in level_start, record +0x38 0x7b in the port, 0x7c in
  the original; equal again at the next stops and at every dump [?: not explained].
- Result [reg: tests/unit/quitreplay.test.js]: quit120 (Ctrl+Q at loop head 120, Enter at the
  fourth dialog swap, New Game) runs strictly through the 10 dialog frames, the teardown, the
  front end, the level set-up and the new level's passes 0..1; esc120 and pause120 to loop head
  123. Every dump (13 + 6 + 6) equals the original byte for byte over 0x21f000..0x860000 except
  the replay exclusions (stack in use, audio output, DMA-clock words) and these classes, whose
  hidden bytes are asserted per dump: the pointer save-under (256, pixels from video memory),
  the page-copy piece 0x1a4208 (1 KB of video memory pixels; the game reuses its first bytes
  later), the VGA register bytes 0xfe96f..0xfe975 (hardware state the VGA pointer redraw and the
  loading-picture tick read), the run-time stack 0x3fd64a.. (deeper frames at 0x56018), the
  unmodelled Watcom stdio (heap blocks 0x407880..0x40a000 holding fread buffers of COPTIONS.XMI,
  SFX.LST, JFX.LST, CLICK5R.RAW [obs], and the library's heap pointers 0x143cba..0x143cd5) and
  the mixer's last-call statics 0x144f78..0x144f93 at 0x55e16..new0 (which click sample the last
  mix handled: the DMA clock, host time in the captures). The VGA DAC at the new level's loop
  head 0 (both upload paths of the port) equals the DAC read from DOSBox (black: the fade-in
  starts later). No translation error was found in
  leave.js, the dialogs, the teardown, the front end or the level set-up. What the capture
  changed in the port: RETRACE.teardown (0x34, was RETRACE.load 0x1c); the environment facts
  of the front end's sound restart (src/game/boot-input.js withMdiImage: the MIDI driver loader
  reads SBPRO2.MDI into the heap block of the sequence records at 0x404040, and the uninstall's
  free writes the run-time's free-list links 0x402028 over the first record's +0/+4, so the
  later AIL_end_sequence takes its stop path [obs: stops 642..644, return addresses 0xb251c,
  0xb1f5f]; optional, the host does not pass the file); src/game/ail.js restoreDriverLinks for
  memory images without the DPMI block (service timer handles, descriptor shutdown callbacks)
  and the held driver handle 6 in the replay's DOS model; time points (no effect without a
  recorded environment).
- Still approximate on this path: in the host session the dialog/teardown/front-end ticks
  (taken at swaps / frames; in the browser a frame wait of the front end is one tick of host
  time, src/host/frontend.js) and the
  pixel inputs (pointer save-under and page copy from the last rendered frame); the tick
  placement inside steps 0x170a2 / speech start outside the replays (as tests/unit/replay500).
  Not covered by the capture: Ctrl+Q from the pause (code 0x2b), quit with a playing sample at
  the dialog, the in-game menu.

## In-game oracle runs: SVGA frames, loop-head events (tools/oracle/emu_m2.py, tools/dev/ingame_oracle.mjs)

- Evidence tag **[oracle]**: the original run under Unicorn (tools/oracle/emu_m2.py, dev tool,
  never run by the tests) from a run capture's loop-head dump (`--start-mem
  local/captures/runs/r260/dump100.bin --lo 21f000 --entry 14741 --ingame --svga`). Values the
  tests use (frame sha256, memory bytes) are copied into them with this tag.
- `--svga`: 2 MB of linear video memory behind the 64 KB window 0xa0000. The bank switch
  FUN_00037bb1 (VESA chipset 0x1b, 0x38041) reaches the BIOS through int386 (FUN_0009ef70 with
  INT 10h/4F05, BX = window 0 then 1, DX = bank in units of the mode's 64 KB granularity
  [static] [obs: VBE_MODEINFO of the level_start capture: granularity 64, window 64 KB at
  0xa000]); the model flushes and reloads the window on a bank change. The displayed page is the
  bank [0x131369] (pages at banks 0 and 4). `--vram FILE` seeds both pages with the port's frame
  of the dump's loop head (`node tools/dev/ingame_oracle.mjs vram`): the panel strips the game
  copies only when they change would otherwise be empty. `--svgasnap ADDR#N` saves the displayed
  page (640x400 indices + DAC), `--snapn ADDR#N` the capture range.
- Loop-head events `L<k>:mouse:AX,BX,CX,DX` / `L<k>:make:SCAN` go in at the k-th execution of
  0x14741 before its first instruction (the emulation stops there, delivers, resumes; hooks at
  the loop head skip their second call), as the DOSBox scenario captures deliver them.
  tools/dev/ingame_oracle.mjs runs the port's Session with the same events (tests/unit/ingame.js)
  and diffs memory and frames. In every scenario below the port's memory equals the oracle's
  outside timer counters (0xf3f13, 0x10cbfa/fe, speech tick 0x129dac, ...), the stack, the
  pointer save-under, the BIOS byte 0x1e6491 and the Miles state (the oracle stubs the driver:
  mixer buffer 0x402038.., channel table 0x1e47ac, HSAMPLEs 0x84c0xx) [oracle].
- `--files-out DIR`: files the game creates or writes (INT 21h 3Ch/6Ch create, 40h) are kept in
  memory and written to DIR (never to the game folder); a file written in the run is read back
  from memory.

## Production: the building panel (src/game/subsys/building.js)

- A left click on open ground without a selection (0x685a4): FUN_00028da6 finds the building
  under the cursor's map position (records 0x17c0d8: x/y words, +4 type, +0x1c alive, size from
  the type record 0xd6120 + type * 0x4a: +0x30 * 16 wide, [+0x38] high). An own building
  ([[+0x1e] + 8] = team) opens its panel: [0x11eab4] = record, 0x11ed82/83 = 0, FUN_000686d4
  centres the view (target scroll 0xf3ce3/5 = x - 0x60 - 0xa0 - 0x40, y - 0x30 - 0x64 - 0x28
  - 0x20), FUN_00025c29 (box origin 0x1e50f8/fc = building - 0x60/0x30, FUN_00025b06 into
  0x1e50dc/e0; forts and factories start speech state 3 / 0x5e). A type-8 building sets
  [0x10cbed] = 500. Otherwise a drag box starts (below). [static] [oracle: fac3]
- draw_building_box 0x25974 every pass while [0x11eab4] != 0: countdowns 0x11ee01 and
  0x1e50e4 (closing), off the screen for 0x11 passes closes it (FUN_00025b47 -> 0x26950), a
  building lost to another team closes it; then frame 0x1256 and planet 0x761, the kind icon
  0x1257/58/59, the status label (0x125b "Select", 0x125c producing, 0x125d queued; blinking
  variant with [0xf3d07] bit 1), the time label (production counter +0x22 / rate (0x41c81) /
  0x11 / 0x3c, "m:ss" capped 9:59, or the item's full time from its value FUN_00097028 * 0xdd /
  [0xf3d81]; rate 0: the text 0x11edbb), the state label 0x11ed78, the portrait (FUN_00026569:
  the face image [0x11f8b0] turned into the planar sprite 0x1ee5ac (FUN_0005f7bb) and made
  linear by [0xf4370] = FUN_0003c5e1 through the scratch 0x1e6898, drawn as sprite slot 0x2a,
  grey remap 0x50.. unless producing), the unit count, Cancel/Ok (0x125e/f, 0x1260/1 or
  0x126e), the arrows (0x1262/3, 0x1264/5, only while nothing is produced), the progress bar
  0x1267 clipped by lowering [0xf4108], the item's name sprite (table 0x11edd9 by its place in
  0x11edc5; "Flamer" renamed "Pyros" in the item record), rank stars 0x1271 by +0xc, the limit
  signs (FUN_000276bf unit limit, FUN_00027748 four guns in the region). Items whose weapon class
  has [0x11ead8 + class * 4] != 0 (vehicles, guns) are previewed by 0x270e6: a unit record at
  0x1e5798 put into a fresh sprite list (robot-carried guns through the unit sprite producer
  0x7b8cb, vehicles through the composite builder 0x7c8df) and drawn with do_sprite_list; it
  resets [0xf4010]/[0xf401c] afterwards. [static] [oracle: fac3 frames 13..46, 0 px]
- Clicks while the panel is open (FUN_00068831): inside the box (0x70 x 0x4e) FUN_0002660b:
  Ok (0x43..0x69, 0x3e..0x4c) or the portrait (6..0x31, 0x16..0x3b) -> 0x267d1/0x267ec: with no
  item running and the gun limit not reached, [0x1e50e4] = 0x16 (closes after 0x16 passes),
  command 0xff starts item [0x11ed7f], computer message 4 (FUN_000463b2 -> FUN_000238b3
  "comp%2.2i.raw"), the item's speech (random of 0x11eb28); Cancel (0x43..0x69, 0x2f..0x3d)
  stops the running item (message 5, command 0xff with item 0xff) or closes the panel; the
  arrows (0x35..0x3d at 0x15..0x1c / 0x41..0x48) step through the list 0x11edc5 up to 0x20
  times to the next item available to the building (tier byte +0x49/+0x4a/+0x4b of the item
  record by building type 1 / factory / fort factory, times 1000 <= the building's level +0xc,
  used, first unit kind's weapon class in the type's class list); elsewhere in the box the box
  is dragged (FUN_00026708, 0x11ed81, ended by check_drag_building_box). A click outside closes
  the panel (FUN_00026950: an item chosen while none runs is started first). [static]
  [oracle: fac3: Cancel, two down arrows (Grunt -> Jeep), Ok]
- Command 0xff (0x470a1): building = 0x17c0d8 + word [0xf4048], team [0xf3e11] must own it;
  item 0xff stops (+0x40 = +7, +7 = 0xff, +0x2a = +0x26 - +0x22 (time left), +0x22 = 0, byte
  +0xa = 0); another item: +7 = item, +0x2a = 0 unless it resumes +0x40 (or the owner is team 1),
  FUN_00041710 production time, +0x2a = 0. Type 1 is gated (0x47100). [static] [oracle]
- Gated: the placement preview (EBP = 0x12345678), damaged buildings' percentage (0x26bbc),
  queued items (+0x4b, command 0xf7, 0x26888), type 0x24 previews, replay recording of panel
  events ([0x1a4709] = 1), production completing (draw.js 'production complete', the unit
  appears: no oracle run yet).
  [Closed since: the production completion, queued items, damaged-building percentage and the production panel are translated and oracle-equal ("Economy", "Production"); still gated: the placement preview (nothing loads EBP = 0x12345678 [static]), the building panel preview of a type 0x24 unit, replay recording; docs/STATUS.md "Remaining gaps".]
- The factory handler 0x4106f in view (needed as soon as the view moves in level 1): base
  [0x1328a8 + frame * 4], light 0x83b/0x83c by +0x10 (advanced before its draw), level badge
  0x3f5b3 (low word of +0xc / 1000 + [0x1330c2] - 1, offsets table 0x132fc5), chimney 0x82b +
  +0x14, parts 0xb38 + +0x11, lamps 0xb57/8 from the bits of +0x13 (0 drawn as 1), 0xb51 + +0x12,
  +0x3b = RNG low byte when +0x10 wraps; [0xf3e93] = AX of 0x41a1f, whose high byte is EAX's
  from the RNG or else from the sprite core (taken as 0 [approx]; print_made_guns_list 0x27525
  overwrites the word in every single-player pass with an own building [oracle: --attr]).
  Counter updates of a powered (team <= 3) or producing factory are gated. [static] [oracle]

## Selection kinds: drag box, A, Space, Delete, selection lists, order path

- Drag box: [0xff37c] = 1 at the press (0x6862a, corners 0xf41d4..0xf41e0 = cursor); the left
  handler while it is open moves the end to the cursor (FUN_00068881); check_drag_box 0x68899
  clamps the end to the view (stores it only when clamped) and on release selects
  (FUN_000688ee): FUN_00068b98 lists the squads (group records 0x1857a4: +0x13 leader, +0x12
  members) of the local team whose leader's position + 8 (+4 more, +4 more for vehicles) lies in
  the box (map coordinates 0xf4138..0xf4144), list 0x1eed5c, count 0x1ef16f; FUN_00068cf0 makes
  a 256-bit group mask (0x1ef11e, last single bit in 0x1ef146); command 0xfe carries it in word
  [0xf4048] and 0xf3e0f..0xf3e2c. 0x4712c copies it back, FUN_00068e46 lists the squads of the
  mask (quirk: its "has a leader" test reads [EAX + 0x13], EAX = the last mask dword copied,
  i.e. low memory 0x13 when 0), FUN_0006897a takes them out of their selection lists
  (FUN_0006db89), puts them into a new one (FUN_0006d97d with [0x1396e6] = 1) and selects the
  last leader (FUN_00069200). [static] [oracle: drag1]
- draw_drag_box 0x68a38: the rectangle as a dotted polyline (FUN_000804c2/0x80516:
  Bresenham steppers 0x80671/0x806bc/0x80707/0x80752, a 2x2 dot [0xf4328] = 0x3d646 every 4th
  step, dash phase [0x13c6fe] DEC/AND 3 after each polyline, colour team * 16 + 0x15) and the
  lock brackets (FUN_0005ec72) of the squads in the box (FUN_00068acb). The renderer draws it from
  the state (src/render/selection.js; the loop-head adapter restores the phase when [0xff37c] !=
  0). [static] [oracle: drag1 frames 5..14]
- A: toggles 0x1d5aba; FUN_00068b00 in the next pass sets the box to the whole view (2..0x21c x
  2..0x16c in SVGA) and selects (0x688ee). [oracle: akey]
- Selection lists 0x18e804 (0xf0 x 0xf4: +0 leader group, +1.. groups): FUN_0006dae1 finds a
  group's list and its index (CF = not found), FUN_0006d97d adds a squad (plain click: only
  resets the current list [0xff370]), FUN_0006db17 makes a listed group the list leader (shift
  click: FUN_0006db89, gated), FUN_0006d967 makes an ordered leader the list leader,
  FUN_0006d55e gives the command to the list's other squads through FUN_0006d5fc (a move takes the
  ordering squad's marker kind +0xa3: 0xacb/none/0xac3 -> 0xabb, FUN_00069dbe; other commands'
  table 0x139f64 is gated), and a move spreads them (0x6d3af: from entry 0 (vehicles 9, gated)
  of the offset table 0x139a3e, the first entry not taken (0x13994e) and passable
  (FUN_0006d4df: map bounds 0xf3d17/9, objects of kind 0x1f, FUN_00068feb); the shared target
  0xf3e0f moves by each offset, so the next squad starts from the moved target). Delete (0x1875d):
  command 0xfb disbands the selected squad's list (FUN_0006dabc). Ctrl+D is multiplayer only.
  [static] [oracle: akey, amove, adel]
- Space with a selection / a short right click: FUN_00069a31 (release, [0xff370] = 0xff,
  [0xf4174] = 0, speech request 2 with the caller's EBX, which FUN_00043e70 stores in 0xf4168 /
  0xf41bc). EBX at the tail's keyboard dispatch is what set_distortion_level 0x43e0d left: MOV
  EBX,[0xf416c] then MOV BL,0xe (0 when [0xf416c] = 0); nothing after it up to 0x179e9 changed
  EBX in the passes checked [oracle: EBX watched at the step sites 0x15634..0x179e9, space3];
  with [0xf3f68] set it is unknown (gated). The right click's EBX is local (high word of the
  held passes, |dx|). [static] [oracle: space1]
- Order path (show_current_order 0x4d1f7): the point list built downwards from 0x1a43fc (last
  waypoint first, the unit's position + 8 last), the first point's y + 6 for the polyline (colour
  0x5a), then FUN_0004d424: the end marker for print_conf_cursor (sprite [+0xa3] + (0x1d59ea >> 1)
  at the target - 4 - scroll; 0x135274/78/7c, [0x1156a1] = the unit). The pass records the point
  list and the phase (g.drawn.orderPath): the unit walks after this step. State 8, vehicles and
  fort-entrance targets are gated. [static] [oracle: path1 frames 12..26]

## The host renders at swap_wait; the screen layer (src/host/session.js)

- The Session renders a pass's frame at its swap_wait (env.video.frameDone, after the ticks),
  not at the next loop head: the tail's commands after swap_wait (deselect, A, Delete, the menu)
  change what the drawers read. The loop-head adapter still undoes the drawers' own post-draw
  updates (all before the swap). A rendering failure there does not stop the pass; render()
  reports it. [oracle: space1 frame 13 still shows the deselected squad]
- Routines that draw straight onto the draw page during a pass (the building panel) use
  Draw { screen: true }: their blits go to env.video.screen(), a 640x400 layer (0xffff = not
  drawn) the renderer lays over the frame after the HUD drawers and before the panels and the
  pointer. The pass also records what the loop head cannot give (g.drawn: the sprite list
  do_sprite_list drew before the panel's preview reset it, the fort clocks' counters, the order
  path); without these records the renderer stops at the gates as before.

## Dialogs on the two pages: quit box, pause sign, in-game menu, Game / Sound Control (src/game/subsys/gamemenu.js, leave.js; src/host/session.js)

- Dialog model: FUN_0003dc2c (copyPages) copies the displayed page to the draw page; the host
  (env.video.pageCopy) then keeps two 640x400 pages keyed by their banks ([0x131365] draw,
  [0x131369] displayed), built from the last frame before the pointer. Dialog drawing
  (Draw { screen: true }) goes to the draw page; swap_wait (FUN_000816a4 through [0xf4348])
  flips; the host shows the displayed page with the pointer drawn by the presenter. The next
  main pass drops the pages. [oracle: quit1 0x8b448#2..6 = port dialog frames 3..8; pause1
  0x181b0#3/#8; menu1 0x8b184#2..#14]
- Oracle frame mapping: the oracle's n-th wait at a dialog's swap is the port's dialog frame
  n + 1 (menu), n + 8 (Game / Sound Control opened from the menu at frame 7); an oracle @-event
  at wait n is the port's F(n+1) event. A release one frame early leaves the page parity
  ([0x131365] / [0x131369]) one swap off at the next loop head while every frame stays equal;
  with the events aligned, the loop-head memory is equal outside the timing classes.
  [oracle gc2, sc1]
- In-game menu FUN_0008a832 (M, menu button): frame 0x18af + title 0x18ca, five buttons
  (counter in bits 1..2 of 0x140f20..24 counts down while [0xfe97d] = 0; sprite 0x18be + selected
  + pressed; label centred in 0x5a pixels with FUN_0005bbe6 widths, font 0x130a, moved one
  pixel while pressed). Esc presses Cancel; q asks the quit question. Quit Game: the quit box,
  Enter: the level is left with [0x11598d] = 0x28. [oracle menu1, menuq]
- Game Control FUN_0008bcf4 (returns CF = back to the menu): saves [0x135281], [0x140f1d],
  [0x1402ac] at 0x140f4a; toggles Low/Med/High (0x140f25..27), Scenes On/Off (0x140f2a/2b),
  SVGA On/Off (0x115e6b/6c), sliders Detail ([0x1c5410] -> [0xff36d]) and Gamma ([0x1c5412]).
  Slider handlers: (x - 0x79 - [0x140f72]) / 13 by DIV BL, at most 3; the gamma applies at once
  (FUN_00024856, FUN_00024921 over 0x1b3af0, FUN_0008269d). Ok (button or Enter) stores the
  choices, detail -> [0x1d5b22] (SVGA) / [0x1d5b21], [0x1c5414] = 500 * (detail + 1), and
  closes the menu; Esc / Cancel restores them and the gamma and returns to the menu.
  [oracle gc1, gc2 (High, gamma 0, Ok), gc3 (Esc)]. Gates: SVGA -> VGA switch (FUN_00081c84 at
  0x8cc42 / 0x8cc53), the greyed variants (no SVGA 0x8c72b, multiplayer detail 0x8c223).
- Sound Control FUN_0008cdea: music On/Off (0x140f2c/2d; the handlers start / stop sequence 0
  at once), effects On/Off (0x140f2f/30), volumes [0x13446d] / [0x13446f] as 0..15 in
  [0x140f32] / [0x140f34] (arrows with 10-frame press counters 0x140f36..39, sliders
  (x - 0x77 - [0x140f72]) / 3). FUN_0008dba9 applies both volumes every frame and plays sample 1
  eight frames after an effects volume change ([0x140f6e] / [0x140f6f]). The volume's high byte
  comes from the caller's AH: 0 (the menu's XOR EAX,EAX before its wait). Ok stores x * 8 and
  closes the menu; Esc / Cancel restores and returns to the menu. [oracle sc1: music volume 14,
  effects 3, music off, Ok; memory equal outside the timing classes and the Miles handles]
- Hint stand-ins removed from src/ui: the dialogs are drawn; the status line only lists keys.

## Saved games: writer, reader, save / load dialogs, L / S keys (src/game/subsys/savegame.js)

- Format (FUN_0001c5f8 writes, FUN_0001d1a1 reads): a fixed sequence of memory blocks, no
  header beyond them: [0x11da68] (1 byte; written by the reader only, so the level byte of the
  last loaded game, 0 otherwise), the 0x28-byte name, [0xf3d63] (2), 8 bytes at 0x13dcf (the
  reader puts them into 0x11d98c), 0xf3cdb..0xf3d85, 0xf3f4c..0xf3f84, 0xfe917..0xfe958, [0xff352]
  (4; the reader into 0x1c543a), then ~75 tables (units 0x162e54, groups 0x1857a4, buildings
  0x17c0d8, the map cell lists 0xd7adb, effects 0x149714, the blocks [0xf40a8] (0x2630) and
  [0xf40a0] (0x9c40), ...): 576590 bytes for r260 at loop head 100. The slot list reads the first
  byte, the name and the next byte (FUN_0001de7b: [0x11da6b], 0x28, [0x11da6c]).
- Pointers: before writing a table its pointer fields are made relative (data pointers minus
  [0xf3f98] unless 0 / -1; code pointers minus a fixed-up routine address 0x85ad4, 0x2bdb4,
  0x6a73a; the groups' +0 / +4 minus [0xf3f94], a negative +0 marked (v - 0x189b24) | 0x80000000)
  and absolute again afterwards; the reader only adds. The restore of a marked group record adds
  [0xf3f94] to +4 also when it was 0: after a save such records hold 0x40b000 there.
  [oracle sv1: the memory after the save shows the same bytes at 0x1858c4]
- The port writes through the DOS model's overlay (src/game/dos.js): SAVE0.Z equal byte for byte
  to the oracle's (--files-out) from the menu (sv1) and from the S key (sk1). [oracle]
- Save dialog FUN_0008e206 (frame title 0x18ce): the slot list FUN_0008e46c (4 rows of 10 from
  [0x140edf], "n. Lnn: name" with FUN_0005ba91 characters, the chosen row [0x140ede] marked
  0x18c7, scroll bar 0x18b7, arrows with 10-frame counters), the name field FUN_0008e1af, typing
  FUN_0008ea19 (A-Z with Shift, digits . , space; Backspace; Enter ends), the cursor FUN_0008eb06
  (8 of 16 frames); Up / Down move the choice; Enter / Ok: a used slot asks FUN_0008e72d
  (overwrite, box 0x18c9 with "<0x14104c> nn" and "Lnn: name ?"); "Empty Slot" as the name
  saves [0x1410ec] ("Untitled", the language's). The music is stopped around the write and
  restarted. The first two frames of the dialog loop draw without a wait. [oracle sv1 frames]
- Load dialog FUN_0008dbeb (title 0x18cd): the first used slot (FUN_00092ff0), Up / Down to the
  next used slot (FUN_0008f418 / FUN_0008f484), Enter / Ok asks FUN_0008df19 (box with
  "<0x141040> nn"), then 0x8ddf7: music off, fade, VGA (FUN_00081c84; its pointer restore with
  AX = 0x300), FUN_000892cf with [0x1d633c] = 1 (the loading picture, the palette at once:
  0x893e6), the reader, sound restart, SVGA again (FUN_00081dbe), the HUD / radar / palette
  set-up. [oracle ld1: list and confirmation frames equal; at loop head 5 the units, groups,
  buildings, effects and map tables equal; differing only the tick-count class (the fades pass
  fewer ticks in the port), the sample records (the oracle stubs Miles) and the VGA register
  bytes; [0xff352] = 2 afterwards in both]
- [approx] the first frame after a load: the original shows the page FUN_00081dbe left (VRAM
  cleared by the mode set), the host the rendered pass.
- L / S keys (0x17f9e / 0x1800e): the dialogs straight from the main loop; quit from them
  leaves the level with [0x11598d] = 0x29 / 0x2a; otherwise JMP 0x14741. [oracle sk1]
- Browser: the files the game writes (saved games, OPTIONS.CFG) are handed to the host at their
  close (g.env.saves.persist) and kept in IndexedDB 'z1996-files' (src/ui/saves.js); the next
  session's DOS model starts with them (g.env.saves.overlay). [host]
- The front end's Load Game: the list dialog sets [0x13898e] = 1, [0x13898f] = slot; the level
  load's loading screen FUN_00088eb2 shows the teardown picture instead (0x88ee1: FUN_000892cf),
  and the level start at 0x143ab reads the saved game (FUN_0001d1a1), sets up the HUD, radar,
  palettes, sound and music, clears [0x13898e] and goes on at 0x14462. [test: the port's own
  SAVE0.Z (saved in the level from r260 loop head 100) loaded from the front end: the units and
  buildings at the level's first loop head equal the saved state; strict passes run on.
  Static translation, no oracle run of this path]
- Gates: a failed write (0x8e3f3: delete, FUN_0008badc), a game saved in the other video mode
  (FUN_0008a7d0 0x8a7e1), a short or unreadable file (the reader's message, 0x1ddd5).

## F-keys, panel and bottom-bar buttons, radar tooltip and rings, clipped pointer save-under (src/game/subsys/fkeys.js, buttons.js, panel.js, present.js)

- F1..F5 (0x18793 F1, 0x187ac F2, 0x187de F3, 0x187c5 F4, 0x187f4 F5): each key steps through
  a list built (when its flag 0x11d5cf / d1 / d2 / d0 / d3 is set) from the player's units of a
  kind (+0x5c < 0 and +0x79: F1 0/3/0xf/0x10, F2 1, F4 2), his buildings (F3: not type 8, type 0
  only with +0x22, not neutral, +0x1c != 0) or the leaders of armed groups (F5, one per group
  via 0x1e01c1), sorted by the squared distance from [0x11d6f7] / [0x11d6fb] (two IMUL AX
  products added; bubble passes, JL keeps the order). The next entry is selected (FUN_00069200)
  or, for F3, the building centred (FUN_000686d4, target - (0x40, 0x20)) and its panel opened
  (FUN_00025c29). Shift: nothing. FUN_0001bede restarts the 170-pass "near" timer.
  [oracle fk1: F1, F1, F3, F5, F2, F4: frames at loop heads 3..14 equal, memory at 14 equal
  outside the timing classes]
- Hot spots (SVGA table 0xd07cc): radar click FUN_0006735b (the view target [0xf3ce3] /
  [0xf3ce5] from the pointer: (pos - origin - half) * map extent / radar extent by MUL / DIV
  word, minus (0x70 + 0xa0, -0x20 + 0x5c) in SVGA, multiples of 4 unless [0xf3d3f]); radar mode
  toggles 0x4ce9f / 4cec0 / 4cee1 ([0x12e9f4..f6]; the other radar renderers stay gated);
  0x4ce77 (as F5 with the recorder call, when [0x10cbf5]); bottom-bar kind buttons 0x4ccce
  (F1), 0x4cd49 (F2), 0x4cd10 (F4), 0x4cc8a (F3 through the tail: [0x10cbf8] = 1 -> 0x187de),
  enabled by [0xfe940 / fe938 / fe93c / fe944 + team]; the menu button 0x4cc00 ([0x1e02b1] = 3:
  the menu opens when the tail's countdown reaches 1); the portrait FUN_00018fca (the group
  leader of the shown unit); edge hovers 0x6771b / 677a7 / 67830 / 678bc (scroll speed
  [0xf3db5] / [0xf3db3] by [0xf3d45] up to [0xf3d43], once per pass). Multiplayer buttons and the
  message-line edit ([0x11587b], 0x4cd87) are gated. [oracle fk2, mb1: frames equal; memory
  equal outside the classes]
- Radar tooltip FUN_00035513 -> FUN_00035b51 (when [0x12e9f5] = 1 and the pointer is in the
  radar): the cell's unit kind from the bitmap [0x129f24] (two glyphs from the language's pair
  table [0x129f45 + lang * 4]) or building from [0x129f28] (one glyph by [0x129ff9 + lang * 4],
  type 4 / 0xfe / other), glyph n = [0x129f20] + [[0x129f20] + 8n + 4], raw 8 x 10 (SVGA) / 4 x 5
  bytes with 0 transparent, written into the radar image 10 / 5 rows above the pointer, kept
  inside the radar's right edge. [oracle fk2 loop heads 3, 4]
- Production rings FUN_0004cb0c (own type-8 buildings, [0xf3f68] = 0): radius r = a + (a - b) /
  2 of the radar scale tables at the production rate * 0x50 (FUN_00041c81, at most 0x7ff); the
  ring counter +0x33 grows by 1 per pass while [0xfe91b] and restarts at 2 after r + 1; drawn
  (2 <= counter <= r) by the midpoint circle FUN_0008039e through FUN_0008048e / FUN_0005f783:
  each of the eight octant points (in the original's order, diagonal points twice) remaps the
  radar pixel under it through the table [0xd2374 + 7 * 4]. [oracle: level 4 strict to pass 358,
  0 bytes outside the classes (was stopped at 307)]
- Pointer save-under clipped (FUN_0005b4d4 with the pointer at the bottom / right edge): only
  the visible part is copied, to its place in the 16 x 16 buffer; the rest keeps the bytes of
  swap_wait's first save at (0, 0) of the new draw page, now taken from the host's last frame
  [approx, environment class "pixels" 0xf4870..0xf4970]; a top clip sets the row to 0.

## Unit combat: engagement, fire, grenades, damage, death, wrecks (src/game/subsys/engage.js, damage.js, projectiles.js; tests/unit/replaycombat.test.js)

Evidence: run captures of docs/evidence/scenarios/combat.json (tools/dosbox/capture_run.py,
watch list of the scenario): **combat2400** (passes 0..700 of one run: selection, radar scroll,
order, walk; a host crash cut it at 780, the index holds the 700 flushed passes) and
**combat880** (another run, recorded from the loop head of game pass 880 with START=880: the
first 880 passes ran with only the loop-head breakpoint; 600 recorded passes, 60 dumps). Both
replay strictly (replaycombat.test.js); the fight happens in combat880, whose 60 checkpoints
all equal the original with no classified byte.

- Scrolling: the playfield edge hot spots (0x6771b / 0x677a7 / 0x67830 / 0x678bc: pointer at
  the screen edge, speed 0xf3db3 / 0xf3db5, acceleration [0xf3d45], max [0xf3d43]) or a click
  into the radar (hot spot 548..632 x 292..394, left handler FUN_0006735b): the map point under
  the cursor ((cursor - box - margin) * map size / radar size, 16-bit MUL/DIV) minus (0x70 +
  0xa0, 0x5c - 0x20), & ~3, becomes the radar target 0xf3ce3/0xf3ce5; radar_scroll 0x6730a glides
  a quarter of the rest per pass. The scenario clicks at (587, 314): view (176, 148) at loop
  head 230. The hover over the radar draws the tooltip glyphs FUN_00035513 / 0x35e2b (unit or
  object byte of the radar cell -> font images [0x129f20]). [obs: combat2400 dumps 199/230,
  watch 0x6735b at 203] [reg]
- Speech / face tick points: ticks that fall inside a step between a counter read and the next
  stop are delivered at the read when the run records a stop there (replay.js INNER_POINTS:
  0x36b1f, 0x2cee9 / 0x2cf42 speech start and its phrase counter reset, 0x2cff0 the face's
  phrase frame read, 0x2d04f / 0x2d05c / 0x2d0b8 / 0x2d0c5 face timers, 0x2d2d8 / 0x2d235
  scope). combat2400 lacks 0x2cf42 and 0x2cff0: passes 203 and 539 have such a tick ([0x129db3]
  one higher at loop heads 205..230; face frame [0x129dc3]/[0x129dcd] and the portrait at 540,
  4218 bytes); moving the tick to the read makes every checkpoint exact. [reg]
- Engagement: a walking (0x79111), walking-back (0x7647a), idle (0x77147) or stopped (0x7765c)
  unit with an enemy unit in range (FUN_0009a349, FUN_0009c35e) engages it (FUN_00073e07):
  CPU target list FUN_0009c181, the enemy side's call for help FUN_0009b513 (command 5 through
  FUN_0009b5e0 to idle CPU leaders of the same territory), facing, out of weapon range
  (+0x71 * 8, 32-bit squares) an approach FUN_00073457 (leaders route, members walk; reaction
  delay FUN_0007b224), else the target reaction FUN_00074020 both ways (the attacked group's
  leader takes order -5 on the attacker, +0x67 bit 7, out-of-view speech FUN_000460cf; attacked
  vehicles and guns turn their turret, FUN_00075635), state 5 (0x39 for +0x75 >= 0x5c; 0x31
  with grenades +0x95 against vehicles or with [0x10d2bf]), the group target +0x3b/+0x44, the
  aim roll FUN_00063613 (accurate: +0x46 = 0x55xx; else the spread aim FUN_0007426e). Members
  engage the group target FUN_000747ca. FUN_0009c35e reads the byte at linear 0x15 + group *
  0x16 (the CPU record base is missing): DOSBox's low memory, 240 constant bytes taken from 27
  full RAM dumps (dos.js DOSBOX_GROUP_PROBE). [static] [reg: combat880]
- Fire states 5 / 0x39 (FUN_0007444c / FUN_0007432f): frame 4 / 1 is the shot FUN_00060256
  (re-aim when accurate, bullet from +8 to the aim point + 8, damage +0x76); after it the unit
  keeps firing at the nearest member of the target group (FUN_000636af, range FUN_00028938,
  line of sight FUN_0006ca27 or walks to it FUN_000747ab; accuracy boost FUN_00075810 when the
  group is gone). [reg: combat880]
- Grenades: state 0x31 (FUN_00062b22) throws at frame 3 (FUN_00062b4d): projectile
  FUN_00059895 (angle FUN_00012131 in float32 / double atan * 57, truncated [approx: x87
  precision], arc table [0x138d58], scatter of the target group FUN_00059826), do_projectiles
  FUN_0005898f (steppers 0x59b58.., arc height against the terrain, rotated draw state, dodge
  FUN_00058f24, duck FUN_00058d97, impact explosion with [0x13c942] and extra blasts
  FUN_00059528). [reg: combat880, unit 0 throws 4 grenades]
- Vehicles: the turret sweep finds a target (0x57927 / 0x57871: CPU list, help, targets both
  ways FUN_00075635, hit test FUN_00057a42, recoil), then 0x5815b each +0x3c: FUN_00074a95 (unit
  / group targets 0xef1f / 0xfb2e; lead FUN_0007483c -> 0x7499a), turret turn, the jeep's
  machine gun 0x583b0 (muzzle tables 0x13bd90 / 0x138d1c, bullet with the stat record's range).
  Damaged vehicles smoke (FUN_0007dd41 / 0x7de64 / 0x7defa / 0x7e03b by fifths of the health).
  [reg: combat880]
- Damage: bullets on soldiers (0x5a4b9: hit sound 0xa, blood FUN_0006c149, FUN_00085344), on
  armour (0x5a44d roll against the shooter's accuracy, FUN_000853bf), stat-record health with
  the threshold degradation FUN_000853f5, the group alarm FUN_00074250; explosions (0x843bf:
  debris / blood by detail, attacker credit) and blasts (0x8507c) [static: blasts not reached].
  Death FUN_000604cc / FUN_00060a52: wreck FUN_00060c5b (soldiers: type 0xff; vehicles: remains
  object FUN_00060901 with the record's values, burning piece FUN_000849d5, placement
  FUN_000786ab), corpse record 0xf4740 FUN_000611fc, group exit FUN_00075d85 (new leader
  FUN_00076143; last unit 0x75e2c: counters, CPU queue, score FUN_00097028), FUN_0008479d /
  0x84827 (body part 0x6a8dd), FUN_000845fe (sparks, burning pieces FUN_0006aa75, landing
  0x6aac2). [reg: combat880 deaths at relative passes 98 (unit 2, bullet), 114 (the jeep),
  116 (unit 0)] Branches the captures do not reach stay gated (guns, other vehicle types,
  shells, wrecks on blocked ground 0x7882e, selection lists, the "enemy destroyed" speech).
- (Superseded by "Combat completion" below: the effects are drawn.) Previously not drawn: bullets, pixel effects and
  projectiles (render/playfield.js gates; their simulation state effects are ported).


## Movement gates: blocked robot, robot pathfinder, no way, object targets, trip end (src/game/subsys/walk.js, pathfind.js, kind24.js, movement.js, board.js)

Evidence: [oracle] = whole passes of the level against tools/oracle/emu_m2.py (tests/unit/levelplay.test.js
rows, local/captures/oracle/play/NN_pN.emu.bin); [static] = listing only.

- Blocked robot FUN_00063367 (0x79a7b, after FUN_00063190 returned CLC): CF (stop) when a blocking
  cell ([0xf40d8] / [0xf40dc]) or one of its neighbours -1, -0x7f, -0x80, -0x81 (each only above
  its lower bound 0xfa911 / 0xfa98f / 0xfa990 / 0xfa991) or +1 (below 0xfe90f) has class 0x42
  (FUN_0006340e); else the slide budget +0x65: non-zero is reduced by the speed +0x60 (stop at 0
  or negative), zero is set to 8 (16 for +0x30 = 0x22) and +0x9e = the facing when it was 0xff.
  Then the blocked axes keep the snapped coordinate (+0x2c / +0x2e), a listed unit of another team
  (+0x31 & 3; the list 0x17cbc8 whose positions FUN_00056c8a refreshes; not for the spare unit
  0x16dad4) within 0x20 px on both axes restores the position and stops (record in [0xf4148]); else
  FUN_00063477 sets the facing from the move and [0x138aff] = 1 (CLC). The stop (0x79a82) restores the
  position, drops the secondary chain, +0x31 |= 0x40, +0x56 / +0x58 = the blocking cells as plane-1
  offsets and the record's +0x17 |= 2. [oracle: levels 3, 6, 7, 10, 11, 14, 15, 18, 19 (60 / 26 / 9 /
  18 / 24 / 55 / 170 / 9 / 20 calls to 0x63367 in the passes up to their stops)]
- Robot back-off 0x79af1 ([0x13b658] set, [0xff372] = 0 and a vehicle in [0xf4148]): a waypoint at
  2 * (own - other) + own in front of the path (FUN_00060829), FUN_0007a2d3, +0x6f |= 0x40. [static]
- Robot pathfinder search (0x4a388..0x4a4bc; the yields 0x4a3b8, 0x4a3e0, 0x4a3f0, 0x4a418, 0x4a428,
  0x4a450, 0x4a460, 0x4a488, 0x4a4a3): the target line (FUN_0004b699) then four searches that start from
  the x-blocking cell's row (FUN_0004a789) or the y-blocking cell's column (FUN_0004a7b4; a start cell
  one row above the blocking cell moves up) and follow the wall with a 2x2 footprint: the follower
  entries 0x4ad4e (up), 0x4ae72 (down), 0x4af97 (right), 0x4b0b6 (left) test two cells ahead and two
  wall cells, mark the four scratch cells EBP, +1, +0x80, +0x81 with the step count (a 0xff there: the
  line is reached, 0x4b1cc) and turn at an obstacle (step back, append the cell, turn away) or at the
  end of the wall (append, turn around it). [0xf40cc] holds the entry of the current direction so the
  next pass resumes there. The end is FUN_0004a7f1 as for soldiers. FUN_0004b1e1 (append) preserves
  the caller's EDI across its shortening call (the PUSHAD in FUN_0004b256 pops the new end into EDI
  inside; the original's PUSH EDI / POP EDI around it restores it). [oracle: levels 3, 5, 6, 7, 10,
  11, 14, 15, 18, 19; found by level 11 pass 217 (EDI after the shortening)]
- No way found FUN_0004a2ba (0x4a2a0 for robots whose line has no target): +0x31 bit 6 cleared; a
  member clears +0x87 bit 3; a leader first takes an order 1 at its own position + 8 (FUN_00057379,
  then FUN_0007b3b5); +0x62 bit 3 cleared; FUN_0007a326, FUN_000775fd (stop); a robot clears its
  record's +0x17 bits 0 / 1 and +0x62 bit 6. The coroutine stores EAX..EDX the calls leave
  (FUN_0007a366's last link and chain pointer, FUN_000775fd's EBX = the group and, for soldiers, the
  RNG call FUN_0006f2ec(0xc, 0x40): CX = 0x4d5, DX = rest, AX = quotient + 0xc with the upper half of
  the debug word [0x11d530]); a pending order that continues its path inside FUN_000775fd (0x77668,
  0x7767d) is gated. [static; the path was not reached by any level in the oracle runs]
- FUN_0004b57b object target (+0x31 bit 3, 0x4b5f0): the record 0x1b188c + 0x28 * +0x36 (FUN_000495af:
  x word, y word; x = 0xffff: +0x31 bit 3 and +0x5b cleared, CF). It is the target point of the
  walk (not combat). The attack target 0x4b64b (+0x31 bit 4: +0x50 = 0xfb2e: the nearest member of the
  group +0x52 (FUN_000636af), unless a path exists; 0xef1f: the unit at 0x162e54 + +0x52; else the node
  path) and 0x4b636 (FUN_00073324) are ported with the EAX they leave. [oracle: levels 2, 5, 6, 16
  (0x4b5f0 hit 2..4 times); 0x4b64b / 0x4b636 [static]]
- State 0x44 FUN_00061818 (drowning, set by the sprite producer): on even passes the frame +0x32
  counts; at 8 (jungle 0xa) near the view [0x134471] = 0xff or the channel of sample 0x67; at 0xe
  (jungle 0x11) FUN_00060a52 with [0xff334] = 1. [oracle: level 15 pass 740]
- Unit kind 0x24 (src/game/subsys/kind24.js): the trip step 0x252fa adds the vehicle's speed >> 4 to
  the record's progress (box: +8 against +0xa; object: +0x39 against +0x1a, and every +0x84 passes
  FUN_00025682 marks the next two released slots); when full the unit gets a one-waypoint path (FUN_000607b9)
  to the loading spot (box: by the side +0xab, only one coordinate from the box: the others are
  overwritten by the original's register reuse; object: the unit's x + 8 and the door row), +0x98 |= 2,
  FUN_0007a2d3, record +0x17 |= 1 / &= ~2, +0x96 = 0xfe; a failure ends the trip (0x25663: +0x96 = 0,
  +0xb1 bit 0 cleared, the group's +0x3a = 0, FUN_00069da3). The trip end 0x2549b: +0x83 = 0xff, +0x92 =
  0; an object record starts its animation record (FUN_00025954 in 0x1c4104); a box lays its bridge
  cells (FUN_0002ae01: 0x2b at the ends, 0x07 / 0x17 between, the box's saved words +0x138.. into
  [+0x15], [0x1f21bc] = 1, the code-object marker [0x67193]) and one animation record per 16 px
  (images 0x10caf0 / 0x10cae0 by [0xf3e93] = a main RNG draw stepping & 3; the first row of the
  vertical box starts one row down). [oracle: levels 14 (pass 1463..2206) and 15 (1326..2220); which
  branches ran is not itemised]
- Parking: FUN_000571ac (a robot at its spot saves the two plane-1 words under it in +0x1c / +0x1e,
  flags the record and itself, turns the 2x2 cells into class 0x13; others state 0x16) and FUN_000570f1
  (a parked vehicle leaves via FUN_00057224 when the partner moved away or died). [static]
- Walk end with +0x34 set (0x63163): facing +0x34, state 3, frame and counter 0, a leader clears the
  group's +9 bit 0. Walk end with +0x62 bit 5 (FUN_00062c26 followUnit in board.js): a waypoint at the
  followed unit (+0x50) + 8, +0x89 = 4, the walk; no path: the followed unit's speed nibble 0xf and state
  0x12, or this unit stops and loses +0x62 bit 5 and its member rank. [static]
- Still gated (each at its own address): 0x794d0 walk ended inside a vehicle (selection UI
  FUN_000676b2 / FUN_00067945, FUN_00079749, FUN_00063cbd / FUN_00063c82), 0x7b40a / 0x7b460 / 0x7587c
  (attack-order completion FUN_0007b492 / FUN_0007b546, FUN_0002ac6c, FUN_00049557, FUN_00019e97,
  FUN_0007b83f: combat orders), 0x7a568, 0x791a0, 0x57e4f / 0x57f0b (a vehicle running over a soldier:
  FUN_00057fa0 / FUN_00057fd8, FUN_000495d1; the 0x57ec7 exit unwinds a frame: needs an oracle case),
  0x57bf5 / 0x57c01 / 0x5763c / 0x577de (vehicle fire: combat), 0x7dc5d (type-0x22 exhaust: unreachable
  while the frame is reset), 0x4bc15 (a pool record freed to -1 inside the route chain: the original
  reads at 0xffffffff and faults), 0x7952f (fatal register dump of the original), 0x629dd.
  [Closed since: 0x794d0, 0x7a568, 0x791a0, 0x57e4f / 0x57f0b, the vehicle fire 0x5763c / 0x577de and the attack-order completion are translated; 0x4bc15 and 0x7952f are the original's own faults (typed crash outcomes, "Crashes of the original").]
### Combat completion: vehicle and gun fire, rockets, explosion damage, effect drawing

Evidence kinds: [oracle] = tools/oracle/emu_m2.py --ingame from a level's loop head, compared
with level_bisect / level_pass_cmp (0 bytes outside the INGAME classes); [static] = listing only.
New fixtures `local/captures/oracle/play/NN_pN.emu.bin`: levels 5 (940), 8 (930), 12 (1000), 13
(1000), 16 (450), 17 (1000), all asserted in tests/unit/levelplay.test.js (the strict stops moved
from passes 706 / 148 / 419 / 322 / 356 / 329 to 0x79a7b blocked robots or later).

- Vehicle fires at the order point (0x5763c, +0x67 bit 5): [oracle: level 8 pass 560..930, level
  17]. Muzzle FUN_0005872b (0x26 body table 0x13bd80; 0x22 body 0x13bd90 + turret 0x138d1c;
  others FUN_0006373b with turret tables 0x13bb8f/0x13bb90) + FUN_000587ef offsets (0x6 0x138b02,
  0x1e 0x138b42, 0x19 0x138b62, 0x26 0x138b22), shell FUN_00059895 with sample by type
  (FUN_00058362: 0x19 0x12, 0x1e 0x15, 6 0x16), reload 0x64 - stat +0x20, FUN_0007b659. Type 0x18
  fires three missiles (FUN_000584bf, FUN_00059561 kind 0x29, tube tables 0x138b84 / 0x138c04,
  follow-up offsets 0x138cc4 / 0x138ce4) [oracle: level 15 pass 644 shell, level 20 launcher
  [static]]. Types 0x20 (FUN_0001f6b8) and 0x26 (FUN_0005968b) stay gated.
- Vehicle shells FUN_00058255 for 0x6 / 0x19 / 0x1e: spread (0x80 - accuracy) >> 2, shell
  projectile, +0x1f + 1; shell lead FUN_0007483c 0x7485a (n = (distance byte << 4) / [0xff302]
  & 0x3f steps of the target's chain words along its facing) [oracle: levels 5 / 9 / 15 / 17].
- Vehicle turret scan fire 0x57c01 / FUN_00057c22 (the machine gun burst with accuracy / 4,
  group alarm) [oracle: level 17], gun fire 0x76888 / 0x767bf / FUN_0007698b (types 5 shell with
  volume [0x138da2], 0x16 bullet, 0x17 shell with +0x21 bit 7, others two missiles kind 0x2a
  sample 0x20, tables 0x13b51c / 0x13b55c / 0x13b59c / 0x13b5bc) [static; the gun scan paths
  are first reached after pass 2900 of levels 3 / 4 / 9 / 11].
- Order 0xc for +0x79 = 3 / 0xf / 0x10 (0x7a8a6 / 0x7a834 / 0x7a86d): member loops with
  FUN_0007a8df (state 0x15, rocket soldiers: loop stops at the first listed member), 0x7a780
  (state 0x49), 0x7a6cc (state 0x4a) [oracle: levels 12 / 13 pass 419 / 322]. State 0x15
  FUN_000759ec -> FUN_00075b38: missile FUN_00059561 (kind 0, sample 0x1d, table 0x13ad10)
  [oracle]. States 0x49 / 0x4a (FUN_00075a2e / FUN_00075a76) stay gated.
- Missile flight (FUN_000590c5, +0x21 bit 0): trails FUN_00059383 (two records of 0x16e424),
  terrain stop, rotozoom draw (sprites 0x14e1 / 0x1531 / 0x656 + frame), launch flash FUN_000599ec
  (sprite 0x161 + rand & 3, one RNG call unless +0x21 bit 1) [oracle: level 17 / 20]; second
  sample volume FUN_00022b87. do_missile_trails draws sprite 0x65a + frame through the rotozoom
  with angle 0 / zoom 1, or (+7 bit 0) 0xff - [0x18134c] (EBP + 0x18, the EBP left by do_bullets one entry past its table 0x17fd54 + 200 * 0x1c = 0x181334; was 0x180acc) [static, oracle: level 18 pass 4693].
- State 0x42 FUN_000758d0 (grenade at the order point, 0xd80 branch of FUN_00062b4d) and state
  0x44 FUN_00061818 (soldier going down: sample 0x67, death at frame 0xe / jungle 0x11)
  [oracle: levels 2 / 14 / 19 plus pokes of the frame counter 9 / 10 on level 14 pass 577].
- Explosion damage (FUN_00082e0c): buildings 0x3f7fb (damage sprite table 0x10cde6 by tenths,
  speech 0x727 via FUN_000462a4; the destroy path FUN_0003ea87 gated) [oracle: level 8 pass
  148..930]; trees (FUN_00028aa3 hit: object freed, class cleared, three falling parts
  FUN_0006afc4 with sprites [0x11572d + planet * 2]); objects FUN_000838df (debris, +0xf health;
  destroyed objects: sparks, cells back to 0x16, class 0x1c cleanup FUN_00083c57; barrels and
  FUN_00083c05 gated); tree / rock records FUN_00044288 (health at [0xf40a0] + 5, falling:
  FUN_000446fa rubble, area rebuild FUN_000447b2, rock chunks FUN_0006adb4 and sparks
  FUN_00044505); road craters FUN_00083d97 [oracle: levels 8 / 12 / 13 / 17 to pass 1000, 930].
- Death of a vehicle by bullet or blast (FUN_0008479d): the type's burning pieces (0x22 0x8490b,
  0x1e 0x84a26, 6 0x84b1b, 0x19 0x84c3b, 0x18 0x84d30, 0x20 0x84dfa, 0x24 0x84ec4), the thrown
  piece's +0xc = 0xf4; `spawnParticles` now returns the last particle (EBP after the call).
  Bullet kills (0x5a4a3) run FUN_0008479d with [0x138d9c] = 1 [oracle: levels 3 / 5 / 6 reached
  it after pass 2600; static for the vehicle branches].
- Unit target FUN_0004b57b: object +0x36 (0x4b5f0), turret targets (0x4b64b) and FUN_00073324
  (0x4b636) translated [oracle: levels 5 / 8 / 16 passes 540..940].
- The XMIDI trigger flag 0x11de7c joined the "mixer" environment class of the in-game
  comparison (the port runs the Miles trigger callback FUN_0002314e, the oracle stubs Miles;
  level 17 pass 480).
- Drawing: the SVGA draw-time state of the combat effects needs no memory model: do_pixel_fx,
  do_bullets, do_missile_trails, do_projectiles and play_shwing draw straight to the screen, so
  the simulation records their draw calls in `g.fxLog` / `g.fxDraws` (opened by do_pixel_fx,
  closed after play_shwing): sprite [0, ax, bx, cx], colour slot [1, n], rotozoom [2, ax, bx, cx,
  angle, zoom], one SVGA put-pixel [3, x, y, colour] (bullet dots, plain / 2x2 / shaded particle
  dots). The renderer (`Playfield.drawFx`, `Session.render`) replays them in order after the
  sprite list; without a recording the old gates apply. [reg: combat880 frames 40..600, 57
  frames, 52 exact and 5 classified; but only 10 of them hold effect ops and all of those lie
  outside the 544 x 368 viewport, so effect pixels themselves are [static] / unit-tested (tests/
  unit/fxdraw.test.js)]. Not recorded and still gated: the drag box, the line-of-sight debug
  (0xff356), the damaged-building smoke already in the sprite list.

## Attack orders, state 8, fire states, guns, speech gates (src/game/subsys/attackorder.js, attackwalk.js, soldierfire.js)

Evidence tags: [static] listing only; [oracle] a level's whole memory after N passes equal to the in-game
oracle outside the classes (tests/unit/levelplay.test.js); [scen] an oracle run from a poked loop-head dump
(tools/dev/poke_dump.mjs). Which lines a comparison covered: tools/dev/cov_lines.mjs (V8 block coverage).

- Attack order handler FUN_0007ae1d (+0x5a = 5; order table entry 5): leaves the vehicle slot, the group's
  +9 bit 3 and +0x3d cleared; a unit target (FUN_00073324): chains dropped, +0x6f bit 5 from +0x54, then 0x7ae78:
  within 0x400 (squared, signed) a random neighbour point (the repeat loop 0x7aeb6 cannot repeat: ECX = EAX - 4 is
  never 0), else the weapon-range tests (FUN_00073c4e: range * 7, line of sight FUN_0006c902 = targeting.js
  losPoints; position orders: building at the point with [0x13ad0c], table 0x10718e) and the approach FUN_00073457
  unless in range and seen; 0x7af4f: +0x5a negated, FUN_0007b224, robots state 8 (+0x5f = 1), vehicles by type
  (0x18 0x35, 0x19 0x36, 0x1e 0x37, 0x20 / 0x22 0x38, 0x24 0x3b, 0x26 0x3c, else 9; +0x62 bit 3 and the stat record's
  +0xe / +0x10 = the point). Position target 0xd80 (0x7b12d): box record (class 1), terrain class, object box;
  a group with +0x95 units or kinds other than 0 / 0x10 attack-walk, kinds 0 / 0x10 turn it into a move order.
  No valid target (0x7b082): the group at its own place (FUN_00057379, stand, salute FUN_00062350, FUN_0007b1c0 with the
  "goes" speech FUN_000461d8 = speech.js goSpeech); members end the order; a leader takes the group's order.
  [oracle: levels 5 / 11 (3 and 8 attack orders), 9, 12, 19; the near branch, the position branches and 0x7b111 are
  [static] only: cov_lines] A gun with +0x79 = 2 and type 0x26 position attacks stop (the original ends in the fatal
  screen / FUN_000754da).
- State 8 FUN_000735f3 (attackwalk.js): no order: speech, stand, idle, salute; target checks FUN_00073d64 /
  FUN_00073c10 (accuracy boost FUN_00075810 twice with +0x67 bit 7); in range and seen: the nearest member of the
  target's group (FUN_000636af) is engaged (FUN_00073e07); else the walk step FUN_00073af4 (state 2's step with its own
  head: FUN_000793b9 members still to come skip it; [0x11d530] = 2; the tail looks for an enemy object / unit) and what
  became of it (KEEP states, +0x60 stuck: order 5 again, +0x66 countdown, +0x5a = 0xfb). Position targets
  (0x7377d): a fort area of team 1, plain box / object box / class, the distance byte * 4 against +4, kinds 0xf (state
  0x41 with the line of sight), 0 / 0x10 (state 0x31 grenade FUN_000739df, or a member with +0x95), 3 and others
  (state 0x13, +0x5a = 0xfb, the leader gives the group's order to its members FUN_00073a9b). FUN_00075d30 scatters
  the members. [oracle: levels 5, 11 (23 passes in state 8)]
- State 0x13 FUN_00060110 (rocket soldier aiming) with FUN_00060183: missile kind 0 from the launcher table
  0x13ad10 at the aimed unit (FUN_0007426e re-aims when +0x47 is not negative) or the spread point. [oracle: level 11,
  96 passes]
- Fire states 0x49 / 0x4a FUN_00075a2e / FUN_00075a76 and the shots FUN_00075980 (+0x79 = 0xf: sample 0x1b, no pan,
  FUN_000603bb -> FUN_00059729 = projectiles.js createShot: record kind 2, +0x2a = 1 "fire jet") and FUN_00075abe
  (+0x79 = 0x10: sample 0x2b, a bullet with its angle: FUN_0005a611 with [0x138d9d] = 1 computes FUN_00012131 into
  +0x18 and +0x1a = 1). State 0x14 calls them for those kinds. Fire jets in flight FUN_000592bb / FUN_000591f3
  (flameFlight: sample slot 5 / 4, sprite 0x179e / 0x656 + frame) and their impact FUN_00058c76 (a burning-ground object of
  type 0x47..0x4d, [0xf3e99] = the terrain byte of table 0x1057a7; the sector byte uses DX >> 7 << 4, the terrain
  byte, not y: a quirk; DH of the caller's EDX is taken as 0 [approx; equal in the oracle run]). Position shots
  (FUN_000751eb) stay gated. [oracle: level 12, 2 shots, 25 flights, 6 impacts]
- Gun with a target FUN_00076af4 (vehicles.js gunAttack; reached by +0x31 bit 4, +0x62 bit 3 or +0x67 bit 7): the stat byte
  +0x14, every +0x3c passes FUN_00074a95 (turretTarget gun branch 0x74fe8: the target's centre, [0xf4134] = the
  target), out of range an attacker gives up, else turn one facing step towards the led aim point and fire when it
  points at it (target reaction FUN_00074020, spread, FUN_0007698b). [oracle: level 3, 62 passes]
- Object death timer 0x4a0a4: FUN_000838df (objectDamage, strength 0x50 at + 1, + 1, [0x13c967] = [0x134f12] = 1),
  then the record is freed. NOT an explosion: the first version called the explosion and diverged (level 3 pass
  2961, found by loop-head bisection). [oracle: levels 3, 17]
- "Enemy destroyed" speech FUN_0004602f (board.js enemyDestroyedSpeech: 7 phrases at 0x11582b, used bits 0x10d2b5)
  [oracle: levels 3, 11]. Losing commentary FUN_000456ae (10 phrases at 0x1157a7, bits 0x10d2bb, computer voice
  FUN_000463b2), winning taunt FUN_0004653f (0x1157f3, 0x10d2af), commentary FUN_00045688 + FUN_00012564 (timers.js).
  [scen: losing commentary equals the oracle (level 3, clock 0xc0); taunt and commentary [static]]
- Attack command bookkeeping 0x4704a (orders.js unitCommand): command 5 marks +0xad = 1 for a position inside an object
  box (FUN_00049557), command 2 the same with [0xf3e0f] / [0xf3e11]. [static]
- The sprite list colour slots 8..11 are all FUN_0005f3b7 (table 0xf44fc..0xf4508; a remains object of team 1 uses 9)
  (render/playfield.js setColour); the random smoke FUN_0002c251 of burning objects (0x49f45) and fort effects
  (0x82c08) uses fort.js smoke. [oracle: level 3]
- The player's attack order (src/game/subsys/attackclick.js, called from orders.js clickOnUnit for an enemy unit, 0x683eb):
  soldiers FUN_000726b1: the clicked unit's group (-(group + 1)) or lone unit index as order word, command 5 (FUN_00046a75
  with [0x1436c4] = 1), order cursor 0xadf, marker FUN_000732a5, "outnumbered" speech FUN_000464e8 when FUN_000728e9 finds the
  squad alone in its list and the target group stronger than twice its strength (FUN_000968d2), else the attack
  acknowledgement FUN_00045fd6 (7 phrases at 0x1157e5, bits 0x10d2ab). The hover over an enemy unit gives the attack pointer
  (type 1, sprite 4, path preview FUN_0005eefa; also 0x19d6e / 0x19cdb / 0x19d3d shapes). [scen: level 3, a squad selected and
  an attack ordered on a soldier of group 124: the whole memory after 70 passes equals the oracle]
  Ground / building attack clicks (0x727ab: FUN_00028baf, FUN_00019e97, FUN_0002a233, FUN_00045f7d) are translated [static]
  only. Gated: guns and vehicles (FUN_00072cbb), types 0x24 / 0x26, the pointer of selected units of kind 3 / 0xf / 0x11 / 0x12
  (0x19579..0x19a2b), the pointer of a selected unit with +0x95 units. A gun that loses its target (FUN_00057379 via 0x74de8) now
  stands the group (walk.js orderAtOwnPlace).
- Miles and the speech/ambient bytes (levels 5, 8, 17 from loop heads 2373 / 2200 / 1400): the divergence was the ORACLE's model.
  emu_m2.py stubs every AIL wrapper: AIL_allocate_sample_handle returns the constant 0x84c100 (AIL_RET) and AIL_sample_status
  (wrapper 0xa16e1, library 0xaee60) 0, so the game's free-channel test FUN_00022b1e (status == 2, SMP_DONE) never holds and
  FUN_000226e9 picks channels by priority; the port, with the ported sample library, hands out real handles and statuses (done
  when the mixer finished the sample; the sound card's DMA clock is environment). The first overlap of two samples makes the
  channel bytes (0x11d630 / 0x11d730 playing flag and channel of the looped sample 3, 0x11d738 / 0x11d737 of sample 5, the pan
  0x13c96e) differ. Fix of the oracle model: `emu_m2.py --ail-returns FILE` replays the answers of the port's calls (tools/dev/
  ail_script.mjs records them: 156 answers for level 5's 2514 passes); with them level 5 equals the oracle in all bytes
  outside the classes after 2514 and 2515 passes (5 bytes differed without), and levels 2..20 equal at their strict stops (the
  fixtures local/captures/oracle/play/NN_pN.emu.bin plus NN_pN.ail.json). No port bug.
  The economy tests' `speechStub` class (tests/unit/economy.test.js: 0x11d630.., 0x11d730..0x11d73c, 0x13c96e) hides exactly this oracle
  artifact; runs made with `--ail-returns` do not need it (their fixtures agree with the port in those bytes).

## Ctrl+R: restart the level (src/game/subsys/leave.js restartKey, src/game/bootlevel.js)

- 0x1859f (single player): FUN_000180c4, the dialog screen FUN_00017ee0, the question
  FUN_0008b7d2 (the quit confirmation's loop with the box FUN_0008b955: 0x18c9, texts
  [0x14134c] / [0x141350]); Enter / Ok: OPTIONS.CFG, [0x1d5f4c] = 0, the fade FUN_000825e4, CALL
  0x5637a and JMP 0x56018 (the session's restart with exit 0x5637a); Esc: back to the main loop.
  The loading screen FUN_00088eb2 then restores the pointer's save-under with AX = the channel
  count FUN_000229b5 returns ([0x11de82]; another x than the saved one: BX does not matter).
  [oracle cr1: the box frames equal; at the new level's third loop head the memory equals the
  oracle outside the timing classes (the fade passes fewer ticks in the port, so the speech
  face state 0xf4164 and the portrait differ)] [approx, host: the browser does not show the
  fade's frames]

## Shift + click on a squad of a selection list (src/game/subsys/orders.js inListCheck)

- FUN_0006db17 with Shift held (and [0x1396e6] = 0): FUN_0006db89 removes the group from its
  list (a list left with one group or none is freed); a list left empty: FUN_00067945 and
  [0xff370] = 0xff (CF clear on all of FUN_00067945's paths); otherwise the leader unit
  (+0x13) of the list's leader group is selected (FUN_00069200 with [0x13994c] = 1). [oracle sh1:
  A, then Shift + click on squad 1: the list 02 00 ff 02, frames at loop heads 7..12 and memory
  at 12 equal]

## Video: the oracle's SVGA and VGA models, draw-time frames, the VGA mode (src/game/svga.js, subsys/scrvga.js, subsys/vgadraw.js)

Evidence and results: docs/evidence/playfield.md "SVGA model", docs/evidence/vga.md.

- SVGA (VESA mode 0x100, window A at 0xa0000, 64 KB granularity): the game draws through the window; the page the drawers
  target is [0x131365] (a bank number; page n at n << 16, 640 bytes per row), swap_wait's flip (FUN_0003c416, 4F07) shows the
  other one; the mode set (4F02) and FUN_0003c444 clear video memory. The oracle model stores the window to video memory on a
  bank switch (4F05); the port's `Svga` holds linear video memory and the drawing code computes bank and window offset anyway.
  [static] [oracle: seeded with DOSBox frames it reproduces them in all pixels, ~90 frames]
- The simulation's drawing code writes the pixels itself (Draw, Playfield.blit, the panel transfers, dots, circle, the pointer's
  save-under reads the page): a frame is the model's displayed page. The loop-head renderer is the adapter path for DOSBox
  snapshots (unflagged differences of 4..210 px in some levels: it cannot see the order of post-draw updates). [oracle] [reg]
- Pixel details found by the comparison: bullets draw (+4 & 0xf0) + 0x17 (0x5a1c4), the shaded particle dot FUN_000801c0 takes
  its colours from the tileset table; in VGA the dots are FUN_0008004b / 0x800c2 / 0x8011a with different shading.
- VGA terrain FUN_0007e544: latch copies from the tile cache (0xa81f0, written by FUN_00080ba9's 240-tile copies: the part the front end
  never needed). Runs of identical tiles draw single tiles' pixels. VGA sprite entries 0x5b1b6 (only the first byte of each pair is
  copied), 0x5ae38 (byte 7 of 8 never written), the silhouette 0x5b2a6, the VGA rotozoom 0x3e3dc (columns; FUN_0003d94b patches its
  own code), the horizontal line 0x80245 (a line starting on plane 3 is one pixel longer), the low-res panel copy 0x2dc69.
- FUN_00084f8f (an animated object's frame wrap blasts around it): the explosion with [0x13c940] [0x13c967] [0x13c969] [0x13c96b],
  critters within 0x18 (FUN_00087143), units in (x..x + 0x18, y..y + 0x18) of other teams; FUN_0004a03f scales the strength by [0x10d4cd]
  percent on a building or an unbuilt bridge (FUN_00028e6e with [0x13ad0c], FUN_0002ac6c); the object's +0x22 loses 8 and below 0
  the record is freed with a smoke puff (FUN_0007e1e0). [static] [oracle: levels 4 pass 1036, 9 pass 666, 20 pass 516 equal in frames and memory]
- The oracle's loop-head events are `L<k>:mouse:AX,BX,CX,DX` (k = 1 the first loop head); `@14741#k` re-runs the snapshot hook at the stop
  (off by one). The in-game VGA swap wait takes ticks like the SVGA one with `--vgaswap`.
- Order target checks (src/game/subsys/ordercheck.js, called by FUN_0007b3b5 / walk.js orderDone): FUN_0007b492
  (unit order +0x5a = 2 / 5: robots and guns: a group (+0x50 = 0xfb2e: +0x12 alive and another team than
  its leader) or a unit (0xef1f: alive, another team) stays, a position stays while FUN_00019e97's
  class byte is non-zero; others: FUN_00073324's unit, or for +0x50 = 0xd80 a position inside a plain box
  record (FUN_0002ac6c), an object box (FUN_00049557) or on a non-zero class) and FUN_0007b546 (the
  group's words +0x2c / +0x2e / +0x30; CLC = the group order is complete: +0xb1 bit 0, FUN_00069da3,
  group +0x3a = 0; the robot-position variant FUN_0007509f is gated at 0x7b60b). [oracle: level 5 pass
  2372 and level 11 pass 1726 run it (FUN_0007b492 first reached at their former stops 0x7b40a)]
- 0x7a568 (a leader with an order of kind 2 near its target): FUN_00079855, an order 1 at its own
  position + 8 (FUN_00057379, then FUN_0007b3b5), FUN_0007a326, FUN_000775fd. [static]
- Stop-1 of a merged run where the speech state differs from the oracle: levels 5 (pass 2373), 8 (2200) and 17
  (1400) show 0x11d738 / 0x11d73b / 0x11d630 (+ 0x13c96e) the speech start / playing state, which depends on
  the stubbed Miles sample status of the oracle; their rows stop before. The first differing loop head is
  found by tools/dev/level_bisect.mjs with the oracle's --headsnaps. [oracle]
- Still gated (movement): 0x794d0 (+ FUN_00063cf0 / FUN_00049b4a, FUN_000796df), 0x791a0 (the 0x1435 object
  takeover: FUN_00063f27, FUN_00077f20, FUN_0006dae1, FUN_00075c99), 0x781f5 / 0x78287 terrain handlers
  (fort capture helpers FUN_00012832 / 12935 / 12a3a / 12b38: level flow), 0x57e4f / 0x57f0b, 0x7ae1d (the
  attack order handler FUN_0007ae1d: combat), FUN_0007509f.
  [Closed since: all of these are translated ("Attack orders, state 8, ...", "Late-level gates", "Gates in unit states ..."); the strict stops of every level are level ends (docs/STATUS.md "Campaign levels").]
- FUN_000646f2 / 0x6473d / 0x647a0.. (JMP targets of 0x9b1bf and others) are not a coroutine switch: each saves EAX..ESP at
  0x671a0..0x671bc, loads the main stack ([0xf4034]), sets the error code [0xff330] (0xf here; 8, 9, 0xa for the
  siblings) and jumps to 0x64a94, the fatal error screen (register dump, text by FUN_00064dbc from the table
  0x14107c, then JMP 0x5130d: the program ends). A CPU leader inside a vehicle (+0x79 = 2) on 0x9b1bf, and the
  gathering unit without a partner (0x7952f -> 0x646b7), are therefore asserts of the original that no valid
  run reaches; the port stops there on purpose (g.unsupported with this text). [static]


## Winning and losing a level: fort capture, fort sequence, level end (src/game/subsys/fort.js, levelend.js, bootlevel.js levelEndToNextFrames, tests/unit/endgame.test.js)

Evidence tags: [static] listing; [oracle] tools/oracle/emu_m2.py --ingame --swapticks 4 from a level
1 loop head with pokes, compared byte for byte (outside the classified bytes) at several loop heads
and at the end state (fixtures local/captures/oracle/endgame, sha256 in meta.json); [reg]
tests/unit/endgame.test.js. Not DOSBox.

- Fort cells: terrain classes 0x64 (fort 1 = team 0), 0x65 (fort 2 = team 1), 0x6f / 0x70 (forts 3 / 4)
  of table 0x1057ea sit in the handler table 0x13b624 (FUN_000781f5). A unit of another team on a
  standing fort ([0x10d43c + n] not 0 or 2) starts the capture: FUN_00012832 / 12935 / 12a3a /
  12b38 (n = 1..4) with EAX = the capturing team; check_movable (0x1a286) calls the same with EAX = 4
  when a team still in the game ([0x10d439 + team]) has no groups ([0xfe934 + team]). Start: [0x10d441]
  = owner, [0xfe933] = fort, [0xf3f68] = 1, fort state 2, the fort ground class 0x10 -> 0x13 (FUN_00012c61),
  visibility tables 0xff (FUN_0004f696), the fort building's type 0xff (FUN_00012c39), a sequence
  record in 0x10d4d4 (FUN_00012726; in single player [0xf3f68] stays 1). [static] [oracle: win1]
- do_fort_sequence steps (fort.js fortSequenceStep): 2 stops samples, cheer / boo, the team's
  units die (FUN_0001a820 -> unitDies; FUN_000604cc of a gun adds FUN_00060b52: +8 of its stat record
  = -1 inside a fort area), selection dropped, camera; 3 FUN_00063fa7: every active non-gun unit of
  another team inside the 0xa0 box of the fort gets command 1 to the box's middle x, y +- 0x12c
  (not damage; the dword [0xf4048] is the unit pointer here, a word index in FUN_000134b2); 0xf / 0x10
  explosion particles; 0x11 fort gone; 0xaa JMP 0x1a3a5 (ESP = [0xf4034], [0x1d5b05] = 1,
  the epilogue 0x12713 skipped: the three globals keep the slot's values; runPass returns
  { levelEnd }). [static] [oracle: win1 passes 1..168, 169 passes]
- The fort debris (0x6b734) blasts 0x32 and rains on what is around: objects (FUN_000838df hit path
  blast.js objectHit (main's translation): debris, +0xf damage, the destroyed object's ground cells, its flying piece 0x6af90 /
  expiry 0x6b541), rock faces (FUN_00044288 blast.js treeRockDamage: the area cell list [0xf40a0], the cliff column
  becomes rubble, FUN_000447b2 rebuilds the area, stones 0x6adc3 / 0x6adef), road craters (FUN_00083d97),
  buildings (FUN_0003f7cb: +0x1c -= DL, +0x4f class; destroyed building FUN_0003ea87 and the unit-shot
  owner message FUN_000462a4 gated), explosion on a fort (FUN_0008363d: hit points [0xf3d2b] / [0xf3d2f],
  below 0 the fort goes to team 4). [static] [oracle: win1, cm1]
- The boo (timers.js boo / FUN_000455cf): every 0x12 passes FUN_000134b2 (the losing team's units: with
  +0x67 bit 7 they die, else command 0xf8 through FUN_00046a75 with [0x134e88] = [0x1436c4] = 1), the
  unit at [0x10cc34] dies when it is an active leader, the next leader of team [0x10cc38] boos
  (FUN_00046604: phrase from FUN_00046086, speech mode 4); the cheer (FUN_0004551d) likewise
  (FUN_00046596). [static] [oracle: win1, lose1]
- FUN_00046324 is the local capture message; the local player's loss of a flag (FUN_00046364 ->
  FUN_000463b2 with EAX = 8) loads the warning sample "?omp08.raw" into slot 0 once ([0x10cc4f]) and plays
  it (FUN_000238b3; the cache test against [0x11de78] never holds: nothing writes the word).
  [static] [oracle: flag1]
- FUN_0007b224 (reaction delay +0x66) uses the target FUN_00073324 found (its ESI), not the caller's;
  FUN_0007b492 (order 2 / 5 still valid; movement's ordercheck.js, which replaced my orderdone.js in the merge) translated for units
  heading at an enemy (found by lose1: the unit on the own fort attacks the player's gun). [oracle]
- Level end 0x1a3a5 (levelend.js): victory as before; defeat 0x1a432: fade, the film (FUN_0008a630,
  EAX = [0x1dfc81] + 1 & 3, EBX = planet, ECX 0), music 4, the mission report FUN_0008967a: the planet's
  report picture FUN_00088d23 (like FUN_00088c12 with [0x13d019] and ECX never counting: the loop
  has no exit but the fatal one), title, lines [0x141118], numbers 0x119042, the level time, the two
  buttons (sprites 0x1941/0x1942, 0x1945/0x1946 at y 0xa3, hot spots 0x13d7b3 with the language's offsets
  0x1da464 / 0x1da470), then a loop of one swap per iteration: R / the right button = retry (CLC),
  Q / the left button = give up (STC); [0x10d40e] skips the buttons. Retry with [0xff381] jumps to
  0x55cec with the same level; give up or no [0xff381] = code 0x2e at 0x13ae4; [0x10d40e] code 0x30.
  The two paths and the new level's set-up equal the oracle. [static] [oracle: lose1, quit1]
- Session / host: Session.pass() returns 'levelend'; Session.levelEndFrames({input}) =
  bootlevel.levelEndToNextFrames (a frame driver for the level end's waits; 'poll' of the results
  screen's key loop takes one frame of it, 'reportSwap' names the report's swap); exits to 0x13ae4 run the
  front end without the teardown 0x892cf (the JMP comes straight from 0x1a3a5). src/ui/game.js
  runFlow starts it in the front-end mode (the VGA picture); runGame stops with a diagnostic. [reg
  browser test]
- Gates left in this area: a building destroyed by an explosion (FUN_0003ea87) and the owner message
  FUN_000462a4, a crate destroyed (FUN_00083cda), object type 0x1f destroyed (FUN_00083c05), the
  particle loop's AX/BX at a fort debris expiry by life (only the landing is modelled), multiplayer
  fort paths, the demo level end 0x1a717, building box open at a capture (FUN_00026950).

- Demo paths of the level end and the front end [static]: the demo flag [0x1cd2f6] (and [0x10d40e]) is set only
  by the command-line scan FUN_0001ac34 (argument [0x1c5171] against the list 0x1a4608), so 0x1a717 (demo
  level end: FUN_000891f8, a random film, JMP 0x13ae4) cannot be reached without that argument (the browser
  has none). The menu time-out 0x55e20 is dead: [0xff312] is written only with 0xff (0x513b2) and decremented
  only when it is not 0xff. 0x55f45 (the intro film function) has no caller in the listing's xrefs. They
  stay gated (g.unsupported) at their addresses.
- The results screen's score and rank [oracle: endgame.test.js score4]: FUN_0008a2d6 (level * 1000 + kills -
  losses scaled by par / time) and FUN_0008a252 (rank) leave 0xfa8 and 50 for level 4 with 9 kills, 3 losses and
  500 s; the counters themselves are reset by the next level's start.
- The building panel left open at a capture (FUN_00026940 -> FUN_00026950) calls src/game/subsys/building.js
  closePanel [static]; the computer voice messages (FUN_000463b2) are speech.js compMessage (flag loss: 8; the
  music.js notice: 0x10).

## Long video runs, VGA dialogs, mode switch, presentation (graphics work; docs/evidence/video-long.md, vga.md)

- Long runs [oracle]: every level's strict run (SVGA to the stops of the levels table, VGA to its own stops) is compared with the
  Unicorn oracle's video models at **every pass**: `emu_m2.py --framehash` writes `OUT.framehash.txt` ("N sha1" per main-loop head, sha1
  of the displayed picture + DAC); the port's picture and DAC hash equal at all loop heads (tests/unit/frameslong*.test.js,
  vgalong*.test.js), plus sampled full pictures (every 53rd head from 7: pixel and DAC counts, bounding boxes with
  tools/dev/frames_long_cmp.mjs, vga_long_cmp.mjs) and, for the levels whose speech bytes do not differ (the oracle's Miles stub:
  levels 5, 8, 17 differ there as in levels.md "Play"), the memory at the stop outside INGAME_CLASSES with the counts asserted.
  No divergence was found in the drawing of any level in either mode; the SVGA stops moved on with the merged main (e.g. level 1 pass 3330,
  level 15 pass 3012). A stop at a loop head with scripted events re-runs the oracle's head hook: emu_m2.py's head snapshots, hashes and
  `--shots` now skip that second call (`dup()`), without it the per-pass numbering shifts by one in runs with events.
- VGA text and show_resource [static, oracle]: FUN_00044211's character loop (0x44249) has no drawing left (it only walks the string and
  adds 2 per space); the VGA call through [0xf436c] = FUN_00081513 sets the graphics controller (mode, set/reset, rotate, bit mask). Now
  `text44211` runs fn81513 in VGA. show_resource (0x1b212, VGA, byte [0x11d636], which no code sets: the only reference is the read) writes the
  credit line "%08d  %05d" at 0x1a4208 [static]; both against an oracle run with the byte poked (tests/unit/vgaextra.test.js). The radar:
  [0xf430c] = FUN_0005b809 (radar images) runs at every level start, translated; [0xf4310] = FUN_0005b8eb (the VGA radar blit) has its only
  call at 0x5ed99 inside the code run 0x5ed4e..0x5eef9, which nothing reaches (no E8 / E9 / 0F 8x / 7x / EB with a target in the run from
  outside, no dword holding an entry address, tools/xref.py) [static]: dead code, so no oracle case can reach it. A radar click, drag and
  release in VGA scrolls the view and every frame and the memory equal the oracle.
- In-game dialogs in VGA mode were gated at the pointer save-under entry 0x81056 and the swap entry 0x81712: now `pointerTarget` accepts the
  planar entry (screen.js callPtr) and `swap` runs FUN_00081712 with the dialog's AL (frame.js swapWaitVga(g, al)). The in-game menu
  (fade-in, Cancel pressed), the pause sign (both animation frames) and the quit box are drawn through the VGA draw entries: every dialog
  frame equals the oracle's VGA picture and DAC (tests/unit/vgadialogs.test.js; port frame n = the oracle's n+1-th execution of the wait's call
  site; the oracle's scripted key latency differs from the port's by 2 frames, so the key-driven dialog test compares dialog frames only). A key-driven exit does not line up with the oracle's scripted key latency (the first loop head after it differed by two 43x6 pixel bands of the face frame and by the tick counters, an artefact of that latency); the same menu closed by a mouse click on Cancel (port F<n> events = the oracle's @ADDR#<n - 1>) equals the oracle at every loop head after it and in memory (tests/unit/modeswitch.test.js, third case).
- Game Control's SVGA / VGA switch [static, oracle]: Ok (0x8cc02) calls FUN_00081dbe (SVGA On) or FUN_00081c84 (SVGA Off), each returning at once in
  the chosen mode, with FUN_00093df3 before and FUN_0008cdbf (palette file again, working palette black, fade) after when [0x1c51b9] is 0 for
  Off / non-zero for On. Translated (gamemenu.js okControl, fn8cdbf). The dual-model oracle (`--svga --vga`, `--vgainit` = start in VGA,
  `--shots`): the model of the active mode answers the window at 0xa0000, INT 10h AH=0 selects VGA, VBE 4F02 (real mode via INT 31h/0300 or
  protected mode) selects SVGA. Both directions from level 1: the picture and DAC of every loop head after the switch (heads 3..14) are equal;
  memory equal outside the classes plus [0xfe96f] / [0xfe975] (the graphics controller mode register read back by FUN_0008153d: the
  oracle's VGA model clears it at mode 13h, the VGA BIOS and the port's model leave 0x40) and the Miles variables 0x1fe5b4 / 0x1fe5b8.
  tests/unit/modeswitch.test.js. Session: the DAC shown is env.video.dac (every upload path ends there; Session.dac lagged after the
  front end's port-write uploads).
- Presentation (host): the loading screen, the level-start fade-out of its picture, the teardown picture and the Ctrl+R restart yield per
  retrace (fn88eb2Frames, startLevelFrames, levelTeardownFrames, restartSameLevelFrames; sync wrappers `drive` them, so every comparison
  runs the same code). Their code runs with g.env.frame unset, so FrameRunner takes one tick per yielded retrace [approx, host]. The
  browser's front-end presentation shows the level's SVGA pages while the hardware is in the VESA mode (`Vga.active`: set by an INT 10h
  mode set, cleared by the VESA mode set in screen-vesa.js int10ax) and the VGA picture otherwise.
- Not translated here: the debug text of FUN_00044211's callers other than show_resource (they draw nothing, see above) and the unit /
  object debug displays (flags 0x11d638, 0xff376: key toggles at 0x18715..0x1874d, not part of play).
- Input scenarios in the middle of a level (tests/unit/videoscenarios.test.js; tools/dev/scenario_start.mjs, scenario_cmp.mjs; docs/evidence/video-long.md "Scenario
  repro") [oracle]: A (select all in view), a left click move order, a drag box, a radar press / drag from pass 1500 of SVGA level 2 and VGA levels
  2 and 5: equal at all 140 loop heads and in memory. Found: the SVGA model got no pixels from the drag box and the order path (hud.js passed the
  polyline's dots to putPixel without the colour; the loop-head renderer drew them, the displayed frames did not): fixed, the dotted rectangle
  (colour (team << 4) + 0x15, 2x2 dots, 4-step dash) is now in the frames. FUN_00029090's inside branch (0x290fd..0x29134: the unit's team class byte
  [0x11597d + team * 4] against the plane-1 cell, then the unit's terrain table [EBP + 0x18]) is translated (orders.js fortCellBlocks) [static].
  Open: SVGA level 5 with the same script (click at 200,150): unit 4's walk words +0x4c / +0x4e / +0x50, group byte 0x185860 and [0xd7b03] are 0x20 off
  from the oracle at loop head 9 (writers FUN_00079f65 / FUN_0007a04e / FUN_00046e55 / FUN_0004bd84): the group move order, not drawing.

## Economy: production completion, item choice, repair, destroyed buildings, barrels (src/game/subsys/draw.js, gunplace.js, repairbay.js, destroy.js, destroyfx.js, barrel.js; tests/unit/economy.test.js)

Evidence tags: [static] listing; [oracle] tools/oracle/emu_m2.py --ingame --swapticks 4 compared byte for byte (outside the classes
of tests/unit/economy.test.js: tests/unit/levels.js INGAME_CLASSES + the stubbed-Miles bytes 0x11d630 / 0x11d730..0x11d73b / 0x13c96e +
[0x136354]); [obs] none (no DOSBox in this phase). Oracle fixtures: local/captures/oracle/eco (docs/evidence/levels.md "Economy").

- Vehicle factory (type 1) production complete, 0x42078 [static] [oracle: level 2 passes 1 and 41, and the ten runs below]: FUN_000416a1
  (the time of the next item, +0x22 not zeroed first), +0x34 = 0x44, FUN_0004236f for item AL / team AH: [0xf3f68] set: nothing; [0x1fb7d8] = 0;
  a gun class ([0x132faa + class]: FUN_000424eb, below); the owner's [0x10d43d + team] != 0xff: nothing; else the vehicle appears at
  (x + 0x17, y + 0x20) (FUN_0004fb02 with [0xff37b] = 1, ESI = the building's type record 0xd6120 + 0x4a * type: stored at
  [0x136354]; for a building drawn this pass the blitter's ESI is left there instead: class scratchEsi), the new group's first member is
  announced for the local team (FUN_0003e964 with EAX = the building) and gets command 1 to (x + 0x17 + 8, y + 0x20 + 0x38) with the
  marker 0xabb. The next item: [0x1fb7d8] set (a gun without a place): [0x17e72c] += +0x2a, FUN_0009c3a6, [0x1fb7d8] = 0; else +0x2a = 0 and
  for team 1 FUN_0009c3a6, else the same item again unless FUN_00027741 (gun limit) refuses it (item 0xff, +0x22 = +0xa = 0).
  The squad version (types 4 and the fort factory) existed before.
- Computer player's later item choice (FUN_0009c3a6 / 0009c3f7 / 0009c451 when +6 bit 1 is set, [0x1fb7d8] clear, and for the factory and fort +0xc >
  1000) [static] [oracle: level 6 pass ~210 and the long runs]: FUN_00097f41 = region[+0x19] * (100 - 100 * [0x143844] / ([0x143844] + [0x14383c]))
  / 100 (a negative [0x143844] * 100 or a quotient overflow is a #DE: gated), < 500 (unsigned): first choice; FUN_00027779 (team 1's units with
  +0x79 = 2 in the region, FUN_0009c1c5 of their position, plus the buildings' current guns there; [0xf3e93] = 1, count in [0xf4138]) as a signed
  byte >= 2 (4 for the fort): first choice; FUN_00027748 (gun limit): first choice; else FUN_0009c791 = the first-choice picker with the
  tier byte +0x49 / +0x4a / +0x4a and the class list 0x1437ea (unsorted).
- Finished guns, FUN_000424eb (src/game/subsys/gunplace.js gunFinished; CF returned): the computer team's gun is placed at once with
  [0xff37d] = the item meanwhile (FUN_0009c4ab, [static] [oracle: level 6 pass 167, a fort slot]): a region with the fort bit (+0x18) tries
  the six slots of the level (letters 0x10d1a3 + 6 * level -> 0x10d299 -> offsets 0x135244 from the fort corner [0xf3d1b]) not covered by a gun
  (FUN_0004dda6), else the search over the terrain classes 0x2d, 0x35, 0x36, 0x37 (FUN_0009c707: the first cell of the region, row by row, whose class
  FUN_0004db9f accepts with [0x1437cf] = 1, its class bits cleared; accepted when the main RNG & 0x7f < [0x1f94b0]); the gun is made with
  FUN_0004fb02 ([0xff37b] = [0x1396e4] = 1, ESI = 0; FUN_0009c653: position - 0xc (- 0x10 unless class 2)). No place: CF, [0x1fb7d8] = 1. FUN_0004db9f
  gets DL = what the production rate FUN_00041ca9 left in DX (100 * hit points modulo the maximum) and CX = the class [static: the random search
  was not reached by the oracle runs]. The computer team's queue +0x4b never fills in single player; stop_gun_placement (FUN_0004df71 /
  0004dfa9) places queued items one by one [static].
- Losing commentary FUN_000456ae (crap_timer 0x45389, from 180 s when the player holds < 25 % of the regions) [static] [oracle: the long runs
  past pass 3330]: a random unused one of 10 (FUN_00046086, mask 0x3ff, used bits 0x10d2bb) of the message word table 0x1157a7, FUN_000463b2 when
  [0x13446b]. (A speech item; ported here because every level stops at it at 3330 passes otherwise.)
- Repair facility (type 0) [static] [oracle: tests economy repair-own / repair-enemy with a poked damaged vehicle]: the bay is the cell of terrain class
  0x66 at the building's cell + (1, 1) (+0x81 in the plane of cells); FUN_00078287 (handler of that class: not the spare unit, hit points below the
  maximum, +0x79 = 1, an alive type-0 building at the unit's point with +0x22 = 0) -> FUN_00078531: the building whose bay cell is the unit's cell; of
  another team the unit is sent away (order 1 at its place via FUN_00057379, chains dropped, command 1 to (x + 4, y + 0x38), marker 0xabb, +0xb1 bit 0
  cleared); an own unit: the computer voice 6 (single player or the local team), +0x67 bit 6, +8 = its unit offset, +5 = its colour, +0x3b = 0, +0x22 =
  ((missing / 0x14, at least 1) + 1) * 0x370 / [0xf3d81] (FUN_000416f5), +2 = +3, a selected vehicle gated (FUN_00067945). Repair step every 0x11 passes
  (+0x3b): the vehicle must be active and of the building's team (else sent off with [0x1c4c78] = 1: no full hit points), its hit points (+8 of the stat record,
  maximum +0xa) rise by missing / seconds left + 1 (FUN_00042188: +0x22 / rate / 0x11; a negative counter is a #DE) as 16-bit with a signed minimum 1;
  +0x22 -= rate, <= 0: the vehicle leaves (full hit points, +0x67 bit 6 cleared, group order here, command 1 to (x + 8, y + 0x42), +0xa5 = 0x66, voice 7).
  Orders into a type-0 building get a waypoint at its entrance + 0x40 in front of the path (FUN_00060829: 0x7adf1, destroyed ruins for kind 0x24 0x7ae13)
  and the group order marker 0xacb (0x7aca4).
- A building destroyed, FUN_0003ea87 (src/game/subsys/destroy.js) [static] [oracle: FUN_0003ea87 called on types 0, 1, 2, 4, 8 and with units and a repaired
  vehicle inside; FUN_0003f7cb with the speech]: [0x11d5d2] = 1, the building panel closed if it showed it; type 2 (a fort's factory record): freed; else the
  terrain restamped with its destroyed pattern (table 0x132a08, FUN_0003f786), the per-type effect routine (table 0x402d1: 0x3f8e6, 0x3faf0, 0x3fdc4, 0x400a6,
  0x4011b; types 2 / 5 / 6 RET), generated from the listing instruction by instruction (tools/gen_destroyfx.py -> destroyfx.js: each moves the building's words
  and immediates into the effect globals and spawns debris particles through FUN_0003f890 = one FUN_0006af34 particle at (x - 0xa0, y - 0x5c), the trail
  pointer [0x132ff1] += 0xa), two small and one large smoke column (FUN_000402f5: stationary effects, secondary RNG), the destroyed-state effect record found
  for the damage list (FUN_0003f8be), the vehicle repaired inside killed (FUN_000604cc) and every active unit inside the footprint killed (FUN_000638dc ->
  FUN_0008479d). No building of types 3, 5, 6, 7 occurs in levels 2..19 (type 7's routine is [static] only).
- Damage effects of a building (FUN_00082b15, draw.js buildingEffects) [static] [oracle: tests economy damaged-building, a factory at 300 of 2000 hit points,
  poked]: a record whose threshold passed gets an explosion of strength 0 at its position ([0x13c967] = 1, FUN_00082e0c with the building as EBP) and smoke
  FUN_0002c251 (not for the "destroyed" record 0xfffe); an active record with sprite 0x6f6 starts smoke at (x + 5, y) with probability 1 / 32 (secondary RNG).
- Rebuilding [static] [oracle: a destroyed factory with +0x45 poked]: a building with 0 hit points and +0x45 != -1 counts +0x45 down by the region-share
  rate FUN_0003f0e2 (100 + ...) every pass; every (rate * 0x1e) the first active "destroyed" record of its list +0x3c is finished (FUN_00025682); below 0 the
  build-up record FUN_0003f715 (first free of 0x1c4104; the debris list of its destruction, +0x2e, is played back by play_shwing) starts and +0x45 =
  (+0x49 * 0x11) * 0x64 (16-bit) again; the completion calls the type's initialiser through [type record + 0x36] (screen-panel.js BUILDING_INIT).
- Wreck on blocked ground, 0x7882e [static] [oracle: wreck-free / wreck-blocked, a vehicle (kind 0x1e) with hit points -1 poked, FUN_000604cc]: FUN_00060901's object
  takes the position FUN_0006096f leaves in AX / BX (snapped: +7 and & 0xfff0; a bug of the port found by the oracle); a flagged cell, another unit's box or a
  region box (FUN_00078891) blocks it: the object stays snapped and the four points 12 pixels around it get an object hit of 0x7f (FUN_000838df with
  [0x13b65a] = 1; EBP at that point: the dying unit, the unit in the way, or the end of the unit table).
- Barrels and gun objects [static] [oracle: FUN_000838df on barrel 14 of level 6 and its 20 pieces for 200 passes; object 15 of level 17 with a manning unit poked]:
  an object of type word 0x15e / 0x15f destroyed (FUN_00083cda, called before the rest of FUN_000839f8): its cell class 0x16, an explosion of 0x7f at (x - 0x10, y - 0x10)
  ([0x13c966] = [0x13c967] = 1), 10 / 20 pieces of the particle kind FUN_0006b824 (init 0x6b833 after the common start FUN_0006aa34, landing callback 0x6b87f: the
  explosion sample once per pass near the view, a blast of 0x28; on water freed, else a puff 0x1d9 with sparks and debris). The landing callback near the
  view needs the particle loop's BX at the landing (not modelled: gated at 0x6b886 like the fort debris 0x6b739). Object type 0x1f destroyed (FUN_00083c05): the
  units with state 0x3e or +0x87 bit 5 whose +0xaf is its index die.
  [Closed since: the landing BX of barrel pieces and fort debris is kept (g.particleBx) and oracle-equal, "Gates in unit states and callbacks closed against the oracle", STATUS "Late-level gates".]
- Port inaccuracy [approx]: the production completion of a building drawn this pass stores the sprite blitter's ESI in [0x136354] in the original (a pointer
  behind the last sprite's pixels); the port stores the type record (correct when the building is not drawn). Only the 4 bytes differ (test class scratchEsi);
  nothing reads them after the level start. Environment, not port: a build-up record never used before has +0x10 = 0, so the completion speech
  (FUN_000462e4) reads the object's team at linear 0x31, the real-mode vector table: 0x13 in the oracle's low memory (tick0.mem), no speech [oracle:
  rebuild-first]; shwing.js uses that byte for object 0 [approx: the DOSBox IVT model does not hold it], other low addresses are gated.
- Evidence structure: the levelplay rows (tests/unit/levelplay.test.js) cover the level start to N; tests/unit/economy.test.js continues from the oracle's own
  state at N (play/NN_pN.emu.bin) to the pass before the first combat gate; tools/dev/level_run.mjs LEVEL 7000 1 measures the same strict stops from the level start.
- Tools: tools/oracle/emu_m2.py --entry FUNC --regs eax=..,ebp=sADDR --retaddr ADDR (one function called with registers, stop at its return) and
  tools/dev/fn_cmp.mjs (the port's translation called the same way, compared outside the classes); tools/dev/watch_var.mjs (passes where a dword changes);
  tools/dev/level_bisect.mjs IGNORE=lo-hi (static byte ranges to leave out, the stubbed-Miles bytes).
- Long runs after the economy / combat merges [oracle] (docs/evidence/video-long.md): SVGA to 3400..6300 passes, VGA to 3400..6950 per level; a bug found
  by them: in VGA the sprite core reads the remap table 0xd0008 from game memory, which the original's colour function (FUN_0005f3c9 family) has just
  written, while the port's Draw applied the playfield colour state at the end of the draw (SVGA reads it from that state): two pixels of the
  "hardware manufactured" bar (printHardwareManufactured: a sprite pair at (0x56, 8) and + 0x78) took the previous colour slot; fixed in Draw.colour (commit at
  once in VGA). The damaged building bar of the building panel (FUN_00026bae 0x26bbc: percentage = hp * 100 / max, bar height 10 - pct / 10 rows of colour
  0x79 through the clipped box FUN_0007faa0 -> [0xf4318] = FUN_0003d449, then "NN%") is translated for SVGA [static] (not exercised by an oracle run: no
  damaged own building in the scenarios; VGA gated at 0x7fb23, the planar box fill). Still gated: the loop-head renderer's factory-in-view cases 0x41343 /
  0x4185b (src/render/playfield.js; the model path draws buildings by the simulation), barrel pieces landing near the view 0x6b886 (needs BX of the
  particle loop: the particle step would have to keep its screen y).


## Late-level gates, turret position targets, poke scenarios (src/game/subsys/turretpos.js, takeover.js, crewfire.js, bridge.js, soldierfire.js, levelunits.js; tests/unit/poke.test.js)

Evidence tags as above. New method [oracle]: **poke scenarios** (tests/unit/pokescen.js, tools/dev/mkpoke.mjs, docs/evidence/levels.md "Poke scenarios"): a path the compared games do not reach is forced by changing bytes of a loop-head
dump (`pokes`, at the start; `at`, delivered at a loop head: the oracle's `@14741#N:poke:`), or by calling the original function with registers (`call`: `--entry FUNC --regs .. --retaddr 60000`, then the passes
continue from its end state); the port and the oracle run the same bytes and the whole memory is compared. Coverage marks (src/game/cover.js, `cover('name')`) prove that a scenario reaches the branch it is
named for; the test asserts them. Bases that are oracle loop heads (`oracle: true`) start a late part of a level at the oracle's own state (levels 9, 11..15, 17).

- Turret position targets, FUN_00074a95 branch 0x74ab9 (turretpos.js; guns and vehicles ordered to shoot at ground: stat record +0xe / +0x10 not 0xfb2e / 0xef1f): out of range (0x74aef) aims at the point;
  the object box test of +0xad (FUN_00049557; 0x74ccc), a marked box record (FUN_0002acb0; 0x74cb4: the group order is complete), a building door (FUN_00028baf; its CL compare is the POPAD-restored
  low byte of the target x: the original's quirk), an alive building of the player's team (+0x6f bit 4), FUN_0007509f's aim point search (the target, one random neighbour of the 3 x 3 table 0x13aa84, the nine
  neighbours with the range one lower; none: the "go" speech FUN_000461d8 and the object box test; found: the shot record list 0x1cd2ac) with FUN_000755b8 (terrain class and range), then 0x74ce4
  (a moving vehicle stops: stat +0x17 bit 0, +0x62 bit 6, FUN_0007a326) or 0x74c45 (the order ends: a gun takes 0x74db0, a vehicle STC). [oracle: gun-pos-direct / -blocked / -range / -objbox / -boxrec / -edge1 / -edge2,
  veh-pos, veh-pos-moving] The type 0x26 branch (0x74b38, FUN_0007533e) is translated since [oracle: fire26-*], see "Level 1 input gates closed". Own-team group / unit targets (0x74d7f / 0x74fc2): FUN_000826f9 returns at once unless [0x6593e] is set [oracle: gun-own-group, gun-own-unit].
  FUN_0007483c's shell lead returns its carry (STC at 0x74992 after the state checks) for the non-tank types too (0x74f08 was gated for it).
- Unit states 0x47 (FUN_0007455d, kind 0x10 soldier fire: frame 1 is the shot FUN_00060307, frame 2 the continuation = state 5's 0x74480) and 0x41 (FUN_00074645, kind 0xf: the shot FUN_000603bb, the 0x746ee target check,
  an attack order 0xfb becomes 5) (soldierfire.js) [oracle: levels 13, 12 from the stop to the level end: l13-fire47, l12-flame41]. Found: FUN_00028938's weapon range for a soldier kind without a stat record ([+8] = -1)
  reads the byte at linear 4 (the real-mode vector table: env.lowMemory, 0xf4 in DOSBox); FUN_00085344's blast flag branch ([0x13c96b]: +0x87 bit 1, a type 0x26 unit takes no damage) was gated; the message bar text
  pointer of FUN_00012564 is the relocated immediate (timers.js stored the static address).
- Death of a type 0x24 unit (0x60a9d, damage.js unitDies): the object record it works on ([+0x28]) is released (+0xf bit 3 / +0x19 / +0x11 with +0x87 bit 6, else +6 bit 3 / +0x37; +0x6f bit 4 also bit 2) [oracle: levels 14, 15].
- A leader takes over the object of type word 0x1435 at its group target (FUN_00079145 from 0x791a0, takeover.js): FUN_00079749 (another group reserved it), FUN_00063f27 (the cells beside it), the member walks to the cells beside the object
  (FUN_000792ed; a member already on a job leaves the group: FUN_00075c99 = board.js splitMember), the squad enters it (walk end of +0x87 bit 4: 0x794d0, FUN_000796df, formation spot 0x77413; states 0x3d / 0x3e / 0x40 =
  FUN_00063a2b / 00063b25 / 00063a5d), and the leader becomes the vehicle when every member is in (FUN_00063b70; FUN_00063c30 clears the members' +0x87 bits 3 / 4, +0xaf and the WORD +0x36); the undo FUN_00063cbd /
  FUN_00063cf0 / FUN_00063c82 (also at 0x5f972 when the object vanished under a state 0x3d unit). [oracle: levels 11, 17 (l11-takeover, l17-takeover)]
- Vehicle type 0x20, state 0x38 (crewfire.js; FUN_0001f590 = state 9 + FUN_00057466 + the crew's fire FUN_0001f5c1): the four ports (FUN_0001fd0c..: FUN_0001fd68 = the nearest enemy in range and live, direction offsets 2, -2, 0, 4), the shots
  FUN_0001f7c7 / FUN_0001fb44 by the crew variant +0x8b (3 missile, 0xf shot, 0x10 and others bullet), the burst of the vehicle's own fire FUN_0001f6b8 (turret fire 0x58310 and order-point fire 0x57713).
  [oracle: levels 11, 17 run the wrapper and the update only (no enemy in range); the crew's fire and the burst: scenario tank-crew] 
- Idle / special animation states 0x1e, 0x20, 0x24, 0x27, 0x28, 0x29, 0x2c, 0x30, 0x43, 0x46, 0x10, 0x11, 0x12, 6, 0x16 (levelunits.js) [oracle: 0x29 level 16, 0x43 level 10, 0x20 level 15; the rest static]. Not translated: 3 (FUN_00060835),
  0x3c / 0x3f (FUN_000258a8), 0x48 (FUN_00063f98: FUN_0007979d needs the caller's ESI).
- Route planner failure (0x4bac1): FUN_0004bd84's carry is not looked at for the first and the last waypoint (ESI stays as it was): the port treated them as failures [oracle: level 20].
- An explosion on a bridge (0x83192: FUN_0002aa42, bridge.js): the box record of 0xff3d4, damage, half-damage flag (debris FUN_0002abfd / FUN_0002ab8e through FUN_0002b1b2 = FUN_0006aea7, init 0x6aeca), destruction (the shooter's speech 0x726,
  FUN_00082794, FUN_000638dc kills the units on it but guns, FUN_0004943b removes objects and restores the cells from the record +0x14, FUN_0002ad2a turns the cells to class 0x32 / 0x2f, FUN_0002b0d5 cuts the route region,
  [0x1f21bc]); the shooter of a destroyed bridge loses its attack (0x831a2) [oracle: level 9 from pass 4340 to the end; bridge-half, bridge-destroyed, bridge-destroyed-v].
- Particle expiry registers: a landing's BX (the particle's screen y) is kept (g.particleBx) for the callbacks of barrel pieces 0x6b87f (sample 0x1e) and fort debris 0x6b734 (sample 1) [oracle: level 20]; a life expiry still needs the previous iteration's AX / BX (gated).
- The random event (FUN_00042f5f, FUN_00042fbc; timers.js remarkEvent) and its overlay animation (FUN_00042cb7, FUN_00042e77; misc2.js) [oracle: random-remark-a / -b by calling FUN_00042fbc; its 1 / 60 roll needs [0x1c5424] = 0].
- The selected unit entering a repair bay / a type 0x24 unit ending its trip (FUN_00077f20) releases the selection (FUN_00067945, [0xf3deb] = 0) [static].
- Vehicle destroyed by a blast (0x850e9), a soldier killed by a blast (FUN_0008479d), building damage / destruction / rebuild on level 1's buildings of types 8 and 4 [oracle: blast-vehicle, blast-soldier, building-damage-t8, -t4].
- Level 1 whole games are unchanged. Building destroy routine of type 3: the table entry 0x402d1 + 3 * 4 is 0xffffffff (the original would crash; not a building type).


## Level 1 whole games: scripted players, the win, the defeat (tools/dev/strat*.mjs, tests/unit/level1play.test.js; docs/evidence/levels.md "Level 1 whole games")

Evidence tags: [static] listing; [oracle] tools/oracle/emu_m2.py --ingame --swapticks 4 --tickins 2000000 --ail-returns from level 1's first loop head with the
same scripted INT 33h events, compared byte for byte (outside the classified bytes) at several loop heads and at the end state; [reg] tests/unit/level1play.test.js
(fixtures local/captures/oracle/level1, sha256 in meta.json). Not DOSBox.

- Method. tools/dev/strat.mjs STRATEGY N runs a strategy (a generator in tools/dev/strategies.mjs; every yield is one pass) in a strict Session
  (tests/unit/endgame.js endgameSession: the boot environment, so the level end and the next level's set-up run) and delivers real pointer events: INT 33h
  events in driver coordinates (screen * 4), the pointer jumping and the button going down in one event (`JUMP=1`: AX 3, then 4 two passes later; a human's separate move,
  press and release reach the same handlers, but the pointer step then meets the ground pointer with a selection first, see below), radar clicks to scroll (the view glides),
  a click on a unit at the point the pointer hit test picks (strat_ctx.mjs unitHit: table 0x13b65c via 0x1394e8). The events are logged in the oracle's script syntax
  (`OUT=file`: L<k>:mouse:AX,BX,CX,DX; k = 1 is the start loop head), tools/dev/ail_script.mjs records the sound card's answers the port's Miles model gave (the oracle
  stubs Miles), and the oracle replays script and answers (`--script`, `--ail-returns`, `--headsnaps N,..`; the level end's key: `@89617#3:make:0x1c;@89617#3:brk:0x9c` = Enter at
  the results screen's 3rd poll, `@89850#3:make:0x13;@89850#3:brk:0x93` = R in the mission report). `strat.mjs script` replays a script file and compares with
  `COMPARE=PREFIX HEADS=..` (classes of tests/unit/levels.js; `START=dump` starts from a loop-head dump, which makes the first divergence of a long game bisectable: the oracle
  restarted from its own head N with the script shifted by N); `STAT / TRACE / NEAR / BRIEF / SHOT` print unit and screen state. Variants of a strategy with
  environment parameters (a batch of eight) found the gates below: each was hit by a scripted game first, then translated from the listing, then the game compared.
- Strict stops measured [reg] (docs/STATUS.md was stale: "400+"). Idle level 1 (no input): the strict run stopped at pass 5416 (0x45c97, the danger mood countdown); with that
  translated the level ends in pass 5631 (the computer player took the own fort: the defeat branch, the mission report, R, level 1 again): equal to the oracle at loop heads
  2000 / 5600 / 5631 and after the retry's first loop head. Scripted play: no stop in 12000..14000 passes of the defensive strategies (grenadiers, jeepdef: flags for grenades, tanks
  boarded, attack orders at what comes near; the computer player has 99 units at pass 14000), several wins and defeats in other variants.
- Gates hit by the scripted games and translated (the pass of the first hit in brackets):
  0x45c97 (idle 5416) FUN_0004591d's danger countdown expiry: the mood byte 0xd7968 becomes AL, the low byte of the squared distance FUN_00045cc6 left in EAX ([0xf40c0]),
  ESI = 0x166 [oracle: ESI at every entry of FUN_0004591d over 300 passes: the main loop's ESI], the new track is byte [0x166 + (alt rand & 0xf)] of low memory [approx: the
  vector table area of the DOSBox model]; right after the first attack notice AL is unknown (gated at 0x45c97).
  0x7b2a3 (rush 2174) order handler 2 (aim a gun / turn a vehicle: FUN_0007b361, FUN_00060245, the driving state by type, guns state 4).
  0x57e4f / 0x57f0b (rush 5805, 5977) FUN_00057d09: a vehicle runs over a soldier of another team in its box (FUN_00057fa0 knock-down when +0x3a > 10, else FUN_000604cc and the
  squashed-robot record of FUN_000495d1 at 0x17a8b4) or pushes it aside (the point mirrored through the wide box's middle, mode +0x89 = 4, FUN_0007a04e; FUN_00057fd8 always
  returns CLC there: the teams differ).
  States 0x17 / 0x2e (FUN_00061435: lie until away from every vehicle track mark of 0x17cbc8, then 0x18 / 0x2f) and 0x18 / 0x2f (FUN_00061486: frame +0x32 to 0xb, FUN_000775fd).
  0x850e9 a vehicle destroyed by a blast: FUN_00085115 = FUN_000845fe with the type in the word 0xf3e93 and no [0x1c543e] test (damage.js vehicleDestroyed(blast)), then FUN_000604cc.
  0x74ef8 the turret target out of sight (engage.js turretTarget): a moving target gets the lead FUN_0007483c; for the tank types its carry is STC both when the aim roll failed and
  when the lead was applied (0x74a8d), CLC only for a target that does not move (0x74a91), and the CLC return of 0x74f0f carries the led CX / DX [oracle: found by the micro game
  at pass 2904: a bullet 2 pixels off, bisected with oracle restarts from its own loop heads].
  0x7306d the failed object search leaves EDI = 0xffe70ad0 in [0xf4134] (the main loop's EDI) [oracle].
  0x76038 the selected unit's group is gone (FUN_00069a31: deselect, [0xff370] = 0xff, speech 2).
  0x794af the formation spot of a passenger (+0x31 bit 3): FUN_000773d5 returns CF with AX = BX = 0 (0x7750d: SUB AX,AX / SUB BX,BX / STC) and FUN_0007a04e walks there; the former
  translation (AX = AH of a leaked EAX | the group flags, BX = the group pointer) was a fit to one oracle hit and is replaced [oracle: poke passenger-spot, 0 bytes].
- The player's side the games needed (translated in parallel by the input work; at the merge main's pointer, click and order code was kept, and this branch's checks of it are the level 1 games above; this branch added the order path drawing for vehicles / the marker 0xac3 in hud.js; the notes below describe what the games exercise):
  FUN_000192e2's decision with a selection (0x1952b..0x19e6c) is translated block by block (hud.js pointerWithSelection, labels L<addr>): grenade squads (group +0x95 sum != 0),
  the object under the pointer FUN_00049557 with the barrel / rock types 0xd5a55 / 0xd5a6e, the fort entrance FUN_00069141 with [0x10cc47], enemy buildings FUN_00028baf, the
  own fort's gun-gone box test FUN_0001258c, objects with their kind in table 0x10746f (the board / enter pointers 0x19d3d / 0x19d6e), vehicles, guns, markers (flags). Types 0x24 / 0x26
  and a gun against an enemy gun were gated here; since translated (kind 0x24 [oracle], gun against gun [oracle: gungun / gungunfar], kind 0x26 [static]: see "Level 1 input gates closed"). The object under the pointer shows its name (FUN_00019256, small font above it).
  Clicks (orders.js): a flag (0x67f1f: markerNear, then the move order of 0x6827b with [0x11567c] = 1 and the cursor 0xac3), a building (0x730cf: the order goes to the entrance point
  FUN_00028e6e returns), the fort entrance classes 0x14 / 0x15 / 0x3c / 0x3d (FUN_00069141 gives the gate point corner + (0x50, 0x40), [0x1396e0] = the class), a hulk (object index 0x1f:
  the point + (8, 8), 8 more when the unit stands there already: boarding, 0x7307c), special terrain (0x68258: a marked box ends it, else FUN_000726b1 = an attack on what is under the
  pointer or on the ground for grenade squads, STC = the move order goes on), type 0x20 / 0x22 vehicles (0x6827b with AX = the unit pointer, BX = the pointer's map y - 0xe: the failed
  unit search FUN_00078db3 left it [oracle: tank order, level 1 pass 545]), and the vehicle's move order FUN_00073008: a vehicle jumps to 0x730cf without the PUSH ECX of 0x73037, so
  the POP ECX there takes the return address and the final RET returns to the caller's caller: the second order cursor call (0xabb / 0xac3) of 0x682d7 / 0x682b6 does not run
  [oracle: stack 0x682d7 0x69b6e]. FUN_00072cbb, the attack click of vehicles and guns (0x68420; attackclick.js vehicleAttack): the pointed unit's group or the unit as the turret target
  (command 2, [0xf3e0f] = 0xfb2e / 0xef1f), a point of terrain class != 0 or an object box (command 2 with the box marker FUN_0002a233), guns: command 4 in range, speech FUN_00045f24.
  The order path of the selection (hud.js showCurrentOrder): attacking (state 8: the target's position ends the path, FUN_00073324), a vehicle with a turret target (FUN_0004d3bd), a
  followed order (FUN_0004d2f8 and the line from the target to the path's end, polyline.js `line` = FUN_00080516), the end marker 0xac3 (objects under it by index and table 0x10746f, 0x4d46a).
- Results [oracle, reg]: tests/unit/level1play.test.js, from level 1's first loop head, 0 differing bytes outside the classes at every compared head and at the end: idle (5632 passes, the
  defeat, R, level 1 again), rush (one squad ordered to the enemy fort: the defeat at 6499 passes), allin (every squad ordered to the fort, flags, a neutral tank boarded, grenades; the
  defeat at 6435), micro (6365 passes, tanks and soldiers with attack orders), win1 / win2 / win3 (the WIN: flags for grenades and two tanks, the tanks clear the way to a staging point, the
  soldiers follow, everything attacks the fort gun at once, then moves to the fort gate: the fort sequence, the results screen (Enter), level 2's first loop head; 4314 / 4997 / 5200
  passes), hover (pointer shapes over twelve kinds of target with a grenade squad selected). The only class beyond tests/unit/levels.js INGAME_CLASSES is scratchEsi (win1, head 3000:
  3 bytes of [0x136354], the economy test's documented approximation). Negative controls: the RNG word, a dropped order, a unit one pixel off.
- Game facts found by these runs: the two neutral hulks (light tanks, objects of index 0x1f at (212, 935) and (788, 983)) are boarded by a squad that is ordered onto them (the flag
  squads of strategies pass them); a captured flag gives its squad 10 grenades (+0x95; FUN_0007819e), which switches the pointer to the grenade cases. The enemy fort is held by gun 19
  (stat +5 = 15: range 128, one shot kills a tank or a soldier, reload 0x64 - [stat +0x20 = 0xff] = 0x65 passes) and, from pass ~1500, its tank 11 at (456, 388); the computer player's start
  squads leave the fort at pass ~400, so between ~1500 and ~2500 the fort has only guns; our tank beats tank 11 alone, the tanks' shells take 6 hit points per hit from the gun, squads and
  tanks together beat the gun, and any unit on the gate cell then takes the fort. The computer player's tanks come in numbers from pass ~2500 (it takes the vehicle factory at (272, 400) and builds
  light tanks: 5 by pass 3000), so the window is short.
- Open at that time (closed since: "Level 1 input gates closed" below): 0x794af, pointer cases of 0x24 / 0x26 and gun against gun, 0x68221 / 0x682e5, moves onto objects, 0x73113; the hisc.dat write of the results screen is a file, not compared.
## Level 1 player input: pointer decision tree, orders, lists, scrolling (src/game/subsys/hud.js, orders.js, attackclick.js, tail.js, probe.js; tests/unit/inputscen.test.js)

Method: the fuzz tool (tools/dev/fuzz_input.mjs: random clicks, boxes, keys and radar clicks on level 1, non-strict, lists each gate once with the
actions before it) found the gates a player reaches; each translated path was compared with the Unicorn oracle through scripted scenarios
(tests/unit/scen.js Scenario DSL, tools/dev/scen/*.mjs, tools/dev/pscen.mjs, tests/unit/inputscen.js, tools/dev/input_fixture.mjs: the same events
delivered at the same loop heads to the port and to emu_m2.py `@14741#N` events, the port's Miles answers replayed with --ail-returns).

- Pointer decision with a selection (FUN_000192e2 0x1952b..0x19e6c) [static] is now the original's branch structure as a state machine over its labels
  (hud.js pointerWithSelection). Soldiers with grenades (group sum of +0x95 non-zero, FUN_00078d2a): 0x19579 -> 0x196eb: FUN_00049557 (an
  attackable object at the point; the types 0xd5a55 / 0xd5a6e and +0x79 decide), 0x19761: FUN_00069141 (fort entrance classes 0x14 / 0x15 / 0x3c /
  0x3d, [0x1396e0]), 0x1977b: FUN_00028baf (a type-0 building's door), 0x197f8: FUN_00019e97 (terrain class 0 -> the plain flow), FUN_0002acb0 (box
  records), 0x19868: the fort rectangles ([0x10d43e], FUN_0001258c reads BX from the x word twice), then 0x19963 -> 0x199e9: the attack pointer 0x19d0c
  (type 1, sprite 4). The object under the pointer (0x19b4f): [0x10746f + type index] > 1 gives the marker pointer 0x19d6e, == 1 the grab pointer 0x19d3d
  (type 2, sprite 6; "no" pointer inside the fort rectangle 0xf3d1f + (0x90, 0x50)). Guns (+0x79 = 2): 0x19a4b (an enemy unit under the pointer: the
  attack pointer; an enemy gun only within the gun's range (dx2 + dy2 + CL <= (range * 8)2, ECX = the CL of FUN_000676b2 left over), 0x19c38: no
  gunner (+0x31 bit 4) -> "no" pointer, a point in range (FUN_0005885a) -> the fire pointer 8 / 0xaec. Vehicles: 0x19963 -> 0x199c5: kind 0x22 goes on at
  0x19a2b, 0x24 / 0x26 / 0x16 at 0x19b09, others the attack pointer; kind 0x20 gated. Kind 0x22 (the player's armoured vehicle, produced by the fort from about
  pass 4200 of level 1) is an ordinary selectable unit. [oracle: grenadeptr, plainptr, gunptr sweeps of the whole view]
- Object names under the pointer (draw_object_name 0x19256, 0x1927f) are drawn (hud.js drawObjectName; the original's 0x1c half-width centring).
- Order path (show_current_order 0x4d1f7): the alternative chain +0xc ([0x115670], +0x31 bit 5): FUN_0004d2f8 gives the current order's target (command 1:
  +0x50 / +0x52; a group by its leader; 0xd80 or a vehicle gated), one more dotted segment (FUN_00080516, colour 0x5a, y + 6) from there to the path's end and
  the marker at the target. [static]
- Click orders (orders.js): 0x68258 an order on terrain class != 0 or with the attack pointer: a box record ends the click, else FUN_000726b1 (CF: goes on as a
  move order); soldier attack click returns CF now (attackclick.js soldierAttack). FUN_00073008 (moveOrder) now follows 0x730cf: a building's entrance
  (FUN_00028e6e AX / BX), a fort entrance cell (FUN_00069141: the fort corner + (0x50, 0x40), class 0x15 also [0x10cc23] = [0xd6a5c] + 0x3c), object type 0x1f at
  its own position; a blocked target writes the order cursor through EBP = the unit pointer's high word + the 16-bit unit offset (the original's leftover:
  0x73113). Vehicles (+0x79 = 1) use the same path; a damaged vehicle over a repair facility's door (record +8 != +0xa) is sent there with the marker 0xacb
  (0x6821b..0x682e5). Kinds 0x20 / 0x22 enter at 0x6827b with AX = the low word of the unit's address (BX = the click handler's row) [approx: BX unchecked].
- Guns and vehicles: FUN_00072cbb (attackclick.js gunOrder; 0x68420 returns with the "no" pointer): a unit under the pointer gets command 2 (target word 0xfb2e
  and the group's record offset 0x48 * group, or 0xef1f and the lone unit's record offset), command 4 on a point in range (the 0xaec pointer or a kind 0x16
  gun), command 2 on terrain class != 0 / an object, with the gun speech FUN_00045f24 (mask 0x3f, [0x10d2bd], phrases 0x1157d9) [static]. Order handlers 2
  (FUN_0007b2a3: the target into the gun's record +0xe / +0x10, +0x31 bit 4, record +0x14 = 5, +0x5f = 3, state 4; a vehicle is gated) and 4 (FUN_0007b38c:
  record +0x12 = 0xff) are in unitorders.js [static]. Level 1's guns (units 9 and 19) are unmanned at the start (+0x31 bit 4 clear): the pointer is the "no" one
  until a soldier walks onto the gun (the mans-a-gun path); the strict game then stops at the gun's own turret code (0x74ab9 / 0x76af4, sim side).
- Selection lists (the other squads' commands, FUN_0006d5fc): command 2 and 5 by the class tables 0x139f10 (CL from +0x79 through 0x115860 for kind 4, else
  0x115839; the ground attack 0xd80 by the squad's grenades) with the cases 0 (as given), 1 / 2 (command 2 on the group), 3 (a move: soldiers without
  grenades cannot attack ground), 5 (command 5 on the group's leader), 6 (copy +0x28); vehicle class 0xf and 0x26 gated. [static]
- A group that ends while its squad is in a selection list (0x75f1c..0x76029 FUN_00075f1c): it leaves the list; when it held the selection the next squad's
  leader (the one left, or the nearest of the list by squared distance, [0x10d4c1] / [0x10d4c2]) is selected through FUN_00069200 with [0x10d4c0] = 1 and its
  group becomes the list's first; then the selected dead unit is deselected (FUN_00069a31 with EBX = the group record). [oracle: poke list-death-next / -nearest / -unselected,
  "Static-only items under the oracle" below]
- Right-button drag scroll (tail.js: 0x69740 start, 0x695e8 continue, 0x6982d end) [oracle: rdrag]: the right press inside the playfield warps the pointer to
  (0xa0, 0x64) screen units through INT 33h function 4 and remembers the view start; while the button is down the cursor's offset from that centre (shifted left
  by the scroll speed setting 0x140f1d: 1 -> x2, else x4) moves the view start (clamped to the map, & ~3 unless 0xf3d3f), the view follows in steps of at least
  4 and a quarter of the distance, the pointer is warped back to the centre; release warps it to the saved cursor. call_command_select with the alternative
  cursor 0xfe97b (0x1a246) runs the circle with the saved cursor. The original has no keyboard scroll (nothing but the edge hot spots and scroll_screen writes
  0xf3db3 / 0xf3db5; the arrow keys step the message lines).
- Host (src/ui/input.js, src/ui/game.js, src/host/session.js) [host, not oracle]: the pointer is captured and unclamped while a button is down; Session re-bases the
  pointer after the game's INT 33h function 4 (an offset from the host pointer; a free move without buttons clears it); coalesced pointer moves arrive in
  order; held keys / buttons are released on blur / visibility loss / pointer cancel; a press and its release within one pass are kept apart by one pass
  (Session.holdReleases: the original polls the button state at the loop head, so a click shorter than a pass would be lost on the real machine as well); the
  level loop runs exactly `ticksPerPass()` ticks per pass and up to 3 passes per frame (70 / 4 = 17.5 passes a second at any display rate, no catch-up burst
  beyond 12 ticks).

## Player input gates closed (second pass: fuzz divergence, orders, pointers; tools/dev/scen/gates.mjs, fuzz1..6.mjs, tests/unit/inputfuzz.test.js)

- **Shift test wrap** [oracle]: [0xf4158] is the DS-relative base 0xffe70ad0; `edi + S(0xc00ec)` leaves the 32-bit range, `Memory.u8` returned undefined and
  the hot spots 0x6771b / 0x677a7 / 0x67830 / 0x678bc (edge scroll), the radar click 0x6735b, F-key shift, the save-name letters
  (FUN_00069140 users) never saw Shift. input.js `shiftKeysHeld` reads the bytes modulo 2^32 (the INT 9 handler already did). Evidence: the
  original at tick 116 enters 0x677a7 and returns before 0x677dc while Shift is down. Seeds 1..6 (800 passes) equal the oracle afterwards.
  The key / mouse delivery order within a pass is the same in oracle and port (script order = Session queue order).
- FUN_0006d4df (spread probe) PUSHAD / POPADs around FUN_000291d1 and stores nothing: the port wrote [0xf4134] / [0xf40c0] (orders.js objectAt store = false).
  FUN_00073008's failed object search keeps the click's EDI = [0xf4158] (0x68046 loads it) [oracle norec; the former "map row - 2" model was wrong].
- FUN_00012d99 fort camera (0x68113): view target = the own fort corner - (0x40, 0x20) (SVGA - (0xa0, 0x64) more), [0xf3ce7/9] = the view [oracle banner].
- FUN_0006d5fc ground attack (command 5, 0xd80), the original's order: ESI = 0x139f56; selected unit class 0xf and the point's plane-1 cell 0x3b / 0x33: that table; DH = 0
  and the leader's class 0xf: FUN_0002ac6c / FUN_00028e6e (+0x13ad0c) probe at 0x6d6c1 (DH = 1 on a hit, 0xf3e93 / 0xf3e95 / 0xf4154 restored); CL = 0xd (kind 0x20):
  CL from table 0x115860[+0x8b], DH = 0, CL = 5 runs the probe again; then 0x139f3a (DH = 0) / 0x139f2c [oracle gatkf: 0x6d681, gatkk: 0x6d6c1 and the case 3 move].
- FUN_00019e97 (terrain class by unit class 0xf / kind 0x26 / kind 0x20 with +0x8b = 0xf) is ordercheck.js terrainClass; orders.js cursorTerrain uses it.
- Pointers: 0x1983d: a gun over a plain box record on a class 0x2b cell aims at the box centre line (FUN_0002a1fc), in range (FUN_0005885a) the attack pointer else "no" [oracle boxptr2,
  level 9]; 0x197af: a vehicle over its own team's door: damaged -> repair pointer 0x19e0b, kind 0x22 / kind 0x20 not carrying 3 / 0xf -> 0x19a2b, else attack [oracle door15 / door15h,
  level 15 with the bays given to the player: they are neutral, owner byte 4]; kind 0x24 (0x19588..0x1963c: marker, wrecked own building, box record other than the unit's own, door
  of its team with damage, free target) [oracle kind24 / repair24 / box24]; kind 0x26 (0x1966d: building with damage left -> cursor 4, objects near FUN_000754da size 4, free
  target) and kind 0x20 (+0x8b = 3 attack, not 0xf: 0x19a2b, 0xf: box / building probe) [static]; 0x19cdb the cursor over the selected gun (type 5, sprite 0xa) [static].
- Clicks: kind 0x24 (0x68434: FUN_00068cae, wrecked own building -> repair order FUN_000731f2 to its door side with +0x84 / +0x7f = damage / (type +6 >> 4) >> 3; box record
  -> +0x28 / +0x87 bit 6 and the box order; else release 0x684a3) [oracle], kind 0x26 (0x682fe: damaged own building or objects near -> attack point +0xfe95e with 0xfe967) [static],
  also as attack clicks (0x683eb); cursor type 5 click 0x683d9 (order 0xd, speech, deselect unless gun, order word -1) [static].
- Route planner: after 0x4baa3 the first and the last FUN_0004bd84 are untested (ESI stays on a full pool / list); a failing region chain FUN_0004bd1d or target road point ends with CF.
- Method: differential GEN fuzz (fuzz_input.mjs GEN=1 STRICT=1 EMITFILE; mixes all / ui; the view jumps are poke events) against the oracle at levels 2..13 (and 14..20 in
  the logs of the STATUS commit): 0 differing bytes outside the classes; non-strict GEN sessions on all levels list only simulation gates besides the ones closed here.

## Gates in unit states and callbacks closed against the oracle (tests/unit/pokescen.js; src/game/subsys/melee.js, vehicles.js, idle.js, music.js, particles.js, units.js)

Every item below has a poke scenario [oracle] (docs/evidence/levels.md "Poke scenarios": 0 bytes outside the classes; negative controls in tests/unit/poke.test.js "negative controls of the gate scenarios").

- **0x577de** [oracle veh-aim-record]: a vehicle with +0x62 bit 3 but no attack order (+0x31 bit 4 and +0x67 bit 7 clear), on a pass with [0xfe91b] != 0: [0xff302] = +0x76 and FUN_00074a95 looks the record's
  target (+0xe / +0x10) up (engage.js turretTarget); its result and registers are dropped, the turret turn 0x577fb follows. Ground points, unit / group words (0xef1f / 0xfb2e) and the door of a repair bay are all closed since: "0x577de closed" below.
- **0x629dd** [oracle join-walk-end]: the join walk's end (+0x36 = 0xfffe, 0x7955b, FUN_000629ac) draws +0x7d with FUN_0006f2ec BX = 0x28, CX = the walk step's CX: `MOV CX,[0xf3dbb]` at
  0x79044 / 0x73b49 (the position after the step), 0 after FUN_000793b9 (its LOOP leaves ECX = 0: a leader), unknown for a member with +0x67 bit 3 (that step loads no CX): gated
  (g.walkCx; FUN_0005f36d / FUN_00078d78 / FUN_0007a255 and the walk end code keep CX [static]).
- **0x45c97 after the attack notice** [oracle danger-notice-expiry]: the notice (0x45b3a CALL 0x45469) leaves EAX = [0xd6a5c] + 0xa (FUN_00045688 pushes / pops EAX, FUN_00012564 leaves it) and ESI as the
  caller's (FUN_000463b2 / FUN_000238b3 keep ESI): the new mood byte [0xd7968] = (the notice's [0xd6a5c] + 0xa) & 0xff. Note that [0xf3f68] != 0 (a fort sequence is running) returns before FUN_0004591d does anything.
- **Particle life expiry (0x6b734 fort debris, 0x6b87f barrel pieces)** [oracle particle-life-near / -far]: the expiry by a life below 0 (0x6c20c JS 0x6c615) runs the callback with the AX / BX the previous
  loop iteration left (free slots keep them): the step's exits are modelled (particles.js g.pAx / g.pBx): out of range 0x6c649 AX = the x / y sum just compared; normal end AX = CBW(+0xc) with AL
  = the new +0xb after the drag block and = +0x11 after the colour fade; a landing expiry AX = CBW(+0xc); BX = the screen y (+0x46 after the +0xc8 / -0x10e adjustments of the sprite path; the pixel
  drivers FUN_0003d5d9 / FUN_0003d646 add [0x13134d] (+ 1), FUN_000801c0 keeps it [static; the VGA drivers: null]; the sprite blitter FUN_0003cf5a ends with EBX = 0xd0008 (the row helpers load it; live 0x2ce008, BX 0xe008) when a row was drawn, else with the BX it was given: particles.js spriteDrawn replays its clipping [oracle: the regs at the callback entry, particle-life-sprite / -slot1 / -blood: EBX 0x2ce008 for sprites in view; the colour slot functions keep EBX]; the rotozoom call 0x466a8 and the silhouette flag [0xff324] = 1 are not modelled: nearViewRegs then needs the same answer from every candidate); the callbacks 0x6c05a and 0x6b734
  (PUSHAD / POPAD) keep the registers, the others leave them unknown (null; sound.js nearViewRegs stops only when the unknown register decides FUN_00082d00). Evidence of the callbacks' decision: the oracle's executed blocks (emu_m2 --blocks:
  the sample block 0x6b744 runs in particle-life-near, not in -far / -out / -sprite*) and its registers at the callback entry (--stop 6b734 with the new emu.json `regs`: AX 1, BX 0x70 for the pixel particle before, AX 0, BX 0xe008 for the sprite
  particle before) equal the port's (tools/dev/trace_cb.mjs); the memory comparison alone cannot show it (other code sets [0x107dc8] too, [0x13c96e] is in the speechStub class). The landings of poke l19-late / l20-late do not discriminate (the y test fails for every BX there). FUN_00082d00 subtracts the
  view from AX / BX that already are screen coordinates: with the view far from the map's top edge the y test of these callbacks fails for every screen y.
- **State 3, FUN_00060835** (melee.js) [oracle melee-hit / melee-kill]: +0x3c counts down (frame 2: 3 passes, else 1); at frame 3 the nearest enemy within 2 (signed DL, FUN_00077515) turns to face the attacker
  (standing: +0x40 = facing + 4 & 7, +0x41 = (rand & 2) - 1), loses the attacker's +0 byte >> 3 hit points (+0x3a; below 0: FUN_00060a52 with EDI = the victim, EBP = the attacker); crossing a 16 boundary its +0 / +7 lose 5
  (at least 1); then the frame / counter restart while an enemy stays within 2, else the attacker stands. FUN_00060a52 reads EBP for the job object (+0x87 bit 4, +0x36), the type 0x24 object (+0x28 / +0x6f / +0x87) and a gun's
  record (damage.js unitDies(g, edi, ebp)); a victim with a stat record would run FUN_00057224 on the attacker inside FUN_000611fc: gated. States 0xb..0xe are FUN_00069ae2 = RET.
  States 0x3c / 0x3f / 0x48 / 0x4b: see "States 0x3c / 0x3f / 0x48 / 0x4b" below (0x3c / 0x3f translated, 0x48 / 0x4b never stored).
- **Idle / animation states** [oracle idle-states-a / -b, idle-state-16*]: 0x1e 0x24 0x27 0x28 0x2c (both branches) 0x30 0x10 0x11 0x12 6 are equal to the oracle with the fields the handlers read poked into group members
  (a leader or a unit without a group stands at once: FUN_0006149e). State 0x16 (FUN_000608f0, a parked vehicle) found a bug: FUN_00057150 returns CF when a member of the partner's group is within 0x30 pixels
  and the caller leaves on JNC: the vehicle **stays** with a member in reach (the port had it inverted).
- **Tank burst FUN_0001f6b8** [oracle tank-burst]: the type-0x20 vehicle with +0x67 bit 5 and an order point fires its crew's burst at the ground (0x5763c, 0x57713). Found: the burst is entered with
  EBX = MOVZX DX (0x57720), so the high word of the EBX FUN_0005a611 stores in [0x1ee5a0] is 0 (after the crew's own target search it is the group pointer's, [0xf3f84]).
- **Building types 5 / 6 / 7** [oracle building-damage-t5 / t6 / t7]: 5 and 6 are the RET 0x3fd4e, 7 the routine FUN_000400a6 (destroyfx.js). Type 3: its table entry (0x402d1 + 12) is 0xffffffff, the
  original calls it (a crash): no level has a building of type 3; the gate stays with that message.
- **FUN_00077f57, unit kind 0x24 at its stop cell** (units.js kind24Leave, sidePoint = FUN_00078063) [oracle kind24-leave, -leave-object, -leave-cpu, -stop-selected]: the record taken (box record +0xf bit 3;
  an object with +0x1c != 0, or +6 bit 3 with +0x1c = 0) makes the worker let go of its path, stand, its group stand at its own place (FUN_00057379), a computer-player leader (+0x6f bit 4) set its CPU
  record's +0x11 = 0xff, and command 1 (move) go to the point beside the record (the side the unit faces; the +0x28 + 0x28 point for 0x77ffc), then +0x28 = 0x2084, +0x83 = 0xff, +0x96 = 0 (the caller, 0x77d5e).
  The caller goes on with EAX = [0xf3e13] (the move command's last AX load; the command layer 0x46e55) or, for a team-1 unit, EAX = 0x7f - [0x1f94b0] (the command goes to the computer player's queue:
  FUN_000965f4 = FUN_00096779 + FUN_0009661f, territory.js removeOrder / queueOrder, orders.js issueCommand 0x46bcd), and reads the terrain class table with it (0x77dfe). Without leaving, the stop releases the
  selected worker (0x77f47, FUN_00067945) [oracle kind24-stop-selected]. The oracle tool writes the final registers (emu.json `regs`) for `--entry` calls: that is how EAX was found.
## Level 1 input gates closed (src/game/subsys/crew.js, unitorders.js, turretpos.js, engage.js, projectiles.js, hud.js; tests/unit/gatescover.test.js, inputscen.test.js, poke.test.js)

Evidence tags as elsewhere; every item has an oracle comparison unless it says [static]. New input scenarios (tools/dev/scen/gates.mjs, block.mjs; fixtures local/captures/oracle/input via tools/dev/input_fixture.mjs with EXPECT =
the original addresses the oracle must execute) and poke scenarios (tests/unit/pokescen.js); tests/unit/gatescover.test.js asserts that the port's run of each scenario reaches the translated branches (cover marks).
- 0x794af [oracle: poke passenger-spot]: FUN_000773d5 (the formation spot) begins with TEST [EBP + 0x31], 8 / JNZ 0x7750d, and 0x7750d is `SUB AX,AX; SUB BX,BX; STC; RET`: a unit in a vehicle slot gets AX = BX = 0, the target of the
  FUN_0007a04e call at 0x794be is (0, 0) (the unit starts a walk to the map corner). The earlier "leaked EAX" theory (AH of FUN_0007a395's EAX, group flags, group pointer) is wrong; walk.js walkEnded now calls startMove with the spot.
  The first test version (leaked EAX) differed from the oracle in the unit's facing +0x39 / +0x40 after 1 pass.
- The pointer over the selected kind 0x20 (hud.js, 0x194c4) [oracle: kind20 (bridge cells: the select pointer), kind20free (cursor 5), kind20obj (an object under the unit: the "no" pointer)]: FUN_00063d3f (crew.js cannotLeave) = CF when
  the 2 x 2 plane-1 cells under the unit carry a flag of table 0x10ceae (FUN_000609e3) or none of the eight directions from the facing +0x39 on has free cells (FUN_00063f27, table 0x1391d4) with no object box over the 32 x 32 square
  at the unit (FUN_00028a00 with EBP = -1: the square goes to 0x11f0b0.., the hit's type index to 0x115770); CF: select pointer 0x19c83; else FUN_000291d1 at the unit position: found: 0x19c0c, else the cursor 5 (0x19cdb).
- Order 0xd (FUN_0007b6a8, unitorders.js orderLeave; the click on the selected unit under the cursor 5, orders.js selfOrder) [oracle: crewout, gunhover, gunhover2]: +0x98 bit 5 and +0xb1 bit 0 cleared, the order word 0xabb
  (FUN_00069da3), group +0x3a = 0, +0x5a = 0. A vehicle (+0x79 != 2): FUN_00063da5 picks the first free direction (crew.js stepOut), FUN_00063df6 turns the vehicle into its remains object again (FUN_00060c5b with [0x13c941] = 1: no debris,
  damage.js wreckUnit returns the ESI the original leaves: the new object or the dummy record 0x1a4208), the unit becomes its crew soldier (+0x30 = +0x8a, +0x79 = +0x9d = +0x8b, +4 = 2 * the stat record's +0x27), the object's side +0x21 = 5 * facing,
  and every group member gets state 0x40 (stateLeaving, takeover.js) facing the other way around the object (+0x3c = 5, 11, 17 ...); the handler returns state 0x40 (CF without a free side: the state is kept). A gun (+0x79 = 2): FUN_0007ad8a
  (gunCrewBack) with FUN_00076cca: the group's saved template [group + 4] goes back to [group + 0]; a group without one (a gun that started the level manned: +4 = 0) takes the first suitable of 32 templates (FUN_00076d7b: used, class record
  +1 = 0; a last unused template gives CF) and +0x8a = 4 / +0x8b = 0 (crew.js findTemplate); the gun unit becomes the gun object again (FUN_00060c5b), +0x2e + 10, +0x30 = +0x8a, then FUN_000775fd (soldier stands) and +0x99 = the object's
  index, state 1; no new object record would divide by zero (0x7b714, gated). Level 1's guns start with +0x4 = 0, so the template path is the one the fort guns take [oracle: gunhover]; gunhover2 patches a saved template. [Closed since: the #DE at 0x7b714 is a typed crash outcome equal to the oracle (poke crash-gund), "Crashes of the original".]
  The gun pointer is the select pointer on class-0x10 ground (the fort floor), so the scenarios move the gun to open ground (a synthetic state) and set its gunner flag (+0x31 bit 4).
- Order 3 (FUN_0007b1e1, unitorders.js orderGoToUnit; no ported click issues it) [oracle: poke order3-walk, order3-there]: walk to the position of the unit whose index is +0x50 (FUN_000612c6 first; FUN_0007a04e CF = nothing to do: FUN_0007b3b5), else
  the order is pending (+0x5a negated), state 2. Orders 6, 7, 0xa, 0xe (FUN_0007ab5e, FUN_0007b3b2, FUN_0007ab5a, FUN_0007ab5c) are POP EBX / RET [oracle: order7-noop, orderE-noop]; orders 8, 9 and 0xb (0x7ab58, 0x7ab59, 0x7a6cb) are bare
  RETs without the POP EBX of the order step: the return would go to the pushed state byte as an address (a crash), nothing issues them: stay gated. [Closed since: wild returns to the pushed state byte, typed outcome (poke crash-order8 / -9 / -b), "Crashes of the original".]
- A gun against a gun (hud.js 0x19a4b..0x19adf) [oracle: gungun (in range of the selected gun: the attack pointer), gungunfar (beyond: the gun branch 0x19c38)].
- The repair order 0x682e5 [oracle: repair15]: a damaged vehicle (record +8 != +0xa) clicked on the door of an own repair bay: FUN_00073008 with the order word 0xacb. A type 0x24 unit clicked on a repair bay that is not wrecked ends the click: its release() path calls orderTail with the map cursor, and orderTail's
  FUN_00028cce test compares the team byte with CL = ((+0x62 & 3) << 4) + 0x14 for a type-0 building, which never matches [static; the port's run of a first end24 version (an undamaged bay) made no order].
- The move order onto an object that is not a hulk (0x7307c: type index != 0x1f falls to 0x730cf) [oracle: objmove] and the blocked target 0x73113 [oracle: blockedobj]: the stop needs the cursor 2 (an object of pointer class 2, table 0x10746f: the
  type-10 objects) on ground that is plain for the pointer (table 0x1071d1 = 0) but blocked in the unit's table (class 0x13 at the map edge): any other blocked target gives the "no" pointer and the click ends at 0x6827b.
  The scenario moves object 9 to the top-left corner (synthetic); the order cursor is then written through EBP = the unit pointer's high word + its 16-bit offset, as the port does.
- Type 0x26 [oracle at the call: poke fire26-object, fire26-offset, fire26-none, fire26-building; [static] over passes]: the position branch 0x74b38 of FUN_00074a95 (target +0x28 = 0x2084: FUN_0007533e looks for a point next to the
  target where an object of the seven near types is (FUN_000754da), one random offset of table 0x13aacc with the range test FUN_00060098, then the 25 offsets in order; found: shoot there, none: the order ends with [0x13ad0e] = 2; else the
  target is a building record: none at the point: over, undamaged (+0x1a <= +0x1c): over with 2, damaged: shoot unless in state +0x6f bit 4 with the building's type byte != 1), and the shell: FUN_00058362 is NOT called for the type, FUN_0005968b
  (projectiles.js createBeam) makes a record of kind 0x42 (speed 0x10, angle - 0x40 in 1/256 turns). The type's composite sprite routine 0x7ce4d is a bare RET: a type 0x26 unit (+0x79 = 1) that is drawn pops the ECX pushed at
  0x7c8df as the return address; the oracle ends with UC_ERR_INSN_INVALID at pc 0x10b (scenario fire26-flight, not kept). So the original cannot run such a unit in view: the stop at 0x7ce4d is the original's crash, and the click / aim / fire code [Closed since: the draw is a typed wild-jump outcome, poke crash-draw26, "Crashes of the original".]
  of the type 0x26 (orders.js click26, hud.js 0x19659) is checked at the call level only [oracle: poke ptr26-damaged / -undamaged / -object / -ground call FUN_000192e2 with a type 0x26 unit selected, click26-building / -object / -ground call FUN_00067d9a with the cursor type poked; 0 differing bytes, coverage marks ptr26:* / click26:*; the click scenarios pass EBP = the unit pointer: the partial-EBP write of 0x73113 takes its high word from it].
- The order end marker of a type 0x24 unit (hud.js orderEndMarker, 0x4d42f): a path ending at an alive type-0 building (a repair bay) gets the marker 0xacb; otherwise the unit's own marker
  word, as for other kinds [oracle: end24, the 0x24 branch left at 0x4d43e; the branch taken at 0x4d43c: poke endmark24-*, "Static-only items under the oracle" below].
- Scratch-pad / shared-state note: local/captures/oracle/poke/meta.json is rewritten by every mkpoke run (read at its start, written at its end), so parallel runs lose entries: `node tools/dev/mkpoke.mjs --rehash` rebuilds the sha256 list from the
  files present; POKE_NOCHECK=1 skips the checks for tools/dev/poke_cmp.mjs (which now also knows the fireShell call).
- Captures wanted (DOSBox, final phase): a crewed type-0x20 vehicle selected with the pointer over it (cursor 5) and the click (the crew steps out: frames, speech), a soldier-manned gun (placed by the player) and the click on it, a damaged vehicle on a
  repair bay's door (marker 0xacb, speech), a type 0x24 unit with a path ending at a bay (the end marker), whether a type 0x26 unit can be produced at all (the original would crash when it is drawn).
- 0x577de: closed, see "0x577de closed" below (the earlier "Not closed" entry is obsolete).

## 0x577de closed (poke veh-aim-*, input attack15; src/game/subsys/turretpos.js, engage.js, vehicles.js)

The earlier translation of 0x577de for unit / group record targets differed from the oracle by 17 bytes after 400 passes (the shot list 0x1cceac, [0xf4138] / [0xf413c]: one search more in the port),
found with a damaged jeep (level 15) attack-clicking a NON-own repair bay's door. Reproduced as the input scenario `attack15` (tools/dev/scen/gates.mjs: the repair15 scenario without the bays given to
the player, so the click takes the attack branch 0x68261; fixture local/captures/oracle/input/attack15.emu.bin, the oracle executes 0x68261 and 0x577de).

- Bisect [oracle]: oracle runs of 130 / 150 / 170 / 200 / 300 / 400 passes against the port at the same pass count (emu_m2 --blocks gives the executed blocks): at 200 passes only the shot list buffer differed:
  the port had 2 records where the oracle had 1 (the list pointer [0x1cd2ac] 8 bytes further), at 300 passes 1 against 0. The oracle's executed blocks at 200 passes: FUN_00074a95 69 calls, 0x74ce4 69, but
  the search FUN_0007509f (0x74c10) only 3 times; the port searched in all 69 calls.
- Cause [static, oracle]: the position branch of FUN_00074a95 (0x74ab9) tests for a building door at 0x74bfa with `PUSHAD; CALL FUN_00028baf; POPAD`, and FUN_00028baf starts with `MOV [0xf3e93],AX;
  MOV [0xf3e95],BX`: it takes the point from the CALLER'S AX / BX, which FUN_00074a95 has not changed since its entry (FUN_00057b13 touches only EDI; the probes before are PUSHAD / POPAD or PUSH / POP of EAX / EBX).
  At 0x577de AX / BX = the unit's own position (+0x2c / +0x2e), CX / DX = the record's target. So a vehicle (not a computer-player leader) standing at its own bay's door finds that door at ITS position; the port
  had probed the target. A door found: `CMP CL,[0xfe91d]` (CL = the low byte of the restored ECX, the target's x) equal: 0x74c45 (done), else 0x74ce4 (shoot); no door: 0x74c10, FUN_0007509f with the target.
  turretPosition now takes the entry AX / BX (the callers of FUN_00074a95 all pass them to turretTarget already). The ground-point case (veh-aim-record) stays equal.
- The unit / group record targets of 0x577de (+0xe = 0xef1f / 0xfb2e) were translated before and were not the cause; they are oracle-checked now: poke veh-aim-unit (an enemy unit moved next to the jeep: the shot),
  -unit-far (beyond the range: the approach 0x73457), -group / -group-far (group 136), -own-unit (0x74fc2), -own-group (0x74d7f), -gone-group (+0x13 = 0xff, 0x74d85), -dead-unit (+0x31 bit 2 clear), all 150
  passes, 0 bytes outside the classes; cover marks turretApproach / turretGroupGone / turretUnitDead / turretOwnUnit / turretOwnGroup / vehAimRecord / turretPos:door. The gate in vehicles.js is gone.

## States 0x3c / 0x3f / 0x48 / 0x4b (src/game/subsys/crewfire.js stateBeam3c, levelunits.js; tools/dev/state_writers.py; poke state3c-*)

Where the state byte [unit + 0x35] is written [static, tools/dev/state_writers.py: every `0x35]` operand of the listing is of the form `[reg + 0x35]` (the script prints any other form: none), and the word / dword
stores whose bytes cover +0x35 are listed too; what it cannot see is a store through a computed address, and none uses the unit table's constants]:
- immediates: the list printed by tools/dev/state_writers.py. 0x3f, 0x48 and 0x4b are in none of them (0x3c: 0x73526 and 0x258b1);
- register stores: 0x4b336 (the spare path unit, AL = 2 / 9), 0x57fc7 (0x17 / 0x2e), 0x61547 (the byte +0x85, which only immediates set: 0x1a..0x2d, 0x43..0x45; no register store into +0x85 exists), 0x736be / 0x73706
  (XCHG / restore of the state saved at 0x736a9 itself), 0x7ad63 and 0x7b355 (by the unit kind: 6 -> 9, 0x19 -> 0x36, 0x1e -> 0x37, 0x18 -> 0x35, 0x20 -> 0x38, 0x22 -> 0x3a, 0x24 -> 0x3b, 0x26 -> 0x3c, else 0x35 /
  0x36), 0x7b807 (BL from the order table: FUN_0007b839 -> 0x7ab60); the stores at 0x2c99d, 0x33973, 0x34063, 0x34a5c are the colour / picture tables of another record (EDI records with 0x30..0x3b fields), not units;
- word / dword stores over +0x35: `word [EBP + 0x34]` = 0 (0x2587f, 0x3f361, 0x3f693) or 0x44 (0x412b3, 0x415b3, 0x4207d: state 0 / 0x44); the others (0x2e014.., 0x2c5a4: picture / fade tables, 0x63e7e: the group
  record's +0x34 = the object pointer, 0xab66e.. and 0xae65a..: library frames and records at 0xa0000+) are not units (contexts read);
- the +0x85 byte (copied into the state by 0x61541) is only stored by the immediates 0x1a..0x2d, 0x43..0x45 (tools/dev/state_writers.py lists every other store covering it: two dword stores at +0x84 in library code, 0xb065b / 0xb0672).
So **0x3f and 0x48 are never stored** and **0x4b is not a state**: the table at static 0x1391f4 has 0x4b entries (states 0 .. 0x4a); the dword at index 0x4b is the first entry of the table after it (0x139320, the
movement steppers: FUN_00079e06 for 0x4b, 0x79e7b, 0x79ef0), so a state byte above 0x4a would jump into the steppers. 0x3f only appears as a state a vehicle is restored to (0x736e8) and has the same handler as 0x3c.

State 0x3c (and the table entry 0x3f) = FUN_000258a8, stored (0x73526, 0x7ad5d, 0x7b349) only for `+0x30 == 0x26`. Such a unit does not occur in the campaign [static + tools/dev/scan_kinds.mjs over the 20 levels' start states]: the start units' kinds are a subset of {0, 4, 5, 6, 0x15, 0x16, 0x17, 0x19, 0x1e, 0x22, 0x24} (level 20 has one 0x24; 0x20 and 0x26 none), and no level
has an object record of type 0x24, 0x25 or 0x26 (the types present: 0x0 5 8 9 0xa 0xb 0xc 0x11 0x12 0x13 0x15..0x18 0x1a 0x1c 0x1d 0x1f 0x21 0x23 0x27..0x2b 0x2e 0x2f 0x30..0x39 0x3c 0x3d 0x4b); the boarding path (enterObject)
needs the object type's pointer class 0x10746f[type] != 0 (type 0x26: 0; the boardable types are 5 7 8 9 0xa 0x15..0x18 0x1a 0x1d 0x1f 0x21 0x23 0x25 0x3a). What this does not prove: that no runtime path makes a
kind that is not among the start kinds or boardable types (units are made from object types by boarding and from the soldier / vehicle kinds by the level loader and the production: the register writes of +0x30 are 0x5060c (the
spawn kind CL), 0x63115 / 0x63be6 / 0x79671 (the object type index, boarding), 0x63e34 / 0x7ada7 (+0x8a back: the crew), 0x4b341 (the spare path unit), 0x27132 (another record); the immediate stores into +0x30
are 0 4 5 6 0x10 0x15 0x16 0x17 0x18 0x19 0x1e 0x20 0x22 0x24 0xff (the vehicle initialisation FUN_00062c6e .. 0x62f0f sets 6 / 0x18 / 0x19 / 0x1e / 0x20 / 0x22 / 0x24, the gun's 0x50078.. the guns 0x15..0x17): no
instruction stores 0x26, and the only register path that could carry it is the object type index of a boarded object, which needs the pointer class != 0), so the claim is [static + scan], not an oracle fact. The original also cannot draw such a unit (the composite sprite routine 0x7ce4d is a bare RET, "Level 1 input gates closed", type 0x26).
Translated anyway (crewfire.js stateBeam3c, registered for 0x3c and 0x3f): state 9, FUN_00057466 (vehicleUpdate), state 0x3c again; with +0x87 bit 1: the turret facing +1 & 7 (stat record +0x15), the point = muzzle
(FUN_0005872b / 0x587ef) + the word pair 0x11deb8 [facing] (x) / 0x11deba (y), two beams FUN_0005968b (createBeam, size +0x76), +0x8e counts down (below 0x80: DEC, else bit 1 cleared); then a building-record target
(+0x28 != 0x2084) with +0x1a == +0x1c ends the group's order (FUN_00057379 with EAX = [0xf3f84], +0x31 bit 4 cleared) [oracle: poke state3c-idle (40 passes), state3c-burst / -order-end / -damaged (3 passes: the beams
are in flight; 0 bytes outside the classes), negative controls in poke.test.js]. Not translated: the beams' impact (kind 0x42 projectiles: 0x589f9 -> FUN_00082e0c with [0x13c942] = 0xff -> 0x83227 / FUN_00083508,
FUN_0007e1e0, FUN_00082cb4: the beam adds its damage to a building's +0x1c up to +0x1a, a repair) stays gated (projectiles.js impact, blast.js explosion), as does the draw of such a unit. State 0x48 (FUN_00063f98: +0x32 + 1, [Closed since: the beam impact 0x589f9 / 0x83227 / FUN_00083508 / FUN_00082cb4 and the 0x6bbe8 spray particle are translated and equal to the oracle at call level (poke beam-*), "Crashes of the original".]
at 9 FUN_0007979d = becomeVehicle with the dispatcher's ESI as the object record, which is not known) is never stored and stays gated. [Closed since: state 0x48 is a typed undefined-behaviour outcome (ESI at the dispatch is a leftover), "Crashes of the original".]

## Static-only items under the oracle (poke endmark24-*, boarded-*, list-death-*; src/game/subsys/hud.js, orders.js, walk.js, territory.js)

- Type 0x24 end marker inside a type-0 building (hud.js orderEndMarker, 0x4d42f..0x4d49e) [oracle: call scenarios of FUN_0004d424 on the jeep (unit 5) made kind 0x24 with +0xa3 = 0xabb and building 3 made type 0
  (a repair bay, alive, footprint 5 x (4 - 2) cells at (688, 912)): endmark24-in (the path end (704, 928) inside: the marker word is 0xacb + the animation step, the oracle's [0x13527c] = 0xacc), -out (outside: 0xabc),
  -wrecked (+0x1c = 0: FUN_00028e6e skips it), -type8 (not a repair bay: FUN_00028cce gives CLC), endmark22-in (a kind 0x22 unit with the same end point: no repair marker); 0 bytes outside the classes, mark
  hud:endMarker24]. The branch can only be told apart from the unit's own marker word when +0xa3 is not already 0xacb, and the repair orders store 0xacb there: so end24 (a repair order) never showed it. An
  input scenario was tried first: a kind 0x24 unit's ground click is mostly the "no" pointer or deselects (click24 -> release -> orderTail), and the path end of a repair order lies at the door, below the footprint
  (a type 0 box drops its last 2 rows, FUN_00028e6e), so only a call-level scenario reaches the branch. Whether a real path of a kind 0x24 unit can end inside an alive repair bay stays [static].
- Command 5 / 0xfb for a boarded unit (class +0x79 = 2) (orders.js issueCommand 0x46b88, unitCommand 0x46f8e, walk.js orderDone 0x7b470, territory.js fn46a75): FUN_00075882 is `NOP; RET` and FUN_0007586c (for class 2 and
  AL = 5 / 0xfb it CALLs it, else RETs) therefore changes nothing but the flags; the translations had only gated it. The one real difference is at 0x46a91: a class 2 unit with command 5 jumps to 0x46b88 -> 0x46b8d,
  which SKIPS the [0x134e88] test (the immediate branch 0x46bd3) and the multiplayer gate 0x46aab; 0x46ba8 tests [0xfe91e] again before the team-1 queue. [oracle: poke boarded-issue (the player's gun u9, FUN_00046a75
  called with [0xff210] = 5, [0xf4048] = u9, the point word 0xd80, (470, 1080)), -134 ([0x134e88] = 1: the command executes the normal way, [0x1d5abb] = 1, not the immediate branch), -team1 (the enemy gun u19:
  queued, FUN_000965f4), boarded-issue-cpu / -cpu-134 (the computer player's copy, territory.js fn46a75), boarded-group-order (FUN_0007b3b5 on the gun whose own order 5 aims at a dead unit while its group's order 5
  on an enemy group stays: the leader takes the group's order at 0x7b467); call-level, 0 passes, 0 bytes outside the classes; marks boarded:issue / :command / :groupOrder / :cpuIssue]. What the original does with
  such a unit one pass later: the order step reaches 0x7ae23 (order 5 for a gun: JMP 0x646f2, the fatal error screen) and the port keeps that gate. No click gives a gun command 5 (its attack click on an enemy gun in range
  is command 2, found by an input scenario that was not kept) and the box select never lists guns or kind 0x24 units (orders.js skips them), so the command only comes from the computer player's queue; in the original
  it ends in the fatal error screen. [Closed since: the fatal error screen is translated (src/game/crash.js), "Crashes of the original".]
- A squad dying inside a selection list (orders.js groupLeavesList, 0x75f1c..0x76029, called from board.js groupEmpty 0x75e2c) [oracle: the enemy soldier unit 1 (state 3, frame 3) kills the player's soldier unit 4 (alone
  in group 1, 2 hit points) 12 pixels north of it, selection list 0 poked: list-death-next ({1, 2} and unit 4 selected: the list dissolves, DH = 2 -> group 2's leader is selected, FUN_00069200, FUN_0006d967),
  list-death-nearest ({1, 2, 4}: the nearest leader by squared distance, the jeep unit 5), list-death-unselected (the dying unit is not the selection: the group only leaves the list); 3 passes, 0 bytes outside the
  classes; marks listDeath / listDeathNearest]. No combat was needed: the melee-kill scenario with the roles swapped.

## Late-level divergences bisected (tests/unit/poke.test.js l16-late, l18-late, l18-trails, l7-late-ail; videoscenarios svga_l5)

Method [oracle]: the oracle continues a loop-head dump with `emu_m2.py --headsnaps N1,N2,..` (loop-head memory after N passes), tools/dev/level_bisect.mjs
runs the port from the same dump and prints the first head that differs outside the classes (IGNORE=11d630-11d631,11d730-11d73c,13c96e-13c970,136354-136358 for the
stub bytes), a second oracle run from the last equal head with one snapshot per pass gives the pass; then `--watch ADDR` (registers at every hit of an
instruction) and tools/dev/watchwrite.mjs name the writer.

- Level 16, 2 bytes of unit 10 (+0x7f / +0x86): first differing pass 5236 (2394 passes after 2841). FUN_00062935 (turn towards an enemy, called from state 0x1f
  at 0x61f01 with AL = the direction, 4) first CALLs FUN_000622c6 (water test), which leaves AL = terrain byte & 0x7f (cell plane-1 byte under the feet, here 0x87);
  0x62949 `AND EAX,7` takes that, not the direction: +0x7f = 7, +0x86 = [0x139556 + 7] = 5 (the port stored 4 / 6). The direction is never used. [static, oracle]
  Fixed: idle.js feetTerrain, levelunits.js turnToEnemy62935. Only 0x62935 reads EAX after FUN_000622c6 (the other 20 callers load fresh values) [static].
- Level 18, the 6 bytes at 0x1eb0e8 / 0x1eb0f8 (and the SVGA pixels of pass 4694): the spans table of the rotozoom 0x1eaca8 (8 bytes per row, left / right x), first
  differing pass 4693. The rotated sprites 0x65e / 0x660 / 0x65c drawn by do_missile_trails get angle 0xff - [EBP + 0x18]; EBP is what do_bullets leaves (0x181334:
  the table is 200 entries, the port had used 0x180ab4 = 125 entries, [0x180acc]), the oracle's EBP at 0x594cc was 0x37f334 = static 0x181334 and [0x18134c] (the first
  stationary effect's +0x18 field, set earlier in the pass) was 1 (angle 0xfe, sin -13 instead of -6 for the corners). FUN_0001a37a keeps EBP, so the removed `unsupported`
  check for [0xfe932] was not needed. [oracle]
- Level 7 late: not a port bug. The oracle's Miles stubs (AIL_allocate_sample_handle returns the constant 0x84c100, status 0) leave the channel table busy and the HSAMPLE
  structure at 0x84c100 zeroed; a port started from an oracle dump reads that structure (AIL_set_sample_pan, buildVolume: dig = [handle] = 0, then [0x68]) and throws the
  DataView range error (a real read of address 0x68 would fault). Started from the port's own loop head (level_run.mjs 7 3281 1 3280, real handles) with the oracle replaying
  the port's answers (`--ail-returns`, tools/dev/ail_script.mjs; mkpoke scenario field `ail`), the 2080 passes to the level end (5364) equal the oracle with 0 bytes in the stub
  class (0x11d630, 0x11d730..0x11d73c, 0x13c96e).
- SVGA level 5 (script: click at screen 200,150 after pass 1500, docs/evidence/video-long.md "Scenario repro"): the group move order divergence (unit 4 +0x4c / +0x4e / +0x50,
  0x185860, 0xd7b03 by 0x20 at loop head 9) does not reproduce on the current tree: all 140 loop heads' pictures and the memory equal the oracle's (fixture svga_l5).

## Verify phase: the port and the oracle against real DOSBox runs (tools/dosbox/capture_game.py, capture_endgame.py, capture_dialog.py, capture_scenario.py; tests/unit/realmix.test.js)

Evidence tags: [obs] real DOSBox 0.84 run (`config -set cpu core normal`, `cycles fixed 60000`, SVGA, Scenes Off, New Game); [oracle] tools/oracle/emu_m2.py (`tools/dev/orun.sh`) started from a REAL loop-head
dump; [reg] tests/unit/realmix.test.js (artifacts in git-ignored local/captures, sha256 in docs/evidence/scenarios/real_*.json, recipes in the manifests). Dumps: 0x2ce000..0x860000 (no code object).

- Loop-head stops are not passes. [obs] A pointer move delivered while paused at the loop head makes the head stop TWICE (the driver callback runs before the head's first instruction and
  returns to it: the breakpoint hits again); press / release and key events do not. After a move the stop index of capture_scenario.py is one higher than the pass; the pass is
  [0xf3f78] (index.json `pass_counter_f3f78`, new in capture_scenario.py; capture_game.py keys everything by it). The oracle's `L<k>` events count heads once (`tools/dev/events_script.py`
  maps a capture's events.json to them, `shift_script.py` re-bases a script on a later start). Earlier comparisons of whole scenarios by stop index were off by those extra stops.
- Real runs are deterministic outside timers, the Miles / mixer state and sound buffers for the first ~1000 passes: select_move old vs new run at passes 196 / 200 / 220 / 260 (81..113 raw
  bytes; the mixer buffers 0x402038.. differ for a few passes after an order), win1 script runs 1 and 2 at pass 1000 (37 unclassified bytes, all timer words). Later two real runs of one script
  diverge (win1: run 1 vs run 3 differ in game state at pass 3000: mood byte 0xd7968, units; run 1 also leaves the oracle / port between passes 3000 and 4000 while run 3 from its own pass-3000 dump stays equal to the oracle to 4000).
  [Superseded by "Verify phase 2" below: the runs that "diverged" were different games (the level's RNG seed class of the boot differs between sessions), and a real run of the new class wins win1 at pass 4313
  exactly as the port does. The old-class run 1 did leave the port between 3000 and 4000; the cause was not isolated (see there).]
- The oracle equals the real game. [oracle] From a real dump at pass 196 of select_move + the same events (4 ticks per pass, the real [0xfe96d] is 4 for every pass but the first two: 241 and 130):
  at passes 199 / 204 / 208 / 218 / 238 / 258 / 298 the differences are only the classes, Miles state 0x144ba0..0x144c64 (about 10 bytes: sample structures) and, rarely, the speech tick 0x10cbfe.
  v3 mix run (F1..F5 at 101..112, select, radar scroll, move order, 680 passes of the walk to the enemy), passes 227 / 297 / 397 / 497 / 597 / 697 / 797 / 877: 4..18 unclassified bytes, all Miles state
  or 0x11d730 (a looped-sample channel flag) / 0x10cbfe. win1 from the real pass-0 dump: 22..44 unclassified bytes (timers, Miles) at passes 100..1000, the 130-tick first pass fed by `--tickseq` (new option of
  emu_m2.py: ticks for the n-th swap wait) makes no difference to the game state. SVGA frames: with `--svgaseed tick101,tick100` (the shown page and the previous pass's) the oracle's displayed
  frame equals the real frame in all pixels and the DAC at 14 consecutive loop heads (`tools/dev/cmp_frames.py`; DOSBox scales the 6-bit DAC by round(v * 255 / 63)).
- The port equals the real game. [reg] realmix.test.js: F1 / F1 / F3 / F5 / F2 / F4 (a unit, a building with its panel, a leader), the SVGA frames of 14 loop heads equal pixel for pixel; selection + radar scroll + move order + walk
  (passes 196..877: memory outside the classes / Miles / timer words equal, frames equal at 4 heads); the hover script with the grenade squad (550 passes from pass 149: memory equal with the pointer-shape
  words 0xf3d5d..0xf3dbc, frames equal at 10 heads including the object name label Jeep at 434 / 491 [needs the SVGA model: without it the loop-head renderer stops at the gate `objectName`
  (playfield.js: the label is drawn at draw time into the model's page), a test must use `svga: 'seed'`]); the win1 script from the real pass-0 dump equal at passes 500 / 1000 / 2000 / 3000.
  Pointer shapes: every pass' 0x60 bytes at 0xf3d5d are recorded by capture_game.py (index.json `pointer_block_f3d5d`) and equal the port's at the compared heads.
- Level end. [obs] The poked win (WIN1 = `162e80=1f0:2,162e82=c0:2` at the first head; tools/dosbox/capture_endgame.py): the loop is left after 168 heads (port: the 169th pass returns 'levelend'), the results screen
  ("YOU WON", BATTLE LASTED 0:00:00, UNITS LOST 000, UNITS KILLED 004, SCORE 065110, RANK WARLORD) is static (320x200, VGA mode), Enter writes `\hiscore\hisc.dat` and leads to level 2's first loop head
  ([0xf3d63] = 2). [reg] the port's results picture equals the real one in all 320x200 colours (poll 1 and 2), level 2's first loop head equals the real one outside timer words, and the high-score image
  0x14008b..0x1401f3 equals the real file except the time word +0x7e (the level clock keeps running at the results screen: the real run waited about 10 s, the port's host ticks are 0). The file differs from the
  original in +4/+5 (score 0xfe56 = 65110, level 1's slot), +0x7e (time) and +0xf4 (rank 100: 1 -> 100). The poked defeat (LOSE1): the mission report picture equals (swap 2; swap 1 is the fade-in), R, level 1's first
  head equals, hisc.dat unchanged.
- Dialogs. [obs] capture_dialog.py: the in-game menu (M) and the pause sign (P, two animation frames, 4 frames each) from pass 100. [reg-dev tools/dev/dialogs_vs_real.mjs] the port's menu frames equal the real
  frame in all pixels; the pause sign's two animation phases and their timing match, with 66 differing pixels at the top right (x 500..507, y 14..: an animated building light of the start page) [refuted in "Verify phase 2": the port started the pause at
  pass 100, the real pause started at pass 102; from the real heads the pause sign, the quit box and the menu equal the real frames in all pixels]. The Ctrl+Q quit box was not captured then (see "Verify phase 2": the
  frame counter of the emulator only counts changed frames, wait_frames hangs on a static dialog).
- Tooling facts. [obs] REST `/input/sequence` with a `delay_ms` > 0 never finishes while the emulator is paused at a stop (409 "Replay already in progress" for the next one): send make and break as separate
  delay-0 sequences with frames between them while the game runs. A pause / shot (`/debug/pause`) is a stop too: wait for `registers.eip == loop head`. capture_scenario.py now also takes key actions
  (`["make", "KBD_f1"]`). The first level-1 loop head: [0xfe96d] = 130 (pass 0 takes 130 ticks, the level start's first frame) and the previous value 241.
- The first computer-player planning pass. [obs] `capture_pass.py p289 289` (idle level 1; start loop head [0xf3f78] = 0x121, [0x14382c] = 0, [0xfe91b] = 0xff), 132 segments. [reg] tests/unit/fullpass.test.js `p289`:
  runPass from the real loop head reproduces the next real loop head (0 differing bytes outside the standard exclusions). Rebuild: `python3 tools/dosbox/capture_pass.py p289 289` (fresh DOSBox, about 12 minutes).


## Verify phase 2: the real scripted win, deterministic real runs, dialogs from their real heads (tools/dosbox/capture_game.py, capture_dialog.py; tests/unit/realmix2.test.js; manifests real_win2 / real_dialogs / real_vgadialogs)

Evidence tags as in "Verify phase". New tools: `tools/dev/det_cmp.py` (two runs hashed per pass: capture_game.py `DETHASH=from,to`), `dump_diff.py`, `idx_cmp.py`, `peek_words.py`, `port_win.mjs` (port from a real dump to the level end),
`port_raw_diff.mjs`, `win_frames.mjs` / `win_frames_png.mjs` (port frames against real frames of a run), `vga_dialogs_vs_real.mjs`; options `ENDKEY`, `FRAMES`, `DETHASH` of capture_game.py, `PRELAUNCH_FRAMES` and `OPTIONS_SVGA0` of boot.py,
`DUMP0` of capture_dialog.py, `SCRIPT` / `HEAD` / `END` / `ENDTICKS` of results_vs_real.mjs, `SVGA=empty` of port_vs_real.mjs.

- **The real runs are deterministic; the "divergence" of the first pass was two different games.** [obs] capture_game.py with the win1 script, five runs (det_A, det_B with per-pass hashes of the whole dump range, det_C with png shots
  every 250 passes + full dumps + DAC reads at 1000 / 2000, det_E with dumps only, det_F, win1_new): outside timer / Miles words the dumps are equal; A vs B vs C: every 64 KB block outside the twelve blocks that always
  differ in timer words equal at every pass 0..3200 (one block, static 0x130000..0x13ffff, differs once from pass 1345 in a run pair: speech / sample flags); C (extra host work: shots, dumps, DAC port reads) equals A through pass 2200,
  so the host reads and pauses do not perturb the emulation (the bridge config has mute = true, [mixer] nosound = true). The level's RNG seed is clock() at main (FUN_000aa0ca: centiseconds of the DOS time since the
  C run-time's start stamp, the port's env value `clockAtMain`) plus the RNG steps of the boot's menu / film frames: one boot sequence gives the same level-1 start state every time, another boot sequence another one (the pass-0 dumps
  of win1_real2 / endgame win1poke and of win1poke2 / win1_new differ in 2400 bytes: [0xf3cdf], the map decor tables 0x15eee0.., 0x182f7b..; extra frames at the DOS prompt (`PRELAUNCH_FRAMES=1000`) do not change it).
  The first pass's runs "1 vs 3" were such a pair: win1_real3's pass-3000 dump equals the port started from a NEW-class pass-0 dump (det_F tick0) at pass 3000 (timer words only), the port from the OLD class dump (win1_real2 tick0) equals run 1 at
  2000 and 3000 and is a different game from run 3 (30078 bytes).
- **The real game wins the scripted level 1.** [obs] `DUMPS=0,500,...,4313 SHOTS=500 ENDKEY=KBD_enter python3 tools/dosbox/capture_game.py win1_new docs/evidence/scenarios/level1/win1.script 9000` (new-class boot): the loop is left after pass
  4313 (the port's level end is the 4314th loop head; `node tools/dev/port_win.mjs START.mem SCRIPT` from the new pass-0 dump: 'levelend' at head 4314; from the old-class pass-0 dump the port does not win within 6000 passes, as the real run 1).
  The port from the real pass-0 dump equals the real run at passes 500 / 1000 / 2000 / 3000 / 4000 / 4100 / 4144 / 4200 / 4250 / 4300 outside the classes, the Miles words and the timer words (ENV of the test); extra, documented: [0x136354] 3 bytes at pass 3000
  (the real value 0x3308a8 is the sprite blitter's ESI: the known scratchEsi approximation, docs above "Port inaccuracy"), [0x133049] 9 / 8 at pass 4300 (see the next item). From the real pass-4300 dump the port reaches the level end after 14 passes
  (4313), memory at the pass-4313 head equal, the results screen (YOU WON, BATTLE LASTED 0:03:57, UNITS LOST 005, UNITS KILLED 010, SCORE 007612, RANK WARLORD) equal in all 320x200 colours, level 2's first loop head equal outside the timer words
  (the real level-2 load ran 503 ticks of host time: [0xf3f13] etc.), and HISC.DAT (360 bytes) EQUAL when the real results-screen wait is fed to the port: the file holds the level clock at Enter, 4:08 = the shown 3:57 + about 11 s (770 ticks of
  the 70 Hz callback, `timerTick` x 770 at the second poll: +0x7c = 4, +0x7e = 8); without them the port writes 3:57 (+0x7c = 3, +0x7e = 57). So the "+0x7e time word" difference of the first pass is the level clock running at the results
  screen (the real results screen waits for host time, the port's host ticks are an input). The file differs from the original in +4/+5 (score 7612 = 0x1dbc, level 1's slot), +0x7c / +0x7e and +0xf4 (rank 100).
- **Tick placement is the one place the port and the real game part (environment, not game logic).** [obs] [oracle] At pass 4300 [0x133049] (the idle-chatter countdown of monitor_speech, speech.js) is 9 in the port and 8 in the real run, started from
  the real pass-4250 dump; the memory of both dumps equals otherwise. [0x10cc02] (the speech countdown, ticks, panelUpdate FUN_00036b19: 56 at pass 4250, 0 at 4300) reaches 0 at a different pass because the port applies a pass's ticks at swap_wait
  while the original takes them asynchronously (src/host/session.js "approximation"); the chatter countdown runs only while it is 0, so it is one off, and the second RNG stream ([0xf3ec1], used for cosmetic draws and a few orders: `randAlt`) is drawn at a
  different pass: [0xf3ec1] differs at head 4314 of the run from pass 0 and not of the run from pass 4300. The old-class run 1 that left the port between 3000 and 4000 is probably the same mechanism (not shown: there are no dumps between 3000 and
  4000). The oracle has the same tick model, so it does not equal the real run in these words either.
- **Fort fire / pool frames (item "fort gun kill frames").** [obs] [oracle] `FRAMES=4144,4215` run win1_fx: the port from the real pass-4144 dump shows the real frame in all pixels at passes 4144..4161 (and 0 differing pixels at 0 / 500 / 1000 / 2000 / 3000 / 4000 / 4100 /
  4144 of win1_new); from pass 4162 the fort's blood pool differs by one colour step (index +-1 of the red ramp 175..185; 7 pixels at 4162, 523 at 4170, 1566 at 4181, 0 at 4182, 27 at 4202, then the same counts mirrored: a periodic shade offset), the
  game memory at 4170 / 4300 equal. The oracle (original code, `tools/dev/orun.sh` from the same dump with `--svga --svgaseed`, python venv with unicorn) differs from the real frames by exactly the same pixel counts (7 / 18 / 668 at 4162 / 4163 / 4171):
  the port equals the oracle there, so it is not a port bug; the real hardware shows the pool shading at another phase (a tick-driven effect, tick placement as above; delivering ticks at the loop head in the port did not change it) [not isolated].
- **Dialogs from their real heads.** [obs] capture_dialog.py now dumps the head each dialog starts from (quithead, pausehead; the menu ran before them and moved the page history and the 70 Hz phase on). The pause sign's 66 pixels of the first pass were that:
  the animated building light blinks every 4 passes and the port started the pause at pass 100 while the real pause started at pass 102 (101 in a run without the quit box). With the real heads [reg] the menu (frames 2..12), the quit box (frames 3..12), both pause-sign
  animation phases (frames 2..12 equal to pause_a / pause_b) equal the real frames in all 640x400 pixels (realmix2.test.js, negative control: the pause from pass 100 differs, the two phases differ). The seed hypothesis is refuted (the port from the pass-0 dump
  with its own page history showed the same 66 pixels).
- **Ctrl+Q and the capture script.** [obs] The earlier hang was not a double P: wait_frames never returns while the dialog's picture is static (the emulator's frame counter only counts changed frames; the quit box is a still picture): the script waits in real time there.
  Ctrl and Q go in ONE /input/sequence request (a second request answers 409 while the first waits for the emulator to run); a P released at once after the unpause leaves the next Ctrl+Q unseen (the quit stage now comes before the pause).
- **VGA-mode dialogs and DAC.** [obs] `OPTIONS_SVGA0=1 DUMP0=1 python3 tools/dosbox/capture_dialog.py vgadlg 100` (OPTIONS.CFG byte 196 = 0): the level runs in VGA (320x200, mode X). [reg] The port (tests/unit/vgaroute.js VGA level with the real pass-0 memory
  put in, the passes run by the port) equals the real frame and the real DAC at the heads of pass 100, 101 and 103 and in the menu (frames 2.., Esc after 39 frames), the quit box (frames 3.., Esc after 14) and both pause-sign phases; the dialog length was
  searched mod 4 frames (the real dialogs ran for host time: the light's phase), the first guesses 39 / 14 hit (realmix2.test.js, tools/dev/vga_dialogs_vs_real.mjs).
- Not captured (needs other levels or states, not reachable in this pass): repair facility / factory completion (the factory completion of the economy test class scratchEsi appears in the real win1 at pass 3000), building destruction, bridge shell, levels 16 and 18
  late, the crewed type-0x20 vehicle's burst. The boarded neutral tanks and the fort gun's death of win1 are in the compared passes (memory equal at 3000..4300); the boarded tank's order cursor / speech were not isolated as frames.
- Rebuild recipes (git-ignored captures, sha256 in the manifests): real_win2: `DUMPS=0,500,1000,2000,3000,4000,4100,4144,4200,4250,4300,4313 SHOTS=500 ENDKEY=KBD_enter python3 tools/dosbox/capture_game.py win1_new docs/evidence/scenarios/level1/win1.script 9000`
  (fresh DOSBox via bridge_start, about 30 minutes); real_dialogs: `python3 tools/dosbox/capture_dialog.py dlg5 100`; real_vgadialogs: `OPTIONS_SVGA0=1 DUMP0=1 python3 tools/dosbox/capture_dialog.py vgadlg 100`; then `python3 tools/dev/mk_real_manifest.py`.
  A re-recorded boot may land in another seed class (another game): then the manifests' hashes change and the test's pass numbers (win at 4313) must be re-derived with `node tools/dev/port_win.mjs local/captures/game/win1_new/tick0.mem docs/evidence/scenarios/level1/win1.script`.

## Crashes of the original (src/game/crash.js; tests/unit/crash.test.js; poke CRASH_SCENARIOS and beam-*; tools/oracle/emu_m2.py --exc)

Evidence tags as elsewhere. Principle: where the ORIGINAL dies (its own fatal-error JMP, a CPU exception, a jump into non-code) the port reports a typed outcome instead of `g.unsupported`:
`Session.pass()` returns `'crash'`, `session.crash` is a `GameCrash` (`kind`, `code`, `vector`, `eip`, `regs`, `faultRegs`, the 80 x 50 text screen `cells` / `lines` / `text`), the simulation stops, the page shows the text (src/ui/main.js `crashed`).

**The original's crash path** [static: tools/asmfn.py 0x651fa 0x646f2 0x64a94 0x64ae4 0x64fe7 0x64c6c; oracle: --exc runs these routines on the original code]. FUN_000651ee installs handlers through INT 31h/0203h for #UD (6, 0x6473d),
#DE (0, 0x647a0), #PF (0xe, 0x64803) and #GP (0xd, 0x64866); the game's own checks JMP to the entries 0x64597 / 0x645e1 / 0x6462b / 0x64675 / 0x646b7 / 0x646f2 (codes 0x14 0x15 0x12 0xd 0xe 0xf). Every entry stores EAX..ESP at 0x671a0..,
the exceptions also [0x6592c] = the faulting EIP (the DPMI frame's [ESP + 0xc]), set [0xff330] = the code (8 #UD, 9 #DE, 0xa #PF, 0xb #GP) and run FUN_00064a94: free the sound block, text mode 3 with the 8x8 font (80 x 50 cells at 0xb8000),
the frame (FUN_00064fe7), the boxes and texts (FUN_00064ae4: "Last called:" / "Last Cpu :" with the strings at 0x67157 and [0x67193], the message of the table 0x14107c[code - 1] ("Gunner trying to wander off !" 0xf, "Error - invalid opcode" 8,
"Error - divide overflow" 9, "Error - page fault" 0xa, "Error - General protection fault" 0xb, "Sprite number out of range!" 0xd, "Status panel value out of range!" 0xe ...), "addr:EIP rel:EIP - 0x1001f", the register dump of
FUN_00064c6c with MAIN / DATA, four STACK template lines) and WAIT FOR A KEY (FUN_0006eac6, 0x64c5f). A key then continues at 0x5130d, the front end's main menu: the original does NOT exit, it loses the level. The port stops at the screen (the continuation is not modelled).
The routines write their hex digits into their own code-object templates (0x652a9, 0x656fd ...); crash.js does the same in the memory.
- [oracle] `emu_m2.py --exc`: a CPU exception of the original (UcError, or Unicorn's interrupt hook for #DE / #UD / #GP / #PF) is delivered with a DPMI 32-bit frame to the game's handler and the run stops at 0x64c5f; OUT.emu.json gets `crash` (registers at the fault,
  the code byte, the register dump, the 8000 bytes of text screen) and OUT.fault.bin the memory at the fault (tools/dev/mkpoke.mjs keeps them as NAME.crash.json / NAME.fault.bin). The port equals the oracle in: the screen (char and attribute of all 4000 cells),
  the code, the faulting EIP, the memory at the fault outside the classes and the registers the port tracks (tests/unit/crash.test.js: gun5 / gun5-b, gund, bld3, order8 / 9 / b, draw26, div-rand / -clock / -bar; negative controls). The words the handlers need that the port's boot does not write (0x65930 / 0x65934 / 0x6564c and the EIP word 0x6592c = 0x64866 left by FUN_00065254 [obs: tick0.mem of the DOSBox run]) are supplied by crash.js when [0x6592c] is still 0
  (the boot must stay byte-equal to the older oracle fixtures); the crash scenarios poke them into the older base dumps.
- Registers. The dump shows registers that are leftovers of earlier code. The port tracks what is determined (EBP, EBX = 2 * order, ECX = the unit loop counter 0xf0 - index, ESP = [0xf4034] - const, EAX = 0 after XOR ...) and reports the rest as `null`,
  drawn as eight '?' on the screen; the oracle test compares only the tracked ones. The exception handlers dump the ESP of the extender's exception stack: [obs] ESP = 0x3DC in a real DOS/4GW #GP (DOSBox 0.84, below), used for every exception
  (the DPMI hosts deliver on one locked stack [static]).

**Items.**
1. Type 0x26 drawn (0x7ce4d, a bare RET): [oracle poke crash-draw26] the RET pops the ECX the unit update FUN_0005f92f saved (the unit loop counter, 0xeb for unit 5) and returns to that number as an address: a wild jump into the real-mode vector table.
   Outcome kind `wild` with `landing` = 0xf0 - unit index and the registers there (EBP, ESP tracked). What runs from there is NOT claimed: the oracle's garbage execution is a Unicorn artefact in places (a LOCK prefix on an instruction that cannot take it is #UD in Unicorn
   and ignored by DOSBox's CPU core; unmapped addresses and invalid selectors give #PF / #GP differently; the oracle faulted with #UD at 0x10b), and DOSBox may only be used for item 3. `compositeSprites` (the building panel's preview, CALL 0x7c8df) lands at the caller's ECX (not tracked: landing null).
2. Orders 8, 9, 0xb (bare RETs 0x7ab58 / 0x7ab59 / 0x7a6cb) [oracle crash-order8 / -9 / -b]: the RET pops the pushed state byte (EBX of 0x5fa5f): landing = the state, registers EBX = 2 * order, ECX, EBP, ESP = [0xf4034] - 0x14. The landing state fully determines the
   first fault in the oracle (75 states probed: #UD at 0x1f for most, #PF / #GP at 0x13 / 0x25 / 0x39 / 0x3b / 0x3c / 0x47 for others) but, as above, that is model-dependent: kind `wild`. No code gives a unit these orders [static, partial: the stores into +0x5a are the immediates
   0 1 5 0xfb, NEG, and the command byte of FUN_00046a75 (0x46f93); the command set has no 8 / 9 / 0xb]. The divide by zero at 0x7b714 (order 0xd of a gun standing on class-0x10 ground: FUN_0007ad8a returns at once, no object record) is a clean #DE at EIP 0x7b714
   [oracle crash-gund: screen, code 9, memory, EBX = [0xf3f84] (the group), ECX, EBP, ESP, EAX = 0 equal].
3. Building type 3 destroyed (CALL [ECX * 4 + 0x402d1] at 0x3eafa, entry 3 = 0xffffffff): [oracle crash-bld3] the call faults at 0xffffffff (EBP the record, ECX = 3 tracked). [obs, DOSBox 0.84 + DOS/4GW, the one allowed run, tools/dosbox/crash_stop.py + the dosbox MCP tools: the call patched into the
   loop head (FF 14 8D <0x402d1 + 0x20f000>) with ECX = 3] with the registers of the loop head (EAX = EBX = EDX = ESI = 0, EBP = 1): a #GP reaches the game's handler, screen "Error - General protection fault", addr 0x00700107 (the EIP the frame holds, not 0xffffffff:
   DOSBox reads unmapped memory as 0xff and the CPU runs through garbage first), EAX 0x382CBE89, ESP 0x3DC. With another register set (EAX = 0x12345678, EBX = 0x22222222, EDX = 0x33333333, ESI = 0x44444444) and with the oracle's registers at the real CALL
   (EAX 0x33, EBX 0x2fa797, ECX 3, ESI 0x278af6, EDI 0x2fa817, EBP 0x37a0d8, ESP 0x401550) the emulator never reached the game's handler: it stayed in DOS/4GW (cs 0x70, a loop on IN AL, DX / TEST AL, 0x20: a serial status wait of the extender's own fatal handler), the
   program hung. So the real outcome depends on the registers: reported as kind `wild` (landing 0xffffffff). The DOSBox run also gave the exception stack ESP (0x3DC) and confirmed the screen format (the oracle's handler run prints the same lines).
4. Gun order 5 (0x7ae23: JMP 0x646f2, code 0xf "Gunner trying to wander off !"): [oracle crash-gun5 / -b] translated: `kind: 'fatal'`, screen equal to the oracle's cell for cell (also "Last called: do_robots", "Last Cpu : check_ret", addr 0x00273866 = CODE(0x64866) as in the real run),
   registers EBX = 0xa, ECX = loop counter, EBP, ESP tracked. The same entry from the attack walk (0x73864), a CPU leader (0x9b1bf), the gathering without partner (0x646b7 at 0x7952f) and the sprite range check (0x64675 at 0x7b89a) are [static] (registers untracked).
   Jump tables without a bound check (shell / turret lead facing > 7, the status panel's face index > 4) are wild jumps through the dword after the table [static].
5. DIV: every site now raises `g.divideError(addr, ...)` (kind `exception`, vector 0, EIP = the DIV, code 9) or, where the operands are bounded, `g.unreachableDivide(addr, proof)` (an internal error). Sites in the table below. [oracle: crash-div-rand (0x6f313), crash-div-clock (0x4219d), crash-div-bar
   (0x2fcae), crash-gund (0x7b714): EIP, code, screen, memory equal.] The #DE gates are reachable only through operand values the game's own writers do not produce [static, not audited writer by writer], except where noted: object / unit / group / building / CPU-record
   "index" quotients are pointer differences of table entries (a corrupted save is the only way to exceed 0xff); production counters / [0xf3d81] / maximum hit points are zero or negative only by corrupted state. Proven unreachable (assertions): Acc.scaled (0x96a0a ...: every add() counts, terms <= 0xffff * 0xff,
   quotient <= 16711425 * 255 < 2^32), cpuplan.js idiv (0x96596 / 0x965b2: |k| <= 205, |v| <= 64 * 0xffff), units.js idiv8 (0x77e7b: |AL| / 10).
6. State 0x48 (FUN_00063f98; also states > 0x4a, which jump into the steppers' table): never stored [static scan above]; the ESI at the dispatch (0x5fa73) is not a fixed value (oracle `--watch 0x7a5c4`: another ESI for every unit: the previous unit's sprite code leaves it), so FUN_0007979d's object record is undefined:
   kind `undefined`. The type 0x26 beam: impact 0x589f9 (half the size +0x19, [0x13c942] = 0xff, [0x13c96c] = 1, no -0xc / -0x18, the record freed) and the explosion's tail 0x83227..0x83329 are translated: [oracle poke beam-building / -full / -cap / -object / -none / -none-call / -splash,
   call level, 30 passes after, 0 bytes outside the classes, negative controls]. The POPAD at 0x83227 has no PUSHAD left: it pops the stack words above the explosion's return address, so FUN_00083508 gets EAX = EBX = the record's low word ([4] and [7]) and EBP = the BX argument as a POINTER
   (the beam's position is ignored: an explosion record and a spray particle appear at (record low word, record low word); the oracle's stack at a real beam impact: tests/unit/pokescen.js beamCall). The spray particle (init 0x6bbe8, expiry 0x6bb68) and FUN_00082cb4 (fire records stop burning) are translated.
   The type 0x26 position attack 0x7b14b (FUN_000754da, goAfter) is translated [static]. [oracle] The beam flight itself freezes the original: the second beam's range +4 is 0, so the stepper (0x59b8f .. 0x59caf) runs its LOOP with ECX = 0 = 2^32 times (an infinite-looking spin at 0x59cc1 in the oracle); the port
   computes the loop's result in closed form (projectiles.js bresenhamN, checked against the plain loop in crash.test.js) and does not model the minutes of host time. The same closed form serves the bullets' lineStep (0x5a872).

**Fatal-entry callers.** Every branch to the fatal entries (relative, so not in xref.py; `grep` of the listing for 0x64597 0x645e1 0x6462b 0x64675 0x646b7 0x646f2): 0x170a7 (JC 0x646b7 after FUN_00036b19: that function always ends CLC: dead), 0x3ec19 (shwing parts >= 0x28: crash, [static]),
0x43a35 (the sprite file's fatal message: environment, gated), 0x5aa1a (VGA sprite >= 0x1c2a: crash [static]; the sibling draw routines RET silently, as the port does), 0x5b450 (silhouette past 0xb0000: crash [static]), 0x73864 / 0x7ae23 / 0x9b1bf (0x646f2: crash), 0x7952f (0x646b7: crash),
0x7a549 (FUN_0007a510's animation chain check, code 0x14 "Robot speed PTR wrong again": crash [static]; the only caller of FUN_0007a4c6 clamps its deliberate DIV BX / 0 at 0x7a4d3 away: assertion), 0x7b89a (sprite range in FUN_0007b882, [0x6592c] = the caller's return address: shown '?'),
0x817b6 / 0x817c6 (the sentinel words 0x2084 behind the sprite lists 0xf55f8 / 0xf68ba: the lists' room checks stop appends below them, so the guards are never overwritten [static]; not modelled).

**LOOP with ECX = 0 over memory** (FUN_0006c651 at 0x6c667, route.js 0x6c8fb, draw.js 0x69ca7 / 0x69d23 / 0x69d93, unitsprites.js 0x7bad7, blast.js 0x44723, particles.js 0x6c1fe, shwing.js 0x3ec22, weapons.js): 2^32 iterations that run off the data and end in a fault whose address depends on the extender's segment
limits (DOSBox is only allowed for the building-type-3 experiment): `g.loopWrap` reports kind `undefined`. The pure stepper loops (projectiles / bullets) have the closed form. Environment fatal exits (missing files, no VESA mode, sound handles, short reads of SPRITES.RSC) stay gated: the original's error path
prints its own messages and depends on the user's files.
The type 0x26 beam impact in a real flow is also compared at the first impact [oracle poke beam-flight-impact: the oracle stops at 0x8322d#1, FUN_00083508 returned; the port stops there through g.beamProbe]; the vector table bytes FUN_00083508 reads through EBP = BX come from
env.lowMemory (src/game/doslow.js: DOSBox's low memory 0..0x15ff [obs: tick0.mem]; beyond it the read stays gated). A crash found by the renderer's own Game (src/render/playfield.js DIV sites) is raised on its scratch copy of the memory: the in-pass counterparts in draw.js raise first.

DIV / IDIV sites (EIP of the instruction, port location, what raises it; `site` = a parameter of the helper; rows with "cannot" are assertions):

| EIP | port | operand condition |
|---|---|---|
| 0x1b241 | game/subsys/hud.js:1023 | show_resource: credits * scale / 0xdd above 32 bits |
| 0x1b282 | game/subsys/hud.js:1033 | show_resource: CDQ makes the DIV overflow |
| 0x26a83 | game/subsys/building.js:564 | DIV by zero ([0xf3d81]) |
| 0x26a8d | game/subsys/building.js:561 | progress counter negative: CDQ makes the DIV overflow |
| 0x26a8d | game/subsys/building.js:566 | DIV by zero (item time 0) |
| 0x26a8d | game/subsys/building.js:568 | progress quotient above 32 bits |
| 0x26bca | game/subsys/building.js:339 | damaged building bar: maximum hit points 0 (DIV EBX) |
| 0x26e8b | game/subsys/building.js:290 | DIV by [0xf3d81] = 0 |
| 0x2aa56 | game/subsys/bridge.js:248 | bridge cell row (DIV BL 0x80) |
| 0x3f827 | game/subsys/blast.js:769 | FUN_0003f7cb: building with max health 0 |
| 0x3f830 | game/subsys/blast.js:773 | FUN_0003f7cb: health percentage (DIV BL 10) |
| 0x416ff | game/subsys/repairbay.js:84 | repair bay: DIV by [0xf3d81] = 0 |
| 0x41741 | game/subsys/draw.js:1230 | production time: DIV by [0xf3d81] = 0 |
| 0x41c8a | game/subsys/draw.js:811 | production rate: DIV by zero (hit points +0x1a) |
| 0x41c8a | game/subsys/draw.js:813 | production rate: quotient above 16 bits |
| 0x41c8a | render/playfield.js:701 | production rate: quotient above 16 bits |
| 0x41ca1 | game/subsys/draw.js:816 | production rate: DIV BL |
| 0x41ca1 | render/playfield.js:704 | production rate: DIV BL |
| 0x41d94 | game/subsys/draw.js:779 | DIV BL by zero |
| 0x41d94 | game/subsys/draw.js:781 | DIV BL |
| 0x4219d | game/subsys/draw.js:1707 | negative production counter (CDQ makes the DIV overflow) |
| 0x4219d | game/subsys/draw.js:853 | negative production counter (CDQ makes the DIV overflow) |
| 0x4219d | render/playfield.js:693 | negative production counter (CDQ makes the DIV overflow) |
| 0x421b5 | game/subsys/draw.js:826 | clock minutes above 8 bits |
| 0x421b5 | render/playfield.js:712 | clock minutes above 8 bits |
| 0x43d6c | game/levelstate.js:647 | DIV DL |
| 0x43d6c | game/subsys/speech.js:288 | speech: unit index (DIV DL 0xb8) |
| 0x446ae | game/subsys/blast.js:592 | FUN_0004469c: DIV BX |
| 0x49403 | game/subsys/draw.js:996 | object type index (DIV BL 0x19) |
| 0x49472 | game/subsys/bridge.js:128 | object type index (DIV BL 0x19) |
| 0x4e6a9 | game/levelstate.js:337 | level start: credits * 0xdd / [0xf3d81] (DIV dword) |
| 0x51296 | game/frontend.js:279 | gamma bar: DIV BL |
| 0x59996 | game/subsys/projectiles.js:87 | arc table divisor 0 |
| 0x59996 | game/subsys/projectiles.js:89 | arc DIV overflow |
| 0x63113 | game/subsys/levelunits.js:410 | object type index (DIV BL 0x19) |
| 0x639dd | game/subsys/walk.js:1005 | object type index (DIV BL 0x19) |
| 0x63b89 | game/subsys/takeover.js:252 | object type index (DIV BL 0x19) |
| 0x63be4 | game/subsys/takeover.js:264 | object type index (DIV BL 0x19) |
| 0x68d56 | game/subsys/orders.js:1059 | selection group mask: group index (DIV BL 0x48) |
| 0x69335 | game/subsys/orders.js:284 | selected unit index (DIV CL 0xb8) |
| 0x6c87d | game/subsys/particles.js:559 | rotozoom: IDIV EBX |
| 0x6d772 | game/subsys/orders.js:601 | command 0x${dl.toString(16)} in FUN_0006d5fc: XOR EAX, EAX / XOR EDX, EDX / DIV EAX (0x6d76e) |
| 0x6f313 | game/levelstate.js:735 | FUN_0006f2f1: random number in a range of 0 (DIV CX) |
| 0x6f313 | game/subsys/fxcommon.js:23 | FUN_0006f2f1: random number in a range of 0 (DIV CX) |
| 0x6f313 | game/territory.js:628 | FUN_0006f2f1: random number in a range of 0 (DIV CX) |
| 0x6f322 | game/levelstate.js:737 | FUN_0006f2f1: range of one value (DIV CX) |
| 0x6f322 | game/subsys/fxcommon.js:26 | FUN_0006f2f1: range of one value (DIV CX) |
| 0x6f322 | game/territory.js:630 | FUN_0006f2f1: range of one value (DIV CX) |
| 0x748f3 | game/subsys/engage.js:1099 | shell lead (DIV byte [0xff302]) |
| 0x74a3e | game/subsys/engage.js:1152 | turret lead (DIV byte [0xff302]) |
| 0x75c38 | game/subsys/board.js:374 | unit index (DIV BL 0xb8) |
| 0x75cd7 | game/subsys/board.js:406 | unit index (DIV BL 0xb8) |
| 0x76102 | game/subsys/board.js:295 | unit index (DIV BL 0xb8) |
| 0x77e7b | game/units.js:22 | |AL| / 10 <= 12 |
| 0x781bc | game/subsys/flags.js:251 | fort capture: group size 0 (DIV byte [ESI + 0x12]) |
| 0x795ed | game/subsys/board.js:34 | object type index (DIV BL 0x19) |
| 0x83b87 | game/subsys/blast.js:664 | object type index (DIV BL 0x19) |
| 0x83c19 | game/subsys/blast.js:703 | object index (DIV BL 0x28) |
| 0x8546c | game/subsys/damage.js:189 | FUN_000853f5: DIV CL 0x64 |
| 0x88245 | game/subsys/birds.js:387 | bird step: IDIV BL |
| 0x8f36d | game/subsys/savegame.js:520 | save list: DIV BL |
| 0x8f6f7 | game/subsys/savegame.js:770 | load list: DIV BL |
| 0x8f769 | game/frontend.js:679 | dialog row: DIV BL |
| 0x946f0 | game/subsys/misc2.js:445 | route graph neighbour outside the graph (DIV DL 0x88) |
| 0x96a0a | game/territory.js:559 | strength average: n >= 1 and the quotient < 2^32 |
| 0x96e48 | game/territory.js:689 | FUN_00096d9c: object type index |
| 0x97f67 | game/subsys/cpuplan.js:240 | defence share: percentage quotient above 32 bits |
| 0x97f67 | game/subsys/draw.js:1348 | negative [0x143844] * 100 (CDQ makes the DIV overflow) |
| 0x97f7b | game/subsys/cpuplan.js:243 | defence share: value quotient above 32 bits |
| 0x97f7b | game/subsys/draw.js:1352 | territory share quotient above 32 bits |
| 0x99cb2 | game/territory.js:450 | attack budget (FUN_00099c..): DIV ECX |
| 0x99f76 | game/subsys/cpuplayer.js:128 | FUN_00099f59: building index |
| 0x9a689 | game/territory.js:191 | FUN_0009a681: CPU record index |
| 0x9a6c1 | game/subsys/cpuplayer.js:26 | FUN_0009a6b9: CPU record index |
| site | game/levelend.js:439 | score: IDIV by zero |
| site | game/levelend.js:441 | score: IDIV overflow |
| site | game/subsys/building.js:262 | production counter negative: CDQ makes the DIV overflow |
| site | game/subsys/control.js:304 | radar click: DIV word |
| site | game/subsys/cpuplan.js:110 | |k| <= 205, |v| <= 64 * 0xffff |
| site | game/subsys/draw.js:1333 | computer player pick: no strength on the map |
| site | game/subsys/draw.js:1335 | computer player pick: quotient above 32 bits |
| site | game/subsys/panel.js:1232 | selection bar: maximum 0 or quotient above 32 bits |
| site + 8 | game/subsys/building.js:264 | time quotient >= 2^31: CDQ makes the DIV overflow |
| where | game/subsys/gamemenu.js:403 | slider: DIV BL |
| where | game/subsys/gamemenu.js:593 | volume slider: DIV BL |

## Display gates: radar modes, drawing cases, VGA building panel, small font specials, right-drag, debug flags (2026-10-26; tests/unit/displaygates.test.js, tests/unit/displaypokes.js, tools/dev/mkscenario_fixtures.mjs)

Evidence tags as elsewhere; fixtures in the git-ignored local/captures/oracle/display_gates (meta.json; `FIXTURE_DIR=local/captures/oracle/display_gates` for tools/dev/mkscenario_fixtures.mjs / mk_display_crash.mjs / mk_display_ingame.mjs).
Recipe of a scenario fixture (docs/evidence/video-long.md "Scenario repro"): `[POKE=name] node tools/dev/scenario_start.mjs svga|vga LEVEL PASSES OUT` (the port's state, with the pokes of tests/unit/displaypokes.js), the oracle
`emu_m2.py --svga --vram OUT.vram | --vga --vgaswap --vgainit OUT.vga --start-mem OUT.mem --lo 21f000 --entry 14741 --ingame --swapticks 4 --tickins 2000000 --framehash --script SCRIPT --stop 14741#N`,
`[POKE=name] node tools/dev/scenario_cmp.mjs ...` (per-head hashes, memory outside the classes), then mkscenario_fixtures.mjs.

- **Which gates are real.** The `g.unsupported` sites of src/render/* (36) belong to the loop-head renderer (DOSBox snapshot tests, `?devstate`): `Panels.checkGates` is called only by `Panels.render`, the object / factory drawers
  of src/render/playfield.js only run without the SVGA / VGA model; the browser starts every game with `svga: 'seed' | 'empty'` (src/ui/game.js), so the simulation's own drawing code (src/game/subsys/draw.js, panel.js, vgadraw.js)
  draws, and that is what the oracle comparisons cover. [static: callers] The gates that matter are those in src/game.
- **Radar modes** (0x351a2: sel = ((`[0x12e9f4]` ^ 1) << 1) | `[0x12e9f6]`): 1 zones + units (FUN_00033c05, translated before), 0 the unit layer `[0x129f40]` alone (FUN_00033669), 2 the terrain image `[0x129f2c]` (FUN_00033bcd, REP MOVS rows),
  3 the zone outline map `[0x129f34]` (the back copy `[0x129f3c]` on odd passes of a blink `[0x12a960]`) over the terrain image through the table 0x12a350 (six rows of 256: team colour + 1 for the four teams, 0, identity; index
  AH * 256 + AL = outline byte, terrain byte; FUN_00034681 via FUN_00036a9c). The unrolled bodies are entered through jump tables whose operand is biased by one entry (entry 0 lies in the operand of the JMP in front of the table: SVGA
  FUN_00033669's entry 0 is the last low-res entry, a 43-pixel body; the low-res entry 0 of FUN_00033669 / SVGA entry 0 of 0x34681 / 0x33c05 are wild jumps; low-res entry 0 of 0x34681 and 0x33c05 is the 86-pixel body): src/game/subsys/panel.js
  radarUnits / radarTerrain / radarOutlines gate widths whose entry is a wild jump. Radar widths follow the map: 60..86 in SVGA (levels 1..20), at most 43 in VGA [static: screen-hud.js]. The three buttons (SVGA hot spots (548..572 | 582..606 | 612..636, 262..282), VGA the
  same driver units) toggle f4 / f5 / f6; one click sequence on the first and third button visits all four modes. [oracle: radar_svga_l2 / radar_vga_l2 / radar_svga_l5 / radar_vga_l5, 31 loop heads each, pictures + DAC + memory]
  Negative controls: no clicks, the clicks in another order, a changed outline-map byte (differs in mode 3 only), a changed terrain byte (modes 2 and 3). The loop-head renderer's `radarRenderer` gate is removed: its copy transfers the buffer as it is.
- **Right-button drag scrolling** (tail.js 0x69740 / 0x695e8 / 0x6982d) was translated and memory-equal before ("Level 1 player input"); frame level now: press at (300, 200), the pointer is warped to the centre
  (driver 640 x 400 in SVGA, 1280 x 800 in VGA: `mouseWarp` shifts by `[0xff352]`), moves relative to it scroll the view, release warps back; an extra scenario drags to the map's left edge (view start clamped to 0). [oracle: rdrag_svga_l2 /
  rdrag_vga_l2 / rdrag_clamp_svga_l2, pictures + DAC + memory; controls: no right press (button state bits matter: the moves carry BX = 2), released at once, a shorter drag]
- **Debug displays** (unit values 0x1aef7, object values 0x2bcef, building bars 0x3f4e4 / 0x3f4f1, waypoint box 0x18cf1, sprite-memory bars 0x6a3fb, line-of-sight 0x6cacd): the flags 0x11d638, 0xff376, 0x11d633, 0xff30f, 0xff356 are written only by NOT
  instructions in two blocks of key handlers (0x1869b..0x18758, 0x19efa..0x19f1b) that nothing jumps to [static: tools/xref.py has no fixup reference to any entry, a capstone sweep of the code object finds no branch, call or table
  entry into them], lie in no block of the saved-game format and are 0 in the initial image: unreachable. 0x11d636 (show_resource) has no writer at all (translated before).
- **Drawing cases the loop-head renderer gates** (animated objects 0x49c18, powered / producing / destroyed factory 0x4185b / 0x41343, sprite list full 0x49bba, object list overflow 0x49bb1, barrel pieces landing in view): the simulation
  draws all of them (draw.js drawObject / building4106f / listFull). Coverage marks (src/game/cover.js `draw:*`) over the compared passes of the long runs (every pass equal to the oracle): factory in view and owned: SVGA levels 2, 4, 8, 12, 16, 17, 18
  (34251 passes), producing (23343), VGA level 2 (5600); animated objects in view on a tick pass: SVGA levels 12 (37) and 18 (60), wrapping explosions (0x49f6f) 25. Not reached by those runs and covered by poke scenarios instead:
  a destroyed factory in view (hit points poked to 0: the destroyed sprite 0x41343, no effects) and 153 burning objects overflowing the sprite list (400 entries of 8 bytes; a burning object adds six, the capacity test 0x49bba only guards
  the start of its entries): SVGA equal to the oracle at every head and in memory, including the overrun past the list's end word (no check in the SVGA swap wait 0x816a4). [oracle: factory_destroyed_svga_l2, sprite_list_full_svga_l2]
  In the VGA mode the swap wait FUN_00081712 compares the end words `[0xf55f8]` / `[0xf68ba]` with 0x2084 after the pointer redraw: the overrun overwrote one and the original dies with its fatal error code 0x15 (JMP 0x645e1 at 0x817b6; 0x6462b / code 0x12
  for the chain records): now `g.crash({ entry })` in screen.js vgaPresent, screen, registers (EAX 0, EBX 0xfffffd44) and memory at the fault equal to the oracle (`--exc`). [oracle: sprite_list_full_vga crash scenario] Barrel pieces landing
  near the view: "Gates in unit states and callbacks closed against the oracle" (poke particle-life-*) and economy barrel-pieces; mark `barrel:landsNearView`.
- **Low-res (VGA) paths.** The VGA building panel (F3 / a click on an own factory, fort or vehicle factory) stopped at the sprite conversion entry `[0xf4370]` (0x3c5e1 in SVGA, a RET stub in VGA: the face sprite
  written plane by plane stays planar and the VGA sprite cores draw planar data) and, for a damaged building, at the bar's box fill: FUN_0007faa0 clips and calls `[0xf4318]`, in VGA FUN_0007fb23 (src/game/subsys/vgadraw.js vgaBoxFill): the left partial
  byte column (map mask `(0xff << (x & 3)) & 0xf`), whole bytes (mask 0xf, STOSB.REP), the right partial column (`0xf >> (4 - (x2 & 3))`), rows y2 - y1, row stride 0x52, right and bottom edge excluded (the SVGA fill includes them), AX gets `[0xf3d41]`
  added a second time (the wrapper already added it; the byte address uses the sum, the masks the wrapper's AX: no effect while the pan is 0, [static] otherwise). A box narrower than one byte column right of the left partial column wraps
  CX (gated). [oracle: building_damaged_vga_l2 (aligned box), building_damaged_shifted_vga_l2 (the factory moved by 2 pixels: the left partial column), building_damaged_svga_l2; 21 loop heads, pictures + DAC + memory]. Loading a game saved in the
  other video mode (FUN_0008a7d0 / FUN_000671f0: the view +- (0xa0, 0x64), clamped to the map by the view size 0x220 x ([0xf412c] - 0x20) in SVGA, 0x110 x 0xb8 in VGA) is translated [oracle at the call: poke viewswitch-*; the clamps by cover marks].
  A random-input fuzz of VGA levels 2, 4, 9, 12, 17 (30 seeds each, 300 loop heads from pass 1500, tools/dev/fuzz_video.mjs) reaches no further gate.
- **Small fonts.** The double-size font (`[0x1d5b1c]` = 1 / 2, font 0x1aeb / 0x1b40, FUN_0005e3a4: 0x5bd39, 0x5bdd6, 0x5bbf8) is set only by FUN_00043280 (`[0xfe91e]` multiplayer messages: it returns at once otherwise) and FUN_0004366e (the chat line:
  it sets the flag, draws only if `[0x11587b]` and clears it); `[0x11587b]` is set by FUN_0004cdf9 (no fixup reference; team buttons) and toggled by FUN_0004cc60 (multiplayer only): unreachable in single player [static]; the gates stay.
  The special characters (FUN_0005c439 for font 0x1252, FUN_0005be6a for the menu font 0x12ea: accents and symbols drawn as sprites of their own, y offset `[0x1cce99]`, advance `[0x1d59bd]`) are translated from tables generated
  from the listing (tools/gen_fontspecial.py -> src/game/subsys/fontspecial.js): each chain has 15 DUPLICATE blocks that the first CMP shadows (0x85 is [1, 4, 0x12ed], a later block would give [1, 5, 0x12e1]: a last-wins table drew it wrong, found by
  the oracle). Font 0x1252: all 43 characters, three object names of 15 characters (a type's name field ends at +0x11, the flags follow: a longer name overwrites them and the original dies drawing sprite 0x9c7c) hovered in turn, SVGA and VGA
  [oracle: object_names_special_svga_l2 / _vga_l2]; font 0x12ea (31 characters, the save dialog's name field and menu texts, which only accept letters, digits, '.', ',' and ' ' when typed): [static] only. The label's width function is the
  different FUN_0005bba6 (it stops at the first character >= 0x80).
- **Space with a held gun, the middle button.** FUN_00018de1 (the routine behind Space and the middle button): a held object (`[0xff37d + team]` != 0xff): FUN_000686d4 centres the view target on the held object's building
  (`[0x1ee584 + team * 4]`), then minus (0x40, 0x20) [oracle: ingame_space_held, the r260 gun placement run, memory at loop head 30]; no selection: the last selected unit `[0xf3deb]` is selected again; a selection: deselected with the speech
  request's EBX (the tail's `ebx43e0d` for Space; the middle button's step has the EBX the steps before it left, the same value in the scenarios checked) [oracle: middle_select_svga_l2 / _vga_l2, middle_deselect_svga_l2 / _svga_l5 / _vga_l2].
- **Found by the random-input fuzz (closed).** `node tools/dev/fuzz_video.mjs svga 9 30 300`: seeds 18, 19, 28 stopped at 0x7b60b (the group order check of a vehicle or gun at a position, FUN_0007b546 -> FUN_0007509f): translated from the listing
  (aimPointSearch; ordercheck.js `ordercheck:groupPosition`). Seed 18 (`EMIT=18 node tools/dev/fuzz_video.mjs svga 9 18 300` prints its script) also LEFT the oracle earlier, at loop head 227 (memory equal at 226): the command target registers
  `[0xf3d4d]` / `[0xf3e11]` / `[0xf3e13]` held the port's click point (0x2f1, 0x41b) and the oracle's (0x310, 0x440). Found with `emu_m2.py --headsnaps` (first differing head) and `--watch` (the store 0x7286e: EAX = 0x310 there while the registers at
  0x7283d were still the click point): FUN_0002a233 (the box marker of a ground attack click on terrain class 0x2b, a marked box record) is called WITHOUT PUSHAD and leaves the box's centre (the middle line for a gun, +0xc) in AX / BX; the port's
  boxMarker only wrote the marker words. Fixed at both call sites (0x7283d soldiers, 0x72e02 command 2: attackclick.js); the 300 heads of seed 18 now equal the oracle (pictures, DAC, memory), including the first use of 0x7b60b at head 251
  [oracle: fuzz_svga9_s18]. This was the "single squad ground attack [static]" branch of the earlier input work: a [static]-only branch found wrong by a differential random-input run. Other seeds, levels and modes: see "Differential fuzz" in docs/STATUS.md.
