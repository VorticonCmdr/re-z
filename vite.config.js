import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// Dev-only middleware exposing the user's original files from ./game at /__game/.
// configureServer runs only for `vite` (dev); `vite build` never copies ./game into dist/.
function gameFiles() {
  const root = path.resolve('game');
  return {
    name: 'z-game-files',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__game/', (req, res, next) => {
        const url = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '');
        if (url === '__index.json') {
          if (!fs.existsSync(path.join(root, 'Z'))) {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: 'game/Z not found: place your original Z files in ./game' }));
            return;
          }
          const hd = [];
          const walk = (d, rel) => {
            for (const e of fs.readdirSync(d, { withFileTypes: true })) {
              const r = rel ? rel + '/' + e.name : e.name;
              if (e.isDirectory()) walk(path.join(d, e.name), r);
              else hd.push(r);
            }
          };
          walk(path.join(root, 'Z'), '');
          const cdDir = path.join(root, 'cd');
          const img = fs.existsSync(cdDir) && fs.readdirSync(cdDir).find((f) => /\.(bin|iso)$/i.test(f));
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ hd, cdImage: img ? 'cd/' + img : null,
            cdSize: img ? fs.statSync(path.join(cdDir, img)).size : 0 }));
          return;
        }
        const file = path.join(root, url);
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        const size = fs.statSync(file).size;
        const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
        res.setHeader('accept-ranges', 'bytes');
        res.setHeader('content-type', 'application/octet-stream');
        if (m) {
          const start = +m[1];
          const end = m[2] ? Math.min(+m[2], size - 1) : size - 1;
          res.statusCode = 206;
          res.setHeader('content-range', `bytes ${start}-${end}/${size}`);
          res.setHeader('content-length', end - start + 1);
          fs.createReadStream(file, { start, end }).pipe(res);
        } else {
          res.setHeader('content-length', size);
          fs.createReadStream(file).pipe(res);
        }
      });
    },
  };
}

// Dev-only: the captured level-1 start state (local/captures/calls/level_start/call0.out.bin,
// memory at the first main-loop head) until the boot path is ported. Never part of a build.
function devStates() {
  const files = { 'level_start.bin': 'local/captures/calls/level_start/call0.out.bin' };
  return {
    name: 'z-dev-states',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/', (req, res, next) => {
        const rel = files[decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '')];
        const file = rel && path.resolve(rel);
        if (!file || !fs.existsSync(file)) return next();
        res.setHeader('content-type', 'application/octet-stream');
        fs.createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [gameFiles(), devStates()],
  // the original files, Ghidra, the local captures (GBs) and the agent worktrees (full repo copies
  // with symlinks into local/) are not sources: watching them kept the dev server busy
  server: { port: 5173, watch: { ignored: ['**/game/**', '**/ghidra/**', '**/local/**', '**/.claude/**', '**/dist/**'] } },
  build: {
    outDir: 'dist', emptyOutDir: true,
    rollupOptions: { input: { game: path.resolve('index.html'), assets: path.resolve('assets.html') } },
  },
});
