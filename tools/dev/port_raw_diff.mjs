// Dev: the port's memory against a real dump byte for byte (no classes), grouped in runs at static obj3 addresses, from a real start dump with a shifted script.
//   node tools/dev/port_raw_diff.mjs DIR START SCRIPT HEAD:PASS [maxruns]      (HEAD = port loop head, 1 = the start dump)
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

const [dir, start, script, pair, maxruns] = process.argv.slice(2);
const [head, pass] = pair.split(':').map(Number);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x2ce000, new Uint8Array(fs.readFileSync(path.join(dir, `tick${start}.mem`))));
const fsys = await nodeSyncFS();
const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
const s = new Session(mem, { env, fs: fsys, svga: process.env.SVGA === 'seed' ? 'seed' : 'empty' });
s.dacFromFadeState();
runScript(s, fs.readFileSync(script, 'utf8').trim(), head, {
  ticks: 4,
  at: (k, ss) => {
    if (k !== head) return;
    const real = fs.readFileSync(path.join(dir, `tick${pass}.mem`));
    const runs = [];
    for (let i = 0; i < real.length; i++) {
      if (ss.g.m.u8a[0x2ce000 + i] !== real[i]) {
        const a = 0x2ce000 + i - 0x1fe000;
        const l = runs[runs.length - 1];
        if (l && a - l[1] <= 4) l[1] = a; else runs.push([a, a, i]);
      }
    }
    console.log(`head ${k} vs real pass ${pass}: ${runs.length} runs`);
    for (const [a, b, i] of runs.slice(0, +(maxruns || 60))) console.log('  ', a.toString(16), '+' + (b - a + 1), 'port', Buffer.from(ss.g.m.u8a.subarray(0x2ce000 + i, 0x2ce000 + i + Math.min(8, b - a + 1))).toString('hex'), 'real', Buffer.from(real.subarray(i, i + Math.min(8, b - a + 1))).toString('hex'));
  },
});
