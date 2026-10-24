// EXPLORATORY: which unit states (+0x35 of active units, table 0x162e54) occur in the loop-head dumps (live 0x21f000..0x860000)
// of the oracle fixtures (local/captures/oracle/{play,eco,poke}/*.emu.bin and base_*.bin): a state -> files / units map.
//   node tools/dev/scan_states.mjs 3,3c,3f,48 [DIR ...]
import fs from 'node:fs';
import path from 'node:path';
const want = new Set(process.argv[2].split(',').map((x) => parseInt(x, 16)));
const dirs = process.argv.slice(3).length ? process.argv.slice(3) : ['play', 'eco', 'poke'].map((d) => `local/captures/oracle/${d}`);
const LO = 0x21f000, D3 = 0x1fe000;
for (const dir of dirs) {
  for (const f of fs.readdirSync(dir).sort()) {
    if (!f.endsWith('.bin')) continue;
    const buf = fs.readFileSync(path.join(dir, f));
    if (buf.length < 0x500000) continue;
    const hits = [];
    for (let i = 0; i < 0xf0; i++) {
      const a = 0x162e54 + i * 0xb8 + D3 - LO;
      if (!(buf[a + 0x31] & 4)) continue;
      const st = buf[a + 0x35];
      if (want.has(st)) hits.push(`${i}:${st.toString(16)}(t${buf[a + 0x30].toString(16)})`);
    }
    if (hits.length) console.log(path.basename(dir) + '/' + f, hits.join(' '));
  }
}
