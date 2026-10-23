// Dev tool (not a test): run a scenario in the port and in the Unicorn oracle for N passes and print the differing bytes
// outside the environment classes (the same comparison as tests/unit/inputscen.test.js, without touching the fixtures).
//   ORACLE_PYTHON=VENV/bin/python node tools/dev/oracmp.mjs tools/dev/scen/FILE.mjs#NAME PASSES [level=1] [tmpdir]
// EXPECT=a,b lists how often the oracle ran those blocks; SHOW=n lists n bytes; KEEP=1 keeps the oracle dump; ORACLE_ARGS adds emu_m2.py arguments.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { FIXTURES, startDump, runPort, diffAgainst, loadScenario } = await import(R + '/tests/unit/inputscen.js');
const [ref, passesArg, lv = '1', tmpArg] = process.argv.slice(2);
let passes = Number(passesArg);
const level = Number(lv);
const py = process.env.ORACLE_PYTHON || 'python3';
const tmpDir = tmpArg || process.env.OCDIR || '/tmp';
const name = ref.split('#')[1];
// AUTOPASS=1: fewer passes until none of the scenario's events falls on the stop pass (the oracle delivers the events of the stop pass, the port does not)
if (process.env.AUTOPASS) { const sc0 = await loadScenario(ref); while (passes > 0 && sc0.ev.some((e) => e.p === passes)) passes--; console.log(`comparing at ${passes} passes`); }
const image = process.env.ORACLE_IMAGE || path.join(FIXTURES, 'image.bin');
const { s, ail, sc } = await runPort(ref, passes, { level });
const tmp = path.join(tmpDir, `oc_${name}_${level}`);
fs.writeFileSync(`${tmp}.start`, await startDump(ref, level));
fs.writeFileSync(`${tmp}.ail`, JSON.stringify(ail));
const args = [R + '/tools/oracle/emu_m2.py', '--image', image, '--start-mem', `${tmp}.start`, '--lo', '21f000', '--entry', '14741', '--esp', '4015ac',
  '--ingame', '--swapticks', '4', '--tickins', '2000000', ...(sc.start === 0 ? ['--poke', '1d5b05=1'] : []), '--script', sc.oracleScript(), '--stop', `14741#${passes - sc.start + 1}`,
  '--ail-returns', `${tmp}.ail`, '--blocks', '--out', tmp, ...(process.env.ORACLE_ARGS ? process.env.ORACLE_ARGS.split(' ') : [])];
const r = spawnSync(py, args, { stdio: 'inherit' });
if (r.status !== 0) throw new Error('oracle failed');
const o = new Uint8Array(fs.readFileSync(`${tmp}.emu.bin`));
const blocks = JSON.parse(fs.readFileSync(`${tmp}.emu.json`, 'utf8')).blocks || {};
const expect = (process.env.EXPECT || '').split(',').filter(Boolean); // static addresses the oracle should have executed
for (const a of expect) console.log(`oracle executed 0x${a}: ${blocks[`0x${a}`] || 0}`);
const d = diffAgainst(s, o);
const st = (l) => (l < 0x2ce000 ? l - 0x20f000 : l < 0x402000 ? l - 0x1fe000 : l);
console.log(`${passes} passes: ${d.rest.length} differing bytes outside the classes`);
const a = s.g.m.u8a;
for (const l of d.rest.slice(0, Number(process.env.SHOW || 30))) console.log(`  static ${st(l).toString(16)} (live ${l.toString(16)}): port ${a[l].toString(16)} oracle ${o[l - 0x21f000].toString(16)}`);
if (process.env.KEEP !== '1') for (const x of ['start', 'ail', 'emu.bin', 'emu.json']) fs.rmSync(`${tmp}.${x}`, { force: true });
