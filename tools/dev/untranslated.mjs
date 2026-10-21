// Dev aid: which functions did the original run in an oracle run (tools/oracle/emu_m2.py --blocks,
// OUT.emu.json 'blocks') that no file under src/ mentions? The port's translations name their
// original address in a comment or in a g.unsupported call, so a function whose address does not
// occur in src/ is not translated; the output is a to-do list measured on the real code (the
// oracle is not gated). Usage:
//   node tools/dev/untranslated.mjs EMU.json [EMU2.json ...]
// Prints: function address, name, executed block count (summed), and the hex address of the first
// executed block.
import fs from 'node:fs';
import path from 'node:path';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const DATA = process.env.Z_DATA_ROOT || R;
const lines = fs.readFileSync(path.join(DATA, 'local/le/zed.asm'), 'utf8').split('\n');
const funcs = []; // [start, name]
let pendingName = null;
for (const l of lines) {
  if (l.startsWith(';---- ')) { pendingName = l.slice(6, -5).trim(); continue; }
  const m = /^([0-9a-f]{8})  /.exec(l);
  if (m && pendingName !== null) { funcs.push([parseInt(m[1], 16), pendingName]); pendingName = null; }
}
funcs.sort((a, b) => a[0] - b[0]);
const owner = (addr) => { let lo = 0, hi = funcs.length - 1, r = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (funcs[mid][0] <= addr) { r = mid; lo = mid + 1; } else hi = mid - 1; } return r; };
// text of src/
let text = '';
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) text += fs.readFileSync(p, 'utf8').toLowerCase() + '\n'; } };
walk(path.join(R, 'src'));
const mentioned = (a) => {
  const h = a.toString(16);
  return text.includes('0x' + h) || text.includes('fun_' + h.padStart(8, '0')) || text.includes('fun_' + h.padStart(6, '0')) || text.includes('fun_' + h);
};
const exec = new Map(); // func index -> [count, first block]
for (const f of process.argv.slice(2)) {
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const [k, v] of Object.entries(j.blocks)) {
    const a = parseInt(k, 16);
    if (a < 0x10000 || a >= 0xa6000) continue; // the game's own code (Miles and run-time library above)
    const i = owner(a);
    if (i < 0) continue;
    const e = exec.get(i) || [0, a];
    e[0] += v;
    exec.set(i, e);
  }
}
const out = [];
for (const [i, [cnt, first]] of exec) if (!mentioned(funcs[i][0])) out.push([funcs[i][0], funcs[i][1], cnt, first]);
out.sort((a, b) => a[0] - b[0]);
for (const [a, n, c, f] of out) console.log(`${a.toString(16).padStart(6, '0')} ${n.padEnd(20)} blocks ${String(c).padStart(8)} first ${f.toString(16)}`);
console.log(`${out.length} untranslated functions executed of ${exec.size}`);
