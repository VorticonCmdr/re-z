// Dev aid: a scenario start state = a loop-head dump (tools/dev/level_run.mjs LEVEL PASS 1 PASS OUT:
// live 0x21f000..0x860000) with bytes changed. The port (tools/dev/level_pass_cmp.mjs) and the oracle
// (emu_m2.py --start-mem) both start from the changed file, so a path that the level's own play does
// not reach yet (or only much later) can be compared byte for byte.
//   node tools/dev/poke_dump.mjs IN.bin OUT.bin ADDR=BYTES [ADDR=BYTES ...]
// ADDR is a static address (hex), BYTES hex digits in memory order (e.g. d6a5c=00100000 sets the
// level clock dword to 0x1000).
import fs from 'node:fs';
const [inp, out, ...pokes] = process.argv.slice(2);
const LO = 0x21f000;
const buf = new Uint8Array(fs.readFileSync(inp));
for (const p of pokes) {
  const [a, hex] = p.split('=');
  const addr = parseInt(a, 16);
  const live = addr + (addr >= 0xd0000 ? 0x1fe000 : 0x20f000);
  if (hex.length % 2) throw new Error(`odd hex length in ${p}`);
  for (let i = 0; i < hex.length / 2; i++) buf[live - LO + i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
}
fs.writeFileSync(out, buf);
