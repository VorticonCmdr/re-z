# Level initialisation (FUN_0005637a, 0x56018 .. 0x14741)

Port: `src/game/level.js` (`loadLevel`, FUN_0005637a single-player path),
`src/game/levelstart.js` (`startLevel`, FUN_00056018 and the code it jumps to at 0x13dfd up
to the main-loop head 0x14741), with the callees in `files.js`, `dos.js`, `crt.js` and the
modules listed below. Test: `tests/unit/level.test.js`; exclusions:
`tests/unit/level-exclusions.js` (single list, one reason per range).

Evidence level: **routine/segment comparison** against DOSBox captures
(`local/captures/calls/level_load`, `level_start`; live 0x2ce000..0x860000 = obj3 data,
heap pool, sound block and the temporary DPMI buffer at 0x855000).

## Method

1. A development oracle (`tools/oracle/emu_call.py`, Unicorn) runs the original code from a
   capture's entry state with a modelled environment (below). It reaches the captured exit
   with 5010 (level_load) and 7719 (level_start) differing bytes, all of them audio driver
   (Miles AIL) internals, Watcom C run-time heap/stdio internals or 70 Hz ISR timing.
2. `--attr` attributes every written byte to the function that wrote it last
   (`tools/oracle/attr.py`); this gave the callee classification below.
3. Each translated function was checked against oracle snapshots of its own entry and exit
   (`--snap FUNC`, `tools/oracle/snap_test.mjs`) during development.
4. The committed tests compare only against the DOSBox captures.

The oracle is not evidence; it is a debugging aid. The DOSBox captures are.

## Environment (inputs, not game logic)

Defaults in `src/game/dos.js` (`DOSBOX_REFERENCE`); each value was observed:

| input | value | evidence |
|---|---|---|
| DOS handles in use | 0-6 (5 = SPRITES.RSC opened at boot, [0xf3d93] = 5); next open returns 7 | [obs] [0x139910] = 7 after every archive load in both captures |
| DPMI 0501h | <= 0x4000 bytes -> 0x1a0000; 0x10520 / 0x10d00 -> 0x855000; handle SI:DI = 0001:9899 | [obs] local/traces/dpmi.json; [0xf3ee7] = 0x00019899 in all captures |
| DPMI 0502h | first 8 bytes of the freed block at 0x855000 become 00 00 00 00 00 ab 07 00 | [obs] both captures (DOS/4GW bookkeeping) |
| directories | C:\Z = HD install, D:\ = CD; C:\Z\patch does not exist | [obs] open trace; [0x1deb90] |
| INT 21h/36h | D: (CD-ROM) reports 0 free clusters | [static] FUN_00012357 only passes when a field is 0 |
| obj2 live base | 0x19d000 (= [0xf40f4] - [0xf4158]) | [obs] captures |

## Callees

(filled in per module below)

## Exclusions

See `tests/unit/level-exclusions.js`; summary with byte counts below.

## Results

(exact differing-byte counts per test)

## Unsupported paths

Every untranslated original branch calls `g.unsupported(addr, detail)`.

## Open questions
