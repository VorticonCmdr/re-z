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

**Result: 0 differing pictures or DAC bytes at any pass of any level in either mode** over the compared ranges (all 20 levels, five planets):
SVGA to 1: 5416, 2: 4770, 3: 6287, 4: 5690, 5: 4140, 6: 5837, 7: 5300, 8: 4229, 9: 4341, 10: 6068, 11: 3415, 12: 5000, 13: 4606, 14: 5091, 15: 3599, 16: 5239, 17: 3923, 18: 4684, 19: 5158, 20: 3376; VGA to 1: 5730, 2: 5600, 3: 6319, 4: 2434, 5: 4700, 6: 5940, 7: 4830, 8: 5220, 9: 5700, 10: 6950, 11: 5573, 12: 5061, 13: 3434, 14: 5093, 15: 3599, 16: 4341, 17: 3773, 18: 4854, 19: 3856, 20: 3346. Exceptions kept out of the ranges (all closed since, see "Late parts" below): SVGA level 18 from pass 4694 (an effect of 8..23 pixels near (225,130), shaded dot colours 244 / 217 / 47 / 85; the memory at the stop differs in 16 particle-record bytes from 0x1eb0e8 [oracle]: a simulation difference), VGA level 20 from pass 3358 (a ~30 pixel effect around (117,22) for seven passes, colours
244 / 47 / 91 / 217 / 85: open), SVGA level 6 from pass 5871 (a row of text-like marks at y 11 differs: the speech / mood path near the 0x45c97 gate:
open). Found and fixed by these runs: the VGA remap table staleness (Draw.colour; two pixels of the "hardware manufactured" bar in many levels).
The start state of each oracle run is the port's own (SVGA: the level after its set-up, both pages empty as the oracle starts; VGA: the first loop
head after SVGA Off, Scenes Off and New Game / Replay Level), tied to the fixtures by its sha256 (`start` in meta.json; the tests assert it). The
oracle runs without the Miles answers of the port unless `AIL=1` (tools/dev/oracle_frames_long.sh: tools/dev/ail_script.mjs, emu_m2.py
--ail-returns; used for SVGA levels 6 and 18); pictures and DAC do not depend on them in the other levels.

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
| 1 | 5416 | 106 | yes | 4cfb213adf0a8c6c.. | da0691882a956f2f.. |
| 2 | 4770 | 93 | yes | 0b49eea3f998df31.. | 061d5ca7a64be005.. |
| 3 | 6287 | 121 | yes | 61d94feda031bf07.. | f1795a6828c9d6a9.. |
| 4 | 5690 | 111 | yes | 26996749aea87eaf.. | feb51bdc8c35ea13.. |
| 5 | 4140 | 80 | yes | 64bd5335a5f5d945.. | d348cb0c6ab494d7.. |
| 6 | 5837 | 113 | no | 91a125d891e1b927.. | d498158c580d0e18.. |
| 7 | 5300 | 103 | yes | 6b7e803bee13bbbe.. | 5ea920c9b89e7457.. |
| 8 | 4229 | 83 | yes | 4e7fdb8509270243.. | ced3139a5c3d6d2d.. |
| 9 | 4341 | 84 | yes | becbf45aaefa5a9f.. | dd0aec19447a420a.. |
| 10 | 6068 | 118 | yes | c4c10f84fb0dd734.. | 85a9e0a2250257b2.. |
| 11 | 3415 | 67 | yes | cdf69e70ac7fc777.. | d6b05782252f47e8.. |
| 12 | 5000 | 97 | yes | c3cfa63b3565d618.. | 2470504b906cbe7e.. |
| 13 | 4606 | 89 | yes | 2bae6ac58da70971.. | f20ba08e537e6061.. |
| 14 | 5091 | 99 | yes | a938bba197d91d37.. | aceae50f43bbec97.. |
| 15 | 3599 | 71 | yes | f868c3144f01eb11.. | b3de3fa21bc25d1e.. |
| 16 | 5239 | 102 | no | 972d0d91a91b6bce.. | 8c68e2b3603c41a8.. |
| 17 | 3923 | 76 | yes | dc071dc78fe7f3f2.. | 7b807a2a92f2b6c2.. |
| 18 | 4684 | 91 | no | b876089760b458bf.. | fb58c2d02c66261a.. |
| 19 | 5158 | 100 | yes | 476240e9fcef2600.. | 082ea9fc24c2ea4c.. |
| 20 | 3376 | 66 | yes | e55527d324b7fd24.. | 69752809191d1f67.. |

### VGA (SVGA Off, 320x200): local/captures/oracle/vga_long

| level | passes | sampled heads | memory at the stop | start state sha256 | per-pass hash list sha256 |
|---|---|---|---|---|---|
| 1 | 5730 | 111 | yes | 229efca880a1b770.. | 54f4a9e08eac61ce.. |
| 2 | 5600 | 109 | yes | ff4663046357f9af.. | 0a75ac556ff9c7a4.. |
| 3 | 6319 | 122 | yes | 79e539477dfbbd5e.. | 0a2d70c217cd3717.. |
| 4 | 2434 | 47 | yes | 1f3725c6e6ff8acf.. | b36927a47757a588.. |
| 5 | 4700 | 91 | yes | 5302aeb5c81630c8.. | dc810df3dd33a771.. |
| 6 | 5940 | 115 | yes | 3f1339a1392a4f67.. | 09e3c2bc8e04b943.. |
| 7 | 4830 | 94 | yes | dcd2239b0721f501.. | e3be10ef9a8e9ca8.. |
| 8 | 5220 | 102 | no | 7f7b9718ee0ba039.. | 48832d44011e8011.. |
| 9 | 5700 | 111 | yes | dcd9f764ff28b0d6.. | a96422c7a0e994c0.. |
| 10 | 6950 | 133 | yes | 67015a6d55f9f307.. | 5c146cae519d17c1.. |
| 11 | 5573 | 108 | yes | 570c61a0f9614d50.. | dc9509acba01ac86.. |
| 12 | 5061 | 98 | yes | b505f92c6812a5ab.. | 0881af3b4f1a8963.. |
| 13 | 3434 | 67 | yes | df231905cd28f825.. | 77d932ea4e400366.. |
| 14 | 5093 | 99 | yes | 4b6e4247dd4e31c5.. | 8caf486f4c78787c.. |
| 15 | 3599 | 71 | yes | f4ae5aacfadb9179.. | 99715413a2567d2c.. |
| 16 | 4341 | 84 | yes | f25cbf2329389c2a.. | aa701338ac8cd6c7.. |
| 17 | 3773 | 74 | yes | 3ffe07f5c23c189a.. | c05386e59c2f43e9.. |
| 18 | 4854 | 95 | no | 9ea818721551d445.. | a2262ad774e8cbba.. |
| 19 | 3856 | 75 | yes | 8202e8c158b8b12f.. | 4d7d175b426b7c78.. |
| 20 | 3346 | 66 | no | 6ea713fd1be5e862.. | b7d399827cf40862.. |

extras: showres (level 1, 3 pictures), radar (level 1, 10 pictures)

dialogs: menu (level 1, 31 pictures), pause (level 1, 13 pictures), quit (level 1, 10 pictures)

switches: svga_to_vga (level 1, 13 pictures), vga_to_svga (level 1, 13 pictures), vga_menu_cancel (level 1, 9 pictures)

scenarios: svga_l2 (level 2), vga_l2 (level 2), vga_l5 (level 5), svga_l2_fort (level 2)


## Late parts after the divergences were closed (tests/unit/lateframes.test.js)

Per-pass picture + DAC hashes equal the oracle's for SVGA level 6 to 6116 (was 5837), SVGA level 18 to 5400 (was 4684), VGA level 20 to 5209 (was 3346): the effects were the missile trail angle (EBP + 0x18 = 0x18134c, docs/re/NOTES.md "Late-level divergences"); the level 6 mark row follows the same fix. Oracle runs: emu_m2.py --framehash from the port's start states (SVGA 6 and 18 with --ail-returns), fixtures local/captures/oracle/frames_late (tools/dev/mklate.py). The SVGA level 5 input scenario (svga_l5) equals the oracle at all 140 heads.


## Display gates (tests/unit/displaygates.test.js; fixtures local/captures/oracle/display_gates)

Scenarios of the same kind as "Scenario repro" above, in their own fixture directory (the shared vga_long fixtures stay untouched): `meta.json` holds `scenarios` (video scenarios: kind, level, passes, until, script, optional `poke` = a function of
tests/unit/displaypokes.js applied to the port's state after the passes), `crashes` (an oracle `--exc` run: the fatal error screen, registers, memory at the fault) and `ingame` (a run capture dump with the oracle's memory at the end).
Scenarios: radar_{svga,vga}_{l2,l5} (the four radar renderers by button clicks), rdrag_* (right-button drag scrolling, clamp), factory_destroyed_svga_l2, sprite_list_full_svga_l2 and the crash sprite_list_full_vga (VGA: fatal error 0x15),
building_damaged_{vga,shifted_vga,svga}_l2, object_names_special_{svga,vga}_l2 (the 43 special characters), middle_{select,deselect}_*, ingame_space_held.
Recipe for one scenario (all paths under a scratch directory OUT):
```
POKE=NAME node tools/dev/scenario_start.mjs svga|vga LEVEL PASSES OUT/x          # OUT/x.mem + .vram (svga) | .vga (vga); the sha256 of the .mem is the scenario's start
emu_m2.py --image IMAGE --svga --vram OUT/x.vram | --vga --vgaswap --vgainit OUT/x.vga --start-mem OUT/x.mem --lo 21f000 --entry 14741 --ingame --swapticks 4 --tickins 2000000 \
  --framehash --script 'SCRIPT' --stop 14741#N --out OUT/x_o                       # (--exc for a crash: OUT/x_o.emu.json + .fault.bin)
POKE=NAME node tools/dev/scenario_cmp.mjs svga|vga LEVEL PASSES 'SCRIPT' N OUT/x_o  # every loop head's hash and the memory outside the classes; expect 0 differ, unclassified 0
ln -s x.mem OUT/x_o.start.mem
FIXTURE_DIR=local/captures/oracle/display_gates POKE=NAME node tools/dev/mkscenario_fixtures.mjs SCENARIO svga|vga LEVEL PASSES N 'SCRIPT' OUT/x_o
```
Crash: `tools/dev/mk_display_crash.mjs`; in-game run from a dump: `tools/dev/mk_display_ingame.mjs`. Script events: `L<k>:mouse:AX,BX,CX,DX` (AX = event mask: 1 move, 2 / 4 left press / release, 8 / 0x10 right, 0x20 / 0x40 middle; BX = the
buttons held; CX / DX the driver position: pixel * 4 in SVGA, * 8 in VGA), `L<k>:make:SCAN` / `brk`. Tools for finding a divergence: `emu_m2.py --headsnaps N,..` (loop-head memory), `--watch ADDR`, `--blocks`; the random-input fuzz tools/dev/fuzz_video.mjs.
