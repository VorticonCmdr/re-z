// EXPLORATORY (not a test): random player input on a level, non-strict, to list the gates (untranslated
// original paths) the player can reach. Prints each gate once with the pass and the last actions.
//   node tools/dev/fuzz_input.mjs [seed=1] [passes=3000] [level=1] [mix=all]
// mix: all | select | order | keys | box (restricts the action kinds)
import path from 'node:path';
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { Scenario } = await import(R + '/tests/unit/scen.js');
const [seedArg = '1', nArg = '3000', lv = '1', mix = 'all'] = process.argv.slice(2);
let seed = Number(seedArg) >>> 0 || 1;
const rnd = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
const N = Number(nArg);
const { c, error } = await levelSetupFromCapture(Number(lv));
if (error) throw error;
const strictRun = process.env.STRICT === '1';
const s = new Session(c.mem, { strict: strictRun, fs: await nodeSyncFS() });
const m = s.g.m;
const unitScreen = (u, dx = 4, dy = 10) => {
  const e = 0x162e54 + 0x1fe000 + u * 0xb8;
  return [m.u16(e + 0x2c) - s.g.w(0xf3f60) + dx, m.u16(e + 0x2e) - s.g.w(0xf3f64) + dy];
};
const alive = (u) => (m.u8(0x162e54 + 0x1fe000 + u * 0xb8 + 0x31) & 4) !== 0;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'a', 'space', 'tab', 'c', 'g', 'h', 'x', 'z', 'k', 'w', 'e', 'r', 't'];
const first = new Map(), count = new Map();
const hist = [];
let seen = 0;
let busy = -1; // pass until which the current action sequence runs
const sc = new Scenario();
let lastPass = 0;
for (let p = 0; p < N; p++) {
  lastPass = p;
  if (p > busy) {
    const kinds = mix === 'all' ? ['own', 'own', 'enemy', 'ground', 'ground', 'box', 'key', 'ctrlkey', 'shift', 'radar', 'gun'] : mix === 'select' ? ['own', 'box', 'shift', 'gun'] : mix === 'order' ? ['own', 'ground', 'ground', 'enemy', 'gun'] : mix === 'keys' ? ['key', 'ctrlkey'] : ['box'];
    const k = kinds[rnd(kinds.length)];
    const ev = [];
    const sub = new Scenario();
    sub.b = 0;
    const clickAt = (x, y, hold = []) => { for (const h of hold) sub.key(p, h); sub.move(p, x, y).down(p + 1).up(p + 2); for (const h of hold) sub.keyUp(p + 2, h); };
    let desc = k;
    if (k === 'own') { const u = rnd(10); if (alive(u)) { clickAt(...unitScreen(u)); desc = `own u${u}`; } }
    else if (k === 'gun') { clickAt(...unitScreen(9, 4, 4)); desc = 'gun u9'; }
    else if (k === 'enemy') { const u = 10 + rnd(10); if (alive(u)) { clickAt(...unitScreen(u)); desc = `enemy u${u}`; } }
    else if (k === 'shift') { const u = rnd(9); if (alive(u)) { clickAt(...unitScreen(u), ['shift']); desc = `shift u${u}`; } }
    else if (k === 'ground') { const x = 8 + rnd(430), y = 8 + rnd(260); clickAt(x, y); desc = `ground ${x},${y}`; }
    else if (k === 'radar') { const x = 550 + rnd(80), y = 295 + rnd(95); clickAt(x, y); desc = `radar ${x},${y}`; }
    else if (k === 'box') { const x0 = 5 + rnd(400), y0 = 5 + rnd(240), x1 = x0 + 20 + rnd(200), y1 = y0 + 20 + rnd(150); sub.move(p, x0, y0).down(p + 1).move(p + 3, (x0 + x1) >> 1, (y0 + y1) >> 1).move(p + 5, Math.min(x1, 430), Math.min(y1, 270)).up(p + 7); desc = `box ${x0},${y0}-${x1},${y1}`; busy = p + 8; }
    else if (k === 'key') { const key = KEYS[rnd(KEYS.length)]; sub.key(p, key).keyUp(p + 1, key); desc = `key ${key}`; }
    else if (k === 'ctrlkey') { const key = KEYS[rnd(10)]; sub.key(p, 'ctrl').key(p + 1, key).keyUp(p + 2, key).keyUp(p + 3, 'ctrl'); desc = `ctrl+${key}`; }
    if (busy < p + 3) busy = p + 3 + rnd(25);
    for (const e of sub.ev) sc.ev.push(e);
    hist.push(`${p}:${desc}`);
    if (hist.length > 6) hist.shift();
  }
  sc.feed(s, p);
  s.addTicks(s.ticksPerPass());
  try { s.pass(); } catch (e) { console.log('pass ' + p + ': THROW ' + e.message); break; }
  const rec = s.g.recoveries;
  for (; seen < rec.length; seen++) {
    const key = String(rec[seen]).slice(0, 150);
    if (!first.has(key)) {
      const sel = s.g.w(0xf3ce1);
      const e = 0x162e54 + 0x1fe000 + ((sel - 1) & 0xffff) * 0xb8;
      first.set(key, [p, hist.slice().concat(sel ? ['SEL u' + (sel - 1) + ' kind ' + m.u8(e + 0x30) + ' 79=' + m.u8(e + 0x79) + ' st ' + m.u8(e + 0x35).toString(16) + ' team ' + (m.u8(e + 0x31) & 3)] : [])]);
    }
    count.set(key, (count.get(key) || 0) + 1);
  }
}
if (process.env.EMITFILE) { // the random session as a scenario for the oracle (tools/dev/pscen.mjs, pi/cmp.sh)
  const ev = sc.concrete().map((e) => (e.raw ? [e.p, 'r', ...e.raw] : e.mouse ? [e.p, 'm', e.mouse.ax, e.mouse.bx, e.mouse.x, e.mouse.y] : [e.p, 'k', e.key]));
  fs.writeFileSync(process.env.EMITFILE, "import { Scenario } from '../../../tests/unit/scen.js';\nconst EV = " + JSON.stringify(ev) + ";\nexport const fz = new Scenario();\nfor (const e of EV) fz.ev.push(e[1] === 'r' ? { p: e[0], raw: e.slice(2) } : e[1] === 'm' ? { p: e[0], mouse: { ax: e[2], bx: e[3], x: e[4], y: e[5] } } : { p: e[0], key: e[2] });\n");
  console.log('last pass', lastPass);
}
for (const [k, [p, h]] of [...first].sort((a, b) => a[1][0] - b[1][0])) console.log(String(p).padStart(5), String(count.get(k)).padStart(6) + 'x', k, '\n        <=', h.join(' | '));
