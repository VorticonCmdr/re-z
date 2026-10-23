// EXPLORATORY (not a test): random player input on a level, non-strict, to list the gates (untranslated
// original paths) the player can reach. Prints each gate once with the pass and the last actions.
//   node tools/dev/fuzz_input.mjs [seed=1] [passes=3000] [level=1] [mix=all]
// mix: all | select | order | keys | box (restricts the action kinds)
// GEN=1: any level's units (team 0 = own, team 1 = enemy; a unit's action first sets the view on it by writing the scroll
// registers; EMITFILE delivers those writes to the oracle as poke events, tests/unit/scen.js poke)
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
const GEN = process.env.GEN === '1';
const unitsOf = (team) => { const r = []; for (let u = 0; u < 240; u++) if (alive(u) && (m.u8(0x162e54 + 0x1fe000 + u * 0xb8 + 0x31) & 3) === team) r.push(u); return r; };
let curP = 0;
const setView = (x, y) => { // the view start: written now and delivered to the oracle as pokes at this pass's loop head
  s.g.setw(0xf3f60, x);
  s.g.setw(0xf3f64, y);
  sc.poke(curP, 0xf3f60, x).poke(curP, 0xf3f64, y);
};
const centre = (u) => { // view on unit u (map clamp is the game's own at the next scroll)
  const e = 0x162e54 + 0x1fe000 + u * 0xb8;
  setView(Math.max(0, (m.u16(e + 0x2c) - 0xc0) & ~3), Math.max(0, (m.u16(e + 0x2e) - 0x80) & ~3));
};
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'a', 'space', 'tab', 'c', 'g', 'h', 'x', 'z', 'k', 'w', 'e', 'r', 't'];
const first = new Map(), count = new Map();
const hist = [];
let seen = 0;
let busy = -1; // pass until which the current action sequence runs
const sc = new Scenario();
let lastPass = 0;
for (let p = 0; p < N; p++) {
  lastPass = p;
  curP = p;
  if (p > busy) {
    const kinds = GEN && mix === 'ui' ? ['bldg', 'bldg', 'panel', 'panel', 'panel', 'rdrag', 'fkey', 'own', 'radar', 'dbl', 'ground'] : mix === 'all' ? ['own', 'own', 'enemy', 'ground', 'ground', 'box', 'key', 'ctrlkey', 'shift', 'radar', 'gun'] : mix === 'select' ? ['own', 'box', 'shift', 'gun'] : mix === 'order' ? ['own', 'ground', 'ground', 'enemy', 'gun'] : mix === 'keys' ? ['key', 'ctrlkey'] : ['box'];
    const k = kinds[rnd(kinds.length)];
    const ev = [];
    const sub = new Scenario();
    sub.b = 0;
    const clickAt = (x, y, hold = []) => { for (const h of hold) sub.key(p, h); sub.move(p, x, y).down(p + 1).up(p + 2); for (const h of hold) sub.keyUp(p + 2, h); };
    let desc = k;
    if (GEN && k === 'bldg') { // an own building (alive, owner team 0): the view on it, a click on its footprint
      const own = []; for (let i = 0; i < 0x23; i++) { const a = 0x17c0d8 + 0x1fe000 + i * 0x50; if (m.u8(a + 4) !== 0xff && m.u16(a + 0x1c) !== 0 && (m.u8(m.u32(a + 0x1e) + 8) & 7) === 0) own.push(a); }
      if (own.length) {
        const a = own[rnd(own.length)];
        const te = 0xd6120 + 0x1fe000 + 0x4a * m.u8(a + 4);
        setView(Math.max(0, (m.u16(a) - 0xc0) & ~3), Math.max(0, (m.u16(a + 2) - 0x80) & ~3));
        clickAt(m.u16(a) - s.g.w(0xf3f60) + (m.u8(te + 0x30) << 3), m.u16(a + 2) - s.g.w(0xf3f64) + (m.u8(te + 0x31) << 3));
        desc = `bldg b${(a - 0x17c0d8 - 0x1fe000) / 0x50} type ${m.u8(a + 4)}`;
      }
    }
    else if (GEN && k === 'panel') { const x = 4 + rnd(430), y = 332 + rnd(66); clickAt(x, y); desc = `panel ${x},${y}`; }
    else if (GEN && k === 'rdrag') { const C = [640, 400]; sub.raw(p, 1, 0, 1200, 800).raw(p + 1, 8, 2, 1200, 800); const n = 2 + rnd(6); for (let i = 0; i < n; i++) sub.raw(p + 4 + 3 * i, 1, 2, C[0] + rnd(400) - 200, C[1] + rnd(300) - 150); sub.raw(p + 4 + 3 * n, 0x10, 0, C[0], C[1]); busy = p + 6 + 3 * n; desc = `rdrag x${n}`; }
    else if (GEN && k === 'fkey') { const key = ['f1', 'f2', 'f3', 'f4', 'f5'][rnd(5)]; sub.key(p, key).keyUp(p + 1, key); desc = `key ${key}`; }
    else if (GEN && k === 'dbl') { const own = unitsOf(0); if (own.length) { const u = own[rnd(own.length)]; centre(u); const [x, y] = unitScreen(u); sub.move(p, x, y).down(p + 1).up(p + 2).down(p + 4).up(p + 5); desc = `dbl u${u}`; busy = p + 7; } }
    else if (GEN && (k === 'own' || k === 'enemy' || k === 'shift' || k === 'gun')) {
      const list = k === 'enemy' ? unitsOf(1) : unitsOf(0).filter((u) => k !== 'gun' || m.u8(0x162e54 + 0x1fe000 + u * 0xb8 + 0x79) === 2);
      if (list.length) {
        const u = list[rnd(list.length)];
        centre(u);
        clickAt(...unitScreen(u, 4, k === 'gun' ? 4 : 10), k === 'shift' ? ['shift'] : []);
        desc = `${k} u${u}`;
      }
    }
    else if (k === 'own') { const u = rnd(10); if (alive(u)) { clickAt(...unitScreen(u)); desc = `own u${u}`; } }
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
  const ev = sc.concrete().map((e) => (e.poke ? [e.p, 'p', ...e.poke] : e.raw ? [e.p, 'r', ...e.raw] : e.mouse ? [e.p, 'm', e.mouse.ax, e.mouse.bx, e.mouse.x, e.mouse.y] : [e.p, 'k', e.key]));
  fs.writeFileSync(process.env.EMITFILE, "import { Scenario } from '../../../tests/unit/scen.js';\nconst EV = " + JSON.stringify(ev) + ";\nexport const fz = new Scenario();\nfor (const e of EV) fz.ev.push(e[1] === 'p' ? { p: e[0], poke: e.slice(2) } : e[1] === 'r' ? { p: e[0], raw: e.slice(2) } : e[1] === 'm' ? { p: e[0], mouse: { ax: e[2], bx: e[3], x: e[4], y: e[5] } } : { p: e[0], key: e[2] });\n");
  console.log('last pass', lastPass);
}
for (const [k, [p, h]] of [...first].sort((a, b) => a[1][0] - b[1][0])) console.log(String(p).padStart(5), String(count.get(k)).padStart(6) + 'x', k, '\n        <=', h.join(' | '));
if (process.env.VERBOSE) console.log('final: pass', lastPass, 'sel', s.g.w(0xf3ce1), 'recent', hist.join(' | '));
