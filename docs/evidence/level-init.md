# Level initialisation (FUN_0005637a, 0x56018 .. 0x14741)

Port entry points:
- `loadLevel(g)` in `src/game/level.js`: FUN_0005637a, single-player path, up to the
  `JMP 0x56018`.
- `startLevel(g)` in `src/game/levelstart.js`: FUN_00056018 plus the code it jumps to at
  0x13dfd (inside FUN_00013dfd), up to the main-loop head 0x14741.

Callees live in the modules below and are wired in `src/game/level-ext.js`.
Test: `tests/unit/level.test.js`. Exclusions: `tests/unit/level-exclusions.js`, a single
list with one reason per range.

Evidence level: **routine/segment comparison** against DOSBox captures
(`local/captures/calls/level_load` and `level_start`). Both cover live 0x2ce000..0x860000:
obj3 data, the heap pool, the sound block and the temporary DPMI buffer at 0x855000. The
tests run in strict mode, so any untranslated original path throws.

## Results

Each count is the number of bytes outside the exclusions that differ from the capture.
The last column is the number of changed capture bytes the exclusions hide.

| test | start state | compared with | differing bytes | hidden by exclusions |
|---|---|---|---|---|
| level_load | level_load entry | level_load exit | **0** | 4969 |
| level_start | level_start entry | level_start exit | **0** | 7163 |
| chain | level_load entry → loadLevel → startLevel | level_start exit | **0** | 8069 |
| negative controls | LEVELS.DAT byte flipped / RNG state flipped | as above | > 0 | |

Before porting, the raw entry-vs-exit difference was 352181 bytes (level_load) and 3566290
bytes (level_start), measured outside the stack.

**The two captures come from separate runs.** level_load's exit and level_start's entry
differ in 5330 bytes, not 5:
- 5292 of them are in the sound region at static 0x42c210..0x42d6bb, which level_start
  overwrites.
- The rest are ISR counters, AIL driver state 0x1e0f68.., and the bytes at 0xf4000, 0x1d59ea
  and 0x1fe14c.

The chain test excludes exactly the 24 bytes that survive.

## Method

1. **Oracle.** `tools/oracle/emu_call.py` (Unicorn) runs the original code from a capture's
   entry state in a modelled environment (below). It ends with 5010 (level_load) and 7719
   (level_start) bytes differing from the captured exit. All of them are Miles AIL internals,
   Watcom run-time heap/stdio internals or 70 Hz ISR timing.
2. **Attribution.** `--attr` with `tools/oracle/attr.py` names the function that last wrote
   every byte. That gives the callee classification.
3. **Per-function checks.** During development, each translated function was compared with
   oracle snapshots of its own entry and exit (`--snap`, `tools/oracle/snap_test.mjs`). Every
   function reached 0 differing bytes, except for the timer bytes inside the sub-call.
4. **Committed tests** compare only against the DOSBox captures. The oracle is a debugging
   aid, not evidence. It needs `unicorn`, `capstone` and `numpy` in a private venv, kept out of
   package.json.

## Environment inputs (not game logic)

| input | value | where | evidence |
|---|---|---|---|
| DOS handles in use | 0-6. 5 = SPRITES.RSC, open since boot ([0xf3d93] = 5). The next open returns 7 | dos.js | [obs] [0x139910] = 7 in both captures |
| DPMI 0501h | ≤ 0x4000 bytes → 0x1a0000. 0x10520 and 0x10d00 → 0x855000. Handle SI:DI = 0001:9899 | dos.js | [obs] local/traces/dpmi.json; [0xf3ee7] |
| DPMI 0502h | the freed block at 0x855000 starts with 00 00 00 00 00 ab 07 00 | dos.js | [obs] both captures (DOS/4GW bookkeeping) |
| DPMI 0600h lock | succeeds | files.js | [obs] [0x1dc9be] = 0 |
| directories | C:\Z = HD install, D:\ = CD. C:\Z\patch does not exist | dos.js | [obs] open trace, [0x1deb90] |
| Watcom per-handle mode table [0x143f4c] | 0x4041 after open, 0x4000 after close | files.js | [static] FUN_000a9a23; [obs] 0x143f18 |
| INT 21h/36h on D: | 0 free clusters (CD-ROM) | screen.js `env.diskFree` | [static] FUN_00012357 |
| INT 21h/2Ah date | 1 January by default. [0x134ef0] = 0 in the capture | levelstate.js `env.date` | [obs] |
| Miles AIL API | see ail.js `AIL_REFERENCE` / `referenceAudio()`. Sequence handle 0x404040; AIL_MDI_driver_type = 2 (OPL3, SBPRO2.MDI); other XMIDI calls return 0; sample calls are the ported library | ail.js `env.audio` | [obs] [0x1e0fc4]; music file prefix 'C' |
| VBE 4F01h ModeInfoBlock | read by the test from the level_start exit capture (static 0x1e6773). Never stored in the repo | test → `env.video.vbeModeInfo` | [obs] |
| INT 10h answers, port 0x3cc | `DOSBOX_VIDEO` in screen-vesa.js (VGA, VBE 2.0, 0x3cc = 0x67; the real-mode call structure keeps EAX 0400004Fh, flags 2) | screen-vesa.js | [obs] detection strings at 0x1e6890/0x1e64b8/0x1e643c, 0x1e651a.. |
| retrace calibration [0xf3d8d] | 0x1c in level_load, 0x10 in level_start (measured from port 0x3da polls) | test → `env.video.retraceCalibration` | [obs] both captures |
| obj2 live base | 0x19d000 (= [0xf40f4] − [0xf4158]). The game's copy of obj2 sits in conventional memory at 0xdad0 | levelstart.js | [obs] |
| ESP at the territory calls | [0xf4034] − 8 at 0x563e2, [0xf4034] − 4 in the tail; FUN_0009c206 stores it at 0x1fb138 | level-ext.js | [obs] snapshots + capture |

## Callees (static addresses)

**level.js**
- FUN_0004ec28/4ecd6: level file names.
- FUN_0004e93b chain:
  - 1144a: level directory
  - 4e8f2: CPUPLRnn.DAT
  - 56622: ROBOTS.DAT
  - 7257c: map, version 0xF7 only, including 726a6/7262f/72651/72696, 4e791 and the radar builder 5b809 via [0xf430c]
  - 4ebe1/4eb7c/4eb9a/4ebc0: the other level files
  - 4903f: the network checksums 0x1c4bf2.., 46a3d
  - 4ea62: shadow tables
- 56423: roster
- 4e104: fort positions
- 56518/565c3/56560/56588: roster classes

**files.js**
- 11cb3 and its cases (113e0, 114d0, 1144a, 1150a, 115a0, 115ef, 11660): directory selection
- 118d7/119bc/11aae: open
- 43bea: generic loader
- 6ce4d/6ce0c: JMP2/LZSS reader with the persistent ring at 0x1ef180 and the read buffer at 0x1f0180
- 6e70b/11c0f/6e77c: loose files
- 6dce8/6dd62: temporary DPMI buffer
- 43a4b/6e746: sprite file

**dos.js, crt.js**
- DOS/DPMI answers (environment)
- Watcom strcpy (9e30e), strncat (9e32d), sprintf (9dece), toupper (9e3ae)

**territory.js**
- 9bd3a CPU players and territories, with its whole executed subtree: 96824, 9be03, 9bc5c, 9bee1, 9becb, 9bf23, 99bd5, 9bdc2, 96c38, 96d00, 9c1c5, 9c206, 9a681, 9b988, 96867, …
- 2b533, 18e85, 2b263, 44752, 44d22

**levelstate.js (+ levelstate-tables.js from tools/gen_levelstate_tables.py)**
- 560fd, 49188, 2a30e, 56319, 49163, 5634a, 56293, 699b8, 4e7a4
- 4e4ac (game-state reset) with its 30 callees
- the tail functions 11f1b, 2b228, 18d40, 4ed01, 69ab7, 76514, 4e34f, 12d6a, 12d99, 4e7f7, 85548, 9c10d, 854a6, 43e70, 85ad4, 2c094, 2a3fc, 4259d, 13552, 1aecf, 47aef, 1c454, 49178, 49358

**sprites.js**
- 69ee0, 69f8c, 6a2f3, 6a0b6, 6a118, 438ed, 43b46
- 81b25 + 3c5e1: planar conversion of every loaded sprite. It is installed by 1abf0; during loading, [0xf4370] = 69ae2 (RET).

**sound.js, stdio.js**
- 457cf, 4587a, 4589b, 457ab, 454a2, 2329b, 2340e, 229b5, 231a8
- the C sound module 21c00..23ba5: allocator 21d6d/21f13 over the region [0x11de68] (live 0x5bff00, 0x161800 bytes), tables 0x1e0fbc/0x1e101c/0x1e3efc, XMI and samples
- Watcom stdio over dos.js

**screen.js, screen-hud.js, screen-panel.js, screen-vesa.js**
- 88eb2: loading screen, including the IFF reader 7f630, the fade engine 9ca0c..9cdf7, gamma 24921, 81c84 (VGA HUD rebuild), and the loading-image counter 0x140059
- level_start presentation: 3b2bc, 2d70e, 368b8, 356a1, 3581c, 35678, 3f612 (which also writes building records and map plane 1, and draws `randAlt`), 814bc, 458e3, 821f4, 825e4, 8259c, 82682, 1a33d, 2c4d0, 5f74e, 85a18, 1abf0 (SVGA library state), 93df3, 12441, 6ec4c, 6f339, 12357, 485ad, and the calls through [0xf433c]/[0xf4334]/[0xf4348]/[0xf42ec]

**Code-object writes mirrored**
- 0x6719f (0x13e02)
- 0x67156 (6ec4c)
- the 0x67193 debug marker (units.js)

**Not translated: hardware only, no memory effect**
- port I/O
- video memory 0xa0000..
- retrace waits (82445, 82476)
- mouse driver calls (INT 33h: registers only)

## Exclusions (tests/unit/level-exclusions.js)

| class | ranges (static) | bytes hidden (load / start / chain) | reason |
|---|---|---|---|
| 70 Hz timer ISR | 0xd6a5c, 0xf3f13, 0xfe96a, 0xfe96d, 0xfe96f+7, 0xff344+2, 0x10cbfa, 0x10cc4f, 0x10d4c6, 0x115667, 0x129db3, 0x129df4, 0x13a5e2, 0x1d59eb, 0x1d59f0, 0x1d5a2c, 0x1d5b03+2, 0x1f242c+8, 0x129dac+2 (copy of 0xf3f13) | 30 / 27 / 33 | how many ticks fall into the load, and where, is real-time behaviour of the DOSBox run. The port runs synchronously |
| Miles AIL driver state | 0x143cba..0x143cd4, 0x144150+6, 0x144188+2, 0x144ba4..0x144c71, 0x1fe380..0x1fe3e8 | 45 / 94 / 94 | audio driver internals. No game-code references (xref) |
| Watcom C heap | live 0x402000..0x40a000 | 4894 / 7042 / 7918 | stdio FILE buffers and AIL allocations |
| chain only | 0xf4000+2, 0x1d59ea, 0x1e0f68..0x1e0fba, 0x1fe14c+2 | — / — / 24 | differ between the two DOSBox runs the captures come from |
| stack | below the entry ESP (stackExclusion) | | stack frames of the original |

## Unsupported paths (g.unsupported; none is reached in the two captures)

Main groups:
- multiplayer: 5638f, 4e268, 13e26, 560fd, 49188, 47aef, 48fbc, 49178, 46ab1, 2db1a, 88fa3
- [0x13898e] ≠ 0 (briefing/replay path): 143ab, 88ee1
- saved-game start ([0x10cdda]): 1446f
- map versions other than 0xF7: 725b4
- languages 2..5: text patches 94151; the wardata EAX quirk 43ca3
- the patch directory with mkdir: 11639
- fatal-error exits: 43c57, 43d2b, 6e722, 93e0a, 123b0, …
- sprite heap purge: 6a248, 439b8
- converters other than 69ae2/3c5e1
- AIL MDI driver type 0, which would need MDI.INI (SyncFS skips .INI): 23a27
- mouse driver reset/install: 6ec5c, 6ed5a
- several branches level 1 does not reach. The module headers list them.

**Unreached but translated branches:**
- The levelstate module was also checked against oracle runs of levels 3, 5 and 17, and a run with [0xff36d] = 3. That found and fixed one bug (the bridge/zone record swap at 0x2b152).
- Other unreached branches are translated from the listing only. They are not covered by a comparison.

## Open questions

- The meaning of 0xf4000, 0x1fe14c and 0x1d59ea, which differ between runs.
- 87d60 (only with [0xff36d] = 3) reads linear addresses 0..5, the real-mode interrupt
  vector table. The bytes DOSBox has there would be a further environment input.
- Ticks during the load are not modelled. A per-pass simulation that needs exact ISR
  counters after level start has to take them from the environment.
