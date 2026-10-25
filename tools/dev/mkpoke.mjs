// Dev aid: (re)generate the oracle fixtures of the poke scenarios (tests/unit/pokescen.js): the bases (the port's own loop-head dumps,
// tools/dev/level_run.mjs) and, per scenario, the oracle's loop head after its passes (tools/oracle/emu_m2.py from BASE + POKES).
//   ORACLE_PY=/path/to/venv/bin/python ORACLE_IMAGE=/path/to/image.bin node tools/dev/mkpoke.mjs [NAME ...]
// (the image: node tools/oracle/build_image.mjs OUT; the venv: python3 -m venv V && V/bin/pip install unicorn capstone numpy)
// Writes local/captures/oracle/poke/{base_*.bin, NAME.emu.bin, meta.json} (never committed).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DATA_ROOT, ROOT } from '../../tests/unit/fixtures.js';
import { SCENARIOS, CRASH_SCENARIOS, BASES } from '../../tests/unit/pokescen.js';
import { pokeStart, oracleScript } from '../../tests/unit/pokefix.js';

const DIR = path.join(DATA_ROOT, 'local/captures/oracle/poke');
fs.mkdirSync(DIR, { recursive: true });
const metaFile = path.join(DIR, 'meta.json');
const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : { files: {} };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const want = process.argv.slice(2);
if (want[0] === '--rehash') { // meta.json again from the files present (after parallel runs)
  for (const f of fs.readdirSync(DIR)) if (f.endsWith('.emu.bin') || f.endsWith('.fault.bin') || (f.startsWith('base_') && f.endsWith('.bin'))) meta.files[f] = sha(fs.readFileSync(path.join(DIR, f)));
  fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
  process.exit(0);
}
const PY = process.env.ORACLE_PY, IMAGE = process.env.ORACLE_IMAGE;
if (!PY || !IMAGE) throw new Error('set ORACLE_PY and ORACLE_IMAGE');

const oracleRun = (start, passes, out, extra = [], opts = {}) => {
  const r = spawnSync(PY, [path.join(ROOT, 'tools/oracle/emu_m2.py'), '--image', IMAGE, '--start-mem', start, '--lo', '21f000', '--entry', '14741', '--ingame', '--swapticks', '4',
    '--tickins', '2000000', '--stop', opts.stopAt || `14741#${passes + 1}`, '--out', out, ...(opts.exc ? ['--exc'] : []), ...extra], { stdio: 'inherit', env: { ...process.env, Z_DATA_ROOT: DATA_ROOT } });
  if (r.status !== 0) throw new Error(`oracle failed for ${out}`);
};
const levelStart = (level) => {
  const f = path.join(DIR, `start_${level}.bin`);
  if (!fs.existsSync(f)) {
    const r = spawnSync('node', [path.join(ROOT, 'tools/dev/level_run.mjs'), String(level), '1', '1', '0', f], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('level_run failed');
  }
  return f;
};
for (const [name, b] of Object.entries(BASES)) {
  const f = path.join(DIR, `base_${name}.bin`);
  if (!fs.existsSync(f)) {
    if (b.oracle) { // the oracle's own loop head after b.pass passes of the level (from its first loop head)
      const out = path.join(DIR, `tmp_${name}`);
      oracleRun(levelStart(b.level), b.pass, out, ['--headsnaps', String(b.pass)]);
      fs.renameSync(`${out}.head_${b.pass}.bin`, f);
      for (const x of ['emu.bin', 'emu.json', 'log']) fs.rmSync(`${out}.${x}`, { force: true });
    } else {
      const r = spawnSync('node', [path.join(ROOT, 'tools/dev/level_run.mjs'), String(b.level), String(b.pass + 1), '1', String(b.pass), f], { stdio: 'inherit' });
      if (r.status !== 0) throw new Error('level_run failed');
    }
  }
  meta.files[`base_${name}.bin`] = sha(fs.readFileSync(f));
}
for (const sc of [...SCENARIOS, ...CRASH_SCENARIOS]) {
  if (want.length && !want.includes(sc.name)) continue;
  const start = pokeStart(fs.readFileSync(path.join(DIR, `base_${sc.start}.bin`)), sc.pokes);
  const tmp = path.join(os.tmpdir(), `poke_${process.pid}_${sc.name}.bin`);
  fs.writeFileSync(tmp, start);
  const out = path.join(DIR, sc.name);
  if (sc.call) {
    // stage 1: the original function called with registers on the base (--entry FUNC --regs .. --retaddr 60000); its end state is the start of stage 2
    const stage1 = `${out}.call`;
    const r1 = spawnSync(PY, [path.join(ROOT, 'tools/oracle/emu_m2.py'), '--image', IMAGE, '--start-mem', tmp, '--lo', '21f000', '--entry', sc.call.entry, '--regs', sc.call.regs,
      '--retaddr', '60000', '--ingame', '--swapticks', '4', '--tickins', '2000000', '--out', stage1, ...(sc.crash ? ['--exc'] : [])], { stdio: 'inherit', env: { ...process.env, Z_DATA_ROOT: DATA_ROOT } });
    if (r1.status !== 0) throw new Error(`oracle call failed for ${sc.name}`);
    if (sc.crash) { // the call itself dies: the stage's outputs are the fixtures (emu.json -> crash.json, fault.bin); the other files go
      for (const x of ['emu.json', 'fault.bin']) fs.renameSync(`${stage1}.${x}`, `${out}.${x === 'emu.json' ? 'emu.json' : x}`);
      fs.rmSync(`${stage1}.emu.bin`, { force: true });
      fs.rmSync(`${stage1}.log`, { force: true });
      fs.writeFileSync(`${out}.emu.bin`, ''); // removed again below
    } else if (sc.passes > 0) {
      fs.copyFileSync(`${stage1}.emu.bin`, tmp);
      oracleRun(tmp, sc.passes, out, sc.at ? ['--script', oracleScript(sc.at)] : []);
    } else fs.copyFileSync(`${stage1}.emu.bin`, `${out}.emu.bin`);
    for (const x of ['emu.bin', 'emu.json', 'log']) fs.rmSync(`${stage1}.${x}`, { force: true });
  } else {
    const extra = sc.at ? ['--script', oracleScript(sc.at)] : [];
    if (sc.ail) {
      // the answers of the sample handle allocator / status query the port's Miles model gives the game during the run (tools/dev/ail_script.mjs);
      // the oracle replays them instead of its stub's constants (the sound card's clock is environment): needed when the run plays samples
      // through the channel table (the stub leaves the channels busy). The base must be the port's own loop head (real sample handles).
      const ailFile = `${out}.ail.json`;
      const r = spawnSync('node', [path.join(ROOT, 'tools/dev/ail_script.mjs'), '0', String(sc.passes), ailFile, tmp], { stdio: 'inherit' });
      if (r.status !== 0) throw new Error(`ail_script failed for ${sc.name}`);
      extra.push('--ail-returns', ailFile);
    }
    oracleRun(tmp, sc.passes, out, extra, { exc: !!sc.crash, stopAt: sc.stopAt });
  }
  fs.rmSync(tmp);
  // a crash scenario (the original dies: UcError / the fatal error screen): NAME.crash.json = the oracle's emu.json (the registers at the fault, the handler's text screen),
  // NAME.fault.bin = the memory at the fault (before the handler ran); the post-handler dump is not kept
  if (sc.crash) {
    fs.renameSync(`${out}.emu.json`, `${out}.crash.json`);
    fs.rmSync(`${out}.emu.bin`, { force: true });
    meta.files[`${sc.name}.fault.bin`] = sha(fs.readFileSync(`${out}.fault.bin`));
    fs.rmSync(`${out}.log`, { force: true });
    console.log(sc.name, meta.files[`${sc.name}.fault.bin`]);
  } else {
    meta.files[`${sc.name}.emu.bin`] = sha(fs.readFileSync(`${out}.emu.bin`));
    for (const x of ['emu.json', 'log', 'ail.json']) fs.rmSync(`${out}.${x}`, { force: true });
    console.log(sc.name, meta.files[`${sc.name}.emu.bin`]);
  }
  fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
}
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
