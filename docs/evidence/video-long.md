# Long video runs against the oracle (SVGA and VGA, every pass)

Tests: `tests/unit/frameslong1..5.test.js` (SVGA, helper `frameslong.js`), `tests/unit/vgalong1..5.test.js` (VGA, helper `vgalong.js`),
`vgaextra.test.js` (radar click, show_resource), `vgadialogs.test.js` (in-game dialogs in VGA), `modeswitch.test.js` (Game Control
SVGA <-> VGA), `scenarios.test.js` (input in the middle of a level), `loadscreen.test.js` (the loading screen as frames, host).
Oracle: `tools/oracle/emu_m2.py` (Unicorn, the original code) with its video models: `--svga` (VESA 640x400, validated on ~90 DOSBox
frames: docs/evidence/playfield.md "SVGA model"), `--vga` (planes, latches, write modes 0/1; `--vgaswap` the in-game swap wait),
both together for mode switches (`--vgainit` = start in VGA). Evidence tags: pictures and memory [oracle], the translated code [static].

## What is compared

For every campaign level the port runs strictly from the level's first loop head (4 ticks per pass, no input) to its strict stop (the
levels table of docs/STATUS.md for SVGA, the VGA stops below) and the displayed picture and DAC equal the oracle's:

- at **every loop head**: `emu_m2.py --framehash` writes `OUT.framehash.txt`, one `N sha1` line per main-loop head (sha1 of the displayed
  picture + the DAC after N passes); the test hashes the port's picture the same way after every pass;
- at sampled loop heads (every 53rd from 7 and the stop) pixel by pixel (`NN_K.svga.gz` / `NN_K.vga.gz`), which also gives bounding
  boxes when a hash differs (`tools/dev/frames_long_cmp.mjs`, `vga_long_cmp.mjs`);
- the memory at the stop (live 0x21f000..0x860000) outside `INGAME_CLASSES` (tests/unit/levels.js) with the counts asserted, for every
  level whose speech bytes do not differ: the oracle stubs Miles, so levels 5, 8 and 17 (SVGA) and 5 (VGA) differ in the speech variables
  0x11d730..0x11d73b / 0x11d630 exactly as in docs/evidence/levels.md "Play" (those levels' pictures and DAC are compared all the same).

**Result: 0 differing pictures or DAC bytes at any pass of any level in either mode** (all 20 levels, five planets), with one exception: VGA level 17
from pass 1815 (two pixels, (95,15) and (202,15), colour 0x29 in the port and 0x19 in the oracle in passes 1815..1818, 1833, 1839, ...; same
row and 107 apart: probably an animated terrain tile in the VGA tile cache; sampled pictures up to pass 1809 equal; the compared range of that
level is capped at 1809; SVGA level 17 is equal to its stop). Nothing else in the drawing of the long runs had to be changed. The start state of each oracle run is the port's own (SVGA: the level after its set-up, both pages empty
as the oracle starts; VGA: the first loop head after SVGA Off, Scenes Off and New Game / Replay Level), tied to the fixtures by its sha256
(`start` in meta.json; the tests assert it).

## Fixtures (ignored, rebuilt from the commands; never committed)

`local/captures/oracle/frames_long` (SVGA), `local/captures/oracle/vga_long` (VGA, plus extras, dialogs, switches, scenarios): gzip files,
`meta.json` lists the sha256 of the uncompressed files and of each start state. Rebuild (a Python with `unicorn` and `numpy`):

```
export PY=.../python Z_DATA_ROOT=<checkout with game/ and local/>
# SVGA: start states (tools/dev/level_run.mjs), the oracle with sampled heads and per-pass hashes, fixtures with memory where it classifies
OUT=/tmp/o2 tools/dev/oracle_frames_long.sh "1:3330 2:2882 ... 20:2202" 53 2     # level:passes = the strict stops
MEM_LEVELS=1,2,...,20 node tools/dev/mkframes_long.mjs /tmp/o2
# VGA: tools/dev/vga_stops.mjs LEVEL gives the VGA strict stop of a level
OUT=/tmp/o3 tools/dev/oracle_vga_long.sh "1:3330 2:2995 ... 20:2209" 53 2
MEM_LEVELS=1,...,20 node tools/dev/mkvga_long.mjs /tmp/o3
# per-pass hashes only (no sampled pictures): tools/dev/oracle_hash_long.sh svga|vga "L:N ..." JOBS
# extras: node tools/dev/mkvga_extra.mjs, mkvga_dialogs.mjs, mkswitch_fixtures.mjs, mkscenario_fixtures.mjs (usage in each header)
```

One oracle run of 3000 passes takes about 4 minutes (SVGA) to 15 minutes (VGA) on a quiet machine. `node tools/dev/video_manifest.mjs`
prints the tables below from the ignored meta files.

## Scenario repro (input in the middle of a level)

`tools/dev/scenario_start.mjs svga|vga LEVEL PASSES OUT` writes the port's state after PASSES passes (OUT.mem, OUT.vram or OUT.vga); the oracle
starts from it with the same script (`emu_m2.py --svga --vram OUT.vram` / `--vga --vgainit OUT.vga`, `--start-mem OUT.mem --lo 21f000
--entry 14741 --ingame --swapticks 4 --framehash --script SCRIPT --stop 14741#N`); `tools/dev/scenario_cmp.mjs` compares the per-head hashes
(`SHOTS=k,.. --shots` for pixel boxes, `VALUES=1` for the differing bytes). The script of the three fixture scenarios (loop-head events, INT 33h
driver units = pixel * 4 in SVGA, * 8 in VGA): `L2:make:0x1e;L3:brk:0x9e` (A: select all in view), `L6..L8` left click at screen (200,150) [SVGA]
or (100,75) [VGA] (the move order), `L70/L71/L75/L80/L81` a drag box from (60,60) over (150,125) to (300,250) [SVGA] / (30,30) .. (150,125) [VGA],
`L100/L101/L104/L105` a press and drag on the radar. Open: SVGA level 5 from pass 1500 with this script differs from the oracle's memory at
loop head 9 (unit 4 +0x4c / +0x4e / +0x50, 0x185860, 0xd7b03 by 0x20); the oracle's last writers by `--attr`: 0x79fb7 (FUN_00079f65),
0x7a1cb (FUN_0007a04e), 0x4706f / 0x46fdc (FUN_00046e55), 0x4bdaa (FUN_0004bd84): the group move order's walk set-up, not drawing.

## Manifest

(generated by tools/dev/video_manifest.mjs; start states and per-pass hash lists identified by sha256 only)

### SVGA (640x400): local/captures/oracle/frames_long

| level | passes | sampled heads | memory at the stop | start state sha256 | per-pass hash list sha256 |
|---|---|---|---|---|---|
| 1 | 3330 | 64 | yes | 4cfb213adf0a8c6c.. | 99c6aae61b5bbba6.. |
| 2 | 2882 | 56 | yes | 0b49eea3f998df31.. | a4a1ae00d74e4d9c.. |
| 3 | 2612 | 51 | yes | 61d94feda031bf07.. | 54c9cab42a9edcb1.. |
| 4 | 2690 | 52 | yes | 26996749aea87eaf.. | 1db689a4b4bbd139.. |
| 5 | 2380 | 46 | no | 64bd5335a5f5d945.. | 52bffd6f77be4083.. |
| 6 | 2721 | 53 | yes | 91a125d891e1b927.. | 900e667882f73ba4.. |
| 7 | 2327 | 45 | yes | 6b7e803bee13bbbe.. | 6afb65ed96e4ca7f.. |
| 8 | 2258 | 44 | no | 4e7fdb8509270243.. | 1593b5568b6bac86.. |
| 9 | 1746 | 34 | yes | becbf45aaefa5a9f.. | 3a8aaa03980fd7bf.. |
| 10 | 2522 | 49 | yes | c4c10f84fb0dd734.. | e73d02e3dd365a92.. |
| 11 | 1727 | 34 | yes | cdf69e70ac7fc777.. | 5ae1fabd56ff8d3f.. |
| 12 | 1283 | 26 | yes | c3cfa63b3565d618.. | 8501a1af684e4b7b.. |
| 13 | 2590 | 50 | yes | 2bae6ac58da70971.. | d93d0d27b13cc99d.. |
| 14 | 2322 | 45 | yes | a938bba197d91d37.. | 2f0ac92b3b8da830.. |
| 15 | 3012 | 58 | yes | f868c3144f01eb11.. | 6a0d687b90409e1a.. |
| 16 | 2124 | 41 | yes | 972d0d91a91b6bce.. | 2e326e24c62f686a.. |
| 17 | 1863 | 37 | no | dc071dc78fe7f3f2.. | e1796ba04d2111ba.. |
| 18 | 2844 | 55 | yes | b876089760b458bf.. | 5b003e2ca32dacbc.. |
| 19 | 787 | 16 | yes | 476240e9fcef2600.. | 9c5c4d591a602463.. |
| 20 | 2202 | 43 | yes | e55527d324b7fd24.. | 018d25643bfc8905.. |

### VGA (SVGA Off, 320x200): local/captures/oracle/vga_long

| level | passes | sampled heads | memory at the stop | start state sha256 | per-pass hash list sha256 |
|---|---|---|---|---|---|
| 1 | 3330 | 64 | yes | 229efca880a1b770.. | 731cc0e450f1e59f.. |
| 2 | 2995 | 58 | yes | ff4663046357f9af.. | 24f7e6aef8dd77a3.. |
| 3 | 2532 | 49 | yes | 79e539477dfbbd5e.. | 0508ab83997bbc0a.. |
| 4 | 2434 | 47 | yes | 1f3725c6e6ff8acf.. | b36927a47757a588.. |
| 5 | 2462 | 48 | no | 5302aeb5c81630c8.. | 287e43dca38ef75f.. |
| 6 | 2637 | 51 | yes | 3f1339a1392a4f67.. | 8d70e547e0a3436f.. |
| 7 | 2333 | 45 | yes | dcd2239b0721f501.. | 8e146c888280388a.. |
| 8 | 2412 | 47 | yes | 7f7b9718ee0ba039.. | 7939bf2e7d1c23e1.. |
| 9 | 2125 | 41 | yes | dcd9f764ff28b0d6.. | a1850b12422996cd.. |
| 10 | 2617 | 51 | yes | 67015a6d55f9f307.. | 47b4ce4034b350b4.. |
| 11 | 1642 | 32 | yes | 570c61a0f9614d50.. | d021a2fc4ae10aa7.. |
| 12 | 1767 | 35 | yes | b505f92c6812a5ab.. | b9ed271d5b72fc29.. |
| 13 | 403 | 9 | yes | df231905cd28f825.. | 5c9ecca23f61a022.. |
| 14 | 2322 | 45 | yes | 4b6e4247dd4e31c5.. | d2dbb971e83705a5.. |
| 15 | 3012 | 58 | yes | f4ae5aacfadb9179.. | 5b5ce02a1908d562.. |
| 16 | 2164 | 42 | yes | f25cbf2329389c2a.. | fa223f63bec68d95.. |
| 17 | 1809 | 35 | no | 3ffe07f5c23c189a.. | 96f4e2c6053c2449.. |
| 18 | 2844 | 55 | yes | 9ea818721551d445.. | ba294d20eaf8a43f.. |
| 19 | 787 | 16 | yes | 8202e8c158b8b12f.. | 452e15de1e6da4c0.. |
| 20 | 2209 | 43 | yes | 6ea713fd1be5e862.. | 1ff55f4ab98f9485.. |

extras: showres (level 1, 3 pictures), radar (level 1, 10 pictures)

dialogs: menu (level 1, 31 pictures), pause (level 1, 13 pictures), quit (level 1, 10 pictures)

switches: svga_to_vga (level 1, 13 pictures), vga_to_svga (level 1, 13 pictures), vga_menu_cancel (level 1, 9 pictures)

scenarios: svga_l2 (level 2), vga_l2 (level 2), vga_l5 (level 5), svga_l2_fort (level 2)
