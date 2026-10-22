// Scripted player input on level 1 against the in-game Unicorn oracle [oracle]: shared by
// tests/unit/inputscen.test.js and tools/dev/input_fixture.mjs.
//
// A scenario (tests/unit/scen.js Scenario, defined in tools/dev/scen/*.mjs, referenced as
// 'tools/dev/scen/FILE.mjs#NAME') gives the player's mouse and keyboard events by the main-loop pass whose loop
// head receives them (the oracle: `@14741#(p + 1):...` script events), an optional start state patch and an
// optional start pass K (the port runs K idle passes first; the oracle starts from that state).
// The port runs PASSES passes strictly (4 ticks per pass at the swap wait, as levelplay.test.js) and its memory
// (live 0x21f000..0x860000) is compared with the oracle's after the same passes, with the sample-channel
// answers of the port's Miles model replayed to the oracle (emu_m2.py --ail-returns).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT, ROOT } from './fixtures.js';
import { levelSetupFromCapture, classifyIngame, INGAME_CLASSES } from './levels.js';
import { nodeSyncFS } from './nodefs.js';
import { Session } from '../../src/host/session.js';

export const FIXTURES = path.join(DATA_ROOT, 'local/captures/oracle/input');
export const CLASS_NAMES = Object.keys(INGAME_CLASSES);

export async function loadScenario(ref) {
  const [file, name] = ref.split('#');
  const mod = await import(path.resolve(ROOT, file));
  const sc = mod[name];
  if (!sc) throw new Error(`scenario ${ref} not found`);
  return sc.clone();
}

// the port's run: returns { s, sc, ail } after `passes` passes; `shift` delays every event by that many passes (negative control)
export async function runPort(ref, passes, { shift = 0, level = 1 } = {}) {
  const sc = await loadScenario(ref);
  sc.shift = shift;
  const { c, error } = await levelSetupFromCapture(level);
  if (error) throw error;
  const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS() });
  s.g.ailLog = [];
  if (sc.patch) sc.patch(s.g);
  let ailAt = 0;
  for (let p = 0; p < passes; p++) {
    if (p === sc.start) ailAt = s.g.ailLog.length;
    sc.feed(s, p);
    s.addTicks(s.ticksPerPass());
    s.pass();
  }
  const ail = s.g.ailLog.slice(ailAt).map(([n, v]) => (n === 'AIL_allocate_sample_handle' ? [0, v] : [1, v]));
  return { s, sc, ail };
}

// the loop-head memory the oracle starts from: the patched start state after K idle passes
export async function startDump(ref, level = 1) {
  const sc = await loadScenario(ref);
  const { c, error } = await levelSetupFromCapture(level);
  if (error) throw error;
  const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS() });
  if (sc.patch) sc.patch(s.g);
  for (let p = 0; p < sc.start; p++) { s.addTicks(s.ticksPerPass()); s.pass(); }
  return Buffer.from(s.g.m.u8a.subarray(0x21f000, 0x860000));
}

export function loadFixtures() {
  const file = path.join(FIXTURES, 'meta.json');
  if (!fs.existsSync(file)) throw new Error(`SETUP FAILURE: missing ${file} (tools/dev/input_fixture.mjs)`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function oracleMemory(name, meta) {
  const file = path.join(FIXTURES, `${name}.emu.bin`);
  if (!fs.existsSync(file)) throw new Error(`SETUP FAILURE: missing oracle fixture ${file}`);
  const buf = fs.readFileSync(file);
  if (crypto.createHash('sha256').update(buf).digest('hex') !== meta.runs[name].sha256) throw new Error(`SETUP FAILURE: ${file} checksum mismatch`);
  return new Uint8Array(buf);
}

export function diffAgainst(s, o) {
  return classifyIngame(s.g.m.u8a, o, CLASS_NAMES);
}
