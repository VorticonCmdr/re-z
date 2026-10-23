// Dev tool: make an oracle fixture for an input scenario (tests/unit/inputscen.test.js).
//   [LEVEL=n] node tools/dev/input_fixture.mjs tools/dev/scen/FILE.mjs#NAME PASSES [oracle.py python=python3]
// LEVEL (default 1) is the level whose loaded start state the scenario patches and runs from (stored in meta.json).
// Runs the port for the scenario (the start dump and the sample-channel answers), runs the Unicorn oracle
// (tools/oracle/emu_m2.py, needs `unicorn` and `numpy` for the python used) from the same start state with the
// same events, and stores local/captures/oracle/input/NAME.emu.bin + meta.json (sha256, script, passes).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { FIXTURES, startDump, runPort, loadScenario } = await import(R + '/tests/unit/inputscen.js');
const [ref, passesArg, pyArg] = process.argv.slice(2);
const passes = Number(passesArg);
const py = pyArg || process.env.ORACLE_PYTHON || 'python3';
const name = ref.split('#')[1];
const level = Number(process.env.LEVEL || 1);
fs.mkdirSync(FIXTURES, { recursive: true });
const image = path.join(FIXTURES, 'image.bin');
if (!fs.existsSync(image)) {
  const r = spawnSync('node', [R + '/tools/oracle/build_image.mjs', image], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('build_image failed');
}

const { ail, sc } = await runPort(ref, passes, { level }); // resolves the dynamic events of its own scenario
const script = sc.oracleScript();
const tmp = path.join(FIXTURES, `${name}.tmp`);
fs.writeFileSync(`${tmp}.start`, await startDump(ref, level));
fs.writeFileSync(`${tmp}.ail`, JSON.stringify(ail));
const args = [R + '/tools/oracle/emu_m2.py', '--image', image, '--start-mem', `${tmp}.start`, '--lo', '21f000', '--entry', '14741', '--esp', '4015ac',
  '--ingame', '--swapticks', '4', '--tickins', '2000000', ...(sc.start === 0 ? ['--poke', '1d5b05=1'] : []), '--script', script, '--stop', `14741#${passes - sc.start + 1}`,
  '--ail-returns', `${tmp}.ail`, '--blocks', '--out', tmp];
const r = spawnSync(py, args, { stdio: 'inherit' });
if (r.status !== 0) throw new Error('oracle failed');
const mem = fs.readFileSync(`${tmp}.emu.bin`);
fs.writeFileSync(path.join(FIXTURES, `${name}.emu.bin`), mem);
const blocks = JSON.parse(fs.readFileSync(`${tmp}.emu.json`, 'utf8')).blocks || {};
for (const x of ['start', 'ail', 'emu.bin', 'emu.json']) fs.rmSync(`${tmp}.${x}`, { force: true });
const metaFile = path.join(FIXTURES, 'meta.json');
const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : { what: 'Unicorn oracle runs of scripted player input on level 1 (tools/dev/input_fixture.mjs, tests/unit/inputscen.js)', runs: {} };
const expect = (process.env.EXPECT || '').split(',').filter(Boolean); // static addresses (hex) the oracle must have executed
for (const a of expect) if (!blocks[`0x${a}`]) throw new Error(`the oracle did not execute 0x${a}`);
meta.runs[name] = { ...(level !== 1 ? { level } : {}), sha256: crypto.createHash('sha256').update(mem).digest('hex'), scenario: ref, passes, script, executed: Object.fromEntries(expect.map((a) => [a, blocks[`0x${a}`]])) };
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
console.log(`fixture ${name}: ${passes} passes, sha256 ${meta.runs[name].sha256.slice(0, 16)}`);
