# Playfield rendering (544×368 viewport) and the full screen

`src/render/playfield.js` draws the viewport the way one pass of the main loop
(0x14741..0x17d93) draws it, reading the game state from the port's `Memory` (live
DOS/4GW layout). `src/render/loophead.js` turns a main-loop-head snapshot into the state
the draw routines saw (see "Loop-head adapter"). All addresses are static.

Test: `tests/unit/playfield.test.js`. The control panel and bottom bar around the viewport
are in the section "Panels" at the end (`src/render/panel.js`, `tests/unit/panel.test.js`).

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
- one selected unit (`0xf3ce1` = 1) at l1s_runC 400: the selection drawers change > 20 pixels;
  a drag box open stops strict rendering (gate dragBox); a selected unit with a two-record
  waypoint chain stops it at 0x4d1f7.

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
| target_aquired 0x729f3: counter 0xfe928 −1 after its test, before the draw | v ≥ 1 → v + 1 (every other writer runs earlier in the pass); v = 0 with 0xfe963 = 0 → never armed (nothing drawn); v = 0 with `opts.prev.fe928` = 0 or ≥ 2 → nothing drawn, = 1 → drawn (1) | v = 0 without the previous loop head's value; previous 1 with a press in that pass (a 0 writer) or the reset path |
| pointer drawer 0x80f78: 0x1d59ea := (+1) & 7 before its draw (target_aquired reads it earlier) | −1 & 7 whenever the pointer is drawn ([0x10d361] = 0, [0xfe974] ≠ 0); the renderer's pointer drawer applies the +1 | – |

Known blind spot, not flagged because it would fire in every quiet pass: the message box
of 0x4366e (0x1c5177) counts down after its test; a loop-head 0 can hide a last draw
(target_aquired's counter, the same pattern, is now resolved, see "Selection drawers"). The pointer position 0xf3cdb/0xf3cdd is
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
| (in selection.js) | show_current_order 0x4d149, drawing from 0x4d1f7 | 0xf3ce1 ≠ 0, 0x135281 ≠ 0 and a chain (+0x14, or +0xc with +0x31 bit 5) of two or more records |
| losDebug | 0x6cac4 (from do_robots, do_explosions, stop_gun_placement) | 0xff356 ≠ 0 |
| pixelFx | do_pixel_fx 0x6c1b4 | any particle (0x2c × [0xf41ac] at 0x149714, x ≠ 0xfc18) |
| bullets | do_bullets 0x59f76 | any of 200 × 0x1c at 0x17fd54 |
| missileTrails | 0x59465 | any of 400 × 10 at 0x16e424 (flag 1 also reads a stale EBP: [EBP+0x18]) |
| projectiles | 0x5896f | any of 50 × 0x2c at 0x16db8c |
| shwing | play_shwing 0x3eb7d | any of 64 × 0x18 at 0x1c4104 |
| dragBox | 0x68a38 | 0xff37c ≠ 0 |
| objectName | 0x19256 | 0x1dfc91 with a named object type (see code) |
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
  (scroll & ~3)"; offsets 0 and 8 are covered by captures (select_move 205: scroll x 200, full
  frame exact), 4 and 12 are not.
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

## Panels: control panel and bottom bar (`src/render/panel.js`)

`Playfield.render` now produces the whole displayed 640x400 frame: the viewport, then the
panel transfers of the panel step 0x170a2, then the pointer (swap_wait). Test:
`tests/unit/panel.test.js`.

### Result

| capture | mismatching pixels | region | notes |
|---|---|---|---|
| l1s_runA/B 3..5, l1s_runC 60/61/200/201/400/401 | **0** each | full 640x400 | strict, loop-head adapter |
| idle_long (47 loop heads 85..685 without 477..480), idle_202 202..254 (53), idle_259 (12), select_move 196 | **0** each | full 640x400 | strict; 7 of them carry the viewport's fort-clock ambiguity (0x41594, asserted) and are still exact |
| idle_long 477..480 | not counted | | a particle burst: do_pixel_fx is gated (asserted) |
| select_move 199, 200, 202, 205, 207, 210, 220, 240, 260 (a squad selected from 201, move order 205) | **0** each | full 640x400 | strict, with the selection drawers (section "Selection drawers"); 200 carries the fort-clock ambiguity |
| select_move 201, 206 | excluded | | stale captures: the .rgb is byte-identical to the frame of loop head 200 / 205 (asserted) although the state changed |

Level: routine comparison with captured inputs (state from DOSBox). The captured range is
copied up to 0x880000: the panel buffers are heap blocks (main panel 0x79ed9c, lower panel
0x7d4138 in level 1), outside the viewport test's 0x2ce000..0x480000.

Negative controls (asserted, l1s_runC 400): main panel skipped > 20000, lower panel skipped
> 10000, both > 30000, no bank step between rows > 1000, main panel shifted 1 px > 0, the
state of loop head 200 against the frame of 400 > 50 (outside the viewport), the session
render path (`Session.render`) exact. Pointer order (synthetic, pointer moved to (600, 240)
over the panel): the pointer pixels differ from the pointer-less render only inside its 16x16
box and the panel underneath is exact, i.e. the pointer is drawn over the panel.

### What draws outside the viewport

- Only the two panel transfers of FUN_0002e5df (end of FUN_00036b19): FUN_0002e6d6 (main panel
  strip EBX of ECX rows: source [0x129f10] + [0x11fa80 + 4 EBX], 0x60 bytes per row,
  destination row table 0x131cd1 + 0x220 with the carry into the bank 0x131371 + [0x131365],
  row step CMP DI,0 / ADD DI,0x220 / JAE then bank + 1) and FUN_0002e746 (lower panel
  [0x129f14], 0x20 rows of 0x220 bytes from row [0x12ea0e] = [0xf412c] - 0x20, stride 0x60).
  Decoded from the raw bytes (the listing collapses the 24 / 136 MOVSD). [static] [reg]
- restore_barbit [0xf435c] (site 0x166de), restore_all_bar [0xf4368] (0x16746) and [0xf436c]
  (0x17032) are the SVGA RET stub 0x69ae2. [static, obs] (gate `panel:barRestore`)
- Every clip-window writer (0xf4104/0xf4108) reachable from the loop body was listed
  (direct-call reachability): the pointer routines (0x80f5c, 0x812b7), the multiplayer chat and
  message box (0x43280, 0x4366e/0x43755: viewport gates network/chat/messageBox), the
  production rings 0x4cf6c (gate `panel:productionRings`, draws straight to the screen over
  the radar), the building panel 0x26a1d (gate buildingBox), the command select dots 0x7f8c8
  (shrinks the clip), and paths only reached through the menu/keyboard handlers after
  swap_wait (0x81c84, 0x81dbe, 0x5130d/0x55edf, 0x6f3d3), which the simulation gates. The
  show_*/print_* steps draw nothing outside the viewport in SVGA (show_speed, show_resource
  and print_syncs format or are VGA-only; show_attack_ratio and draw_edit_bar are RET;
  print_lock, print_conf_cursor, print_made_guns_list and the name drawers draw in the
  viewport). [static]

### Decision: render from the loop-head buffers

The original copies only dirty strips, so the screen keeps older copies. Two ways to get the
displayed panel: (a) model both SVGA pages and let the simulation write the copied pixels at
draw time, or (b) derive the displayed page from the loop-head buffers. (a) cannot be checked
against the loop-head captures (they hold no video memory, so a session started from a
capture would start with empty pages), and the browser starts from a loop head as well. (b)
is exact whenever every buffer write lies in a strip copied in the same pass and nothing
writes the buffers after the copy: a strip's flag is set to 3 with each write and shifted once
per copy, so the changed strip reaches both pages (this pass and the next). Then the displayed
page holds, in the panel area, exactly what the full copy (flag 0x12e9ee: strip 0,
[0xf412c] rows) and the lower-panel copy transfer from the loop-head buffers; that is what
`Panels.render` executes (the original's own transfer code, with its bank arithmetic).

Evidence for the proviso:
- Original, segmented passes p000, p001, p200, p400, select_move 200/205/230: the buffers do
  not change before or after the panel step, and every row changed by the step lies in a strip
  that the step copies (copied = flag bit 0 before the step, or flag 1 after it). Covers the
  level-start full copy (p000), the selection panel and portrait (select_move 200), the lower
  panel. [reg]
- Original, 118 consecutive loop-head pairs (select_move, idle_long, idle_202, idle_259,
  l1s_runA/C): every changed buffer row lies in a strip copied in that pass (clock strip
  redraws every 17 passes, radar, face). [reg]
- Static writer -> strip coverage (SVGA offsets from 0x2d70e, rows of 0x60 bytes): speed button
  0x246 (rows 6..25) -> 0x12e9eb strip 6 (6..29); clock digits 0x19a/0x1b2/0x1ca (rows 4..19)
  -> strip 6, whose rows 4..5 are only ever written with the colour 0x5a (glyph rows 0..1 of all
  ten digit images are colour 0, replaced by BL = [0x12e9fd] = 0x5a for all three fields) and
  are transferred by the level-start full copy; radar buttons 0x6246.. (262..281) -> 0x12e9ec
  strip 0x106 (262..285); portrait 0x2dc0 (122..135) -> 0x12e9ea strip 0x7a; selection panel
  0x3600 (144..221), 0x5580 (228..241), image 6 0x45da, number 0x46b8 -> 0x12e9e7 strip 0x90
  (144..243); selection bar 0x4e00 (208..221) -> 0x12e9e9 strip 0xd0; scope 0xfc2 (42..115) ->
  0x12e9ed strip 0x2a (set every pass); radar compose, blink, markers, view rectangle, outline
  and line list at [0x12a964] (rows 297..382 in level 1, outline 296..383) -> strip 0x120
  (288..391, copied every pass); lower panel (team buttons, wide button, gun digits and bars)
  -> 0x12e9e6, always the whole lower panel. [static]
- After the panel step, only the panel init 0x2d70e (behind keyboard commands, gated in the
  simulation) and the second face call of FUN_00036b19 can write the buffers (direct-call
  reachability from 0x170a7..0x17d93 without the back edge). Both are reported by the
  loop-head adapter: 0x12e9ee or 0x12e9e6 = 3 at a loop head (both are shifted on every copy;
  the strip flags legitimately stay 3 after full-copy passes, e.g. loop heads 1 and 2), and
  [0x11eab4] != 0 with the speech state of face block 0 (0x129dd5 at a loop head) != 0: the
  face drawer then writes low-res scope rows at +0x3f1 after the copy (0x36c28..0x36c47).

Pointer: the save-under restore (0x812b7) erases the old pointer on the page it was drawn on
([0x1d59ca]), so the panel area of a page never keeps a stale pointer. [static]

### Gates (`panelGates`, strict: `g.unsupported('panel:<name>')`)

| gate | routine | condition |
|---|---|---|
| lowRes | low-res panel copy 0x2dc69 | [0xff352] = 0 |
| chipset | bank switch 0x37bb1 | [0x1e6896] != 0x1b |
| multiplayer | lower panel from [0x129f18] (0x2e75f) | [0xfe91e] != 0 |
| barRestore | restore_barbit / restore_all_bar / [0xf436c] | not the RET stub 0x69ae2 |
| productionRings | 0x4cb0c -> 0x4cf6c (straight to the screen) | [0xf3f68] = 0 and an own type-8 building |
| radarRenderer | 0x33669 / 0x34681 / 0x33bcd | (gate removed: the simulation composes the radar in all four modes, equal to the oracle, tests/unit/displaygates.test.js; the copy transfers the buffer as it is) |
| radarTooltip | 0x35513 -> 0x35b51 | hover mode with the pointer over the radar |
| selectionKind | 0x2e85a selection panels | [0xf3d6b] not 0 or 4 |

All closed in every capture used (asserted). A row of a transfer running past the 64 KB
window or the page also stops strict rendering (none does: with 640-byte lines a 96-byte main
row never straddles a 64 KB bank and no 544-byte lower row from 368 does; the start rows whose
ADD DI,0x220 carries are 102, 204 and 307, none of them a strip start). [static]

### Captures needed (panels)
1. select_move loop heads 201 and 206 again (their frames were stale), and a loop-head pair
   right after a mouse press with the frame grabbed after the next vertical retrace.
2. A move-order preview on the radar inside a segmented pass (the radar line list
   FUN_000350d1 is ported and checked against loop head 205, whose buffer holds the line drawn
   in pass 204; a segmented pass with the pointer over open ground and a selection, i.e. without
   a click in that pass, would check it inside the panel step).
3. Radar hover mode with the pointer over the radar (tooltip 0x35b51), other radar modes, a
   multi-unit / building selection panel (kinds other than 0 and 4), an own radar building
   (production rings), the building panel open while a speech plays.

## Selection drawers (`src/render/selection.js`)

The selection and pointer HUD steps of the pass draw into the viewport, in main-loop order:
show_current_order 0x4d149 (step 0x14ffa, before the simulation), print_lock 0x5eb6a (0x1621f),
[draw_drag_box, gated], call_command_select 0x1a23d (0x162e7), target_aquired 0x729c1
(0x16349), show_selected_name 0x19059 (0x16481), draw_pointed_name 0x19098 (0x164ea); then the
pointer (swap_wait) with the shape the second draw_cursor_type call (0x16417) left in 0xf3db7.
Their state effects are ported in the simulation (src/game/subsys/hud.js, control.js); the
renderer reads the state and writes no game memory.

### Result

| capture | mismatching pixels | what is on screen |
|---|---|---|
| select_move 199, 200 | **0** | name of the pointed unit (draw_pointed_name) |
| select_move 202 | **0** | lock brackets, dashed range circle, selected unit's name (twice: also pointed), select pointer 0xae8 |
| select_move 205 | **0** | lock brackets, range circle, name, move pointer 3 (view scrolled to x phase 8) |
| select_move 207, 210, 220 | **0** | order marker (kind 3, animated) at the target |
| select_move 240, 260 | **0** | marker expired (counter 0, previous loop head 0: derived from 220's value 8, one less per pass, no input after pass 206) |

Full frame, strict, loop-head adapter (tests/unit/panel.test.js). Negative controls (asserted):
each drawer skipped where it draws (lock 31 / 36 px for one unit, range circle > 100, names >
100, marker 36..113), the select / move pointer drawn as the arrow, the marker drawn with the
pointer animation counter not restored (207: another frame), loop head 240 rendered as if the
counter had been 1 before (marker drawn), the adapter's report without the previous value.
Segmented passes (seg_200/205/230, p000/p001/p200/p400): the adapter restores 0xfe928 and
0x1d59ea from the next loop head to exactly their values at the target_aquired call (seg_205
arms the marker: 0x17 before the call, 0x16 after). [reg]

### Translated drawing

| routine | pixels | evidence |
|---|---|---|
| line drawers [0xf432c] 0x3d673 / [0xf4330] 0x3d70d | colour DL; horizontal: rows with EBX >= [0xf4108] unsigned rejected, x < 0 clipped to 0, right end at [0xf4104]; vertical the transpose (SUB CX,BP 16-bit). The straddle/bank paths are the same pixels | [reg] (lock brackets) |
| print_lock 0x5eb6a / 0x5ec72 | eight lines per unit of the selected unit's squad group (0x6dae1) around the box of table 0x13963b (0x78f25), colour (team & 3) * 16 + 0x18 (team = +0x62), then colour slot team | [reg] (one-unit squad) |
| print_lock, followed unit 0x5ebf9 | sprite 0x2cd at the unit [0xf3de9] (x + [type +0x14] / 2 − 0xf, y + box offset − 5) while [0xfe92e] <= 4, after set_team_colours | [static] (0xf3de9 is cleared with the selection in select_move) |
| call_command_select 0x1a23d -> 0x4d074 -> 0x7f853 / 0x7f8c8 / 0x7f995 / 0x3d646 | set_team_colours, then the dashed circle: Bresenham octants, the eight 2x2 dots every 23rd step (phase [0xfe988]), clip window xmax/ymax words − 1 around them, dot clip by word compares; colour (+0x62 & 3) * 16 + 0x18 (CL of 0x676b2 + 4). Type 4: radius [+0x71] * 8 at (+8, +8), else [[+8] + 5] * 8 at (+0xc, +8), none for type 0x24 | [reg] |
| target_aquired 0x729c1 | sprite by kind [0xfe95c] (0 → 0xad7; 4/0x2d/3/0x2b/0x2c/0xa/0xae4/6 animated + [0x1d59ea] >> 1) at the unit [0xfe963] or 0xfe958/a, current remap; nothing when the counter is 0 or the selected unit is [0x1156a1] | [reg] (kind 3, frames 207..220) |
| show_selected_name 0x19059 / draw_pointed_name 0x19098 / 0x5bd14 / 0x5bba6 | squad leader's name (record 0x1857a4 + 0x48 [+0x5d], leader +0x13) in the small font 0x1252 centred (half width 0xe or 0x12 by +0x79), kind offsets 0x11d8fd; EAX keeps the high word 0xffff of its initial −10 / −8 (16-bit adds), the limit compare is 32-bit; then the rank icon 0x2ce + [+0x43] at the last character position + 2. "Flamer" is drawn as "Pyros". Special characters, the double-size fonts (0x1d5b1c) and empty names (stale icon position) are gated | [reg] |
| pointer shapes with a selection | 0xae8 (select) and 3 (move, offsets −8) through the existing shape table of 0x80dbb; the animation counter is advanced by the drawer itself | [reg] (202, 205) |

### Loop-head timing facts

- target_aquired decrements 0xfe928 after its test and before the draw. All other writers of
  0xfe928 are the order clicks of the playfield left handler under check_hotspots (step 27:
  0x17 at 0x7274d, 0x7289e, 0x72e44, 0x72f5f, 0x731ba, 0x73274; 0 at 0x72d71, 0x72df2) and the
  level init (0x4edaa), all before target_aquired (step 73). [static] Every 0x17 writer calls
  0x732a5 (0xfe963 := −1); 0xfe963's only other writers store a unit pointer, so 0xfe963 = 0
  means "never armed". [static]
- The pointer animation 0x1d59ea is written only by the pointer drawer 0x80f5c (0x80f78 INC,
  0x80f7e AND 7), at swap_wait, before its draw. [static: tools/xref.py] [reg: segmented passes]
- show_current_order runs before do_robots: drawing an order path from the loop-head unit
  position would be wrong for a walking unit; the chain is empty in every capture with a
  selection (unit 0 at 201..205: +0x14 = 0), so 0x4d1f7 stays gated (renderer and simulation).
- The pointed unit 0x1dfc8d, the shape 0xf3db7 and the path preview 0xf41ec are written by the
  second draw_cursor_type call (step 75), before the names, the panel step and the pointer.
- After swap_wait, the drawers' inputs (0xf3ce1, 0xf3de9, 0x1dfc8d, 0xf3db7/0xf3d5f/0xf3d61,
  0xfe974/0x10d361, 0x135281) are written only by input-driven paths: the right-click deselect
  0x69a31 (right_button_deselects, release after >= 15 ticks), check_rbut's right-button drag
  (0x695e8, 0x69740, 0x69836) and the keyboard commands from 0x17a01 (follow toggle 0x67a4c,
  menu 0x17ee0, ...). (They were gated in the simulation when this was written; all are translated now, so a
  session with input does change these after the draw: the loop-head renderer, for which this note was written, only serves the captures, which have no input in those passes.) Direct-call reachability
  from the tail is useless here (it reaches ~1900 functions through the error/exit paths); the
  paths were read from the tail's steps. [static]

### Captures needed (selection)
1. A selected unit with a non-empty order chain (e.g. select unit 0 again while it walks after
   the move order, passes ~210..225 of select_move): loop heads k, k+1, k+2 with frames, and
   the pass k segmented (show_current_order's path drawing 0x4d1f7: 0x804c2 polyline with the
   phase counter 0x13c6fe, 0x80516 line steppers, the end marker 0x4d424, 0x4d3bd, 0x73324).
   This is the next strict stop in the browser (re-selecting a walking unit). Lead for the
   loop-head side: show_current_order writes the drawn point list downwards from 0x1a43fc
   before drawing (its only direct reference, tools/xref.py), so the list at a loop head may be
   the drawn input even for a unit that walked afterwards (check that nothing else writes that
   area); 0x13c6fe would then be a derivable post-draw DEC/AND 3; 0x4d424 writes 0x1156a1,
   which target_aquired's reset path reads.
2. A loop head right after the marker's last draw (counter 0, previous loop head 1), e.g.
   select_move loop heads 227 and 228, to check the adapter's v = 0 / previous = 1 case.
3. A followed unit without a selection in the first half of the 8-pass cycle (print_lock
   0x5ebf9) and a squad of several units selected (several lock markers).
4. The "no" pointer 0xae4 (with a selection, pointer over a blocked target, the own fort area
   or a foreign type-0 building) and the other selection pointers (0xaec, attack 4, 0x2d, 0xa,
   6, 0x2b, 0x2c): translated through the shape table, not covered by a frame.

## SVGA model: oracle framebuffer and draw-time frames

Oracle (tools/oracle/emu_m2.py `--svga`, `--svgaheads A-B[:STEP]`, `--svgasnap`, `--svgaseed`): VESA mode
0x100 as DOSBox's VBE answers it (ModeInfoBlock of the level_start capture: window A only, 64 KB
granularity, 640 bytes per line). The 64 KB window at 0xa0000 is plain emulator memory; INT 10h 4F05
(BX = 0) writes the window out to the 2 MB video memory and loads the new position, 4F07 sets the display
start, ports 0x3c8/0x3c9 the DAC. `OUT.svga_K.bin` = displayed 640x400 page + DAC after K passes.
[static: FUN_00037bb1 case 0x1b, FUN_00038d53, FUN_0003c416]

Validation [reg]: seeded with DOSBox frames k (displayed page) and k-1 (back page, RGB mapped to a DAC
index), the oracle reproduces the DOSBox frames in all 640x400 pixels and the DAC: idle_202 203..254 (51 frames),
idle_259 257..262, idle_long 87..90, 110..120, 145/146, 176/177, 423/424, 479/480 (particle burst),
581/582, 606/607, 684/685 (all 0 px). Negative controls: the first run in l1s_runC (page not seeded) 35447 px;
frames compared with the wrong capture (idle_202 202 vs run from 203: 477 px). tests/unit/frames.test.js runs
the port's equivalent (below) against the same DOSBox frames.

Port: src/game/svga.js (g.env.video.svga, Session option `svga`). The simulation's drawing code writes
pixels while it runs: Draw (sprites, rotozoom, lines, locks), do_scr terrain, the panel transfers
(0x2e6d6/0x2e746 via src/render/panel.js), the dots 0x3d646/0x3d5d9/0x801c0 (circle, bullets, particles), the
page flip and display start, the pointer save-under from the page, the mode set / page clear of FUN_0003c444. The frame is
`display()` of the model; without the model (default) everything is as before (loop-head adapter, DOSBox
snapshot tests unchanged).

Result [oracle]: campaign levels 1..20, strict from the first loop head with both pages empty (as the oracle
starts), 0 px and 0 DAC bytes at the fixture loop heads (every 3rd loop head to 150 plus the strict stop; level
4 359, level 9 50, level 20 7 passes), planets desert, volcanic, arctic, jungle, city. The loop-head
adapter path is not exact (marker counter 1, animated cell, production clock, plus unflagged 4..210 px
frames in levels 3, 5, 6, 17, 19) and is kept only for the DOSBox tests.

Found by the comparison: bullets / particle dots in the SVGA model needed their colours (0x5a1c4: (+4 & 0xf0) +
0x17; shaded 2x2 dot 0x801c0 colours 0x13c6fb..d); the production rings of FUN_0004cb0c are drawn into the
radar bitmap (not to the screen: ported, was gated at 0x4cb2f; levels 4 / 9 / 20 stops moved on); the building
top cycle sound 0x40f92 (FUN_00082d00 + sample 0x10 + pan) was ported. Memory after those passes equals the
oracle outside the classes (levels 4 pass 359, 9 pass 50: tests/unit/frames.test.js).
Fixtures: local/captures/oracle/frames (meta.json, gzip, sha256 of the uncompressed files); recreate with
`emu_m2.py --start-mem <tools/dev/level_run.mjs LEVEL 0 1 0 DUMP> --lo 21f000 --entry 14741 --ingame --swapticks 4 --tickins 2000000 --svga --svgaheads 0-N:3`.
Dev tools: tools/dev/frame_cmp.mjs, mem_cmp.mjs, svga_dosbox.mjs.
Level 1 frames before pass 0: the level start (mode set) clears both pages (FUN_0003c469), the model shows black.
