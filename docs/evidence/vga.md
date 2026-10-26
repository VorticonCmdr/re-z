# The game in VGA mode (SVGA Off)

Test: `tests/unit/vga.test.js` (route helper `tests/unit/vgaroute.js`). Oracle: `tools/oracle/emu_m2.py
--vga --vgaswap --vgainit` (the VGA model of the oracle, planes / latches / map mask / write modes 0 and 1,
plus the in-game swap wait with ticks). Port: the VGA model `src/game/vga.js` (front end) now also holds the
level.

## What is translated (all [static], pixels [oracle])

| area | original | port |
|---|---|---|
| tile cache | FUN_00080ba9 / FUN_00080b61: the two tileset pictures into the draw page, then their 240 tiles each (16 x 16, 64 bytes, 4 bytes per tile row) by latch copies (write mode 1, MOVSB) to video memory from 0xa81f0 | `src/game/screen.js` fn80ba9 (the copy was missing: the planes at the first loop head differed in 30k bytes per plane, now 0) |
| terrain | FUN_0007e544 ([0xf4314] = do_scr in VGA): tiles by latch copies to the draw page, bit 3 of the scroll x = half tiles at both ends, a partial band on top and one or two at the bottom (FUN_0007e604, 0x7e76c, 0x7e8e8, 0x7e82b, 0x7e6bc, 0x7f54c, 0x7f58d, 0x7f5dc); the runs of identical tiles (0x7eb63..0x7f145) draw the same pixels as single tiles; the loop counters [0xfe917] / [0xfe918] end at 0xff | `src/game/subsys/scrvga.js` |
| sprites | [0xf42ec] FUN_0005a9cd (ported for the front end), [0xf42f0] 0x5ace1, [0xf42f4] 0x5ae38 (32 pixels wide, the original never writes the eighth byte of a plane row), [0xf42f8] 0x5afbb, [0xf42fc] 0x5b1b6 (8 wide, one byte per row), [0xf4300] 0x5b0b8, the silhouette 0x5b2a6; fallbacks to [0xf42ec] with the stored position (0x5ae25) | `src/game/subsys/vgadraw.js`; the sim's `Draw` and `Playfield.blit` call the driver table in VGA mode |
| rotated sprites | FUN_0003e3dc (466a8 in VGA): the planar sprite to the scratch buffer (FUN_0003d94b, which patches its own code with the plane strides: 0x3d9e8.. 0x3da30), spans per column (0x3e311), column sampler 0x3da70; sprites of 64+ pixels or narrower than tall draw nothing | `vgadraw.js` `vgaRotozoom` |
| lines and dots | 0x80245 (a line that starts on plane 3 is one pixel longer: 0x802e0 skips the LOOP), 0x802fd, 0x80009, 0x8004b (shaded 2x2), 0x800c2 (bullets), 0x8011a (shaded by the tileset table), 0x7f9c4 (clipped), the ring circle 0x8039e with the radar pixel 0x5f783 | `vgadraw.js`, `control.js`, `weapons.js`, `particles.js`, `polyline.js`, `panel.js` |
| panels | FUN_0002dc69: the main panel (48 pixels x 200 rows, destination column 0x44) and the lower panel (272 x 16 from row 184, flag 0x12e9e6) as planar copies | `src/game/subsys/panel.js` copyPanelLow |
| swap_wait | FUN_00081712 with the tick wait of the level (4 ticks per pass) | `src/game/subsys/frame.js` swapWaitVga, `screen.js` vgaPresent |
| stubs | restore_barbit 0x81450, 0x8140b, 0x5b986, 0x5b987 (bare RETs), [0xf436c] = 0x81513 as a main-loop step | `vgadraw.js` |

## Results [oracle]

The oracle runs from the port's own start state of each level (the first loop head after SVGA Off, Scenes
Off and New Game, `[0x10cdd5]` = the level for the others; 4 ticks per pass; the start state is tied to the
oracle files by its sha256 in the fixtures). At the fixture passes, **0** differing pixels of the 320x200
picture and 0 DAC bytes, and the memory after the last pass equals the oracle outside the classified
bytes (counts asserted), for all 20 levels (all five planets) up to each level's strict stop: 1 (400
passes), 2 (600), 3 (216), 4, 5 (944), 6, 7 (320), 8 (1024), 9, 10 (291), 11 (196), 12 (1079), 13 (403),
14 (539), 15 (244), 16 (453), 17 (1057), 18 (174), 19 (147), 20. Level 1's VGA planes at the first loop head
equal the oracle's run from main (the tile cache and both pages).
Scenario (level 1, 200 passes): a squad is selected by a click, a move is ordered, a drag box is opened
and dragged (the dotted polyline, FUN_000804c2 in VGA), all frames and the memory equal the oracle.

(These are the short runs of the first translation; the whole strict runs are in the next section.) Found by the comparisons: the missing tile copy (fn80ba9); `FUN_0003d94b`'s self-modified code
(24 bytes of the code object differed); the oracle's loop-head events (`L<k>:mouse`, the first loop head is
1) versus `@14741#k` (the stop re-runs the snapshot hook: off by one).

## Long runs, dialogs, mode switch, debug text [oracle]

- Whole strict runs: the picture and DAC equal the oracle's at **every pass** of all 20 levels (docs/evidence/video-long.md,
  tests/unit/vgalong1..5.test.js; VGA runs to 1: 5730, 2: 5600, 3: 6319, 4: 2434, 5: 4700, 6: 5940, 7: 4830, 8: 5220, 9: 5700, 10: 6950, 11: 5573, 12: 5061, 13: 3434, 14: 5093, 15: 3599, 16: 4341, 17: 3773, 18: 4854, 19: 3856, 20: 3346;
  level 20's compared range stops at 3346 (an effect around (117,22) differs for seven passes from 3358: open), plus the memory at the stop outside the
  environment classes where it classifies.
- The in-game dialogs work in VGA (they were gated at the planar pointer save-under 0x81056 and the swap 0x81712): the in-game menu with its
  fade-in and the Cancel button pressed, the pause sign (both animation frames) and the quit box, every dialog frame equal to the oracle
  (tests/unit/vgadialogs.test.js).
- Game Control's SVGA Off / SVGA On inside a level (FUN_00081c84 / FUN_00081dbe from the Ok path 0x8cc02, FUN_0008cdbf after): both directions
  against the dual-model oracle, pictures and DAC of every loop head after the switch and the memory (tests/unit/modeswitch.test.js).
- Radar: a click, drag and release on the radar in VGA scroll the view, frames and memory equal (tests/unit/vgaextra.test.js).
  [0xf430c] = FUN_0005b809 (the radar image builder, translated: level.js radarImage) runs at every level start. [0xf4310] = FUN_0005b8eb (the VGA
  radar blit) is called only from 0x5ed99 inside the code run 0x5ed4e..0x5eef9, which nothing reaches [static: no E8 / E9 / 0F 8x / 7x / EB
  from outside, no dword with an entry address, tools/xref.py]: dead code.
- show_resource (0x1b212, VGA, debug byte [0x11d636], which no code sets) and its text call FUN_00044211 (the character loop has no drawing;
  the VGA call [0xf436c] = FUN_00081513 sets the graphics controller) are translated and equal an oracle run with the byte poked.

## Not translated (gated, each at its address)

Nothing the picture needs in VGA and in the mode switch is left untranslated except the damaged building's bar in the building panel (0x7fb23, planar box fill) and loading a game saved in the
other video mode (0x8a7e1): docs/STATUS.md "Remaining gaps". (Earlier versions of this file listed right-button drag scrolling, the pointers of selected units of other classes (0x19579, 0x1977b,
0x19659), the vehicle squad spread (0x6d3bb) and the unit / object debug displays: the first three are translated and oracle-equal (input scenario rdrag, "Player input gates closed"); the debug displays
are behind flags 0x11d638 / 0xff376 that only unreachable key-handler blocks write [static].)

## Fixtures

Long runs: docs/evidence/video-long.md (`local/captures/oracle/vga_long`). The short runs: `local/captures/oracle/vga` (meta.json): tools/dev/mkvga_fixtures.mjs from the oracle files. Recreate one
level: `LEVEL=L DUMP=OUT/startL node tools/dev/vga_run.mjs 0` (writes OUT/startL.mem / .vga), then
`emu_m2.py --vga --vgaswap --vgainit OUT/startL.vga --start-mem OUT/startL.mem --lo 21f000 --entry 14741
--ingame --swapticks 4 --tickins 2000000 --vgasnap 14741#2,... --stop 14741#N --out OUT/o_startL`.
Dev tools: tools/dev/vga_level.mjs (VGA state at the first loop head), vga_run.mjs (frames and memory against
an oracle run), vga_scn.mjs (mouse events).
