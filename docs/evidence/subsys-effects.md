# Main-loop subsystems: effects, critters, weapons in flight, forts, sound

Modules in `src/game/subsys/` (all registered from `index.js`):

| module | content |
|---|---|
| `effects.js` | animation, background_animation, change_cycled_colours, destroy_forts, play_delayed_effects |
| `sound.js` | sample layer 0x22780.. and the Miles (AIL) boundary `g.env.audio` |
| `fxcommon.js` | RNG call forms (0x6f2ec, 0x6f329, full-EAX results), code-pointer callbacks, sprite-list room check, sector unit list 0x776ce |
| `critters.js` | do_animals, critter spawn 0x85c8b (+ dust callbacks), stationary effects (spawn 0x2c3ab, do_stationary_effects) |
| `random.js` | start_random with every tileset spawn chain and its critter callbacks |
| `birds.js` | do_birds, bird spawn 0x87d60, feathers 0x6b236 |
| `particles.js` | do_pixel_fx core, particle spawn 0x6beaf and init routines, projection 0x6c7bf |
| `fx.js` | do_explosions, do_exhaust_fumes, do_sand_spurts, do_missile_trails, fort_doors, unit box list 0x6381d |
| `weapons.js` | do_bullets (movement, range, hit tests), do_projectiles (outer loop only) |
| `fort.js` | do_fort_fx, do_fort_sequence, smoke 0x2c251 |
| `speech.js` | do_repeated_sounds, random_atmosphere, monitor_speech, monitor_box_speech, speech request/start |
| `shwing.js` | play_shwing (state effects) |

## Segment verification (p200, idle level 1)

`tests/unit/segments.test.js`; every case byte-exact under the standard exclusions (stack,
sound-ISR regions, 70 Hz timer counters). "Gate" means only the early-out branch named in
the test comment runs in p200: the case proves no throw and no stray write, nothing more.

| site | fn | subsystem | what p200 exercises |
|---|---|---|---|
| 0x14a87 | 0x1a900 | animation | full routine (0xfe92e, 0x1c5420/4, 0xfe91b, 0xf3d07, 0xfe988, 0xfe92d) |
| 0x14d8f | 0x1a96b | background_animation | entry walk, start delays, frame countdowns, frame advance into map planes, neighbour cells, 0x13c96e from FUN_00082d00. Not reached (coverage): even-pass delay countdown, end-of-list delay reload, the water sound trigger |
| 0x15b34 | 0x872db | do_animals | measured with --experimental-test-coverage: wait countdown, sprite-list writes, sector list + scare box (no unit inside), speed tick, frame range, step move, step tick, nest test (no hit), idle/turn decisions with RNG, turn loop (cell test). Not reached: frame callbacks, forward/reverse end of animation, water splash, homing (bit 0 of +0x35), units-near and bird-near hits, kind-1 death + dust, out-of-range retry, chain records |
| 0x15c56 | 0x85e1a | start_random | first draw only (rand 1..100 > 10, 0xf40c0 = tileset) |
| 0x15a6c | 0x2be21 | do_stationary_effects | list walk (no active effect) |
| 0x15b94 | 0x87e8c | do_birds | gate (detail 0xff36d = 1) |
| 0x15939 | 0x841a3 | do_explosions | list walk (empty) |
| 0x1599d | 0x7e34c | do_exhaust_fumes | list walk (empty) |
| 0x159ff | 0x59e01 | do_sand_spurts | list walk (empty) |
| 0x15bf2 | 0x83850 | do_fort_fx | four fort tables walked; no damage, no active record |
| 0x15de1 | 0x6c1b4 | do_pixel_fx | camera globals, pool walk (empty) |
| 0x15e3f | 0x59f76 | do_bullets | list walk (empty) |
| 0x15ea0 | 0x1a8f1 | destroy_forts | gate (0xfe932 = 0) |
| 0x15f05 | 0x59465 | do_missile_trails | list walk (empty) |
| 0x15f67 | 0x5896f | do_projectiles | list walk (empty) |
| 0x160f6 | 0x135d9 | fort_doors | odd pass, door step 0 |
| 0x1615a | 0x1267b | do_fort_sequence | no sequence running |
| 0x161bd | 0x3eb7d | play_shwing | no slot, guard 0x10cd23 = 0 |
| 0x167ad | 0x19f44 | do_repeated_sounds | no flag, nothing playing |
| 0x16815 | 0x1a1d0 | play_delayed_effects | bare RET |
| 0x16877 | 0x43f9a | monitor_speech | pending request 2 while speech state 0: return |
| 0x168dd | 0x44153 | monitor_box_speech | no box: return |
| 0x16942 | 0x46672 | random_atmosphere | flag byte 0x466a7 (code object) = 0 |
| 0x17724 | 0x1a887 | change_cycled_colours | gate (0x11d634 = 0xff) |

Negative controls (must produce a diff): 0xfe988 off by one before animation; a frame
countdown byte (0x15f118) flipped before background_animation; RNG state 0xf3cdf and a
critter wait word perturbed before do_animals; the first fort-0 effect record marked active
before do_fort_fx.

Harness notes:
- Single-store markers (only [0x11d530], only when [0xfe91e] = 0) are handled by
  `marker()`/`SINGLE_MARKER` in `src/game/pass.js` (main 73ada07); this branch first found
  them independently by a listing scan (44 markers).
- The segment of the last step (0x17724) runs into the tail: the pass counter (0x17729), the
  keyboard drain (0x1772f) and the marker of 0x49072 (0x1774a). The shared harness stops at
  the next STEPS entry, so the test applies them.
- The test environment's audio provider throws on any Miles call (no idle segment reaches
  the driver), so a future path change that starts a sample cannot pass silently.

## Translated, not exercised by p200

Line coverage of the p200 cases (node --experimental-test-coverage): critters.js 50 %,
effects.js 71 %, random.js 28 %, sound.js 45 % (only nearView/panToScreenX entry), the other
modules mostly list walks.


Everything in the modules beyond the paths in the table: background_animation's sound
trigger and delay reload, do_animals' death/dust/callback chains, start_random's spawn
chains (all tilesets), do_birds, stationary effects, explosions (drawing, frames, blast on
critters, unit list), exhaust/sand/trails, particles (spawn, projection, motion, expiry),
bullets (movement kinds 0/2/4/6, range, terrain/critter/unit hit tests, impact spurts and
dust), fort effects (activation, frames, smoke), fort sequence steps 2/0xf/0x10/0x11/0xaa,
speech request/start, repeated sounds, play_shwing (part copy, state writes, sounds,
completion), colour cycling, destroy_forts.

## Unsupported paths (stop with g.unsupported)

| where | why |
|---|---|
| explosion blast on units 0x843fe/0x84424/0x844c6 | damage, kill, attribution: unit logic |
| bullet hits a unit 0x5a3f4 | damage: unit logic |
| do_projectiles per projectile 0x5898f | prologue 0x58d97 calls 0x62979 (unit reaction), impact 0x82e0c, unconditional rotozoom draw |
| fort effect explosion 0x82c83 (0x82e0c) | damage at a point: unit/building logic |
| fort sequence step 3 0x13495 (0x63fa7) | fort blast damage |
| teamDefeated unit deaths 0x1a86e (0x604cc) | unit logic |
| fort sequence end 0x126d8 | longjmp to the end-of-level sequence 0x1a3a5 |
| bird scares soldiers 0x8885f (0x62979) | unit logic |
| play_shwing gun completion 0x2589d (`[type table 0xd6120 + 0x36]`) | per-type building routine |
| play_shwing with >= 0x28 parts | JMP 0x646b7 |
| speech file load 0x2ce77 (FUN_0002375e) | file I/O into sample slot 0, then Miles |
| draws (particles, missile trails, bullets, shwing parts) | draw-time memory effects not modelled: SVGA bank variable 0x1e6652 (FUN_00037bb1), colour slot remap 0xd0008/0xff324, rotozoom scratch 0x1e6898, 0xd052c/0xf4130 consumers |
| missile trail angle from the caller's EBP+0x18 | register leaked from the previous subsystem |
| particle expiry routines other than 0x6c05a (0x6a8dd, 0x6b2fa, 0x6b734, ...) | not ported (call 0x82e0c / 0x85003) |
| unknown code callbacks | `callCode` stops with the static address |
| multiplayer branches | out of scope |
| LOOP/DEC-JNZ with a zero count | would loop 2^32 times |

## Environment interfaces

- `g.env.audio`: the Miles API, one method per AIL call the game makes
  (`allocateSampleHandle(dig)`, `initSample`, `setSampleAddress`, `setSampleType`,
  `setSamplePan`, `setSampleVolume`, `setSamplePlaybackRate`, `setSampleLoopCount`,
  `startSample`, `endSample`, `releaseSampleHandle`, `sampleStatus(h)`). Inputs the game
  reads: the HSAMPLE (stored in the channel table 0x1e47ac; reference value e.g. 0x84c038)
  and the sample status (2 = done). The API nesting counter 0x1fc5e4 is incremented and
  decremented as by the wrappers; the debug log flag 0x1fc5d4 must be 0.
- `g.env.video.setDac(index, r, g, b)`: DAC writes of change_cycled_colours (output only).
- `g.env.lowMemory.u16(addr)`: spawn sites that pass EDI/ESI = 0..4 read the real-mode IVT at
  linear 0. Reference setup: word 0x1060 at linear 0 (INT 0 vector F000:1060), identical in
  three runs (l1s_runA/B/C tick0.mem). Proposal: initialise linear 0..0x400 of the port's
  Memory from that fact instead.
- Timer input: speechStart copies the 70 Hz counter 0xf3f13 into 0x129dac.

Not modelled: Miles' own HSAMPLE structures (sound block 0x84c000.., inside the capture
range and not excluded). Any capture where a sample starts needs those writes excluded with
a documented reason or modelled.

Code-object bytes used as variables (outside the capture range, so not verifiable by
segment diffs): 0x466a7 (random_atmosphere flag, set by the loop head), 0x88871/0x88873
(do_birds soldier test).

## Captures needed

1. p201 segmented (next pass after p200, 0xfe91b = 0): even-pass branches of
   background_animation (+5 delay countdown), explosions/exhaust/sand frame advance,
   fort_doors no-op path.
2. A level-1 pass shortly after start_random spawns (desert, tileset 0): needs a pass where
   the first draw is <= 10; any pass whose segment at 0x15c56 changes 0x182f54.. qualifies
   (record the low-memory word too).
3. A combat pass with explosions, bullets and sand spurts on screen (segment captures at
   0x15939, 0x159ff, 0x15e3f, 0x15de1) and one with explosions off screen (no draw boundary).
4. A pass with a particle burst after a death (0x15de1) and one with the fort damaged so
   0xf3d2d - 0xf3d2b passes a threshold (0x15bf2).
5. A fort-capture sequence: passes at steps 2, 0xf, 0x10, 0x11 (0x1615a) and the following
   destroy_forts/change_cycled_colours segments (0x15ea0, 0x17724; DAC values too).
6. A pass where a sample starts, with the per-call return values of
   AIL_allocate_sample_handle and AIL_sample_status recorded (e.g. background_animation on a
   water level, do_repeated_sounds when water comes into view).
7. Detail level 3 (0xff36d = 3) with birds enabled for do_birds.
8. A gun/building completion (play_shwing step 7 and step 1).
9. Linear memory 0..0x400 (real-mode IVT) of the reference setup (already in the l1s tick
   dumps; a formal capture would make it a fixture).
