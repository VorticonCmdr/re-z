// The mouse pointer sprite choice FUN_00080dbb, shared by the interrupt-time redraw (timer.js)
// and the pointer animation of the VGA swap (screen.js FUN_00080f5c). No module dependencies
// besides memory.js, so both can import it without an import cycle.
import { S } from './memory.js';

// FUN_00080dbb pointer sprite by cursor shape: [0xf3db7] -> base (animated ones + frame/2)
const ANIM = { 4: 0xadb, 0x2d: 0xabf, 3: 0xab7, 0x2b: 0xac7, 0x2c: 0xacf, 0xa: 0xb15, 0xae4: 0xae4,
  0xae8: 0xae8, 0xaec: 0xaec, 6: 0xb0d };

// FUN_00080dbb: pointer position and sprite ([0x1d59eb] gets ECX: CX = sprite, the upper word
// is the interrupted code's ECX, see `ecxHigh`)
export function pointerSprite(g, ecxHigh = 0) {
  let ax = g.w(0xf3cdb), bx = g.w(0xf3cdd);
  if (g.b(0xfe97b) !== 0) { ax = g.w(0xf3d51); bx = g.w(0xf3d53); }
  ax = (ax + g.w(0xf3d5f)) & 0xffff;
  bx = (bx + g.w(0xf3d61)) & 0xffff;
  if (ax & 0x8000) ax = 0;
  if (bx & 0x8000) bx = 0;
  g.m.copy(S(0x138eb2), S(0xd0018), 0x10); // FUN_0005f385
  remapColour(g, g.b(0xfe948) & 3); // CALL [0xf44dc + (fe948 & 3) * 4]
  let cx = g.w(0xf3db7);
  if (cx === 0) cx = 0xad7;
  else if (cx === 0xad8) cx = 0xad8;
  else if (ANIM[cx] !== undefined) cx = ANIM[cx] + (g.b(0x1d59ea) >> 1);
  else if (cx === 0x824) cx = 0;
  g.setd(0x1d59eb, ((ecxHigh << 16) | cx) >>> 0);
  return { ax, bx };
}

// FUN_0005f3c9 / 0005f3e2 / 0005f3fb / 0005f414: the 16-entry pointer remap at 0xd0018
function remapColour(g, k) {
  const f = g.d(0xf44dc + k * 4) - 0x20f000;
  const base = { 0x5f3c9: 0x10, 0x5f3e2: 0x20 }[f];
  if (base === undefined) { g.unsupported(f, 'pointer colour table entry'); return; }
  for (let i = 0; i < 0x10; i++) g.setb(0xd0018 + i, base + i);
  g.setb(0xff324, 0);
}

