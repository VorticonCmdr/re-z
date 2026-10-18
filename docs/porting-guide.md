# Porting guide: main-loop subsystems

This guide is for anyone (human or agent) translating ZED.EXE routines into `src/game/`.
Read `CLAUDE.md` and `docs/re/NOTES.md` first.

## Rules

- Be faithful: integer widths, signedness, wrapping, flags and memory effects must match the
  original. Read the disassembly (`tools/asmfn.py ADDR`). Decompiled C is not reliable here.
- Never invent behaviour. Any original branch you do not translate calls
  `g.unsupported(staticAddr, 'what')`. It throws in strict mode, which is the default and is
  what the tests use.
- Memory uses the original's live layout (`src/game/memory.js`):
  - `g.b/g.w/g.d/g.setb/g.setw/g.setd` take **static** addresses.
  - `g.m.u8/u16/u32/w8/w16/w32` take **live** addresses.
  - `S(static)` converts an address. Values stored in game structures (pointers) are live.
  - An immediate in the original code that is relocated (it appears in
    `local/le/ZED.fixups.json`; check with `tools/xref.py`) means the live address `S(imm)`.
    Note that obj2 immediates (0xc0000..0xc1040) combine with `[0xf4158]` to address the
    DOS-memory copy at 0xdad0 (wrap with `>>> 0`).
- Random numbers: `rand(g, retAddr)` (`src/game/core.js`), where `retAddr` is the static
  address of the instruction after the original `CALL 0x6f215`. The RNG debug ring then
  stays byte-identical. `randAlt(g)` is FUN_0006f178.
- Write one module per area in `src/game/subsys/<area>.js`. Register each main-loop
  subsystem with `register(staticAddr, fn)` from `src/game/pass.js`, and import your module
  from `src/game/subsys/index.js`. Do not edit `pass.js` without coordinating.
- Name translated functions descriptively and put the original address in a comment
  (`// FUN_0004533e crap_timer`).
- Drawing: pixels are produced by `src/render/playfield.js` from the game state. Port only
  the *state* effects of draw routines here, such as counters updated after a draw (see
  `src/render/loophead.js` and `docs/evidence/playfield.md` for the known ones). Do not
  duplicate pixel code.
- Audio: anything that talks to the Miles sound driver becomes an explicit environment hook
  on `g.env` (Miles: always through `src/game/ail.js`, whose provider is `g.env.audio`; or a status query whose result is
  a recorded input). Never let host audio timing silently change game state.

## Verification

- **Segment checks** (`tests/unit/segment.js`, `tests/unit/segments.test.js`).
  - `local/captures/passes/p200` holds idle level-1 pass 200, segmented at every executed
    main-loop CALL.
  - `runStepSegment('p200', site, impl)` runs the subsystem on the captured state before the
    call. It then applies the keyboard drain, the inline code and the next step's marker,
    and returns the result to diff against the captured state before the next call.
  - Exclusions are only the stack, the sound driver's interrupt-updated regions and the
    70 Hz timer counters (asynchronous interrupts). Do not add others without a documented
    reason and an exact asserted count.
  - Add your `[site, fn]` pairs to `CASES`. Every case must be byte-exact.
- **Paths an idle pass does not exercise** need other captures. `tools/dosbox/capture_pass.py`
  segments any pass of a scenario. `tools/dosbox/capture_call.py` captures the entry and
  exit of one routine. Only the emulator owner (the main agent) runs DOSBox: list the
  scenario you need precisely.
- Add a negative control for each new kind of check.
- Run `Z_DATA_ROOT=/Users/valentin.pletzer/Downloads/dosgames/Z1996 npm test` before every
  commit. All tests must pass.

## Useful tools

- `tools/asmfn.py ADDR`: print a function from the listing.
- `tools/xref.py ADDR`: all absolute references, from the fixup table.
- `tools/callgraph.py ADDR`: direct-call reachability with sizes.
- `tools/pass_report.py p200`: state changes per segment (stack and markers filtered out).
- `local/le/mainloop_calls.json`: the ordered main-loop call sites with their names.
- Ghidra MCP, program `ZED.flat`, read-only for agents.
