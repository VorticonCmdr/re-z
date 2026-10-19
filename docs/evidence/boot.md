# Boot path (LE entry 0x9ebb0 .. main 0x137b8 .. start level 0x5637a)

Port entry points: `bootToMain(g)` in `src/game/boot.js` (LE entry to the game's main);
environment model `src/game/dos4gw.js`. Test: `tests/unit/boot.test.js`, exclusions
`tests/unit/boot-exclusions.js`.

Evidence level: **routine/segment comparison** against the DOSBox boot capture
`local/captures/calls/boot` (tools/dosbox/capture_boot.py): `call0.in.bin` = memory at the first
execution of 0x137b8, `call0.out.bin` = memory at the first execution of 0x5637a, both over live
0x2ce000..0x860000. The comparison starts from `buildMemory(ZED.EXE)` (not from a capture) plus
the environment's initial memory, in strict mode.

## Milestone 1: hand-over to main entry

Code path (static addresses):
- `0x9ebb0` JMP to Watcom cstart `0x9ec28`, DOS/4GW branch (INT 21h/FF00h with DX=0x78 answers
  AL != 0; INT 31h/0006h DS base 0). It copies the command line (leading blanks skipped) and
  the program name to 0x1ff630, zeroes only the first 4 KB of BSS (DOS/4GW zero-fills the rest).
- `0xaa9f0` runs the init table 0x149344 (10 entries, 6 bytes: type, priority, routine): the
  entry with the lowest priority, the *last* one on ties (JA skip), each marked done (type 2).
  Order: 0x9f024 (8087), 0xaadd1, 0xb6d3d, 0xba7a4, then the priority-0x20 entries in reverse:
  0xab5ee (DBCS table, real-mode INT 21h/6300h), 0xb6639 (stream list), 0xb623c (environment copy
  into the heap), 0xaab16, 0x9ee88, 0xaa0bf (startup time for clock()).
- `0xaa9a0` __CMain, `0xb6cae` (DPMI 0600h lock of the DS reload stub), C main `FUN_0001001f`:
  getcmd into 0x1a4608; language FUN_0001ad91 (/ENG /FRE /GER /SPA /ITA, default 1;
  FUN_0001ae4f restarts a partial match without re-testing the current character);
  FUN_0001248a Windows check (INT 2Fh/1600h, then the DOS version); getenv("NAME");
  FUN_000651ee (signal handlers, exception handlers 6/0/0Eh/0Dh, the setjmp of FUN_00011795
  whose buffer 0x1deb1c holds the registers of the call site); FUN_0001171a getcwd into
  0x1dea9c; FUN_000113e0 chdir home; FUN_0008224b (BIOS mode into 0xfe969, text mode 2);
  FUN_000381cb VBE 4F00h through the SVGA library buffers 0x1e6490/0x1e64fe/0x1e6530 (DOS block
  segment 0x9b0 / selector 0x1c8 from FUN_0003808e); the options /RAM /COM4 /NOUV /PRSYNC /YESUV
  /VER /CD; with /YESUV the UniVBE install FUN_0009d630; its message on stdout; CALL 0x137b8.

### Result

| test | start | compared with | differing bytes | hidden by class |
|---|---|---|---|---|
| main entry | buildMemory + DOS/4GW free memory | boot call0.in | **0** | univbe 248, crt 159, stack 638, heap 10306 |
| negative controls | startup time +1 / no /yesuv / one free-memory marker cleared / VBE info byte | as above | > 0 (marker: exactly 4) | |

Before porting, image vs capture differed in 12564 bytes.

### Method

The Unicorn oracle `tools/oracle/emu_boot.py` runs the original from the LE entry on the
relocated image with a modelled DOS/4GW (selectors 0x28 PSP, 0x30 environment, DPMI answers
from `local/traces/dpmi.json`) to 0x137b8. With the environment values below it reproduces the
capture except the startup time, DOS/4GW's free-memory markers and the stack. Its `--attr`
attribution assigned every changed byte to a writer function; game-referenced bytes are ported
in boot.js, run-time/UniVBE internals are excluded by class.

### Environment inputs (src/game/dos4gw.js)

| input | value | evidence |
|---|---|---|
| environment strings | COMSPEC=Z:\COMMAND.COM, BLASTER=A220 I7 D1 H5 T6, PATH=Z:\;y:\dos | [obs] l1s_runA tick0.mem linear 0x1db0; the heap pointers 0x143e90/0x143e94 (count 3, size 63) agree |
| PSP command tail | "  /CD:D /yesuv" (14 bytes, two leading blanks) | [obs] tick0.mem PSP at 0x1e60; 0x1a4608 |
| DOS version | 5.0 | [obs] 0x143e87 |
| PSP / environment selectors | 0x28 / 0x30; GS = 0x20 | [obs] 0x143e5c, 0x143e85, main-entry registers |
| initial ESP | 0x401610 | [obs] 0x143e4c/0x143e64 |
| BIOS video mode | 3 before the game sets 2 | [obs] 0xfe969 |
| DPMI 0100h | 0x100 paragraphs -> segment 0x9b0, selector 0x1c8 | [obs] dpmi.json #1 |
| VBE 4F00h | VESA 2.00, OEM C000:0178, modes C000:0100, 64 x 64 KB, rest 0; FLAGS 2 in the call structure | [obs] 0x1e6530, 0x1e651e |
| startup time of day | 0x5b619d hundredths (16:38:07.65) -> 0x1fe14c | [obs]; differs per run (explains the "unknown run-to-run" 0x1fe14c of the level-init notes) |
| DOS/4GW free memory | dword 0x5AF00FA5 at offset 0x3ff0 of every 16 KB page 0x407ff0..0x85fff0, headers at 0x40a005 (f6 0b = 0xbf6 free pages) and 0x40aff4 | [obs]; 177 of 279 markers survive to level_load |
| UniVBE install | result 0 ("UVBELib successfully installed the driver") | [obs] message; the driver's real-mode initialisation probes the S3 chip and is not modelled |
| real-mode vectors seen by UVBELib | INT 10h F000:1340, INT 2Fh F000:14E0 (DOSBox), after install 0AB1:1127 / 0AB1:11E9 | [obs] 0x143b9c, tick0.mem IVT |

### Exclusion classes (tests/unit/boot-exclusions.js)

| class | ranges (static) | hidden | reason |
|---|---|---|---|
| univbe | 0x143b8c+0x18, 0x143ea4+0x3c, 0x1fc3e8+0xa8, 0x1fdb0c+0x23e | 248 | UVBELib, its PM helper and text console (SciTech library linked at 0x9d210..0x9dd44, 0xa6e00..0xa8c80): environment |
| crt | signal table, FILE table, start-up variables, saved vectors, FPU hooks, init-table marks, stream list, argv copy | 159 | Watcom C run-time internal |
| stack | live 0x3fd64a..0x401630 | 638 | stack |
| heap | live 0x402000..0x40a000 | 10306 | Watcom heap (UniVBE driver image, stdio buffers) |

xref check: no fixup site below 0x9cf00 (game code) targets any excluded range, except that the
game passes the address &__iob[4] = 0x143ca0 to fprintf (debug output, 0x295fa..0x2a1e5).

## Milestone 2: main entry to the start-level function

Port: `mainInit` (0x137b8..0x13ae4) and `mainLoopHead` (0x13ae4..JMP 0x5130d) in
`src/game/boot-main.js` / `boot-sys.js`, the JV film player in `src/game/jv.js`, the front end
0x5130d..0x55e16 in `src/game/frontend.js` (menu screen FUN_00055edf, the per-frame menu loop
0x5159c, the hot spots of table 0x13825c, the options panel FUN_00050ddb and its text renderer
FUN_0005665f, New Game FUN_00055cec). `src/game/bootlevel.js` chains everything:
`bootToLevel(env, levelNo)` = buildMemory -> bootToMain -> mainToLevelCall -> loadLevel ->
startLevel. Only level 1 (the New Game level) is reachable with the reference input; other
levels stop with `g.unsupported`.

### Result (tests/unit/bootlevel.test.js)

| comparison | start | compared with | differing bytes outside the classes |
|---|---|---|---|
| start-level call | boot `call0.in` (main entry) | boot `call0.out` (CALL 0x5637a) | 0 |
| chain | ZED.EXE (buildMemory) | `level_start/call0.out` (main-loop head 0x14741) | 0 |

Bytes hidden per class, start-level call: crt 10, stack 669, heap 20617, timer 49, eob 3,
ail 178, ailheap 37, univbe 0. Chain: univbe 248, crt 163, stack 2170, heap 13567, timer 52,
eob 3, ail 186, ailheap 37, and only by the level comparisons' `chain` ranges: 21 bytes of
the JV player state 0x1e0f68 (the level_start capture's run read its last film to another
frame) and 2 bytes of the start-up time 0x1fe14c. The test also
asserts the DOS model at the start-level call: handles 0..6 busy, SPRITES.RSC on 5, the AIL
drivers' file on 6, C:\Z current (D: is \z after the boot's last directory switch).

Negative controls: the RNG seed (clock() at main + 1), the New Game click one menu pixel to the
right (still on the button: only the event state differs), the E_intro key one frame earlier
(film state and JV buffers), one more busy DOS handle at the hand-over (the DOS model check),
an input event whose condition never comes true (the input driver throws after 2000 frames
without delivering instead of hanging), and the RNG seed in the chain.

### Method

`tools/oracle/emu_m2.py` (Unicorn; dev tool only, never used by tests) ran the original from
the captured main entry to 0x5637a with rule-based DPMI, AIL stubs and the scripted input; its
snapshots at 0x13ae4 and 0x5130d and its end state were diffed against the port stage by stage.
Two runs with different key timing (r3/r5) separate timing from logic.

### Environment inputs (beyond milestone 1)

| input | value | where |
|---|---|---|
| clock() at main = RNG seed | 0xc0 [obs] | `DOS4GW_REFERENCE.clockAtMain` |
| VBE ModeInfoBlock of mode 0x100 | 44 non-zero bytes [obs], identical in boot and level_start captures | `dosboxVbeModeInfo()` (screen-vesa.js) |
| retrace calibration | 0x1c (level_load), 0x10 (level_start) [obs] | `RETRACE` (bootlevel.js) |
| Miles driver loaders | status 0; HDIGDRIVER 0x19f1b8 (descriptor 0x19f188), HMDIDRIVER 0x19f430 (descriptor 0x19f248); the drivers keep one DOS file open [obs] | `bootAudio`, `BOOT_DRIVERS` (boot-input.js) |
| Miles driver facts, XMIDI answers, DMA clock | as for the level code | `REFERENCE_DIG`, `REFERENCE_MDI`, `referenceAudio` (ail.js) |
| INT 8 vectors saved by the Miles timer | 0080:0D49, real mode 0188:0000; DS 0x168 [obs: 0x14424c..0x144266] | `DOS4GW_REFERENCE` (dos4gw.js) |
| mouse driver | INT 33h/0: BX = 0xFFFF; 24h: CH = 4; x reported +4 driver units [obs: 0xf3ef9 = 0x224 for 68*8] | `dosboxMouse`, `click` |
| key timing | Esc after 16 E_logo frames, after 84 E_intro frames [obs: JV frame counter 0x1e0f98 = 0x55] | `captureScript` |
| click timing | after the menu fade-in ([0x1fc3dc] = 0) [obs: 0xff30a = 0] | `menuReady` |

Frame contract: `g.env.frame(g)` runs at every retrace wait and clock poll of the boot path
(`screen.envFrame`, the VGA swap wait FUN_00081712 until [0xfe96a] passes AL, the DAC upload
FUN_00082640, AIL_delay). Each frame is one 70 Hz game tick once the game's callback runs as a
Miles timer: `miles.gameTick` delivers the PIT interrupts up to it, with the DIG service (the
mixer, which plays the film stream and calls its end-of-buffer callback FUN_00022c51) and the
XMIDI service in between. Input is delivered at frames (keys only when the previous key word was
read).

Miles library (src/game/ail.js LIB, ported from the binary): the timer API (register, user,
period/frequency with the PIT recalculation FUN_000ac4ff and the divisor 0x144256, start,
release), AIL_set_preference, AIL_startup (FUN_000ad4ef: default preferences, driver list,
timer service FUN_000ac564) and AIL_shutdown (driver uninstall FUN_000ad3db with the DIG/MDI
shutdown callbacks 0xae4c0/0xb1550, release of all timers), the library side of
AIL_install_DIG_INI/MDI_INI (sample records freed, service timer at DIG_SERVICE_RATE /
MDI_SERVICE_RATE, descriptor callbacks), AIL_delay (retrace waits = frames) and the stream
functions (AIL_register_EOB_callback, AIL_sample_position, AIL_load_sample_buffer,
AIL_sample_buffer_ready). The driver loaders themselves, the PIT ports and the INT 8 vector
are environment (`audio.installDriver`, `uninstallDriver`, `setTimerVector`,
`restoreTimerVector`). With this the timer table 0x1440cc.., the preferences 0x1fe2b4, the
driver list 0x1fe158 and the 16 HSAMPLE records at 0x84c038 (except their play positions)
equal the capture.

### Exclusion classes added for the start-level call (BOOT_LEVEL_EXCLUSIONS)

| class | ranges | reason |
|---|---|---|
| timer | 20 counters (0xd6a5c, 0xf3f13, 0xfe96a.., 0x10cbfa, 0x129db3, 0x1d59ea, 0x1e02e0, 0x1f242c, ...), the Miles timer accumulators 0x14414c+0x40, the mixer state 0x144f74+0x20 and 0x1fe364+0x18, the HSAMPLE play positions (+0x18, +0x1c) | how many 70 Hz ticks and PIT interrupts fall into the boot (the port runs synchronously) |
| eob | 0x11de8a, 0x1e4878, 0x1e4880 | queued by the end-of-buffer callback FUN_00022c51, which the mixer runs: depends on the DMA period (an approximation); read again only by the film code |
| ail | 0x143cd2+0x18, 0x143f14+0xc, 0x144b94+0xfc, 0x144d08, 0x144d94, 0x1fe298+0x18, 0x1fe380+0x6a | Miles data written by the driver loaders or AIL_init_sequence (environment); no fixup site below 0x9cf00 targets these ranges |
| ailheap | live 0x84c000..0x84c038, 0x854900..0x855000 | heap bookkeeping of the Watcom heap segment grown for Miles, heap end sentinel at 0x854ffc |
| crt | + 0x143c18, 0x143c24 (near heap), 0x1fe5b4 (FUN_000b4ca4) | run-time internal |

### On the screen (docs/re/NOTES.md "Front end on the screen")

The same code runs frame-stepped (src/game/flow.js: the publisher wait, fades, films, menu
passes yield per frame; `drive()` gives the synchronous run above, unchanged) and, with the VGA
model `env.video.vga` (src/game/vga.js), draws into modelled video memory. `startBoot(env)`
(bootlevel.js) returns the Game and the frame generator the browser drives
(src/host/frontend.js). Evidence: the first menu (pass 40, no input) equals the DOSBox
screenshot local/captures/menu.png in all 64000 pixels [obs] (tests/unit/frontend.test.js); with
the model the VGA register bytes 0xfe96f..0xfe975 at the start-level call equal call0.out [obs].

### Captures that would tighten the evidence (for the DOSBox owner)

- Screenshots with the DAC at known stops for the oracle-only pictures: the High Score screen
  (0x517e5, pass N), the Replay Level dialog (0x930b2, pass N), E_logo / E_intro at 0x20fa3 with
  [0x1e0f98] = N, the menu with a pressed button, the loading screen.

- First hit of 0x13ae4 and of 0x5130d (full capture range), to compare the port stage by stage
  with DOSBox instead of the oracle.
- An INT 21h 3Dh/3Eh/6Ch trace with handle results over the boot (confirms the handle model).
- A second boot run with different Esc spacing (confirms which bytes are timing).
- A full low-memory dump (0..0x100000) at the LE entry 0x9ebb0 (environment strings, PSP, BIOS
  data as DOSBox sets them; the oracle currently uses its own low memory).
