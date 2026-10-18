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

In progress; see the report of the session.
