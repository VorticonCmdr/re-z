// Fixture access of the poke scenarios (tests/unit/pokescen.js, tests/unit/poke.test.js, tools/dev/mkpoke.mjs).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';

export const POKE_DIR = path.join(DATA_ROOT, 'local/captures/oracle/poke');
const LO = 0x21f000;

// a copy of the base dump with the pokes applied (static addresses: code object + 0x20f000, data objects + 0x1fe000)
export function pokeStart(base, pokes) {
  const buf = new Uint8Array(base);
  for (const [addr, hex] of pokes) {
    const live = addr + (addr >= 0xd0000 ? 0x1fe000 : 0x20f000);
    if (hex.length % 2) throw new Error(`odd hex length at ${addr.toString(16)}`);
    for (let i = 0; i < hex.length / 2; i++) buf[live - LO + i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  }
  return buf;
}

// static address -> live address (code object + 0x20f000, data objects + 0x1fe000)
const live = (addr) => addr + (addr >= 0xd0000 ? 0x1fe000 : 0x20f000);
// writes `pokes` into a running game's memory (a scenario's `at` events: delivered at the loop head before pass `pass`)
export function pokeNow(mem, pokes) {
  for (const [addr, hex] of pokes) for (let i = 0; i < hex.length / 2; i++) mem.u8a[live(addr) + i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
}
// the oracle's script events for a scenario's `at` list (emu_m2.py --script: @14741#N = the N-th loop head = before pass N - 1;
// poke ADDR=VALUE:SIZE, VALUE a little-endian integer)
export function oracleScript(at = []) {
  return at.map(([pass, pokes]) => `@14741#${pass + 1}:poke:` + pokes.map(([addr, hex]) => {
    const bytes = hex.match(/../g);
    return `${addr.toString(16)}=${[...bytes].reverse().join('')}:${bytes.length}`;
  }).join(',')).join(';');
}

export function pokeFixture(name) {
  const file = path.join(POKE_DIR, name);
  const metaFile = path.join(POKE_DIR, 'meta.json');
  if (!fs.existsSync(file) || !fs.existsSync(metaFile)) {
    throw new Error(`SETUP FAILURE: missing poke fixture ${file} (docs/evidence/levels.md "Poke scenarios": node tools/dev/mkpoke.mjs)`);
  }
  const buf = fs.readFileSync(file);
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  if (!process.env.POKE_NOCHECK && crypto.createHash('sha256').update(buf).digest('hex') !== meta.files[name]) throw new Error(`SETUP FAILURE: ${file} checksum mismatch`);
  return new Uint8Array(buf);
}
