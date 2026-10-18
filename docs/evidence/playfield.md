# Playfield rendering (544×368 viewport)

`src/render/playfield.js` draws the viewport the way one pass of the main loop
(0x14741..0x17d93) draws it, reading the game state from the port's `Memory` (live
DOS/4GW layout). `src/render/loophead.js` turns a main-loop-head snapshot into the state
the draw routines saw (see "Loop-head adapter"). All addresses are static.

Test: `tests/unit/playfield.test.js`.

## Result

| capture | mismatching viewport pixels | exclusions | evidence |
|---|---|---|---|
| l1s_runC pass 60, 61, 200, 201, 400, 401 | **0** each | none (the mouse pointer is rendered) | full palette |
| l1s_runA pass 3, 4, 5 and l1s_runB pass 3, 4, 5 | 0 each | none | fade-in running: only part of the palette is distinguishable (41..122 colours in the frame) |
| all runs, pass 0..2 | not counted | | DAC all black: the frame is uniform black, no evidence |

Method: build memory from the user's ZED.EXE (`buildMemory`), copy the tick's live range
0x2ce000..0x480000, run `drawStateFromLoopHead`, render terrain + playfield + pointer,
map indices through the tick's DAC (`vga6ToRgba`) and compare with the displayed frame
over x < 544, y < 368. Each case also asserts no `g.unsupported` call, no ambiguity in the
adapter and no sprite missing from the captured cache. Level: **routine/segment
comparison** with captured inputs (the state comes from DOSBox, not from the port's own
simulation).

The sprite cache (pointer table 0x19cd68) lies above 0x480000 (up to 0x5a5558). The test
checks that every loaded entry (3502 at passes 60 and 400) is 4-aligned and byte-equal to
the SPRITES.RSC decode (`SpriteFile`, planar→linear like 0x3c5e1), so the renderer takes
the pixels from `SpriteFile`. [reg]

Negative controls (asserted):
- pass 61 without the adapter: 66 mismatches (building part +0x13);
- skipping the sprite list, forts, markers, objects, buildings or the pointer: >20 each;
- the soldiers' chain records drawn without the rotozoom: 530 at pass 400;
- one sprite list entry moved 1 px: >0;
- a remap that set_team_colours cannot have left: adapter reports it;
- one selected unit (`0xf3ce1` = 1): strict rendering stops at the first gated drawer.

Subsystems that contribute pixels to these captures (mismatches at pass 400 when skipped):
markers 1225, forts 25229, buildings 2223 (type 8 + fort clock), objects 384, sprite list
4215, pointer 88. Not exercised by any capture: building shadows (types 1/4 off screen),
tracks, bridges (level 1 has none), squashed robots, `print_conf_cursor`,
`print_made_guns_list`, the silhouette mode, the 0x4106f building handler.

Code check [obs]: the live obj1 in the captures (passes 60 and 400) differs from the
relocated ZED.EXE image in 443 bytes (203 runs, mostly 2-byte patches); inside the
translated routines only the sprite core's local variables 0x3cf46..0x3cf52 differ. The
listing is therefore the executing code for every translated routine, including the
ones no capture exercises, and for the row-mode jump tables.

## Translated routines

| routine | what | evidence |
|---|---|---|
| 0x3cf5a sprite core (+ row drawers 0x3c693, 0x3c771, 0x3c880, 0x3ca3b, 0x3cd3a, 0x3cddf, 0x3ceb3, 0x3cef8; thunks 0x3d415/0x3d41a/0x3d41f) | clip to 0xf40fc..0xf4108 (left clip sets x = 0, not xmin), row byte selects the span mode: 0 opaque, 2 colour 0 transparent, 4 remap (table 0xd0008) opaque, 6 remap with 0 transparent; other values unsupported. 0xff324 = 1: non-zero pixels drawn as 255, flag cleared | [reg] modes 2/4/6, top/left/right clip; silhouette [static] |
| 0xf44dc colour slots: 0x5f3c9/0x5f3e2/0x5f3fb/0x5f414, 0x5f42d (slots 4..7), 0x5f3b7 (slot 8) | remap[0x10..0x1f] = 0x10/0x20/0x30/0x40 + i and clear 0xff324; slots 4..7 set 0xff324 = 1 (silhouette); slot 8 base 0x50 | [reg] slots 0, 8; others [static] |
| do_scr 0x3c257 ([0xf4314]) | terrain from the live map (0xf6910, plane 1 bit 7) and the tile block at [0xf4188]; x offset (scroll & 0xc), linear map walk | [reg] (scroll 208,924 only) |
| draw_markers 0x2b472 / 0x2b4b9 | 0x1000 × 6 at 0xff70c; static 0x9d0+type, animated 0x9d5+type (+1 px while counter bit 3) | [reg] static; animated [static] (none visible) |
| draw_building_shad 0x3efca / 0x3f035 | types 1/4 → 0x609/0x608 at x+0x40 | [static] |
| do_tracks 0x7d876 | direct types (flags 0x80, 0x40, plain); puffs (y < 0) are list entries | [static] |
| draw_bridges 0x2a649 / 0x2a7b5 / 0x2a863 | built spans and construction sprites (8-bit segment counter) | [static] |
| draw_forts 0x12e2f, 0x12f4a, 0x12fb3/0x12fe5 | six sprites per fort, flag sprite | [reg] (2 forts) |
| draw_buildings 0x3f0a3 drawing part; handlers 0x40c02 (0x40fd2, 0x40d54, 0x40dd0, 0x40e28) and 0x413ca (0x127ce, 0x41c81, 0x42188, 0x421ae, 0x27083, 0x40bbf, text 0x5b988, 0x69cfe) | building sprites and parts; fort factory clock "M:SS" | [reg] |
| draw_squashed_robots 0x495ea | sprite [0x133084] (+1 mirrored) and 0x13d/0x13e (by the sign of the SCREEN x, original quirk) | [static] |
| draw_objects 0x49b5e / 0x49b93 | the ground sprite (type +0x16, +2 px for 0xb7c..0xb80) drawn directly; the object itself is a list entry | [reg] |
| do_sprite_list 0x7c057 incl. record chains 0x7c106 | stored order (see below), colour slot per entry, chain flags 1/2/4/8/0x10/0x20/0x40, clip window saved/restored | [reg] |
| rotozoom 0x466a8 / 0x466f1 → SVGA 0x3dd7c (0x3d78d, 0x3dcb1, 0x3d85a) | centre at +(w/8)<<2, angle [0xf4130] (0xff − [+9]), zoom 16 + [0xd052c]; fallback to 0x3cf5a for sprites ≥ 64 px or narrower than tall; scratch buffer 0x1e6898 and span table 0x1eaca8 kept as state | [reg] (angle 0xff, zoom 16) |
| print_conf_cursor 0x4d580 | sprite [0x13527c] at ([0x135274], [0x135278]) | [static] |
| print_made_guns_list 0x274a6 / 0x27603 / 0x275b7 | icons from (8,8) for the player's buildings with +0x4b ≠ 0xff | [static] |
| mouse pointer: swap_wait 0x816a4 → [0xf4360] 0x80f5c / 0x80dbb | drawn on the page that has just been flipped visible, so it is part of the displayed frame; position 0xf3cdb/0xf3cdd (+0xf3d5f/0xf3d61), colour slot 0xfe948&3, sprite from 0xf3db7, clip 640 × [0xf412c] | [reg] (no exclusion needed) |

### The sprite list at the loop head
The list (8-byte entries at 0xf4978..[0xf4010], chains of 16-byte records at
0xf55fa..[0xf401c]) is reset right after the loop head (0x14b5b), filled during the pass
and sorted in place by 0x7bf86 (an unstable quicksort on y) before do_sprite_list draws
it. At the next loop head it is therefore exactly the list that was drawn, in drawing
order; it is drawn in stored order (re-sorting could swap equal keys). Static analysis
(direct-call reachability over the listing) found no writer of the list reachable after
do_sprite_list in a normal pass except the building panel preview 0x270e6 (via
draw_building_box), which resets and reuses the list; the adapter flags that case
(`[0x11eab4]` ≠ 0). [static]

## Loop-head adapter (`src/render/loophead.js`)

The frame shown at loop head k was drawn during pass k−1, but some draw routines update
their own counters after drawing. The adapter undoes these on a copy where the code makes
the drawn value derivable, and lists everything else in `ambiguous` (asserted empty in
the test):

| update | inversion | not derivable (reported) |
|---|---|---|
| draw_markers 0x2b525: visible animated counter +1 (1..15) | post 2..15 → post−1 | post 1 (pre 15, or 16 never shown before) |
| do_tracks: life −1 after the draw when 0xfe91b = 0; tracks are created later in the pass with life 0x32 / 0x7c | life +1; tracks at their initial life are hidden (created after the draw) | 0xfe91b set: visible track at its initial life. Tracks freed during the last pass (x = 0xffff) cannot be recovered at all (structural limit) |
| 0x40c02 parts: +0x13 toggles, +0x12 advances (0xfe91b set), +0x11 := condition (only parts in view) | +0x13 ^= 1, +0x12 −1 (mod 12) | +0x11 ≠ its condition (the drawn value was stored a pass earlier) |
| 0x413ca: production counter −rate after the clock (0x41594); completion sets +0x34 = 0x44 | counter + rate when both candidates show the same time; tie-break with the drawn minutes/seconds kept in 0x13d78f/0x13d793 (last clock drawn); +0x34 = 0x44 → drawn "0:00" | ambiguous clock not resolved by the globals; completion with +7 reset |
| background_animation 0x1a96b runs after do_scr and writes map cells | entries in the scrolled row window whose counters show a write this pass (+4 = +7, +5 = 0, +0xc = 0) get the previous frame back (and the right/below neighbours) | cell not holding the frame just written; high byte with attribute bits. The single pass in which +0xc reaches 0 is not distinguishable (documented, not flagged) |
| inherited remap: markers draw with the remap left by the previous pass (160 pixels per capture) | – (checked) | remap[0x10..0x1f] or 0xff324 not what set_team_colours (slot [0xfe948], 0x17038/0x17326) leaves |
| building panel reuses the sprite list | – | `[0x11eab4]` ≠ 0 |

Known blind spots, not flagged because they would fire in every quiet pass:
target_aquired (0xfe928) and the message box of 0x4366e (0x1c5177) count down after
their test; a loop-head 0 can hide a last draw. The pointer position 0xf3cdb/0xf3cdd is
written after swap_wait too (check_rbut 0x69614, mouse polls 0x6edff from 0x6eac6), so the
pointer is exact only while the mouse does not move between the swap and the loop head
(true in the captures: no input). Objects and markers removed during the
previous pass after they were drawn are invisible in the snapshot (as tracks).

Track creators (life 0x32/0x7c: 0x7d56c, 0x7d600, 0x7d696, 0x7d6ee) are called only from
the robot movement code (0x7db23..0x7e14e, reached from 0x573ad and 0x57466, the latter
through the handler table 0x139218), i.e. from do_robots after do_tracks; the table's
indexed access was not traced further. [static, partial]

Renderer contract: every routine reads the state its drawing instructions see, after the
original's pre-draw bookkeeping of the same pass (listed in the header of playfield.js);
the adapter only undoes updates made after drawing.

Timing facts used: 0xfe91b is toggled only by `animation` 0x1a900, which runs before all
draws of a pass, so its loop-head value is the one the draws saw. The fort positions
0xf3d1b.. are copied at the loop head (0x14741) from 0x1dcce0.. before the draws. [static]

## Not translated (gated)

`Playfield.gates()` evaluates the entry condition of every main-loop routine that can draw
into the viewport and is not translated; strict rendering stops with
`UnsupportedPath` when one would draw. All are closed in every capture (asserted).

| gate | routine | condition |
|---|---|---|
| gunPlacement | 0x4d639 | 0x13529f ≠ 0 and 0xfe92e < 4 |
| currentOrder | show_current_order 0x4d149 | 0xf3ce1 ≠ 0 and 0x135281 ≠ 0 |
| losDebug | 0x6cac4 (from do_robots, do_explosions, stop_gun_placement) | 0xff356 ≠ 0 |
| pixelFx | do_pixel_fx 0x6c1b4 | any particle (0x2c × [0xf41ac] at 0x149714, x ≠ 0xfc18) |
| bullets | do_bullets 0x59f76 | any of 200 × 0x1c at 0x17fd54 |
| missileTrails | 0x59465 | any of 400 × 10 at 0x16e424 (flag 1 also reads a stale EBP: [EBP+0x18]) |
| projectiles | 0x5896f | any of 50 × 0x2c at 0x16db8c |
| shwing | play_shwing 0x3eb7d | any of 64 × 0x18 at 0x1c4104 |
| lock, commandSelect | print_lock 0x5eb6a, 0x4d074 | 0xf3ce1 ≠ 0 |
| dragBox | 0x68a38 | 0xff37c ≠ 0 |
| targetAcquired | 0x729c1 | 0xfe928 ≠ 0 |
| selectedName, pointedName, objectName | 0x19059, 0x19098, 0x19256 | selection / 0x1dfc8d / 0x1dfc91 (see code) |
| cursorObject | draw_cursor_object 0x4d79b | (signed) [0xff37d + team] ≥ 0 |
| messages1, messages2 | 0x1bfd4, 0x1c0ed | 0x11d751 ≠ 0, 0x11d755 ≠ 0 |
| waypoints | display_waypoints 0x18c6a | 0x11d633 ≠ 0 and 0x11d648 ≠ 0 |
| buildingBox, hardware | 0x25974, 0x27333 | 0x11eab4 ≠ 0; 0x11eab8 ≠ 0 (+ conditions) |
| chat, messageBox | 0x4366e | 0x11587b with a valid entry; 0x1c5177 ≠ 0 |
| network | 0x43280, sync_wait 0x46a5c, 0x8b755 | 0xfe91e ≠ 0 (multiplayer) |
| recorder | show_recorder_status 0x17d93 | 0x1a4709 ≠ 0 |
| (in place) | building handlers other than 0x40c02/0x413ca; 0x4106f when in view; debug bars 0xff376 | |

Not drawing into the viewport (checked statically): the building/bridge timer "digits"
(0x3f37b, 0x2a566: 0x69c7e only formats into 0xff397), `[0xf436c]`/`[0xf435c]`/
`[0xf4368]` (SVGA: 0x69ae2 = RET), the radar (0x36b19 → 0x4cf6c clips to the panel),
background_animation (map writes only, see the adapter), routines before do_scr and after
swap_wait (they draw into the back page, which do_scr overwrites). Routines that only
reach drawing through the mission-end check 0x46a75, the command/menu handlers behind
0x46e55 (input-driven), the CD/file error dialog 0x6f3d3 or the fatal-error exit 0x64a94
are out of scope.

## Open questions
- Scroll x not a multiple of 16: the four row-drawer variants are read as "start at
  (scroll & ~3)"; only offset 0 is covered by captures.
- The 0x4106f building handler (type 4, e.g. level 1 at (112,912)) draws when scrolled
  into view and calls the RNG (0x6f178) from its drawing code; not translated.
- Rotozoom: only angle 0xff with zoom 16 is covered; the scratch buffer and span table
  are seeded from memory and could only matter for out-of-range samples.

## Captures needed (for the emulator owner)
Main-loop-head ticks (`capture_ticks.py`, consecutive pairs k, k+1) of:
1. vehicles driving on screen (tracks, puffs) and a bridge level (bridges);
2. one selected unit / a drag box / a unit under the pointer (selection drawers, names,
   waypoints, `print_lock`, `show_current_order`);
3. combat on screen (bullets, projectiles, missile trails, explosions, pixel fx,
   squashed robots, rotozoom at other angles/zooms);
4. a production completing on screen (fort clock "0:00", +0x34 = 0x44);
5. the view scrolled by a non-multiple of 16 in x, and a type-4 building in view.
