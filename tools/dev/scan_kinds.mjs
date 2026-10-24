// Dev aid: which unit kinds (+0x30) and object types the 20 campaign levels' start states hold, and which object types the boarding path accepts
// (pointer class table 0x10746f[type] != 0): the evidence that a unit of kind 0x26 (state 0x3c) cannot occur (docs/re/NOTES.md "States 0x3c / 0x3f / 0x48 / 0x4b").
//   node tools/dev/scan_kinds.mjs
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const D = 0x1fe000;
const allTypes = new Set();
const allKinds = new Set();
let classes = null;
for (let lv = 1; lv <= 20; lv++) {
  const { c, error } = await levelSetupFromCapture(lv);
  if (error) { console.log(lv, 'error', error.message); continue; }
  const m = c.mem.u8a;
  const u16 = (a) => m[a + D] | (m[a + D + 1] << 8);
  const u32 = (a) => (u16(a) | (u16(a + 2) << 16)) >>> 0;
  const kinds = new Set();
  for (let i = 0; i < 0x100; i++) {
    const a = 0x162e54 + i * 0xb8;
    if (m[a + 0x30 + D] === 0 && u16(a + 0x2c) === 0) continue;
    kinds.add(m[a + 0x30 + D]);
    allKinds.add(m[a + 0x30 + D]);
  }
  const types = new Set();
  for (let n = 0; n < 0xc8; n++) {
    const e = 0x1b188c + n * 0x28;
    if (u16(e) === 0xffff) continue;
    const q = Math.floor(((u32(e + 4) - (0xd5974 + D)) & 0xffff) / 0x19);
    types.add(q);
    allTypes.add(q);
  }
  classes ??= Array.from({ length: 0x50 }, (_, q) => m[0x10746f + q + D]);
  const hex = (s) => [...s].sort((a, b) => a - b).map((x) => x.toString(16)).join(' ');
  console.log(`level ${lv}: unit kinds ${hex(kinds)} | object types ${hex(types)}`);
}
const hex = (s) => [...s].sort((a, b) => a - b).map((x) => x.toString(16)).join(' ');
console.log('all unit kinds at start:', hex(allKinds));
console.log('all object types at start:', hex(allTypes));
console.log('boardable object types (class table 0x10746f != 0):', classes.map((v, q) => (v ? q.toString(16) : null)).filter(Boolean).join(' '));
console.log('kind 0x26 at start:', allKinds.has(0x26), ' object type 0x26 at start:', allTypes.has(0x26), ' boardable:', classes[0x26] !== 0);
