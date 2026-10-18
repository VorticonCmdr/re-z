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
