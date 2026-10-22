// FUN_000804c2 / FUN_00080516: the dotted polyline of the drag box (0x68a38) and of the order
// path (show_current_order 0x4d1f7): map-coordinate points (dword pairs, x = -1 ends) joined
// by Bresenham lines with a 2x2 dot ([0xf4328] = 0x3d646) every 4th step; the dash phase
// [0x13c6fe] (DEC, AND 3 after each polyline) is where the first line starts, and the step
// count carries over from one line to the next ([0x13c6ff]). Line state 0x13c704..0x13c728
// (the stepper's code pointer in 0x13c724). Shared by the simulation (state, SVGA bank
// effects of the pixels) and the renderer (pixels): `dot(x, y, dl)` draws at screen (x, y).
import { S } from '../memory.js';

const s32 = (v) => v | 0;

export function polyline(g, esi, al, dot) {
  const m = g.m;
  g.setb(0x13c700, al);
  g.setb(0x13c6ff, g.b(0x13c6fe));
  if (g.b(0xff352) === 0) g.vgaCallPtr(0xf436c); // VGA: FUN_00081513 (write mode 0); the dots are [0xf4328] = FUN_0008004b
  else {
    const t = (g.d(0xf4328) - S(0x10000) + 0x10000) >>> 0;
    if (t !== 0x3d646) { g.unsupported(0x80668, `pixel driver [0xf4328] -> 0x${t.toString(16)}`); return; }
  }
  for (;;) {
    const eax = m.u32(esi), ebx = m.u32(esi + 4), ecx = m.u32(esi + 8), edx = m.u32(esi + 0xc);
    if (eax === 0xffffffff || ecx === 0xffffffff) break;
    line(g, eax, ebx, ecx, edx, g.b(0x13c700), dot);
    esi += 8;
  }
  g.setb(0x13c6fe, (g.b(0x13c6fe) - 1) & 3);
}

// FUN_00080516: line (EAX, EBX) -> (ECX, EDX), colour EBP
export function line(g, eax, ebx, ecx, edx, ebp, dot) {
  g.setd(0x13c704, eax);
  g.setd(0x13c708, ebx);
  g.setd(0x13c70c, ebp);
  let dx = s32(ecx - eax);
  let dy = s32(edx - ebx);
  let esi = 1;
  const right = dx > 0;
  if (!right) dx = s32(-dx);
  if (dy < 0) { dy = s32(-dy); esi = -1; }
  g.setd(0x13c710, esi >>> 0);
  if (dx >= dy) {
    g.setd(0x13c714, dx);
    g.setd(0x13c718, dx);
    g.setd(0x13c728, dx >> 1);
    g.setd(0x13c720, dy);
    g.setd(0x13c724, S(right ? 0x80671 : 0x80707));
  } else {
    g.setd(0x13c714, dy);
    g.setd(0x13c718, dy);
    g.setd(0x13c728, dy >> 1);
    g.setd(0x13c71c, dx);
    g.setd(0x13c724, S(right ? 0x806bc : 0x80752));
  }
  const step = STEPPERS[(g.d(0x13c724) - S(0x10000) + 0x10000) >>> 0];
  for (;;) {
    if (g.d(0x13c714) === 0) return;
    let n = g.b(0x13c6ff);
    if (n !== 0) {
      if (n > s32(g.d(0x13c714))) {
        n = g.d(0x13c714);
        g.setb(0x13c6ff, g.b(0x13c6ff) - (n & 0xff));
        step(g, n);
        return;
      }
      step(g, n);
    }
    g.setb(0x13c6ff, 4);
    const x = s32(g.d(0x13c704) - g.d(0xf3f60));
    if (x < 0) continue;
    const y = s32(g.d(0x13c708) - g.d(0xf3f64));
    if (y < 0) continue;
    if (x >= s32(g.d(0xf4104) - 1)) continue;
    if (y >= s32(g.d(0xf4108) - 1)) continue;
    if (g.b(0xff352) === 0) g.vgaCallPtr(0xf4328, x & 0xffff, y & 0xffff, 0, g.b(0x13c70c)); // VGA dot
    else dot(x, y, g.b(0x13c70c));
  }
}

// the steppers: ECX = min(ECX, [0x13c714]) steps along the major axis
function stepper(xMajor, xDir) {
  return (g, ecx) => {
    let ebx = s32(g.d(0x13c704));
    const esi = s32(g.d(0x13c710));
    const rem = s32(g.d(0x13c714));
    if (!(rem >= ecx)) ecx = rem;
    let edx = s32(g.d(0x13c728));
    const minor = s32(g.d(xMajor ? 0x13c720 : 0x13c71c));
    const major = s32(g.d(0x13c718));
    g.setd(0x13c714, (rem - ecx) >>> 0);
    for (; ecx > 0; ecx--) {
      edx = s32(edx - minor);
      if (xMajor) {
        if (edx < 0) {
          edx = s32(edx + major);
          g.setd(0x13c708, (g.d(0x13c708) + esi) >>> 0);
        }
        ebx = s32(ebx + xDir);
      } else {
        if (edx < 0) {
          edx = s32(edx + major);
          ebx = s32(ebx + xDir);
        }
        g.setd(0x13c708, (g.d(0x13c708) + esi) >>> 0);
      }
    }
    if (xMajor) {
      g.setd(0x13c704, ebx >>> 0);
      g.setd(0x13c728, edx >>> 0);
    } else {
      g.setd(0x13c728, edx >>> 0);
      g.setd(0x13c704, ebx >>> 0);
    }
  };
}
const STEPPERS = {
  0x80671: stepper(true, 1),
  0x80707: stepper(true, -1),
  0x806bc: stepper(false, 1),
  0x80752: stepper(false, -1),
};
