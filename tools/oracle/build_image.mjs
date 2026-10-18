// Oracle input: ZED.EXE relocated to the live DOS/4GW bases, including obj2 (the 16-bit
// object; live base 0x19d000 = [0xf40f4] - [0xf4158] in the captures) and the game's copy of
// obj2 in conventional memory at 0xdad0 (FUN_0006e490). Usage: node build_image.mjs OUT.bin
import fs from 'node:fs';
import path from 'node:path';
import { loadLE } from '../../src/formats/le.js';

const root = process.env.Z_DATA_ROOT || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const exe = new Uint8Array(fs.readFileSync(path.join(root, 'game/Z/ZED.EXE')));
const bases = { 1: 0x21f000, 2: 0x19d000, 3: 0x2ce000 };
const le = loadLE(exe, bases);
const mem = new Uint8Array(0x900000);
for (const o of le.objects) {
  const src = le.image.subarray(o.base - le.base, o.base - le.base + o.vsize);
  mem.set(src, bases[o.index]);
  if (o.index === 2) mem.set(src, 0xdad0);
}
fs.writeFileSync(process.argv[2], mem);
