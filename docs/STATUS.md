# Current status

_Last updated: 2026-10-26 (display gates: radar modes, right-drag frames, drawing cases, VGA building panel, small font specials, middle button / Space with a held gun, docs/re/NOTES.md "Display gates"; docs audit against the source: stale gate lists replaced, "Remaining gaps" added; before that 2026-10-25 the original's crashes as typed outcomes, 2026-10-24 the verify phases against real DOSBox runs, 2026-10-22 level 1 whole games, 2026-10-21 every pass of every level's video equal to the oracle in SVGA and VGA, 2026-10-19 the in-game UI)._

### Verify phase against real DOSBox (docs/re/NOTES.md "Verify phase"; tests/unit/realmix.test.js; manifests docs/evidence/scenarios/real_*.json)

Done: the oracle (from real dumps, with the events mapped to passes) and the port equal real DOSBox runs of level 1 outside timers / Miles state: F-keys, selection, radar scroll, move order and
the walk to the enemy (880 stops), the hover script with the grenade squad (pointer shape words and frames with the object-name label), the win1 script's first 3000 passes, the poked win (fort
sequence 168 heads, results screen picture + DAC, hisc.dat, level 2's first loop head) and the poked defeat (mission report, R, level 1 again), the in-game menu frame. No port or oracle bug was found by
these comparisons; two harness findings: loop-head stops are not passes (a pointer move stops the head twice: use [0xf3f78]) and frames with draw-time labels need the SVGA model (`svga: 'seed'`).
Verify phase 2 (docs/re/NOTES.md "Verify phase 2"; tests/unit/realmix2.test.js; manifests real_win2 / real_dialogs / real_vgadialogs): the real runs are deterministic (the first pass's "divergence" compared two different games: the boot's
RNG seed class); the real game WINS the scripted level 1 at pass 4313 as the port does (the port from the real pass-0 dump equals the real run at passes 500..4300, the end sequence from the pass-4300 dump: results screen picture + DAC, level 2's first head,
HISC.DAT equal when the real results-screen wait is fed as ticks: the +0x7e difference is the level clock running at the results screen); the pause sign's 66 pixels were the port started at the wrong pass (refuted as a port bug); the menu, the Ctrl+Q quit
box and the pause sign equal the real frames from their real heads in SVGA and in VGA mode (frames and DAC). Differences left, all environment: tick placement inside a pass (the port applies a pass's ticks at swap_wait, the original asynchronously: the speech
countdown [0x10cc02] reaches 0 one pass apart at 4300, which shifts the idle-chatter counter [0x133049] and later the second RNG stream), and the fort pool's shade phase in the fort sequence frames (port = oracle, both differ from the real frames from pass 4162
by one colour step; not isolated). Not captured: repair facility / factory completion, building destruction, bridge shell, levels 16, 18 late, a crewed type-0x20 vehicle's burst, the boarded tank order cursor / speech as frames.

## Working route in the browser

- Open the page (`npm run dev`, or a static build with the folder picker): the port reads the
  user's original files (about 60 MB preloaded: the HD install, the CD's Z/ tree and the three
  front-end films), and a Start click (the user gesture browsers need for sound) runs the ported
  boot as the original shows it: DOS/4GW + C run-time start, main, the publisher picture, the
  films E_logo and E_intro with their sound (Esc skips, as in the original), the main menu drawn
  from the original code into a modelled VGA (320x200 doubled on the 640x400 canvas, with the
  palette fades) and played with the real mouse and keys, then the level load and start and the
  main loop in **strict mode** at the original pace (>= 4 ticks of 70 Hz per pass). Menu: New
  Game (with Scenes on the briefing film E_intro2 plays), Scenes and SVGA On/Off, the gamma bar,
  High Score (the table screen), Replay Level (the level list dialog; level 1 starts), Load Game
  (off without saved games, as in the original; the slot list is translated), Quit to Dos (the
  countdown, OPTIONS.CFG written, the program ends); Multi-Player stops at its set-up screen
  (0x519b1). In the level, mouse input reaches the game through the INT 33h contract (select a
  squad, order a move), the keyboard through the INT 9 contract (scan codes). P pauses (P
  continues), Ctrl+Q or P then Q asks to quit (Enter / Esc); after leaving the level the teardown
  runs and the drawn menu comes back (New Game starts the level again). M (or the bottom bar's
  menu button) opens the in-game menu, drawn as the original draws it: Game Control (scroll
  speed, SVGA, scenes, detail, gamma), Sound Control (music / effects on/off and volumes), Save
  Game and Load Game (also S / L; SAVEn.Z in the original format, kept in the browser's
  IndexedDB), Quit Game. Production in the building panel, drag box, A, Space, Delete,
  selection lists, the order path, F1..F5 and the panel / bottom-bar buttons, the radar click
  and tooltip and the screen-edge scrolling work. An untranslated original path stops the game
  with a diagnostic under the screen.
- `?demo`: non-strict; skipped paths are listed under the screen (state may then diverge).
- `?devstate` (dev server only): start from the DOSBox-captured level start instead of the boot.
- `?viewer`: the terrain viewer.
- The whole 640x400 screen is drawn: the playfield, the control panel (radar, face/scope,
  buttons, clock, portrait, selection panel) and the bottom bar (team buttons, gun counters and
  bars, menu button), then the pointer.
- Sound (enabled by the Start click; the button mutes): the digital samples and the films' sound play, mixed bit-exactly as the original's
  Miles mixer writes its build buffer (tests/unit/mixer.test.js), through Web Audio at the
  reference DMA clock (src/host/sound.js, output only). Music: the XMIDI sequence API is
  ported, so the level music starts; its MIDI goes through a translation of the install's own
  SBPRO2.MDI driver (read from the user's files) to an OPL3 emulation [approx]. Details:
  docs/re/NOTES.md "Sound output".

## Whole-pass reproduction (strongest check)

`tests/unit/fullpass.test.js` runs `runPass` in strict mode from a captured loop head and
compares the next loop head byte for byte: passes 1, 200 and 400 of idle level 1, and passes
200 (selection), 205 (move order, speech) and 230 (walking) of the select_move scenario are
exact. Inputs replayed: the 70 Hz tick schedule, the mouse events, the 256 pointer save-under
pixels (fed back, not verified).

Strongest trajectory check: `tests/unit/replay.test.js` replays run capture r260 (260 passes
of idle level 1 from the run's own pass-0 loop head, recorded tick schedule) strictly and
compares all 31 checkpoint loop heads byte for byte, excluding only the stack in use, the
audio output and two DMA-clock variables; this includes the Miles timer interrupt's work
(sample positions/done status, XMIDI sequencer, trigger callback). ~1.3 s.
`tests/unit/replay500.test.js`: run r500 replays strictly to pass 449 (the capture ends where the original and the
port reach the fire path 0x7a95f in pass 451, translated since: "Combat orders"); its 45 checkpoints equal the
original except classified bytes: two clock copies from 70 Hz ticks inside step 0x170a2 and
three loop heads with a sample the DMA clock (host time) finished earlier in the original.
`tests/unit/quitreplay.test.js`: leaving the level, from DOSBox captures with every stop of
the original logged (tools/dosbox/capture_quit.py): Ctrl+Q, the confirmation, Enter, the
teardown, the front end, New Game, the level set-up and the new level's first passes (13 dumps),
and the Esc and pause variants (6 dumps each), replayed strictly; every dump equal outside the
classified bytes (counts asserted), plus negative controls.
`tests/unit/replay500b.test.js`: run r500b (accumulator and HSAMPLE states at every step)
replays strictly through all 500 passes; all 50 checkpoints equal the original except three
panel-clock bytes of in-step ticks (DMA clock from the recorded sample states, PIT interrupts
inside the AIL API lock deferring the timer callbacks; docs/re/NOTES.md).

`tests/unit/replayfight.test.js`: run fight700_fixed (select unit 0's squad, order a move; the
leader is blocked, FUN_00063190 orders it around the obstacle and the pathfinder coroutine
routes it in two searches; the squads shoot critters) replays strictly through all 698
passes; all 70 checkpoints equal the original except the panel clock S(0x10cbfe) one tick
late at loop heads 80, 170, 199, 308, 428 (a 70 Hz tick inside step 0x170a2, as for r500b).
The capture holds no fight between units (the order lies away from team 1).

`tests/unit/replaycombat.test.js` (scenario docs/evidence/scenarios/combat.json: select unit
0's squad, scroll with a radar click, order a move next to the team-1 squad of unit 16):
run combat2400 replays strictly through its 700 passes (selection, radar scroll, order, walk;
two in-step ticks at counter reads the capture had no stop for, classified: exact when moved);
run combat880 (600 passes recorded from game pass 880) replays strictly, all 60 checkpoints
equal with no classified byte, through the fight: rifle and machine-gun fire, grenades, hits, three deaths and the jeep destroyed.

## Ported game code (verified headlessly)

| area | original | status | evidence |
|---|---|---|---|
| archives, sprites, maps, levels, options, LE image | file formats | done | routine/segment tests, all entries |
| palette (gamma table + 15-step fade) | FUN_00024856, 0008259c, 0009cb2a/cdf7 | done | byte-equal to the DAC on 2 captures |
| RNG (main and secondary streams, debug ring) | FUN_0006f215 / 0006f178 | done | byte-exact inside the spawn capture |
| level-start unit spawning | FUN_0004f7c0 chain, create_robot 0x50582 | done | routine capture `spawn_units` byte-exact (+ negative control) |
| level load / level start init | 0x5637a, 0x56018..0x14741 | done for all campaign levels 1..20 (all five planets; building types 0..8) | captures `level_load`, `level_start` (level 1, DOSBox); levels 1..20 equal the oracle outside classified bytes (tests/unit/levels.test.js, docs/evidence/levels.md) |
| playfield rendering (draw state at a loop head) | main-loop draw subsystems | done: the simulation's own drawing code writes the SVGA / VGA models at draw time (frames equal the oracle at every pass of every level, both modes); the loop-head renderer (src/render, DOSBox snapshot tests and `?devstate` only) still gates the combat drawers and factories / animated objects in view | 0 px mismatch on 6 passes + select_move 199..260 full frame (docs/evidence/playfield.md) |
| panels on the screen (control panel, bottom bar) | panel copy 0x2e5df (0x2e6d6, 0x2e746) | done (from the loop-head panel buffers; the radar tooltip, the production rings and every selection kind are written into the buffers by the simulation); the VGA (low-res) copy and all four radar modes are translated (VGA long runs, tests/unit/displaygates.test.js); multiplayer gated; the loop-head renderer still gates low-res | full 640x400 frame 0 px on 125 loop heads without a selection and on the 9 select_move loop heads with a selection / order marker (docs/evidence/playfield.md, Panels, Selection drawers) |
| per-pass simulation: harness | main loop 0x14741..0x17d93 (124 steps, markers incl. the single-write variant, keyboard drain, head/tail) | done | segment harness on `p200` |
| per-pass simulation: subsystems | all 124 steps registered (a missing one would stop strict mode): unit upkeep, do_robots (states 0, 1, 2, 7, 0x33 and the sprite producer), effects/critters/sound (24), drawing/HUD state effects (~40), timers, territory, team colours, cheat checks, swap_wait | byte-exact segment cases on p200 and p400 (idle), select_move 200/230 where applicable | `tests/unit/segments.test.js` |
| computer player turn | FUN_00099740 (every second pass) and its planning block (every 290 passes) | per-pass part byte-exact; planning block equal to a real DOSBox pass (p289: tests/unit/fullpass.test.js) and the oracle | `tests/unit/cpuplayer.test.js` (p001, select_move 200/205/230), docs/re/NOTES.md |
| 70 Hz timer tick (injected) | 0x6e84c | byte-exact on 11 captured calls incl. the level-clock second | `tests/unit/timer.test.js` |
| idle level 1 to pass 177 | idle animations (row 2 + states 0x22/0x26), route-graph order step, queued CPU orders, route smoothing | headless run from level start equals the original in the unit table, groups, RNG word and waypoint pool at every idle_long dump 85..177 (historical: strict play now runs the whole level, see "Level 1 whole games") | `tests/unit/idle.test.js` (whole passes 86, 88, 89, 98, 144) |
| pathfinder | coroutine FUN_0004b426 (line to the target 0x4b699, four wall-follow searches 0x4ac8e, trace shortening with the spare unit 0x4b2eb, route comparison 0x4bb2b, waypoint chain), blocked leader order FUN_00063190, state 0xf | soldier searches with a trace done (fight700 loop heads 258..298 byte-exact incl. the coroutine registers); no-trace fallbacks [static], FUN_0004a2ba and the robot body gated | docs/re/NOTES.md "Pathfinder" |
| combat in level 1 | group fire order 0xc, rifle state 0x14, bullets, critter kills, burning-debris blast/explosion/craters/splash, group move completion, route shortcut; unit against unit: engagement, target reaction, call for help, fire states 5 / 0x39, grenades and projectiles, the jeep's turret and machine gun, damage, death, wrecks, group exit | strict r500 replay through the first fight; combat880 strict through soldier and vehicle deaths (replaycombat.test.js); oracle sweep of five subsystems on passes 388..1100 of the headless run | docs/re/NOTES.md "Combat orders", "Unit combat" |
| win / lose a level | **real play**: three scripted wins and four defeats (flags, tanks, attack clicks, fort gate) equal the oracle (tests/unit/level1play.test.js); fort capture FUN_000781f5 (0x12832..0x12b38, check_movable), do_fort_sequence to its last step 0xaa, the jump to 0x1a3a5, victory results + next level, defeat film + mission report FUN_0008967a (retry via 0x55cec, quit code 0x2e), flag capture with the local loss message, boo / cheer, fort-debris blasts on objects, rocks, roads, buildings, fort hit points | done for single player (a building destroyed by an explosion, barrels and gun objects: see Economy below); multiplayer, the demo end 0x1a717 gated; Scenes On films play through the JV player (not covered by the oracle) | `tests/unit/endgame.test.js` [oracle] (win1, cm1, lose1, quit1, flag1), browser test "win: ..." (docs/re/NOTES.md "Winning and losing a level", docs/evidence/levels.md "Win and lose") |
| leaving a level, keyboard commands | tail 0x17a01 dispatch, Ctrl+Q 0x178a0, quit dialog 0x8b317, pause 0x180ed, teardown 0x892cf, new-game loop head 0x13ae4 -> front end -> New Game -> level set-up | byte-exact against DOSBox (outside classified pixel inputs, VGA registers, stack, unmodelled stdio, mixer last-call statics): Ctrl+Q/Enter/New Game to the new level's loop head 2, Ctrl+Q/Esc and P/P to loop head 123; Ctrl+R (restart box, level loaded again) against the oracle | tests/unit/quitreplay.test.js (captures quit120, esc120, pause120), tests/unit/leave.test.js (docs/re/NOTES.md "Leaving a level") |
| front end on the screen | VGA video code (sprites 0x5a9cd/0x5ace1, IFF rows, page fill/copy/flip, pointer save-under, mode X set-up), menu loop and all 11 hot spots, options panel, High Score 0x5175e, list dialog 0x93062 (Load Game / Replay Level), Quit to Dos 0x5450c/0x69542, JV decoders 0x21bba/0x21bd8/0x21b93 | done (Load Game loads a saved game: 0x88ee1 / 0x143ab); Multi-Player 0x519b1, the shutdown FUN_0006e3e6 gated / not translated | first menu = DOSBox menu.png in all 64000 pixels (tests/unit/frontend.test.js); High Score, list dialog and 8 film frames = oracle VGA pictures (docs/re/NOTES.md "Front end on the screen") |
| in-game menu and dialogs | menu 0x8a832, Game Control 0x8bcf4, Sound Control 0x8cdea, quit box 0x8b317, pause sign 0x180ed, save 0x8e206 / load 0x8dbeb dialogs, writer 0x1c5f8 / reader 0x1d1a1, L / S keys | done, also the front end's Load Game (SVGA->VGA switch in Game Control, failed writes gated) | dialog frames = oracle SVGA pages; SAVE0.Z byte-identical to the oracle's; a load gives the oracle's tables (tests/unit/dialogs.test.js, savegame.test.js) |
| player input | production panel 0x25974 / clicks, drag box, A, Space, Delete, selection lists, order path, F1..F5 0x18793.., panel / bottom-bar hot spots, radar click 0x6735b, tooltip 0x35b51, rings 0x4cb2f, edge scrolling, clipped pointer save-under | done, with gun placement (queue 0x424eb, Ok 0xf7, held gun 0x4d79b, grid 0x4d639, placement 0xfc); gated: fort-slot placement in multiplayer 0x4dcd8 (vehicle orders, the other squads' list commands, the middle mouse button and Space with a held gun are translated) | frames and memory = in-game oracle (tests/unit/production.test.js, selection.test.js, fkeys.test.js, panelbuttons.test.js, gunplace.test.js) |
| economy | production completion (squad, vehicle, fort factory), the computer player's item choice (first and later) and gun placement, finished-gun queue, repair facility (bay entry, steps, send-off, orders), building damage effects, destruction (per-type debris routines generated from the listing), rebuilding, wreck on blocked ground, barrels, gun objects | done (types 5 / 6 / 7 destroy routines and barrel pieces landing in view are oracle-equal, type 3 is the original's crash; the random gun-placement search is [static] for DL / CX of FUN_0004db9f) | `tests/unit/economy.test.js` [oracle] (ten level runs to their combat gates, scenarios with poked state, function calls), docs/re/NOTES.md "Economy" |
| misc remaining steps, level init | all 124 steps and the level set-up of levels 1..20 | done | see the rows above |

## Campaign levels (docs/evidence/levels.md)

Set-up: every level equals the oracle outside classified bytes (tests/unit/levels.test.js).
Play: strict headless passes (no input) equal to the oracle at the listed pass
(tests/unit/levelplay.test.js), then the first untranslated path. Level end: the victory branch
and the next level's start equal the oracle from levels 1, 4, 12, 19, 20 (tests/unit/nextlevel.test.js).

| level | planet | set-up | oracle-equal passes | strict stop (pass: gate) |
|---|---|---|---|---|
| 1 | desert | exact | whole games to the level end and the next level / the retry: idle (5631), rush, allin, micro, three wins (4313 / 4996 / 5199), pointer shapes: tests/unit/level1play.test.js | idle: the level ends at 5631 (the computer player wins; was 5416: 0x45c97); scripted play: none in 14000 passes (docs/re/NOTES.md "Level 1 whole games") |
| 2 | desert | exact | 4258, 4833 - 1 = 4832 (poke l2-late) | 4833: the level ends |
| 3 | desert | exact | 6513 (poke l3-late from 2983) | 6521: the level ends |
| 4 | desert | exact | 5740 (poke l4-late from 2690) | 5749: the level ends |
| 5 | volcanic | exact | 4195 (poke l5-late from 2515) | 4201: the level ends |
| 6 | volcanic | exact | 6169 (poke l6-late from 5159) | 6176: the level ends |
| 7 | volcanic | exact | 5360 (poke l7-late-ail from 3280, the oracle replaying the port's sample handle answers) | 5364: the level ends |
| 8 | volcanic | exact | 5597 (poke l8-late from 3947) | 5601: the level ends |
| 9 | arctic | exact | 6346 (poke l9-late from 4340; the bridge explosion 0x83192 is translated) | 6347: the level ends |
| 10 | arctic | exact | 7090 (poke l10-late from 4400: state 0x43) | 7100: the level ends |
| 11 | arctic | exact | 4367 (poke l11-takeover from 3414) | 4368: the level ends |
| 12 | arctic | exact | 5975 (poke l12-flame41 from 4999) | 5976: the level ends |
| 13 | jungle | exact | 6030 (poke l13-fire47 from 4600) | 6036: the level ends |
| 14 | jungle | exact | 6490 (poke l14-unit24dies from 5090) | 9000+: no stop (the level does not end idle) |
| 15 | jungle | exact | 6598 (poke l15-unit24dies from 3598) | 9000+: no stop |
| 16 | jungle | exact | 5781 (poke l16-late from 2841) | 5789: the level ends (state 0x29 translated) |
| 17 | city | exact | 6922 (poke l17-takeover from 3922) | 7757: the level ends |
| 18 | city | exact | 7183 (poke l18-late from 4683) | 9000+: no stop |
| 19 | city | exact | 6297 (poke l19-late from 2377) | 6307: the level ends |
| 20 | city | exact | 5262 (poke l20-late from 2202) | 5269: the level ends |

"exact" = 0 bytes outside the classified environment bytes. In the browser any reached level
starts through Replay Level (browser test: level 12, 60 strict passes with the renderer; the
reached levels come from the player's OPTIONS.CFG). The building types 0/1 and the factory in view
are drawn by the simulation's own drawing code into the video models (exact, frames equal the oracle); the loop-head renderer
replays the recorded draw calls for them (exact as the simulation). Combat gates translated since
(docs/re/NOTES.md "Combat completion"): vehicle fire at the order point 0x5763c, shells and
missiles of all vehicle types but 0x20 / 0x26, gun fire 0x76888 / 0x767bf, rocket soldiers
(order 0xc with +0x79 = 3, state 0x15), states 0x42 / 0x44, explosion damage to buildings,
trees, objects, rocks and roads, vehicle death pieces, bullet kills, the unit target paths
0x4b5f0 / 0x4b64b / 0x4b636. Everything the idle and scripted-raid runs reached since is translated: the combat, order, speech, movement and economy gates of
docs/re/NOTES.md "All campaign levels", "Attack orders, state 8, fire states, guns, speech gates", "Economy", "Movement gates", "Late-level gates" and "Gates in unit states and callbacks closed against the oracle"
(a soldier manning a gun 0x79690, the CPU flag pickup group split 0x98b8c, new group leaders, the idle group gathering FUN_0005fb8d, states 0x19 / 0x45, unit kind 0x24 incl. its trip end, the attack order handler 0x7ae1d, unit
state 8, rocket aim state 0x13, fire states 0x49 / 0x4a, the gun attack 0x76af4, the object death timer 0x4a0a4, the speech timers, remains of an undamaged unit 0x60d23, vehicle type 0x20 / 0x22 state 0x38, states 0x3d / 0x3e /
0x40 / 0x41 / 0x47 / 0x29, the turret-lead cases, the vehicle destroyed by a blast 0x850e9, the bridge explosion 0x83192, the type-0x1435 object takeover 0x791a0, the death of a type 0x24 unit 0x60a9d, order handler 2
(0x7b2a3), the danger mood countdown 0x45c97, the random remark 0x42fab, the ground / vehicle / gun attack clicks, production completion of the vehicle factory, the computer player's later item choice and gun placement,
the repair facility, destroyed buildings and their debris, rebuilding, the wreck on blocked ground, barrels, gun objects, the pathfinder gates). The strict stops of the table are all level ends (re-measured 2026-10-26
with tools/dev/level_run.mjs LEVEL 9000 1: equal to the table; levels 14, 15 and 18 run 9000 strict passes without a stop); the oracle comparison covers the earlier passes only. A leader in a vehicle ordered by the
computer player (0x9b1bf, the pathfinder coroutine switch) is a typed crash outcome, not a gate ("Crashes of the original"). What is untranslated is listed under "Remaining gaps".

Movement gates ported (docs/re/NOTES.md "Movement gates"): the blocked robot slide FUN_00063367, the robot pathfinder search 0x4a388..0x4a4bc, the no-way path FUN_0004a2ba, FUN_0004b57b's object / attack target
paths, state 0x44, unit kind 0x24 trip step and end (bridge cells), parking, walk end with +0x34 / +0x62 bit 5.

### Late-level gates, poke scenarios (docs/re/NOTES.md "Late-level gates ...", docs/evidence/levels.md "Poke scenarios")

Every level 1..20 now reaches its level end in strict mode (levels 14, 15, 18 do not end idle: 9000 passes without a stop); the generic `raid` strategy (tools/dev/strategies.mjs) ran 3000..6000 strict passes on levels 2, 5, 7, 11, 12, 13, 15, 17, 19, 20 without a stop.
Closed (oracle-equal in tests/unit/poke.test.js): the turret position targets 0x74ab9 (guns and vehicles ordered at ground, FUN_0007509f), own-team turret targets, the shell lead carry, unit states 0x41 / 0x47 / 0x43 / 0x29 / 0x20, the blast flag damage 0x8536d,
death of type 0x24 units 0x60a9d and of crewed vehicles, the object takeover 0x791a0 with states 0x3d / 0x3e / 0x40 and the walk end 0x794d0, vehicle 0x20 state 0x38 and its crew fire, the bridge explosion 0x83192, the route planner carry 0x4bac1, the particle landing
BX (barrel pieces, fort debris), the random event 0x42fab, the vehicle destroyed by a blast 0x850e9, a soldier killed by a blast, level 1 buildings of types 8 / 4 destroyed and rebuilt.
Closed since (docs/re/NOTES.md "Gates in unit states and callbacks closed against the oracle"; poke scenarios veh-aim-record, join-walk-end, danger-notice-expiry, particle-life-*, melee-hit / -kill,
idle-states-a / -b, idle-state-16*, tank-burst, building-damage-t5 / t6 / t7, kind24-*): 0x577de for every record target (ground point, unit / group words, the repair-bay door of a non-own bay: the differing search was FUN_00028baf at 0x74bfa taking the entry AX / BX, the unit's position, not the target; poke veh-aim-*, input attack15), 0x629dd (the join walk's end:
the walk step's CX), 0x45c97 after the attack notice, the particle life expiry callbacks 0x6b734 / 0x6b87f (the previous iteration's AX / BX), unit state 3 (FUN_00060835, melee) and the RET states 0xb..0xe, the idle
animation states 0x1e 0x24 0x27 0x28 0x2c 0x30 0x10 0x11 0x12 6 0x16 (a real bug found: the parked-vehicle check FUN_00057150 was inverted), the tank burst FUN_0001f6b8 (the high word of EBX), building types 5 / 6 / 7
(type 3's table entry is 0xffffffff: the original crashes: now a typed wild-call outcome), unit kind 0x24 leaving its record FUN_00077f57 (team 0 and the computer player's command queue FUN_000965f4), the selected worker's release 0x77f47.
Closed since (docs/re/NOTES.md "Late-level divergences"): level 16 (FUN_00062935 takes AL left by the water test), level 18 and SVGA 18 / VGA 20 effects (missile trail angle EBP + 0x18 = 0x18134c), level 7 late (oracle stub, not a port bug; fixture with --ail-returns), SVGA level 6 mark row, SVGA level 5 click scenario (no longer reproduces); tests poke.test.js, lateframes.test.js, videoscenarios svga_l5.
Open: what stays gated or approximated is listed under "Remaining gaps" (register leaks: a join walk of a member with +0x67 bit 3, a melee kill of a unit with a stat record, the computer player's command queue
full at a worker's leave, the particle loop's BX after a rotozoom call; kind 0x26 closed: its shell / aim / pointer / click equal the oracle at the call, 0x7ce4d is the original's crash; 0x577de closed: the jeep-on-a-bay
divergence was the door probe's registers; states 0x3c / 0x3f translated (type 0x26 only), 0x48 and 0x4b never stored [static, exhaustive scan]). Captures wanted (DOSBox): a crewed type-0x20 vehicle firing its burst at
the ground, a bridge destroyed by a shell (frames and the speech), level 16 / 18 after 2900 / 7100 passes.

### Crashes of the original (docs/re/NOTES.md "Crashes of the original"; src/game/crash.js; tests/unit/crash.test.js)

Where the original game itself dies the port no longer stops with `g.unsupported`: `Session.pass()` returns `'crash'`, `session.crash` (a `GameCrash`: kind `fatal` / `exception` / `wild` / `undefined`, code, EIP, registers, the 80 x 50 text screen) and the page shows the original's
fatal-error screen as text; the simulation stops (the original waits for a key and returns to the front end's menu: not modelled). Translated from the original's handlers (0x651fa, 0x646f2, 0x64a94 ...) and equal to the oracle (tools/oracle/emu_m2.py `--exc` delivers the exception
to the game's handler): gun order 5 "Gunner trying to wander off !" (0x7ae23), the #DE at 0x7b714, every DIV / IDIV site (`g.divideError`; 85 sites, table in NOTES; three proven impossible), the other fatal-error entries ([static]). Wild jumps (type 0x26 drawn, orders 8 / 9 / 0xb,
building type 3's table entry 0xffffffff, jump tables past their end) are reported as the jump with its landing address and tracked registers; what runs from there is not determined (one real DOSBox run: a #GP screen with one register set, a hang in DOS/4GW with another).
The type 0x26 beam impact (0x589f9, 0x83227, FUN_00083508, FUN_00082cb4, the spray particle) is translated and equal to the oracle at call level (poke beam-*); the beam's flight makes the original loop 2^32 times (closed form in projectiles.js). State 0x48 / > 0x4a: undefined (ESI is a leftover).
Remaining gates of this family: the environment fatal exits (missing files, VESA, sound handles); the `LOOP with ECX = 0` scans of memory are typed `undefined`.

### Level 1 whole games (docs/re/NOTES.md "Level 1 whole games", docs/evidence/levels.md)

Level 1 can be played from the start to the win, the defeat and the next level in strict mode by scripted pointer input (tools/dev/strat.mjs, strategies in
tools/dev/strategies.mjs: flags for grenades, boarding the two neutral tanks, attack clicks, staging south of the enemy fort, the fort gun, the fort gate), and the games equal the
oracle outside the classified bytes: `tests/unit/level1play.test.js` (idle to the defeat at pass 5631, rush, allin, micro, three wins at 4313 / 4996 / 5199 with the results
screen and level 2's first loop head, pointer shapes). The input gates that were open on level 1 are closed (docs/re/NOTES.md "Level 1 input gates closed"): 0x794af
(FUN_000773d5 hands a passenger AX = BX = 0: no leaked EAX; poke passenger-spot), the crew leaving a vehicle or gun (orders 0xd and 3, FUN_00063da5, FUN_0007ad8a, FUN_00076cca;
input scenarios crewout / gunhover / gunhover2, poke order3-*), the pointer over the selected kind 0x20 (0x194c4: kind20 / kind20free / kind20obj), a gun against a gun (0x19a4b:
gungun / gungunfar), the repair order 0x682e5 (repair15), the move onto an object that is not a hulk (0x7307c: objmove) and the blocked target 0x73113 (blockedobj), all equal to
the oracle. Vehicle orders of kinds 6 / 0x18 / 0x19 / 0x1e / 0x22 (0x68221) were already covered by jeep9 / tank3 / medium14 / armour15. Left (closed since, "Crashes of the original"): the type 0x26 unit (a bare RET composite
sprite routine: the original CRASHES when a type 0x26 unit with +0x79 = 1 is drawn [oracle: UC_ERR_INSN_INVALID], so the type cannot exist in a working game; its shell / aim code
FUN_0007533e / FUN_0005968b and its pointer / click code are translated and equal to the oracle at the call (poke fire26-*, ptr26-*, click26-*), but never run over passes), the end marker of a type 0x24 unit whose order ends at an alive type-0
building (0x4d43c: [oracle] poke endmark24-*), orders 8 / 9 / 0xb (bare RETs: a crash in the original, never issued: now typed wild-jump outcomes, see "Crashes of the original"). Level 2..20 idle stops: table above.
Captured since (docs/re/NOTES.md "Verify phase", "Verify phase 2"): a real win of level 1 by script (fort capture, results screen picture + DAC, \hiscore\hisc.dat), the pointer shapes of the grenade squad, the fort gun's kill
(frames). Still wanted (DOSBox): the production panel of a captured vehicle / robot factory with the item list (items 8 6 4 18 13 1 9 10 14 2 at (688, 912)), a tank boarded and ordered (the order cursor, the speech).

## Supported build

`ZED.EXE` sha256 `5d614611…36979b` with CD volume `Z_280796`. All hashes are in
`docs/evidence/assets.json`.

## Environment contract (identified so far)

- 70 Hz timer callback: counters advanced per tick.
- Main-loop passes: CPU-bound pace, min 1 tick. "Ticks per pass" is an explicit input
  (4 in the reference runs).
- RNG seed = `clock()` at `main` (0x00c0 in the reference runs).
- DPMI allocation addresses (pool at 0x40a000).
- Keyboard: scan codes for the INT 9 handler (key word and shift flags in the obj2 copy),
  delivered with the mouse events at the loop head or a dialog frame. (FUN_00047546 between
  subsystems drains the serial link's ring, not the keyboard.)
- Mouse: INT 33h position and event callback.
- Audio (src/game/ail.js): HDIGDRIVER / HMDIDRIVER facts installed into memory, XMIDI API
  answers, the .DIG driver call, the sound card's DMA clock (nominal 93 ms per half buffer,
  [approx]) and MIDI output through `g.env.audio`; the sample library, the Miles timer
  interrupt (200 Hz PIT, src/game/miles.js), the mixer (positions, status and PCM) and the
  XMIDI sequencer and sequence API (src/game/xmidi.js) are ported; the .MDI driver's timbre
  install answer (function 0x503) is environment.

Details: `docs/re/NOTES.md`.

## Verification commands

| Command | Level | What it checks |
|---|---|---|
| `npm test` | routine/segment | LZSS/JMP2 (every archive entry), the LEVELS/MAP parsers (all 36 maps), OPTIONS gamma, fade-from-black of gamma(PAL) equal to the captured VGA DAC (2 captures), terrain cells vs DOSBox frames (exact counts + negative controls), playfield viewport vs DOSBox loop-head frames (0 mismatching pixels on 6 full-palette passes + negative controls), the whole 640x400 frame incl. panels (0 px on 125 loop heads; panels alone with a selection; panel copy invariant on segmented passes and loop-head pairs), LE image vs live code, RNG, spawn routine capture, file layer uniqueness, CD hashes, the front end (first menu = menu.png pixel for pixel, every menu button with host input, film frames = oracle hashes, the VGA model changes no game memory) |
| `npm test` (long video runs) | frames / VGA / dialogs / mode switch / scenarios | the displayed picture and DAC of every level's whole strict run at every pass against the oracle, SVGA and VGA (frameslong1..5, vgalong1..5), VGA dialogs, Game Control's mode switch both ways, input scenarios mid-level (scenarios), the loading screen stepping (loadscreen); fixtures `local/captures/oracle/frames_long` and `vga_long` (docs/evidence/video-long.md) |
| `npm test` (display gates) | frames / DAC / memory / crashes | tests/unit/displaygates.test.js: the radar modes, right-button drag, destroyed factory, sprite list overflow (and its VGA crash), the VGA building panel, small font special characters, the middle button and Space with a held gun against the oracle (fixtures `local/captures/oracle/display_gates`, recipes in docs/re/NOTES.md "Display gates"); poke.test.js viewswitch-* |
| `npm run test:browser` | browser acceptance | Vite dev server + Chromium: Replay Level starts level 12 and runs strictly; boots without errors, the browser palette equals the DAC, the canvas terrain matches the capture (524/782 exact cells, the same count as the unit test), keyboard input reaches the view; the game page: Start, Esc through the films, the drawn menu on the canvas equals menu.png (outside the pointer), New Game clicked on the canvas, selection and move order, pause / quit dialog / leaving the level and New Game on the drawn menu again |
| `npm run verify` | all of the above + asset hashes | exits non-zero on any failure, skip or zero-test run |

## Verified scenarios

- `docs/evidence/scenarios/select_move.json`: select unit 0's squad (pass 200) and order a move
  (pass 205); full dumps 196..260, passes 200/205/230 segmented. Capture in progress/finished;
  used for the input/UI port.

- `docs/evidence/scenarios/level1_start.json`: level 1 at the scroll the game set itself
  (208, 924).
- `docs/evidence/scenarios/level1_topleft.json`: level 1 with the scroll **injected** to
  (0, 0) (conditional evidence: view position only).

## Level 1 playability (player input; docs/re/NOTES.md "Level 1 player input")

Method: random player input (tools/dev/fuzz_input.mjs, strict mode stops at the first gate; STRICT=1 EMITFILE=... turns a session into a scenario
that tools/dev/pscen.mjs, pi/cmp.sh-style runs and tools/dev/input_fixture.mjs compare with the Unicorn oracle), scripted scenarios
(tests/unit/scen.js, tools/dev/scen/*.mjs) and the browser test. "works [oracle]" = memory equal to the in-game oracle outside the classes
(tests/unit/inputscen.test.js fixtures in local/captures/oracle/input), "[static]" = translated from the listing, run strictly without a gate, not
compared (no oracle scenario reaches it), "gated" = stops in strict mode at the address named.

| player action on level 1 | state |
|---|---|
| click a soldier / the gun / the vehicle (kind 0x22, from pass ~4200), shift click, drag box, A, group hotkeys (Ctrl+n, n), double click | works (main's selection tests, input scenarios shift2 / box3 / listclick [oracle]) |
| selection lists: orders spread over formation slots, a squad leaving the list | move orders with spread [oracle]; a squad ending inside a list [static: needs combat past the danger mood gate 0x45c97] |
| move order on open ground, onto a flag (marker pointer 0x2d, order marker 0xac3), onto a building entrance / fort entrance cell, onto an object of type 0x1f, blocked target | open ground [oracle]; flag [oracle flag1 / flag2 when listed in meta.json]; building / fort entrance [static] |
| attack click on an enemy soldier, grenade throw at ground / building (pointer 0x19d0c, 0x68258 -> FUN_000726b1) | enemy soldier works (main, attack scenarios [oracle]); ground attack lists incl. class 0xf [oracle gatkf / gatkk], single squad [static] |
| orders for the gun (command 2 / 4, FUN_00072cbb, handlers 2 / 4), vehicle move / aim (vehicleAim 0x7b2e2) | [static]; the gun is unmanned at the start (+0x31 bit 4): its turret code (0x74ab9 / 0x76af4) is the simulation's gate |
| pointers of the selected unit class (soldier with / without grenades, gun, vehicle 0x22), over objects, markers, enemies, buildings | works [oracle: grenadeptr, plainptr, gunptr, vptr sweeps of the whole view]; kinds 0x24 [oracle], 0x26 / 0x20 [static], gun over a box record, vehicle over an own door [oracle] |
| order path (dotted, incl. attack paths in state 8 and the alternative chain) and its marker | works (main) + alternative chain / state 8 [static] |
| scrolling: edge hot spots, right-button drag (0x69740 / 0x695e8 / 0x6982d, pointer warp), radar click and radar scroll, minimap tooltip | works [oracle: rdrag; main's edge / radar tests]; there is no keyboard scroll in the original |
| panels and menus: unit / building panel, production menu, F1..F5, bottom bar, game control menu, pause, quit, save / load | works (main) |
| long session (select, move, radar, box, list order, right-drag, edge scroll, hotkey, A, pause, Space, more orders; 2600 passes strict) | tests/unit/session1.test.js; its first 590 passes equal the oracle (inputscen long1) |
| host: speed 70 Hz / ticks per pass, input latency, focus loss, pointer capture, right button | src/ui/input.js, src/ui/game.js; tests/browser/run.mjs "level 1 host" |

Closed by the input / order / pointer work (second pass; evidence in docs/re/NOTES.md "Player input gates closed", fixtures in
local/captures/oracle/input via tools/dev/input_fixture.mjs, scenarios tools/dev/scen/gates.mjs, fuzz1..6.mjs):
- the open fuzz divergence: the Shift state bytes were read at `[0xf4158] + S(offset)` without the 32-bit wrap (the DS-relative base is
  0xffe70ad0), so every Shift test of the edge hot spots, the radar click, F-keys, save-name typing saw "not held" [oracle: fuzz seeds 1..6 at 800
  passes equal the oracle, tests/unit/inputfuzz.test.js; the key / mouse delivery order was never the cause];
- 0x7306d (EDI of the caller = [0xf4158], [oracle norec]), the spread probe FUN_0006d4df stores nothing (fuzz4);
- 0x68113 fort camera banner [oracle banner]; ground-attack lists with class 0xf / 0xd (0x6d681, 0x6d6c1, 0x6d739; [oracle gatkf, gatkk]; the
  box / building probe 0x6d71f [static]); terrain class table of class 0xf / kind 0x26 units (FUN_00019e97 was duplicated with a gate);
- pointers: gun over a class 0x2b box record (0x1983d, level 9) [oracle boxptr2], vehicle over its own building door (0x197af) [oracle door15 /
  door15h], kind 0x24 [oracle kind24, repair24, box24: pointer, repair order 0x68537, box order 0x684ea, FUN_000731f2], kind 0x20 [oracle: kind20 / kind20free / kind20obj / crewout], kind 0x26 [oracle at the call: poke ptr26-* / click26-* / fire26-*];
- clicks / orders of kinds 0x24 [oracle] and 0x26 [oracle at the call: click26-building / -object / -ground] (orders.js click24 / click26, also as attack clicks), cursor type 5 over the
  selected gun (0x19cdb, 0x67f3a, order 0xd: [oracle: gunhover, gunhover2; the fort gun poked as manned and moved off the fort floor]);
- route planner failure 0x4bac1 (a full waypoint pool: CF, the results of the first and the last FUN_0004bd84 are not tested) [static];
- vehicle sessions of other levels (select, pointer sweep, two move orders) equal the oracle: level 9 jeep, level 3 kind 0x1e, level 14 kind 0x19, level 15
  kind 0x22 (jeep9, tank3, medium14, armour15); differential GEN fuzz sessions (tools/dev/fuzz_input.mjs GEN=1 STRICT=1 EMITFILE, the view moves
  delivered to the oracle as poke events, tests/unit/scen.js poke) on levels 2..13 (all mix, 600 passes) equal the oracle.
- 0x73041 beyond the marker order: nothing is gated there (flag1 / flag2 equal the oracle); 0x73113 (blocked target) is covered by scenario `blockedobj` [oracle] (`blocked` in block.mjs never reached it: the "no" pointer ends such a click).

Remaining gates for level 1: none of the simulation gates the input reached is open any more (the old list, 0x45c97, 0x57f0b / 0x57e4f, 0x850e9, the gun's turret 0x74ab9 / 0x76af4 / 0x76888, unit states
0x20 / 0x2c / 0x43 / 0x47, 0x629dd, 0x60a9d, 0x83192, is closed: "Late-level gates" above), and player input is closed (docs/re/NOTES.md "Level 1 whole games", "Level 1 input gates closed"; crew leaving, 0x194c4,
0x794af, gun against gun); the three static-only items are oracle-checked ("Static-only items under the oracle"): the command 5 / 0xfb for a boarded unit (0x46b88, 0x7587c: FUN_00075882 is NOP / RET; poke
boarded-*), a squad dying inside a selection list (0x75f1c; poke list-death-*), the type 0x24 end marker inside a type-0 building (0x4d43c; poke endmark24-*). The middle mouse button (0x18ed8) and Space with a held gun (0x18df1) are
translated ("Closed 2026-10-26"). Captures wanted: DOSBox: a gun manned by a soldier (a player-placed gun) and the click on it (cursor type 5, order 0xd: the oracle has it only
for the fort gun poked as manned, scenario gunhover), a crewed type-0x20 vehicle selected with the pointer over it (cursor 5) and the click (the crew steps out), a damaged vehicle ordered onto a repair bay's
door (the marker 0xacb and the speech). Unit states 0x3c / 0x3f / 0x48 / 0x4b: docs/re/NOTES.md "States 0x3c / 0x3f / 0x48 / 0x4b": 0x3c / 0x3f are the type 0x26 routine (translated; a kind no level creates),
0x48 and 0x4b are never stored (0x4b is not a state).

## Remaining gaps (audited 2026-10-26 against `g.unsupported(` in src/game: about 465 sites, and src/render: the loop-head renderer's own gates)

A strict run stops at a gate with `unsupported original code path at ADDR: ...`; `?demo` skips it and lists it. What is NOT done, by kind:

**1. Untranslated, not reachable in single player or by a normal player [static]**
- Multiplayer, the serial link and the replay / recorder (about 85 sites: every `[0xfe91e]` test, the Multi-Player set-up screen 0x519b1, level-start network messages, `[0x1a4709]` recording and 0x95d6e playback,
  the recorder icon 0x17da5 / 0x17ddb, Ctrl+D 0x184d0, the chat line `[0x11587b]`: only FUN_0004cdf9 / FUN_0004cc60 set it and those need `[0xfe91e]`, the kind buttons while it is edited 0x4cd87, the message records 0x1c4734: empty in every
  single-player state checked, Up / Down 0x43749). The double-size small font (`[0x1d5b1c]` = 1 / 2, 0x5bd39, 0x5bbf8, 0x5bdd6) is only switched on by FUN_00043280 (returns at once in single player) and by FUN_0004366e for the chat line.
- Debug displays: unit / object values (0x1aef7 / 0x2bcef), building debug bars (0x3f4e4 / 0x3f4f1), waypoint box 0x18cf1, sprite-memory debug bars 0x6a3fb, line-of-sight drawing 0x6cacd: their flags (0x11d638, 0xff376, 0x11d633, 0xff30f,
  0xff356; 0x11d636 has no writer at all) have only dead writers ("Frames" below).
- The building panel of the "placement preview" (EBP = 0x12345678: 0x25c9c / 0x26d0d / 0x26dc8): nothing loads that constant into EBP [static: the dword occurs only in the three comparisons and in FUN_00021b65's VRAM test,
  `MOV EBP` never takes it]. Not probed: the production panel's preview of a unit of type 0x24 (0x271c5; no item list of a campaign factory was checked for that kind).
- Environment and fatal exits (about 105 sites): boot options and DOS/4GW / Windows variants (boot.js), missing files, archives and languages other than English (0x139fe, 0x43ca3, 0x94239), a missing high-score or
  options file (0x8a50b, 0x13a6d), VESA / chipsets other than 0x1b and real-mode INT 10h variants (screen-vesa.js), Miles without a provider, debug trace logs and callbacks nothing registers (ail.js, xmidi.js: beat /
  prefix / timbre callbacks, channel locks, MDI event traps), a failed save write 0x8e3f3, the front end's idle time-out demo 0x55e20 (`[0xff312]`), Esc with `[0x1cd2f6]`, memory beyond DOSBox's low memory
  (`env.lowMemory`: 0x9c370, 0x85ded, 0x8353a, 0x9b9b0; typed `undefined`/gated where the original reads the real-mode vector table).
- Register leaks and counter wraps where the original reads a leftover and the port cannot know it (about 35 sites, [static] unless noted): the DL / CX / ESI / EBX of an early exit that nothing set (0x629dd without
  a CX load, 0x614f1 / 0x61eda / 0x57bf5 DL of FUN_00077515, 0x7b4a7 / 0x7b57b ESI, 0x4d374 / 0x4d2b3 order path leftovers, 0x74d7f / 0x74fc2 `[0x6593e]`), `DEC ECX / JNZ` wraps over
  constants (panel 0x2e741 / 0x2d4d6 / 0x2d2ac / 0x34679 / 0x33bc5, 0x6bf60) and a VGA box narrower than its left byte column (0x7fbc3): candidates for typed `undefined` outcomes, none reachable by input, and the particle sound's AX / BX candidates (0x82d00).

**2. Untranslated or unverified, and reachable by a player (the list to work from)**
- the followed unit's lock marker (0x5ebf9: `[0xf3de9]` set while nothing is selected, FUN_0004e4ac / FUN_00076213 write it; reachability not established);
- (none open from the random-input fuzz: see "Differential fuzz" below.)

**Differential fuzz (tools/dev/fuzz_video.mjs, 2026-10-26).** Random player input (pointer moves, clicks, right drags, F1..F5, A, Space, Delete, Enter) from pass 1500 of a level, port against the oracle at every loop head (pictures, DAC) and in memory:
SVGA level 9 seeds 18 / 19 / 28 (300 heads), levels 2, 12 (250), VGA levels 2, 12 (250): 0 differing heads; seed 1 of every level stops at loop head 122 in an in-game dialog (the port's `modal` result; 122 heads equal). Seed 18 found two things, both fixed:
the box marker's AX / BX (a [static]-only branch) and the group order check 0x7b60b (fixture fuzz_svga9_s18). Strict-port-only fuzz (no oracle) on VGA levels 2, 4, 9, 12, 17 and SVGA levels 2, 4, 12, 17 (30 seeds x 300 heads) reaches no other gate. Not run as a differential: other seeds, levels 5..8, 10, 11, 13..20.

**3. Gates of the loop-head renderer (src/render/*, 36 `unsupported` sites: the DOSBox snapshot tests and `?devstate`)** The live game never uses them: the simulation's own drawing code writes the video models (the radar-mode gate is gone).
They stop on: animated objects in view 0x49c18, a powered / producing / destroyed factory in view 0x4185b / 0x41343, a full sprite list 0x49bba and the object list overflow 0x49bb1, the combat effect drawers
(pixelFx, bullets, trails, projectiles, shwing), object name / cursor object / waypoints / messages, the low-res panel copy, right-button scrolling and the keyboard commands (loophead.js). The cases themselves are closed in the simulation
("Closed 2026-10-26" below).

**4. Translated but with weaker evidence than an oracle run [static] / [approx]**
- [static] only (no oracle scenario reaches them): the route planner's failure 0x4bac1, the move order onto a building / fort entrance cell, a single squad's ground attack, the gun's order words (commands 2 / 4),
  the order path's alternative chain and state 8, the multi-sample accumulation and clamping copy of the mixer, the random gun-placement search's DL / CX, the menu font's special characters
  (FUN_0005be6a, 31 characters), the second pan add of the VGA box fill (`[0xf3d41]` is 0 in the level), the middle button's deselect EBX (equal in three oracle scenarios), parts of the type 0x24 / 0x20 trip code listed in NOTES.
- [approx]: the OPL3 translation of the SBPRO2.MDI driver (no register recording), the sound card's DMA clock, the first frame after an in-game load, the pointer save-under at the clipped screen edge, the front end's
  frame waits (one 70 Hz tick of host time), the JV films played with Scenes On (not covered by the oracle), the front end's Load Game (port round trip only).
- Tick placement: the port applies a pass's ticks at swap_wait, the original asynchronously (one pass of speech-countdown skew, the fort pool's shade phase: "Verify phase 2").

**5. No real (DOSBox) comparison.** The oracle is the original's code under Unicorn with Miles stubbed; real DOSBox runs cover level 1 only (the verify phases). Never compared with a real run: levels 2..20 in play,
repair facility and factory completion, building destruction, a bridge shell, levels 16 and 18 late, a crewed type-0x20 burst, the production panel of a captured factory, the boarded tank's order cursor as frames,
a human (not scripted) game, the display gates below (oracle only), and everything under "Open follow-ups".

### Closed 2026-10-26 (display gates; docs/re/NOTES.md "Display gates"; tests/unit/displaygates.test.js, fixtures local/captures/oracle/display_gates)

| item | reachable by a player? | result |
|---|---|---|
| (a) radar mode buttons: units only 0x33669, terrain image 0x33bcd, zone outlines over the terrain 0x34681 | yes (three buttons beside the radar) | translated, SVGA + VGA, levels 2 and 5, 31 loop heads each: pictures, DAC, memory equal to the oracle; the loop-head renderer's gate removed |
| (b) low-res (VGA): building panel portrait (`[0xf4370]` RET) and the damaged building's planar box fill 0x7fb23 | yes (VGA mode, F3 / click on a building) | translated; aligned and shifted box, SVGA control: equal to the oracle (21 loop heads each); a random-input VGA fuzz finds no further gate |
| (b) loading a game saved in the other video mode 0x8a7e1 (FUN_000671f0) | yes (save in SVGA, SVGA Off, load) | translated, [oracle at the call: poke viewswitch-*, six scenarios incl. the clamps] |
| (c) unit / object / building debug displays (0x11d638, 0xff376, ...) | no: only dead key handlers write the flags [static] | stay gated (unreachable) |
| (c) right-button drag scrolling 0x695e8 / 0x69740 / 0x69836 | yes | already translated; now frame-level equal to the oracle in SVGA and VGA incl. the clamp at the map edge |
| (d) double-size small font 0x5bd39 / 0x1d5b1c | no: multiplayer chat only [static] | stays gated (unreachable) |
| (d) small font special characters 0x5c44d (font 0x1252), 0x5bde3 (font 0x12ea) | only with such characters in a drawn text (none in the English texts; save names accept letters, digits, '.', ',' and ' ') | translated from generated tables (the chains have 15 shadowed duplicate blocks); all 43 characters of font 0x1252 equal to the oracle in SVGA and VGA, font 0x12ea [static] |
| (e) animated objects in view 0x49c18, powered / producing factory in view 0x4185b | yes | the simulation draws them; frames equal the oracle in the long runs (coverage: factories on SVGA levels 2, 4, 8, 12, 16, 17, 18 and VGA level 2, animated objects on levels 12 and 18) |
| (e) destroyed factory in view 0x41343, sprite list full 0x49bba, object list overflow 0x49bb1 | extreme scenes only | poke scenarios equal to the oracle in SVGA (the list overruns its end word); in VGA the original dies at the swap wait's code check: typed crash (fatal error 0x15), screen and registers equal |
| (e) barrel pieces landing in view | yes (a barrel destroyed near the view) | closed earlier by the oracle poke scenarios (particle landing BX), mark `barrel:landsNearView` |
| middle mouse button 0x18ed8, Space with a held gun 0x18df1 | yes | translated: held gun (memory equal at the end of a placement run), re-select / deselect equal to the oracle in SVGA and VGA |

## Known limitations / approximations

- Keys and buttons whose original paths are not translated stop the strict game with the diagnostic (not a crash): multiplayer buttons and the chat line, Up/Down with a message line (no
  record exists in single player), the front end's idle time-out demo (the complete list: "Remaining gaps").
- Saved games: the first frame after an in-game load shows the rendered pass where the
  original shows the page left by the video mode switch [approx]; the front end's Load Game
  path is checked by a port round trip only (no oracle run of the front end).
- Pointer save-under: when the pointer is clipped at the screen edge, the buffer bytes it does
  not cover come from the host's last frame [approx, environment class].
- Front end in the browser: a frame wait of the original (retrace, swap, film clock) takes one
  70 Hz tick of host time [approx]; the loading screen of the level load, the teardown's picture and the
  Ctrl+R restart are frame-stepped (the fades yield per retrace, src/game/screen.js fn88eb2Frames, subsys/leave.js
  levelTeardownFrames, level.js loadLevelFrames; their code runs with g.env.frame unset, so the host takes one tick per
  retrace [approx, host: the original's waits are asynchronous]; tests/unit/loadscreen.test.js); Start is a host click.
- Leaving a level (host session only; the DOSBox replays are exact): the ticks of a dialog frame are taken at its swap
  (in the pause this loses the page copy's ticks to the level clock, 2 in pause120); the pixel
  inputs of the pointer save-under and the page copy come from the last rendered frame; the MIDI
  driver's heap image (withMdiImage) is not passed, so the front end's restart leaves the old
  sequence bytes where the original has the driver file (no game code reads them).

- Fade timing: in the game one step per main-loop pass (exact); the terrain viewer takes one per 4 ticks of 70 Hz.
- (The terrain-cell comparison of the first renderer, 524/782 exact cells, is historical: the whole 640x400 frame equals the oracle at every pass of the long runs.)
- The user-import path (static build) is not covered by the automated browser test yet.

## Frames (render core)

- Oracle video: tools/oracle/emu_m2.py has an SVGA model (`--svga`, validated on ~90 DOSBox frames, docs/evidence/playfield.md
  "SVGA model") and the VGA model drives the in-game VGA mode (`--vga --vgaswap --vgainit`, docs/evidence/vga.md).
- Port: `src/game/svga.js` (the 640x400 pages, `Session` option `svga`) and the VGA model `src/game/vga.js`
  receive the pixels at draw time from the simulation's own drawing code; the browser presents them (SVGA On: the
  model's displayed page, SVGA Off: the VGA picture doubled). The loop-head renderer (src/render/loophead.js) stays for the DOSBox
  snapshot tests and `?devstate` seeding.
- **Every pass of every level's run equals the oracle's video, in both modes** (docs/evidence/video-long.md): the displayed picture and DAC hashed at
  every loop head (`emu_m2.py --framehash`) for all 20 levels, SVGA to passes 1: 5416, 2: 4770, 3: 6287, 4: 5690, 5: 4140, 6: 5837, 7: 5300, 8: 4229, 9: 4341, 10: 6068, 11: 3415, 12: 5000, 13: 4606, 14: 5091, 15: 3599, 16: 5239, 17: 3923, 18: 4684, 19: 5158, 20: 3376 (the strict stops of the merged main, level-end
  stops minus 60; level 6 to 5837: from pass 5871 a text row at the top (255..359, y 11) differs; level 18 to 4684: from pass 4694 an effect of 8..23 pixels around (219..239, 120..143) differs, see below) and VGA to 1: 5730, 2: 5600, 3: 6319, 4: 2434, 5: 4700, 6: 5940, 7: 4830, 8: 5220, 9: 5700, 10: 6950, 11: 5573, 12: 5061, 13: 3434, 14: 5093, 15: 3599, 16: 4341, 17: 3773, 18: 4854, 19: 3856, 20: 3346 (level 4 to its
  old stop, level 20 to 3346: from 3358 an effect blob of ~20-36 pixels around (102..128, 21..41) differs for seven passes, open), sampled
  pictures pixel by pixel, and the memory at the stops where it classifies (the stubbed-Miles bytes of docs/re/NOTES.md "Economy" are classes).
  tests/unit/frameslong1..5.test.js, vgalong1..5.test.js. The dense short runs stay (frames.test.js, vga.test.js). Found and fixed by the
  VGA long runs: the VGA sprite core reads the remap table 0xd0008 from game memory, which the original's colour function has just written; the
  port wrote it at the end of the draw (Draw.colour now commits at once in VGA), two pixels of the "hardware manufactured" bar showed the
  previous team's colour (levels 12, 17 and many more, from passes 1815..5248 on).
- Closed (video): SVGA level 18 from pass 4694, VGA level 20 from 3358 and SVGA level 6 from 5871 were the missile trail angle (EBP + 0x18 = 0x18134c) and the speech path: per-pass pictures + DAC equal the
  oracle's to SVGA level 6: 6116, level 18: 5400, VGA level 20: 5209 (tests/unit/lateframes.test.js, docs/evidence/video-long.md "Late parts"). The long-run fixtures keep the earlier caps (CAPS in tools/dev/mkframes_long.mjs
  / mkvga_long.mjs).
- Input in the middle of a level (tests/unit/videoscenarios.test.js, SVGA level 2 and VGA levels 2 and 5 at pass 1500: select all (A), a move order, a drag box, a radar press and drag; 140 loop heads each,
  pictures hashed per head, memory at the end): equal. Found and fixed by it: the SVGA drag box and order-path dots were written without their colour into the SVGA model (the dotted rectangle was
  missing from the displayed frames; hud.js drawDragBox / order path callbacks); the own-fort-area pointer test FUN_00029090 (0x290fd) is translated. The SVGA level 5 script (click at screen 200,150
  after pass 1500) once diverged in the simulation (unit 4's words +0x4c / +0x4e / +0x50 by 0x20 at loop head 9); it does not reproduce on the current tree (all 140 loop heads and the memory equal:
  docs/re/NOTES.md "Late-level divergences bisected"). Right-button drag scrolling is not in these scripts (it is oracle-checked in memory: input scenario rdrag).
- In-game dialogs in VGA mode now run (menu, pause, quit, save / load start; pointer save-under 0x81056, swap 0x81712 with the dialog's AL):
  menu, pause and quit frames equal the oracle (tests/unit/vgadialogs.test.js; docs/evidence/vga.md). Game Control's SVGA Off / On inside a
  level works in both directions and equals a dual-model oracle (`emu_m2.py --svga --vga`, tests/unit/modeswitch.test.js).
- VGA show_resource (0x1b22c, debug byte) and the VGA text call 0x4421f are translated (tests/unit/vgaextra.test.js); the VGA radar blit
  0x5b8eb is dead code [static]; the radar click / scroll in VGA equals the oracle.
- Ported on the way: production rings (shared with the UI agent's translation), the building-top sound, the computer-voice
  messages at 0x40c5f / 0x456a7 / 0x78411, the animated objects' frame wrap (FUN_00084f8f blast, FUN_0004a03f, 0x7e1e0); strict stops moved
  (level 4: 1036, 9: 666, 20: 516, ...).
- Palette fades: the game's fade state machine runs once per pass in the level (exact: the DAC equals the oracle's at every frame);
  the terrain viewer's fade now steps once per 4 ticks of 70 Hz, not once per animation frame.
- Presentation in the browser: the loading screen, the level-start fade of its picture, the teardown picture and the Ctrl+R restart are stepped
  frame by frame (tests/unit/loadscreen.test.js; one host tick per yielded retrace [approx, host]); while the hardware is in the VESA mode the
  front-end presenter shows the level's SVGA pages (`Vga.active`), the DAC shown is env.video.dac. Browser checks added: P in VGA mode, Game
  Control's SVGA Off in a running level.
- Debug displays and right-button scrolling (checked 2026-10-26): the unit / object value displays (0x1aef7 / 0x2bcef), the building debug bars (0x3f4e4) the line-of-sight debug drawing (0x6cacd) and the sprite-memory bars (0x6a3fb) are behind the
  flags 0x11d638 / 0xff376 / 0xff356 / 0xff30f, whose only writers are NOT instructions (0x18736, 0x186bc, 0x19efa, 0x19f10) inside blocks of key handlers (0x1869b..0x18758, 0x19efa..0x19f1b) that no jump, call or table reaches
  [static: tools/xref.py has no fixup reference to any entry of the blocks, a capstone sweep of the code object finds no branch into them]; the flags are 0 in the initial image and lie in no block of the saved-game
  format (src/game/subsys/savegame.js STEPS), so they stay 0 in the original and the gates are unreachable code. Right-button drag scrolling (0x695e8 / 0x69740 / 0x6982d) is
  translated (src/game/subsys/tail.js) and equal to the oracle in memory [oracle: input scenario rdrag, docs/re/NOTES.md "Level 1 player input"] and in pictures + DAC in SVGA and VGA [oracle: tests/unit/displaygates.test.js rdrag_*]; only the loop-head renderer (src/render/loophead.js) still stops on it.
  The pointers for selected vehicles and other unit classes (0x19579 etc.) are translated (docs/re/NOTES.md "Player input gates closed").
- Captures wanted (DOSBox, only to cross-check the oracle video models, which agree with ~90 SVGA frames and the verify phases' frames): a level 12 / one per planet SVGA frame with units, the radar with a production
  ring (level 4 near pass 330), the first frame of a level, the loading screen; Game Control switching SVGA Off then On in a level (frames + DAC of the first 14 loop heads after each switch); a drag box in SVGA at
  a mid-level pass (the dotted rectangle, colour (team << 4) + 0x15) and an order path. (Captured: the VGA-mode level frame + DAC at a known head, the VGA menu / pause / quit frames with the DAC.)

## Next steps

The campaign (levels 1..20) runs to its level end in strict mode, level 1 can be won and lost by scripted play, and the original's crashes are typed outcomes. What is left is the "Remaining gaps"
section above (multiplayer, environment fatal exits, register leaks, a few player-reachable branches, [static]-only evidence) and the DOSBox captures under "Open follow-ups".

## Open follow-ups: DOSBox captures still wanted

None of these blocks a translation: each would replace oracle-only or [static] evidence with a real run. Captured since the lists below were first written
(docs/re/NOTES.md "Verify phase", "Verify phase 2"): a real level 1 win by script with the results screen picture + DAC and `\hiscore\hisc.dat`, the defeat and its mission report,
the first computer-player planning pass (p289), the fort gun's kill and the fort pool frames, the grenade squad's pointer shapes, the in-game menu, pause sign and quit box in SVGA and
in VGA mode with the DAC, F1..F5, the radar scroll, a move order and the walk to the enemy. Still wanted:

- Front end: screenshots + DAC of the High Score screen, the Replay Level dialog, a film frame at a known JV frame counter, the menu with pressed buttons, the loading screen; a run with a real saved game
  (save in the level, then Load Game from the front end) for the front end's load path (the in-game save and load are checked against the oracle only).
- In-game UI: Game Control (gamma change: DAC), Sound Control (volume change: Miles calls), a save in the level (the SAVE0.Z file from DOSBox) and its in-game load, the radar tooltip and a production ring (radar
  pixels), the pointer at the bottom edge (save-under buffer), a gun produced and placed (open ground, after two invalid clicks with the grid, on a fort tower); a VGA-mode level frame + DAC at a known head;
  the key latency of a dialog (an Esc in the menu: frames until the Cancel button shows).
- Leaving a level: Ctrl+Q from the pause (exit code 0x2b), quitting while a sample plays (tools/dosbox/capture_quit.py takes a variant name; the replay harness tests/unit/quitreplay.js handles any capture it writes).
- Miles: a capture_run variant recording the slot-2 timer accumulator (live 0x342154) at every stop (docs/re/NOTES.md, Miles timer); a stop right after a mix of two samples at once (the multi-sample accumulation and
  the clamping copy are [static] only); a DOSBox OPL register recording of level 1 to check the SBPRO2.MDI translation register for register.
- Code-object variables outside the capture range (0x466a7, 0x88871/3) are unchecked; captures before 2026-10-18 (and still capture_call / capture_scenario) start at 0x2ce000, so the code object (obj1 at live
  0x21f000) is neither an input nor checked there (capture_pass.py starts at 0x21f000: recapture p000 / p001 / p200 with it when segment-level evidence for code-object state is needed).
- Combat (DOSBox frames and dumps every pass): a combat880-like run with the view on the fight (frame 300's 925 px; bullets / grenades / smoke / explosions / craters inside the viewport: the effect pixels are
  [oracle] only); a vehicle fight with tanks / APC / missile launcher on level 17 (pass ~1812..1850: shell FUN_00058255, missiles FUN_00059561, trails); level 8 pass 560..580 (vehicle fire at the order point,
  explosion damage to a building 0x3f7fb) and level 12 / 13 pass 419 / 322 (rocket soldier state 0x15, FUN_00075b38); a soldier going down (state 0x44, level 14 pass 577); a tree / rock destroyed by an
  explosion (0x442f8, level 8) and an object destroyed (0x839f8, level 17 pass ~390); a vehicle destroyed by a bullet (0x5a4a3) and by a blast (0x850e9); gun fire (0x76888) on level 3 pass ~2970 / level 9 pass ~1743;
  blast damage to units (0x852b8 / 0x85086), a wreck on blocked ground (0x7882e), a soldier killed by an explosion (0x84827 body parts), state 0x42; a crewed type-0x20 vehicle firing its burst at the ground.
- Attack orders and fire: an attack order given by the player to a unit within 32 pixels (the near branch 0x7aeb6) and to a position (0x7b12d, +0xd80) with a grenadier, a flamer (+0x79 = 0xf) and a sniper (0x10)
  in the group (states 0x31 / 0x41 / 0x13, FUN_000751eb); a gun attacking (0x76af4) with a group target; the losing commentary at level time 180 s and the winning taunt (>= 75 % territory); a fire jet impact with
  DH of the caller's EDX at 0x58c76 (taken as 0); a gun manned by a soldier (a player-placed gun) and the click on it (cursor 5, order 0xd), a crewed type-0x20 vehicle with the pointer over it and the click, a
  damaged vehicle ordered onto a repair bay's door (the marker 0xacb and the speech); a tank boarded and ordered (the order cursor and the speech as frames).
- Movement (to verify the [static] ports): a robot (vehicle) blocked by an enemy vehicle within 0x20 px ([0x13b658] set: the 0x79af1 back-off), a parked vehicle next to a moving one (FUN_000570f1 / FUN_000571ac),
  the pathfinder's no-way path (a leader with an unreachable target, FUN_0004a2ba), a soldier ordered to an attack target through a group (0x4b64b), a vehicle running over a soldier (0x57e4f / 0x57f0b), a soldier
  entering a vehicle while following it (+0x62 bit 5, FUN_00062c26).
- Economy (the evidence is the oracle with poked states; the verify phases could not reach them): a repair facility run in a real level (levels 11..19 have type-0 buildings: a damaged vehicle driven onto the bay
  cell, the entry voice, the repair steps, the send-off, with the screen and DAC); the vehicle factory finishing a vehicle with the factory in view (the sprite blitter's ESI left in [0x136354] at FUN_0004fb02, an
  oracle-environment class); a building destroyed in a real fight with its debris trail recorded and then rebuilt; the computer player placing a gun by the random search FUN_0009c707; the production panel of a
  captured vehicle / robot factory with the item list; a bridge destroyed by a shell (frames and the speech); levels 16 / 18 after 2900 / 7100 passes.
- Other: a start_random spawn; a death particle burst and damaged fort; a sample start with AIL returns; detail level 3 birds.