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
