# Z (1996) browser port

A port of *Z* (The Bitmap Brothers, 1996) to the browser, written in HTML, CSS and plain
JavaScript. It reimplements the original game's behaviour and reads the **original game
files**, which you supply yourself. No original data is in this repository.

Status: early. See [docs/STATUS.md](docs/STATUS.md) for what works and how it is verified.

## Requirements

- Your copy of Z: the installed game directory (with `ZED.EXE`, `SPRITES.RSC`, `DOOR.PAC`,
  `OPTIONS.CFG`, `AUDIO/`) and the CD image (`z.bin` + `z.cue`, MODE1/2352).
- Node.js 20+ for development.

Supported edition (checked by `npm run verify`): English DOS CD, volume label `Z_280796`.
The hashes are in [docs/evidence/assets.json](docs/evidence/assets.json).

## Development

```
game/            <- your original files (git-ignored, never published)
  Z/             installed game directory
  cd/z.BIN       CD image (+ z.cue)
npm install
npm run dev      # http://localhost:5173 ; the dev server serves ./game at /__game/
npm test         # unit / regression tests (need ./game; missing files fail loudly)
npm run verify   # strict: asset hashes + tests + headless-browser acceptance
```

## Static build / GitHub Pages

`npm run build` writes `dist/`, which contains only the port's code. Opened from any static
host, the page asks you to choose your game folder, the one containing `Z/` and `cd/`. Files
are read locally through the browser File API and never uploaded.

## Legal

Z is © The Bitmap Brothers. This project contains no original code or data, and you need your
own copy of the game.

## Asset library

Open `/assets.html` on the development server to browse the original assets.
The viewer is also included in the static build; use **Open folder** to select the folder
containing `Z/` and `cd/`. Files are read locally.

- Searchable sprite, image, tile, map and palette previews; palette/team controls, zoom,
  expanded view, saved assets and PNG/original-file exports.
- RAW sound audition with configurable sample rate/encoding and WAV export.
- XMIDI audition through the existing SBPRO2/OPL3 implementation in a background worker
  (requires `SBPRO2.MDI` and `SAMPLE.AD`). This is the first sequence, one traversal, capped
  at two minutes; interactive branches/loops are omitted and synthesis is approximate.
- JV cutscenes with synchronized audio, play/pause, seeking, mute, expanded previews and
  current-frame PNG exports. Uses the game’s shared JV decoder; shows source palettes
  without the game’s entrance/exit fades. Original JV downloads remain available.

Shortcuts: `/` focuses search; left/right arrows browse the filtered collection. Saved
assets stay in browser storage. The viewer never modifies the original game files.
