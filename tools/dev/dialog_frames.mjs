// Dev aid: run the port from a run dump with a script (tests/unit/ingame.js syntax: L<k> loop-head
// events, F<n> dialog-frame events) and match its dialog frames against oracle snapshots
// (emu_m2.py --svgasnap ADDR#N): prints, per oracle file, the port frames equal to it or the
// fewest differing pixels.
//   node tools/dev/dialog_frames.mjs DUMP 'SCRIPT' UNTIL ORACLE.svga_*.bin...
import fs from 'node:fs';
import { sessionAtDump, runScript } from '../../tests/unit/ingame.js';
import { dos } from '../../src/game/dos.js';

const [dump, script, until, ...oracles] = process.argv.slice(2);
const s = await sessionAtDump(dump, { poke: (process.env.POKE || '').split(',').filter(Boolean).map((p) => p.split('=').map((x) => parseInt(x, 16))) });
// FILES=C:SAVE0.Z=path,...: files in the DOS model's overlay (as emu_m2.py --files-in)
for (const f of (process.env.FILES || '').split(',').filter(Boolean)) {
  const i = f.indexOf('=');
  dos(s.g).overlay.set(f.slice(0, i), new Uint8Array(fs.readFileSync(f.slice(i + 1))));
}
const frames = [];
const keep = (tag, ss) => { try { frames.push([tag, ss.render().pixels.slice(0, 640 * 400)]); } catch (e) { frames.push([tag, null, e.message]); } };
const r = runScript(s, script, +until, { at: (k, ss) => keep(`L${k}`, ss), frame: (n, ss) => keep(`F${n}`, ss), maxFrames: +(process.env.MAXF || 30) });
console.log('result', r, s.g.dialog || '');
if (process.env.OUT) for (const [tag, px] of frames) if (px) fs.writeFileSync(`${process.env.OUT}.${tag}.bin`, px);
for (const f of oracles) {
  const o = new Uint8Array(fs.readFileSync(f)).subarray(0, 640 * 400);
  let best = null;
  const eq = [];
  for (const [tag, px, err] of frames) {
    if (!px) continue;
    let d = 0;
    for (let i = 0; i < o.length; i++) if (px[i] !== o[i]) d++;
    if (d === 0) eq.push(tag);
    if (!best || d < best[1]) best = [tag, d];
  }
  console.log(f.split('/').pop(), eq.length ? `equal: ${eq.join(' ')}` : `closest ${best[0]}: ${best[1]} px`);
}
const errs = frames.filter((x) => !x[1]);
if (errs.length) console.log('render errors', errs.slice(0, 3).map((x) => `${x[0]}: ${x[2]}`).join('; '));
