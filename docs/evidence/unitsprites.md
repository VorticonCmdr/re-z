# Unit sprite-list producer and do_sprite_list state

`src/game/subsys/unitsprites.js`, test `tests/unit/unitsprites.test.js` (and the
do_sprite_list case in `tests/unit/segments.test.js`).

## appendUnitSprites(g, ebp): tail of FUN_0005f92f (JMP 0x0007b8cc)

Translated: 0x7b8cc..0x7bf85, 0x7c298 (wading depth), 0x7c30d (wading chain record),
0x7c700 (deep water splash) with FUN_00085c8b / FUN_000870c0 (effect slot), 0x7c74a,
0x7c77f (fort occlusion) with 0x28ffd, 0x28e6e / 0x28f3f (building occlusion), 0x625ce /
0x626ae (start drowning) with 0x622f9 / 0x62676, 0x6f2ec / 0x6f2f1 (random range), the
composite-unit path 0x7c8e0..0x7d56b (types default, 0x18, 0x19, 0x1e, 0x20, 0x22, 0x24)
with 0x7d253, 0x7d277 (+ table 0x13b9d8: 0x7d2d7 / 0x7d3b5), 0x7d425 / 0x7d42a (flag tests
without effect). Caller contract: FUN_0005f92f returns before the tail for units with +0x67 bit 6, so the
caller must skip them; the state-0x43 LOOP assumes ECX's high word is 0 (true under the
do_robots counter); 0x7b8cb is also CALLed by the building-panel preview 0x270e6.
Paths not exercised by any capture are [static] only. The wading path draws a random
number every pass for every wading unit (0x6f2ec) and deep water once more (0x7c706): an
error there would desynchronise the RNG of the whole simulation on levels with water.

Gated (`g.unsupported`): FUN_00060a52 (unit death in water on level set 3), unit type
0x26 on the composite path (the original returns without popping ECX), part-table
indices > 7, `LOOP` with ECX = 0, division faults of 0x6f2f1, sprite loads.

Original quirks kept: the state-0x43 wading path ORs the end flag into `[EDI-9]` (the
previous record); the chain/occlusion path tests `BL == 0x12` where BL is the low byte of
the screen y; `[0xf4154]` may be stale when tested for a building type 0; state 0x12
writes x/y of an entry without counting it.

### Verification (p200, idle level 1, pass 200)
The producer reads the unit state after the update, so it is checked independently of
the unit-update port: captured state after the do_robots segment, sprite list put back to
its state before do_robots, producer run for the 20 units do_robots runs it for (in
order), then all memory compared with the captured state after do_robots.
- **0 differing bytes** besides the segment exclusions and 5 bytes of the scratch words
  0xf3e93/0xf3e95/0xf3e97 (written also by later units' line-of-sight code 0x6ca60;
  the low byte of 0xf3e95 is checked). The count 5 is asserted.
- Exercised: 10 entries (states 1, 2, 7, vehicle state 0x33 with its offset table), one
  chain reference with one record clipped below a building (0x28e6e hit), the view test,
  the list-capacity test. Not exercised: wading/deep water/drowning, fort occlusion,
  composite units, states 0x12/0x43/0x44, vehicles with weapon frames.
- The producer's unit-field updates are fixed points of the captured state (all units
  have +0x93 = 0 and +0x62 bit 2 clear), i.e. this check does not see them.
- Negative controls: one unit skipped or produced twice is detected.

## doSpriteList: do_sprite_list 0x7c057 (registered main-loop subsystem)

Sorts the list in place (0x7bf86 / 0x7bfae translated move for move, temporary entry at
0xf3fc4) and reproduces the memory the drawing code writes, using the playfield renderer
with a memory-backed sprite source and `commitDrawState()`: remap table, 0xff324,
0xd052c, 0xf4130, 0x115661.., 0x13be26, rotozoom globals / scratch buffer / span table,
the SVGA bank (0x1e6652, and the VESA window 0x1e649c for chipset 0x1b), FUN_0003cf5a's
locals in the code object. Segment check at site 0x15d82: byte-exact (pass 200). Negative
controls: without the sort, or without the drawing state, the segment differs.

Checked against the l1s_runC loop-head dumps (full guest memory, passes 60/61/200/201/
400/401), after rendering the frame from the adapted loop-head state: FUN_0003cf5a's locals
(last draw = the pointer; the row loop leaves y/h at the start of its last bank-free row
group, table 0x131af1), the rotozoom globals 0x132470..0x132480, the scratch buffer and
the span table are equal. [obs, reg: tests/unit/unitsprites.test.js]
The VESA output struct 0x1e6490 (EAX = 0x014f after 4F05 in DOSBox) is not written here:
it already holds the post-call values from an earlier switch in the pass; a port of the
earlier drawers (do_scr) must model those BIOS outputs.

The bank model: the drawing code selects the bank of a sprite's first row and switches at
each 64 KB crossing; the last selection is the bank of the row after the last drawn row
((y+h)*640+x) for sprites, and of the row after the bottom span for the rotozoom. [static]
[reg: bank 6 -> 7 in p200]
