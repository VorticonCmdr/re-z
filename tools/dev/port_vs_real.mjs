// Dev: the port's Session started at a REAL DOSBox loop-head dump (capture_scenario.py tick<k>.mem, range 0x2ce000..0x860000;
// obj1 comes from the pristine image) with the same events as the real run, compared with the later real dumps (classes of
// tests/unit/levels.js INGAME_CLASSES; bytes in 0x144000..0x145000 are the Miles driver state, which the real DOSBox run has and
// the port models only partly).
//   node tools/dev/port_vs_real.mjs DIR START_STOP SCRIPTFILE 'HEAD:STOP,HEAD:STOP,...'
//   HEAD = the port's loop head number (1 = the start dump), STOP = the real dump's stop index to compare with.
import fs from 'node:fs';
import path from 'node:path';
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { bootEnvironment } from '../../src/game/bootlevel.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { Session } from '../../src/host/session.js';
import { runScript } from '../../tests/unit/ingame.js';
import { classifyIngame } from '../../tests/unit/levels.js';

const [dir, startStop, scriptFile, pairs] = process.argv.slice(2);
const CAP = 0x2ce000;
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(CAP, new Uint8Array(fs.readFileSync(path.join(dir, `tick${startStop}.mem`))));
const fsys = await nodeSyncFS();
const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
const s = new Session(mem, { env, fs: fsys, svga: process.env.SVGA === '0' ? null : (process.env.SVGA === 'empty' ? 'empty' : 'seed') }); // the SVGA model: draw-time frames; without it the renderer stops at the object name drawn under the pointer
s.dacFromFadeState();
if (process.env.EXTRA_TICKS) s.addTicks(+process.env.EXTRA_TICKS); // e.g. 126: the real first pass takes 130 ticks (index.json ticks_prev_pass[1])
const want = new Map(pairs.split(',').map((p) => p.split(':').map(Number)));
const LO = 0x21f000;
runScript(s, fs.readFileSync(scriptFile, 'utf8').trim(), Math.max(...want.keys()), {
  ticks: 4,
  at: (k, ss) => {
    if (!want.has(k)) return;
    const real = new Uint8Array(fs.readFileSync(path.join(dir, `tick${want.get(k)}.mem`)));
    const o = new Uint8Array(CAP - LO + real.length);
    o.set(ss.g.m.u8a.subarray(LO, CAP), 0); // below the capture range: not compared
    o.set(real, CAP - LO);
    const port = ss.g.m.u8a;
    const m = new Uint8Array(LO + o.length);
    m.set(port.subarray(LO, LO + o.length), LO);
    // classifyIngame(mem, o): mem = the port's, o = the reference from LO
    const r = classifyIngame(m, o);
    const rest = r.rest.filter((a) => !(a >= 0x144000 + 0x1fe000 && a < 0x145000 + 0x1fe000));
    const runs = [];
    for (const x of rest) { const l = runs[runs.length - 1]; if (l && x - l[1] <= 8) l[1] = x; else runs.push([x, x]); }
    console.log(`head ${k} vs real stop ${want.get(k)}: unclassified ${r.rest.length}, outside 0x144000..0x145000 (live+0x1fe000: Miles): ${rest.length}`);
    for (const [a, b] of runs.slice(0, +process.env.RUNS || 12)) console.log('  ', (a - 0x1fe000).toString(16), '+' + (b - a + 1), 'port', Buffer.from(m.subarray(a, a + 4)).toString('hex'), 'real', Buffer.from(o.subarray(a - LO, a - LO + 4)).toString('hex'));
  },
});
