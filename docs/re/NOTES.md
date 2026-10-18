# Reverse-engineering notes (ZED.EXE)

All addresses are **static LE addresses** in the flattened image (`tools/le_flatten.py`;
obj1 at 0x10000, obj2 at 0xC0000, obj3 at 0xD0000). The Ghidra program `ZED.flat` uses the
same addresses.

Evidence tags: **[obs]** observed in DOSBox, **[static]** inferred from code,
**[reg]** covered by a regression test, **[approx]** approximation, **[?]** unknown.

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
  0xfe96a ≥ max(1, 0xfe974). 0xfe974 is only ever set to 0 or 1, so the pass rate is
  CPU-bound with a 70 Hz ceiling. The elapsed count is stored at 0xfe96d, which is never read.
  [static]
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
  remap 0xd0008/0xff324, rotozoom scratch 0x1e6898). Not modelled yet. [static]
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
