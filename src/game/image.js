// Build the initial memory image from the user's ZED.EXE: LE objects at their runtime bases
// with fixups relocated to those bases (as DOS/4GW does). BSS (beyond the file pages) is zero.
import { loadLE } from '../formats/le.js';
import { Memory, OBJ1_LIVE, OBJ3_LIVE } from './memory.js';

export function buildMemory(zedExe) {
  const bases = { 1: OBJ1_LIVE, 2: 0xc0000, 3: OBJ3_LIVE }; // obj2 (16:16 alias) unused by the port
  const le = loadLE(zedExe, bases);
  const mem = new Memory();
  for (const o of le.objects) {
    if (o.index === 2) continue;
    const src = le.image.subarray(o.base - le.base, o.base - le.base + o.vsize);
    mem.set(bases[o.index], src);
  }
  return { mem, le };
}
