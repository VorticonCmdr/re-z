# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A browser port (HTML/CSS/vanilla JS, Vite) of the DOS game **Z (1996, The Bitmap Brothers)**.
The port reads the user's original files at runtime. **Never commit anything from `game/`,
`ghidra/` or `local/`** (all git-ignored), and never copy game data into `public/` or `src/`.
Current state and next steps: `docs/STATUS.md`. Reverse-engineering facts with evidence tags:
`docs/re/NOTES.md`.

## Commands

- `npm run dev`: dev server. A dev-only middleware in `vite.config.js` serves `./game` at
  `/__game/` with HTTP Range support.
- `npm test`: node:test suites in `tests/unit/`. They need `./game` and the local captures in
  `local/captures/`; a missing fixture is a hard setup failure. For a single file:
  `node --test tests/unit/terrain.test.js`.
- `npm run test:browser`: Playwright Chromium against a Vite dev server
  (`tests/browser/run.mjs`).
- `npm run verify`: asset hashes, unit tests and browser acceptance. Must stay strict:
  non-zero exit on any failure, skip or zero-test run.

## Layout

- `src/formats/`: pure decoders shared by Node tests and the browser (LZSS/JMP2, ISO9660,
  LEVELS.DAT, MAP, palette/gamma/fade, OPTIONS.CFG).
- `src/assets/`: `GameFS` (lookup order of the original loader: main.pac, wardata.pac, then
  loose files) and the providers (dev HTTP + ISO over Range requests; user-picked File
  objects).
- `src/render/`: an indexed 640×400 framebuffer like the original's VESA mode 0x100, the
  terrain renderer and the canvas presenter.
- `src/game/`: the simulation goes here. Keep it independent of the DOM and the clock;
  inject input, time and audio status.
- `tools/`: `le_flatten.py` (LE to flat image + fixups), `xref.py` (complete absolute xrefs
  from the fixup table), `asmfn.py` (print a function from the listing dump),
  `iso_extract.py`, `tools/dosbox/` (REST client `zdos.py`, `boot.py` scenario,
  `trace_opens.py`).

## Original-game investigation workflow

- Ghidra project `ghidra/Z`, program **`ZED.flat`** (the flattened LE image at static
  addresses). The `ZED.EXE` program there is only the 16-bit MZ stub.
  - Regenerate the inputs with `python3 tools/le_flatten.py game/Z/ZED.EXE local/le`.
  - A text listing for grepping is `local/le/zed.asm` (dumped from Ghidra by script).
- Runtime address = static + 0x20F000 (obj1 code) or + 0x1FE000 (obj3 data). Revalidate with
  `python3 tools/dosbox/zdos.py` (masked signature scan) after any change to the launch path.
- DOSBox: start with MCP `bridge_start`, then drive it through the REST API with
  `tools/dosbox/*.py`. Use one owner per live session.
  - `boot.py` sets `core=normal`; execute breakpoints do not fire under the dynamic core.
  - The MCP breakpoint tool caps offsets at 16 bits. Use `zdos.bp_add` (REST) with selector
    0x160.
  - Restart sequence: `dosbox_shutdown`, then `bridge_start` (retry once if it reports an
    instance still managed).
- Game mouse = INT 33h driver position / 8 in menus (320×200) and / 4 in game (640×400 SVGA).
- Use `tools/xref.py` rather than Ghidra xrefs for "who references X": the code's immediate
  operands have no Ghidra references.
