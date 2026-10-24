// Dev: for ONE pass of a capture_game.py run, writes the port's frame, the real frame and a diff mask as PNG (RGB) next to OUT, and lists some differing pixels.
//   node tools/dev/win_frames_png.mjs DIR SCRIPT K OUTPREFIX [x0,y0,x1,y1]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { bootEnvironment } from '../../src/game/bootlevel.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { Session } from '../../src/host/session.js';
import { runScript } from '../../tests/unit/ingame.js';

const [dir, script, K, out, crop] = process.argv.slice(2);
const k = +K; const START = +(process.env.START || 0);
const [cx0, cy0, cx1, cy1] = crop ? crop.split(',').map(Number) : [0, 0, 639, 399];
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x2ce000, new Uint8Array(fs.readFileSync(path.join(dir, `tick${process.env.START || 0}.mem`))));
const fsys = await nodeSyncFS();
const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
const s = new Session(mem, { env, fs: fsys, svga: 'seed' });
s.dacFromFadeState();
function png(w, h, rgb) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t, d) => { const b = Buffer.alloc(8 + d.length + 4); b.writeUInt32BE(d.length, 0); b.write(t, 4); d.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; Buffer.from(rgb.subarray(y * w * 3, (y + 1) * w * 3)).copy(raw, y * (w * 3 + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
runScript(s, fs.readFileSync(script, 'utf8').trim(), k - START + 1, {
  ticks: 4,
  at: (head, ss) => {
    if (head - 1 + START !== k) return;
    const real = fs.readFileSync(path.join(dir, `tick${k}.rgb`));
    const fb = ss.render();
    const W = cx1 - cx0 + 1, H = cy1 - cy0 + 1;
    const a = new Uint8Array(W * H * 3), b = new Uint8Array(W * H * 3), d = new Uint8Array(W * H * 3);
    let listed = 0;
    for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) {
      const i = y * 640 + x, o = ((y - cy0) * W + (x - cx0)) * 3, c = fb.pixels[i] * 3;
      let bad = false;
      for (let j = 0; j < 3; j++) { a[o + j] = Math.round((ss.dac[c + j] * 255) / 63); b[o + j] = real[i * 3 + j]; if (a[o + j] !== b[o + j]) bad = true; }
      if (bad) { d[o] = 255; if (listed++ < 15) console.log(`  px ${x},${y} port idx ${fb.pixels[i]} ${[...a.subarray(o, o + 3)]} real ${[...b.subarray(o, o + 3)]}`); } else { d[o] = d[o + 1] = d[o + 2] = b[o] >> 2; }
    }
    fs.writeFileSync(`${out}_port.png`, png(W, H, a));
    fs.writeFileSync(`${out}_real.png`, png(W, H, b));
    fs.writeFileSync(`${out}_diff.png`, png(W, H, d));
    console.log('pass', k, 'differing', listed);
  },
});
