// Build the initial memory image from the user's ZED.EXE: LE objects at their runtime bases
// with fixups relocated to those bases (as DOS/4GW does). BSS (beyond the file pages) is zero.
import { loadLE } from '../formats/le.js';
import { Memory, OBJ1_LIVE, OBJ2_LIVE, OBJ2_DOS_COPY, OBJ3_LIVE } from './memory.js';

export function buildMemory(zedExe) {
  const bases = { 1: OBJ1_LIVE, 2: OBJ2_LIVE, 3: OBJ3_LIVE };
  const le = loadLE(zedExe, bases);
  const mem = new Memory();
  for (const o of le.objects) {
    const src = le.image.subarray(o.base - le.base, o.base - le.base + o.vsize);
    mem.set(bases[o.index], src);
    if (o.index === 2) mem.set(OBJ2_DOS_COPY, src); // FUN_0006e490's copy in DOS memory
  }
  return { mem, le };
}
