// Pixel effects ("particles"): pool 0x149714, [0x1c5414] / [0xf41ac] records of 0x2c bytes
// (+0 x / 0xfc18 = free, +2 y, +4 height, +6/+8 world origin, +0xa/+0xb/+0xc velocities,
// +0xd/+0xe drag reload/countdown, +0xf colour, +0x10/+0x11 colour fade countdown/reload,
// +0x12 lifetime, +0x14 expiry routine (live code pointer), +0x18 kind flags, +0x19 frame,
// +0x1a frame limit, +0x1b colour slot / trail flags, +0x1c sprite base, +0x1e/+0x20 angle,
// +0x22..+0x28 trail list). Spawned by FUN_0006beaf with a per-kind init routine [0xf409c].
import { S, D_CODE } from '../memory.js';
import { rand } from '../core.js';
import { register } from '../pass.js';
import { cover } from '../cover.js';
import { callCode, CODE_CALLBACKS, randEax, s16, s8, mapCell } from './fxcommon.js';
import { putPixel } from './control.js';
import { Draw, fxPixel } from './draw.js';
import { playSample, nearView } from './sound.js';
import { explosion, blast } from './blast.js';

const FREE = 0xfc18;

// Draw calls of these subsystems go straight to the SVGA screen and keep draw-time state in
// game memory (bank 0x1e6652 of FUN_00037bb1, remap 0xd0008 / silhouette 0xff324 of the colour
// slots, the rotozoom scratch 0x1e6898). That state is not modelled yet: stop.
export function drawBoundary(g, site, what) {
  g.unsupported(site, `draw-time memory effects of ${what} not modelled (bank 0x1e6652, remap/silhouette, rotozoom scratch)`);
}

// Video-driver entries called for their side effects; only the RET stub 0x69ae2 is known
export function videoCall(g, ptrStatic, site) {
  if (g.b(0xff352) === 0) { g.vgaCallPtr(ptrStatic); return; } // VGA: [0xf436c] = FUN_00081513 and the others
  const t = (g.d(ptrStatic) - D_CODE) >>> 0;
  if (t === 0x69ae2) return; // RET
  g.unsupported(site, `video driver call [0x${ptrStatic.toString(16)}] = 0x${t.toString(16)}`);
}

// FUN_0006c651: first free particle (live) or null
export function freeParticle(g) {
  let n = g.d(0x1c5414);
  if (n === 0) g.unsupported(0x6c667, 'LOOP with ECX = 0 in FUN_0006c651');
  let edi = S(0x149714);
  for (; n > 0; n--, edi += 0x2c) if (g.m.u16(edi) === FREE) return edi;
  return null;
}

// FUN_0006beaf: spawn CX particles of the kind whose init routine is in [0xf409c]; position
// and parameters in 0xf3d47/0xf3d49, 0xff32d (+0x18), 0xff32e (+0x1b), 0xf3ebf (+0x1c),
// 0xff342 (+0x1a), 0xff32c (+0xf), 0xff32f (+0x10/+0x11), trail 0x132ff1/0x132ff5/0x132ff9.
// Returns the last particle started (the EBP the caller sees afterwards), or null (EBP unchanged).
export function spawnParticles(g, cx) {
  let last = null;
  if (g.b(0xff33a) !== 0) return last;
  let ecx = cx & 0xffff;
  if (ecx === 0) g.unsupported(0x6bf60, 'FUN_0006beaf with CX = 0 (DEC/JNZ wraps)');
  const m = g.m;
  for (; ecx > 0; ecx--) {
    const ebp = freeParticle(g);
    if (ebp === null) return last;
    last = ebp;
    m.w16(ebp, 0);
    m.w16(ebp + 2, 0);
    m.w16(ebp + 4, 0);
    m.w16(ebp + 6, g.w(0xf3d47));
    m.w16(ebp + 8, g.w(0xf3d49));
    m.w8(ebp + 0x18, g.b(0xff32d));
    m.w8(ebp + 0x1b, g.b(0xff32e));
    m.w16(ebp + 0x1c, g.w(0xf3ebf));
    m.w8(ebp + 0x1a, g.b(0xff342));
    m.w8(ebp + 0xf, g.b(0xff32c));
    m.w32(ebp + 0x24, g.d(0x132ff1));
    m.w32(ebp + 0x28, g.d(0x132ff5));
    m.w8(ebp + 0x22, g.b(0x132ff9));
    m.w8(ebp + 0x23, 0);
    m.w8(ebp + 0x10, g.b(0xff32f));
    m.w8(ebp + 0x11, g.b(0xff32f));
    m.w16(ebp + 0x20, 0);
    m.w16(ebp + 0x1e, 0);
    callCode(g, g.d(0xf409c), { ebp }, 0x6bf5a);
  }
  return last;
}

// FUN_0006bf68: smoke puffs (12 at detail [0xff36d] >= 1, 6 below 0, else 3 + rand & 7)
export function spawnSmoke(g) {
  let ecx = 0xc;
  const d = g.sb(0xff36d);
  if (!(d >= 1)) {
    ecx = 6;
    if (d === 0) ecx = 3 + (rand(g, 0x6bf8e) & 7);
  }
  smokeParticles(g, ecx);
}

// FUN_0006bf93: CX smoke particles at 0xf3d47/0xf3d49 with the parameters of FUN_0006beaf's
// globals, own motion and lifetime (no init routine)
function smokeParticles(g, cx) {
  if (g.b(0xff33a) !== 0) return;
  const m = g.m;
  for (let n = cx & 0xffff; ;) {
    const ebp = freeParticle(g);
    if (ebp === null) return;
    m.w16(ebp, 0);
    m.w16(ebp + 2, 0);
    m.w16(ebp + 4, 0);
    m.w8(ebp + 0x19, rand(g, 0x6bfc6) & 3);
    m.w16(ebp + 6, g.w(0xf3d47));
    m.w16(ebp + 8, g.w(0xf3d49));
    const r = rand(g, 0x6bfe4);
    m.w8(ebp + 0xa, ((r & 0xf) - 8) & 0xff);
    m.w8(ebp + 0xb, (((r >> 8) & 0xf) - 8) & 0xff);
    m.w8(ebp + 0xc, -((rand(g, 0x6bff9) & 7) + 4) & 0xff);
    m.w8(ebp + 0xd, 1);
    m.w8(ebp + 0xe, 1);
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w8(ebp + 0x18, g.b(0xff32d));
    m.w8(ebp + 0x1b, g.b(0xff32e));
    m.w16(ebp + 0x1c, g.w(0xf3ebf));
    m.w16(ebp + 0x12, (rand(g, 0x6c030) & 0xf) + 0x2f);
    m.w8(ebp + 0xf, g.b(0xff32c));
    m.w8(ebp + 0x10, g.b(0xff32f));
    m.w8(ebp + 0x11, g.b(0xff32f));
    n = (n - 1) & 0xffff; // DEC CX; JNZ
    if (n === 0) return;
  }
}

// FUN_0006a7f5: debris particles (init 0x6a804)
export function spawnDebris(g, cx) {
  g.setd(0xf409c, S(0x6a804));
  return spawnParticles(g, cx);
}
CODE_CALLBACKS.set(0x6a804, (g, { ebp }) => {
  const m = g.m;
  m.w8(ebp + 0x19, rand(g, 0x6a809) & 3);
  const r1 = rand(g, 0x6a813);
  const bl = r1 & 0xf, bh = (r1 >> 8) & 0xf;
  const r2 = rand(g, 0x6a820) & 0x707;
  m.w8(ebp + 0xa, ((r2 & 0xff) + bl - 0xc) & 0xff);
  m.w8(ebp + 0xb, ((r2 >> 8) + bh - 0xc) & 0xff);
  m.w8(ebp + 0xc, -((rand(g, 0x6a838) & 7) + 4) & 0xff);
  m.w32(ebp + 0x14, g.w(0xf3ebf) === 0x76f ? S(0x6a8dd) : S(0x6c05a));
  m.w16(ebp + 0x12, 0xc8);
  m.w8(ebp + 0xd, 2);
  m.w8(ebp + 0xe, 1);
});

// FUN_0006a869: blood particles (init 0x6a878: as 0x6a804 with a lower climb -((rand & 3) + 1))
export function spawnBlood(g, cx) {
  g.setd(0xf409c, S(0x6a878));
  spawnParticles(g, cx);
}
CODE_CALLBACKS.set(0x6a878, (g, { ebp }) => {
  const m = g.m;
  m.w8(ebp + 0x19, rand(g, 0x6a87d) & 3);
  const r1 = rand(g, 0x6a887);
  const bl = r1 & 0xf, bh = (r1 >> 8) & 0xf;
  const r2 = rand(g, 0x6a894) & 0x707;
  m.w8(ebp + 0xa, ((r2 & 0xff) + bl - 0xc) & 0xff);
  m.w8(ebp + 0xb, ((r2 >> 8) + bh - 0xc) & 0xff);
  m.w8(ebp + 0xc, -((rand(g, 0x6a8ac) & 3) + 1) & 0xff);
  m.w32(ebp + 0x14, g.w(0xf3ebf) === 0x76f ? S(0x6a8dd) : S(0x6c05a));
  m.w16(ebp + 0x12, 0xc8);
  m.w8(ebp + 0xd, 2);
  m.w8(ebp + 0xe, 1);
});

// 0x6a8dd: expiry of a body part (debris / blood with sprite 0x76f): outside the map it is just
// freed; on water a splash (sample 9 near the view, explosion of size 0 with [0x13c96c] and
// [0x13c967]); else a stationary remains record (FUN_0002bdfe: the first free of 150 at
// 0x181334: position, frames [0x133088] / + 0x18, timers 2, colour slot +0x1b & 3)
CODE_CALLBACKS.set(0x6a8dd, (g, { ebp }) => {
  const m = g.m;
  const ax = (m.u16(ebp + 6) + g.w(0x1398c0)) & 0xffff;
  const bx = (m.u16(ebp + 8) + g.w(0x1398c2)) & 0xffff;
  const cell = (S(0xf6910) + (ax >>> 4) + (bx & 0xfff0) * 8 + 0x4000) | 0; // FUN_0005f36d
  if (cell <= S(0xfa910) || cell > S(0xfe910)) {
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w16(ebp, FREE);
    return;
  }
  const c = m.u8(cell) & 0x7f;
  if ([9, 0x2a, 0x26, 0x28, 0x27].includes(c)) {
    m.w16(ebp, FREE);
    m.w32(ebp + 0x14, S(0x6c05a));
    if (nearView(g, ax, bx)) {
      g.setb(0x134471, 0xff);
      if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 9));
    }
    g.setb(0x13c96c, 1);
    g.setb(0x13c967, 1);
    explosion(g, ax, bx, 0, ebp); // FUN_00082e0c
    g.setb(0x13c967, 0);
    g.setb(0x13c96c, 0);
    return;
  }
  let edi = S(0x181334);
  let n = 0x96;
  for (; n > 0; n--, edi += 0x30) if (m.u16(edi) === 0xffff) break;
  if (n > 0) {
    m.w16(edi, ax);
    m.w16(edi + 2, bx);
    m.w8(edi + 0x26, 0);
    m.w16(edi + 0x14, g.w(0x133088));
    m.w16(edi + 0x16, (g.w(0x133088) + 0x18) & 0xffff);
    m.w8(edi + 0x20, 2);
    m.w8(edi + 0x22, 2);
    m.w8(edi + 0x21, 0);
    m.w8(edi + 0x1f, 0);
    m.w8(edi + 0x29, 0);
    m.w8(edi + 0x27, m.u8(ebp + 0x1b) & 3);
  }
  m.w16(ebp, FREE);
});

// FUN_0006aa34: generic spark init
export function sparkInit(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x19, 0);
  const r = rand(g, 0x6aa41);
  m.w8(ebp + 0xa, ((r & 0x1f) - 0x10) & 0xff);
  m.w8(ebp + 0xb, (((r >> 8) & 0x1f) - 0x10) & 0xff);
  m.w8(ebp + 0xc, -((rand(g, 0x6aa56) & 3) + 2) & 0xff);
  m.w8(ebp + 0xd, 3);
  m.w8(ebp + 0xe, 3);
  m.w32(ebp + 0x14, S(0x6c05a));
  m.w16(ebp + 0x12, 0xc8);
}

// FUN_0006adb4: CX rock chunks (init 0x6adc3: a spark thrown 2 higher, spinning (+0x20 =
// (rand & 0x3f) - 0x20), life 0xc8; expiry 0x6adef: (rand & 3) + 4 debris particles of sprite
// [0x13308a] and 2/4/6/8 of [0x13308c] at its position, then freed)
export function spawnRocks(g, cx) {
  g.setd(0xf409c, S(0x6adc3));
  spawnParticles(g, cx);
}
CODE_CALLBACKS.set(0x6adc3, (g, { ebp }) => {
  const m = g.m;
  sparkInit(g, ebp);
  m.w8(ebp + 0xc, (m.u8(ebp + 0xc) - 2) & 0xff);
  m.w32(ebp + 0x14, S(0x6adef));
  m.w16(ebp + 0x12, 0xc8);
  m.w16(ebp + 0x20, ((rand(g, 0x6adde) & 0x3f) - 0x20) & 0xffff);
  m.w16(ebp + 0x1e, 0);
});
// FUN_0006aea7's particle (init 0x6aeca, expiry 0x6adef as the rocks): a big rock thrown from a destroyed bridge (frame +0x19 = rand & 3, a
// velocity of 20-ish pixels per axis, climb -max(3, (rand & 0xf) - 3), life 0x1f4, spinning)
CODE_CALLBACKS.set(0x6aeca, (g, { ebp }) => {
  const m = g.m;
  m.w8(ebp + 0x19, rand(g, 0x6aecf) & 3);
  const r = rand(g, 0x6aed9);
  let al = r & 0x1f, ah = (r >> 8) & 0x1f;
  al = (al + (al >> 2)) & 0xff;
  ah = (ah + (ah >> 2)) & 0xff;
  m.w8(ebp + 0xa, (al - 0x14) & 0xff);
  m.w8(ebp + 0xb, (ah - 0x14) & 0xff);
  let c = ((rand(g, 0x6aefa) & 0xf) - 3) | 0;
  if (c < 3) c = 3;
  m.w8(ebp + 0xc, (-c) & 0xff);
  m.w8(ebp + 0xd, 1);
  m.w8(ebp + 0xe, 3);
  m.w32(ebp + 0x14, S(0x6adef));
  m.w16(ebp + 0x12, 0x1f4);
  m.w16(ebp + 0x20, ((rand(g, 0x6af23) & 0x3f) - 0x20) & 0xffff);
  m.w16(ebp + 0x1e, 0);
});
CODE_CALLBACKS.set(0x6adef, (g, { ebp }) => {
  const m = g.m;
  g.setw(0xf3d47, (m.u16(ebp + 6) + g.w(0x1398c0) - 0x98) & 0xffff);
  g.setw(0xf3d49, (m.u16(ebp + 8) + g.w(0x1398c2) - 0x54) & 0xffff);
  g.setb(0xff32f, 0);
  g.setb(0xff32e, 0);
  g.setb(0xff32d, 4);
  g.setb(0xff342, 5);
  g.setw(0xf3ebf, g.w(0x13308a));
  spawnDebris(g, (rand(g, 0x6ae4f) & 3) + 4);
  g.setw(0xf3ebf, g.w(0x13308c));
  const d = g.b(0xff36d);
  spawnDebris(g, d === 0 ? 2 : d === 1 ? 4 : d === 2 ? 6 : 8);
  m.w16(ebp, FREE);
});

// FUN_0006af81: CX falling parts of a destroyed object (init 0x6af90: a spark thrown 2 higher,
// spinning, drag 4, life 0x190; landing 0x6b541: a blast of 0 at its position ([0x13c967]);
// outside the map freed; on water sample 8 and a splash explosion, else sample 0xb, an
// explosion of 0 ([0x13c96c], [0x13c967]) and 4 / 8 / 16 / 32 debris particles)
export function spawnFallingParts(g, cx) {
  g.setd(0xf409c, S(0x6af90));
  spawnParticles(g, cx);
}
function fallingPartInit(g, ebp, ret) {
  const m = g.m;
  sparkInit(g, ebp);
  m.w8(ebp + 0xc, (m.u8(ebp + 0xc) - 2) & 0xff);
  m.w32(ebp + 0x14, S(0x6b541));
  m.w16(ebp + 0x12, 0x190);
  m.w16(ebp + 0x20, ((rand(g, ret) & 0x3f) - 0x20) & 0xffff);
  m.w16(ebp + 0x1e, 0);
  m.w8(ebp + 0xd, 4);
  m.w8(ebp + 0xe, 4);
}
CODE_CALLBACKS.set(0x6af90, (g, { ebp }) => fallingPartInit(g, ebp, 0x6afab));
// FUN_0006afc4: the same particle for the parts of a tree (init 0x6afd3, the same code)
export function spawnTreeParts(g, cx) {
  g.setd(0xf409c, S(0x6afd3));
  spawnParticles(g, cx);
}
CODE_CALLBACKS.set(0x6afd3, (g, { ebp }) => fallingPartInit(g, ebp, 0x6afee));
CODE_CALLBACKS.set(0x6b541, (g, { ebp }) => {
  const m = g.m;
  const pos = () => [(m.u16(ebp + 6) + g.w(0x1398c0)) & 0xffff, (m.u16(ebp + 8) + g.w(0x1398c2)) & 0xffff];
  let [ax, bx] = pos();
  g.setb(0x13c967, 1);
  blast(g, ax, bx, 0, ebp);
  g.setb(0x13c967, 0);
  [ax, bx] = pos();
  const esi = mapCell(ax, bx) + 0x4000;
  if ((esi | 0) <= (S(0xfa910) | 0) || (esi | 0) > (S(0xfe910) | 0)) {
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w16(ebp, FREE);
    return;
  }
  const c = m.u8(esi) & 0x7f;
  const water = c === 9 || c === 0x26 || c === 0x2a || c === 0x27 || c === 0x28;
  if (water) {
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w16(ebp, FREE);
  }
  if (nearView(g, ax, bx)) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, water ? 8 : 0xb));
  }
  g.setb(0x13c96c, 1);
  g.setb(0x13c967, 1);
  explosion(g, ax, bx, 0, ebp);
  g.setb(0x13c967, 0);
  g.setb(0x13c96c, 0);
  if (water) return;
  g.setw(0xf3d47, (m.u16(ebp + 6) + g.w(0x1398c0) - 0x9a) & 0xffff);
  g.setw(0xf3d49, (m.u16(ebp + 8) + g.w(0x1398c2) - 0x50) & 0xffff);
  g.setb(0xff32f, 0);
  g.setb(0xff32e, 0);
  g.setb(0xff32d, 4);
  g.setw(0xf3ebf, 0xfa);
  const d = g.b(0xff36d);
  spawnDebris(g, d === 0 ? 4 : d === 1 ? 8 : d === 2 ? 0x10 : 0x20);
  m.w16(ebp, FREE);
});

// FUN_0006aa75: CX burning pieces (init 0x6aa84: a spark thrown higher (+0xc = -13, half the
// horizontal speed, drag 1), kind flags | 0x30, spinning (+0x20 = (rand & 0x3f) - 0x20), life
// 0x3c, landing 0x6aac2)
export function spawnBurningPieces(g, cx) {
  g.setd(0xf409c, S(0x6aa84));
  spawnParticles(g, cx);
}
CODE_CALLBACKS.set(0x6aa84, (g, { ebp }) => {
  const m = g.m;
  sparkInit(g, ebp);
  m.w8(ebp + 0xc, 0xf3);
  m.w8(ebp + 0xa, (s8(m.u8(ebp + 0xa)) >> 1) & 0xff);
  m.w8(ebp + 0xb, (s8(m.u8(ebp + 0xb)) >> 1) & 0xff);
  m.w8(ebp + 0xd, 1);
  m.w8(ebp + 0xe, 1);
  m.w8(ebp + 0x18, m.u8(ebp + 0x18) | 0x30);
  m.w32(ebp + 0x14, S(0x6aac2));
  m.w16(ebp + 0x12, 0x3c);
  m.w16(ebp + 0x20, ((rand(g, 0x6aab1) & 0x3f) - 0x20) & 0xffff);
  m.w16(ebp + 0x1e, 0);
});

// 0x6aac2: a burning piece lands: outside the map nothing happens (it stays); on water it is
// freed with a splash (sample 8 near the view unless [0x107dc8]; explosion of size 0x10 with
// [0x13c967] / [0x13c96c]); else an explosion of size 0x7f ([0x13c967]; the vehicle-part
// sprites 0x166b / 0x616 / 0x162f / 0x16ba / 0x74d / 0x14d9 / 0x1637 / 0x200 / 0x14c5 / 0x735
// / 0x1638 / 0x1640 / 0x163c also [0x13c96c] and sample 0xb near the view) and the piece
// becomes a flame (sprite 0x1d9, 7 frames, life 0x15) with sparks and debris (4 / 8 / 16 / 32
// by detail)
const PART_SPRITES = new Set([0x166b, 0x616, 0x162f, 0x16ba, 0x74d, 0x14d9, 0x1637, 0x200, 0x14c5, 0x735, 0x1638, 0x1640, 0x163c]);
CODE_CALLBACKS.set(0x6aac2, (g, { ebp }) => {
  const m = g.m;
  const ax = (m.u16(ebp + 6) + g.w(0x1398c0)) & 0xffff;
  const bx = (m.u16(ebp + 8) + g.w(0x1398c2)) & 0xffff;
  const cell = (S(0xf6910) + (ax >>> 4) + (bx & 0xfff0) * 8 + 0x4000) | 0; // FUN_0005f36d
  if (cell <= S(0xfa910) || cell > S(0xfe910)) return;
  const c = m.u8(cell) & 0x7f;
  if ([9, 0x2a, 0x26, 0x28, 0x27].includes(c)) {
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w16(ebp, FREE);
    if (nearView(g, ax, bx) && g.b(0x107dc8) === 0) {
      g.setb(0x134471, 0xff);
      if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 8));
    }
    g.setb(0x13c967, 1);
    g.setb(0x13c96c, 1);
    explosion(g, ax, bx, 0x10, ebp); // FUN_00082e0c
    g.setb(0x13c96c, 0);
    g.setb(0x13c967, 0);
    return;
  }
  if (PART_SPRITES.has(m.u16(ebp + 0x1c))) {
    g.setb(0x13c96c, 1);
    if (nearView(g, ax, bx)) {
      g.setb(0x134471, 0xff);
      if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0xb));
    }
  }
  g.setb(0x13c967, 1);
  explosion(g, ax, bx, 0x7f, ebp);
  g.setb(0x13c96c, 0);
  g.setb(0x13c967, 0);
  m.w16(ebp + 0x1c, 0x1d9);
  m.w16(ebp + 0x12, 0x15);
  m.w8(ebp + 0x19, 0);
  m.w8(ebp + 0x1a, 7);
  m.w8(ebp + 0x10, 2);
  m.w8(ebp + 0x11, 2);
  m.w32(ebp + 0x14, S(0x6c05a));
  m.w16(ebp + 0x20, 0);
  m.w8(ebp + 0xc, 0xfb);
  m.w16(ebp + 4, 0xffff);
  const d = g.b(0xff36d);
  const n = d === 0 ? 4 : d === 1 ? 8 : d === 2 ? 0x10 : 0x20;
  g.setw(0xf3d47, (m.u16(ebp + 6) + g.w(0x1398c0) - 0x98) & 0xffff);
  g.setw(0xf3d49, (m.u16(ebp + 8) + g.w(0x1398c2) - 0x54) & 0xffff);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0x22d);
  g.setb(0xff342, 5);
  spawnSparks(g, n); // FUN_0006aa11
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 4);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0xfa);
  spawnDebris(g, n); // FUN_0006a7f5
});

// FUN_0006aa11: CX sparks (init 0x6aa34), also while particles are switched off ([0xff33a]
// is cleared around the spawn)
export function spawnSparks(g, cx) {
  const saved = g.b(0xff33a);
  g.setb(0xff33a, 0);
  g.setd(0xf409c, S(0x6aa34));
  spawnParticles(g, cx);
  g.setb(0xff33a, saved);
}
CODE_CALLBACKS.set(0x6aa34, (g, { ebp }) => sparkInit(g, ebp));

// FUN_0006ba7e / FUN_0006bc4e: CX water splash drops (init 0x6baa1 / 0x6bc71, expiry
// 0x6bb0b / 0x6bcdb: a small smoke puff of colour 9), also with particles off
export function spawnSplash(g, cx, second = false) {
  const saved = g.b(0xff33a);
  g.setb(0xff33a, 0);
  g.setd(0xf409c, S(second ? 0x6bc71 : 0x6baa1));
  spawnParticles(g, cx);
  g.setb(0xff33a, saved);
}
function splashInit(g, ebp, base, expiry) {
  const m = g.m;
  m.w8(ebp + 0x19, rand(g, base + 5) & 3);
  const r = rand(g, base + 0xf);
  const al = r & 0x1f, ah = (r >> 8) & 0x1f;
  m.w8(ebp + 0xa, (al + (al >> 2) - 0x14) & 0xff);
  m.w8(ebp + 0xb, (ah + (ah >> 2) - 0x14) & 0xff);
  let c = s8(((rand(g, base + 0x30) & 0xf) - 3) & 0xff);
  if (c < 3) c = 3;
  m.w8(ebp + 0xc, -c & 0xff);
  m.w8(ebp + 0xd, 1);
  m.w8(ebp + 0xe, 3);
  m.w32(ebp + 0x14, S(expiry));
  m.w16(ebp + 0x12, 0x1f4);
  m.w16(ebp + 0x20, ((randEax(g, base + 0x59) & 0x3f) - 0x20) & 0xffff);
  m.w16(ebp + 0x1e, 0);
}
function splashExpiry(g, ebp) {
  const m = g.m;
  g.setw(0xf3d47, m.u16(ebp + 6) + g.w(0x1398c0) - 0xa0);
  g.setw(0xf3d49, m.u16(ebp + 8) + g.w(0x1398c2) - 0x5c);
  g.setb(0xff32c, 9);
  g.setb(0xff32f, 0x80);
  g.setb(0xff32d, 0x80);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0);
  spawnSmoke(g);
  m.w16(ebp, FREE);
}
CODE_CALLBACKS.set(0x6baa1, (g, { ebp }) => splashInit(g, ebp, 0x6baa1, 0x6bb0b));
CODE_CALLBACKS.set(0x6bc71, (g, { ebp }) => splashInit(g, ebp, 0x6bc71, 0x6bcdb));
CODE_CALLBACKS.set(0x6bb0b, (g, { ebp }) => splashExpiry(g, ebp));
CODE_CALLBACKS.set(0x6bcdb, (g, { ebp }) => splashExpiry(g, ebp));

// FUN_0006b2b7: burning debris (init 0x6b2c6, expiry 0x6b2fa)
export function spawnBurning(g, cx) {
  g.setd(0xf409c, S(0x6b2c6));
  spawnParticles(g, cx);
}
CODE_CALLBACKS.set(0x6b2c6, (g, { ebp }) => {
  const m = g.m;
  sparkInit(g, ebp);
  m.w8(ebp + 0xc, (m.u8(ebp + 0xc) - 2) & 0xff);
  m.w32(ebp + 0x14, S(0x6b2fa));
  m.w16(ebp + 0x12, 0x190);
  m.w16(ebp + 0x20, ((randEax(g, 0x6b2e1) & 0x3f) - 0x20) & 0xffff);
  m.w16(ebp + 0x1e, 0);
  m.w8(ebp + 0xd, 4);
  m.w8(ebp + 0xe, 4);
});

// 0x6af43 (FUN_0006af34): fort debris, expiry 0x6b734
function fortDebrisInit(g, ebp) {
  const m = g.m;
  sparkInit(g, ebp);
  m.w8(ebp + 0xc, (m.u8(ebp + 0xc) - 2) & 0xff);
  m.w32(ebp + 0x14, S(0x6b734));
  m.w16(ebp + 0x12, 0x190);
  let r = ((randEax(g, 0x6af5e) & 0x3f) - 0x20) | 0;
  if (r === 0) r = 6;
  m.w16(ebp + 0x20, r & 0xffff);
  m.w16(ebp + 0x1e, 0);
  m.w8(ebp + 0xd, 4);
  m.w8(ebp + 0xe, 4);
}
CODE_CALLBACKS.set(0x6af43, (g, { ebp }) => fortDebrisInit(g, ebp));
// 0x6ba50 (FUN_0006ba41): short-lived fort sparks
CODE_CALLBACKS.set(0x6ba50, (g, { ebp }) => {
  const m = g.m;
  fortDebrisInit(g, ebp);
  m.w32(ebp + 0x14, S(0x6c05a));
  m.w8(ebp + 0xc, (m.u8(ebp + 0xc) + 1) & 0xff);
  m.w16(ebp + 0x12, 0x1c);
  m.w8(ebp + 0x19, 0);
  m.w8(ebp + 0x1a, 7);
  m.w8(ebp + 0x10, 4);
  m.w8(ebp + 0x11, 4);
  m.w8(ebp + 0xd, 4);
  m.w8(ebp + 0xe, 4);
});

// 0x6c05a: default expiry: free the particle
CODE_CALLBACKS.set(0x6c05a, (g, { ebp }) => g.m.w16(ebp, FREE));

// FUN_0006c7bf: project (x, y, z) at 0x1398a8 through the camera 0x1398d0..0x1398d8 to the
// screen point 0x1398c0/0x1398c2 (intermediates in 0x13989c..0x1398a4)
function project(g) {
  const m = g.m;
  const ebp = (g.d(0xf4038) + g.w(0x1398d8)) >>> 0;
  const a = s16(g.w(0x1398a8) - g.w(0x1398d0));
  g.setd(0x13989c, a);
  const b = s16(g.w(0x1398aa) - g.w(0x1398d2));
  g.setd(0x1398a0, b);
  const c = s16(g.w(0x1398ac) - g.w(0x1398d4));
  g.setd(0x1398a4, c);
  const cs = m.s16(ebp + 0x100), sn = m.s16(ebp);
  const zr = ((c * cs) >> 10) + ((b * sn) >> 10);
  const yr = ((b * cs) >> 10) - ((c * sn) >> 10);
  g.setd(0x1398a0, yr);
  g.setd(0x1398a4, zr);
  let d = s16(zr);
  if (d === 0) d = 1;
  const div = (n) => {
    const q = Math.trunc(n / d);
    if (q > 0x7fffffff || q < -0x80000000) return g.divideError(0x6c87d, 'rotozoom: IDIV EBX');
    return q;
  };
  g.setw(0x1398c0, (div((a << 8) | 0) + 0xa0) & 0xffff);
  g.setw(0x1398c2, (div((yr << 8) | 0) + 0x64) & 0xffff);
}

// FUN_0006c1b4 do_pixel_fx
export function doPixelFx(g) {
  const m = g.m;
  g.fxLog = g.fxDraws = []; // the pass's effect draws (src/game/subsys/draw.js fxPixel)
  videoCall(g, 0xf436c, 0x6c1b4);
  g.setw(0x1398d0, 1);
  g.setw(0x1398d2, 0x1d7);
  g.setw(0x1398d4, 0xff00);
  g.setw(0x1398d8, 0x352);
  g.setd(0x1398dc, 0);
  let ebp = S(0x149714);
  let ecx = g.d(0xf41ac);
  g.pAx = null; // AX / BX before the first particle: what the video call and the caller left (not modelled)
  g.pBx = null;
  if (ecx === 0) g.unsupported(0x6c1fe, 'LOOP with ECX = 0 in do_pixel_fx');
  for (; ecx > 0; ecx--, ebp += 0x2c) {
    if (m.u16(ebp) === FREE) continue;
    g.setd(0x1398dc, g.d(0x1398dc) + 1);
    const life = (m.u16(ebp + 0x12) - 1) & 0xffff;
    m.w16(ebp + 0x12, life);
    let state = life & 0x8000 ? 'expire' : 'move';
    // AX / BX at the life expiry 0x6c20c are the previous iteration's exit registers (g.pAx / g.pBx, null = not known); a
    // landing expiry passes the registers of the step
    g.particleAx = g.pAx;
    g.particleBx = g.pBx;
    if (state === 'expire' && g.pAx !== null) cover('particleLifeExpiry');
    for (;;) {
      if (state === 'move') {
        state = particleStep(g, ebp);
        if (state === 'next') { g.pAx = g.exitAx; g.pBx = g.exitBx; break; }
      }
      // 0x6c615: expiry
      if (m.u8(ebp + 0x1b) & 4) {
        const esi = m.u32(ebp + 0x28);
        m.w8(esi + 0xa, m.u8(ebp + 0x23));
        m.w8(esi + 0xb, m.u8(ebp + 0x23));
      }
      const cb = m.u32(ebp + 0x14);
      callCode(g, cb, { ebp, ax: g.particleAx, bx: g.particleBx }, 0x6c631);
      if (!CODE_CALLBACKS.has((cb - D_CODE) >>> 0)) break; // gated expiry (non-strict): leave the particle
      // the callback's exit registers: the default 0x6c05a (MOV word [EBP],0xfc18; RET) and 0x6b734 (every register inside PUSHAD /
      // POPAD) keep them; the others are not modelled
      if (!REGS_KEPT.has((cb - D_CODE) >>> 0)) { g.particleAx = null; g.particleBx = null; }
      g.pAx = g.particleAx;
      g.pBx = g.particleBx;
      if (m.s16(ebp + 4) < 0) break;
      if (m.u16(ebp) === FREE) break;
      state = 'move';
    }
  }
}

// expiry routines that leave AX / BX as they found them (static addresses)
const REGS_KEPT = new Set([0x6c05a, 0x6b734]);

// FUN_0003cf5a (SVGA sprite blitter): does it reach a row helper? Its clipping before the first one (0x3cf84..0x3d049): the sprite number below
// the count [0x19cd66], the position (x, y) inside the window [0xf40fc.. 0xf4104] x [0xf4100.. 0xf4108] with the height h (header byte 0) and width
// 8 * byte 1 left over after the top / bottom cuts [static]
function spriteDrawn(g, ax, bx, cx) {
  const m = g.m;
  const x = s16(ax), y = s16(bx);
  if ((cx & 0xffff) >= g.w(0x19cd66)) return false;
  const esi = g.d(0x19cd68 + (cx & 0xffff) * 4);
  let h = m.u8(esi);
  const w = m.u8(esi + 1) * 8;
  if (y >= (g.d(0xf4108) | 0)) return false;
  if (y + h <= 0) return false;
  if (x >= (g.d(0xf4104) | 0)) return false;
  if (x + w <= 0) return false;
  let top = y;
  if (y - (g.d(0xf4100) | 0) < 0) {
    h -= (g.d(0xf4100) | 0) - y;
    if (h <= 0) return false;
    top = g.d(0xf4100) | 0;
  }
  if (top + h > (g.d(0xf4108) | 0)) {
    h = (g.d(0xf4108) | 0) - top;
    if (h <= 0) return false;
  }
  return true;
}

// BX after the sprite blitter FUN_0003cf5a (SVGA) given (ax, bx, cx): it ends with EBX = the remap table pointer 0xd0008 (the row helpers 0x3c693 ... load
// it) when a row was drawn, else with the BX it was given (the POP at 0x3cf6d undoes MOVSX EBX,BX) [oracle: particle-life-sprite: 0xe008 after a drawn
// sprite]; the silhouette flag [0xff324] = 1 draws through other helpers: not modelled (candidates)
function afterSprite(g, rb, ax, bx, cx) {
  if (g.b(0xff352) === 0 || rb === null) return null;
  if (g.b(0xff324) === 1) return [rb, S(0xd0008) & 0xffff];
  return spriteDrawn(g, ax, bx, cx) ? S(0xd0008) & 0xffff : rb;
}

// BX after the pixel driver call [ptr] with BX = rb: FUN_0003d5d9 ends with EBX = BX + [0x13134d] (the screen window offset), the 2x2
// dot FUN_0003d646 with BX + 1 + that, the shaded dot FUN_000801c0 restores it [static]; the VGA drivers are not modelled (null)
function driverBx(g, ptr, rb) {
  if (g.b(0xff352) === 0 || rb === null) return null;
  const t = (g.d(ptr) - D_CODE) >>> 0;
  const d = g.d(0x13134d);
  if (t === 0x3d5d9) return (rb + d) & 0xffff;
  if (t === 0x3d646) return (rb + 1 + d) & 0xffff;
  if (t === 0x801c0) return rb;
  return null;
}

// [[0xf4158] + 0xc00ea] (DOS-memory copy): set = the sprite calls are skipped
const drawSkipped = (g) => g.m.u8((g.d(0xf4158) + S(0xc00ea)) >>> 0) !== 0;

// CALL [ptr] of a particle plot with AX, BX, colour DL: the SVGA pixel drivers are put-pixel
// FUN_0003d5d9, the 2x2 dot 0x3d646 and the shaded 2x2 dot FUN_000801c0 (colours from the
// tileset table [0x105e32 + [0x1078bc] * 4] + DL * 4 into 0x13c6fb..0x13c6fd, none for 0xff);
// only their bank switching and these colour bytes are game memory
function pixelDriver(g, ptr, site, ax, bx, dl) {
  if (g.b(0xff352) === 0) { g.vgaCallPtr(ptr, ax & 0xffff, bx & 0xffff, 0, dl & 0xff); return; } // VGA entries
  const t = (g.d(ptr) - D_CODE) >>> 0;
  if (t === 0x3d5d9) { fxPixel(g, ax, bx, dl); putPixel(g, ax, bx, dl); return; }
  if (t === 0x3d646) {
    fxPixel(g, ax, bx, dl);
    fxPixel(g, ax + 1, bx, dl);
    fxPixel(g, ax + 1, bx + 1, dl);
    fxPixel(g, ax, bx + 1, dl);
    putPixel(g, ax, bx, dl);
    putPixel(g, ax + 1, bx, dl);
    putPixel(g, ax + 1, bx + 1, dl);
    putPixel(g, ax, bx + 1, dl);
    return;
  }
  if (t === 0x801c0) {
    const m = g.m;
    const tb = m.u32(S(0x105e32) + g.w(0x1078bc) * 4);
    if (m.u8((tb + dl * 4) >>> 0) === 0xff) return;
    for (let i = 0; i < 3; i++) g.setb(0x13c6fb + i, m.u8((tb + dl * 4 + i) >>> 0));
    fxPixel(g, ax, bx, g.b(0x13c6fb));
    fxPixel(g, ax, bx + 1, g.b(0x13c6fc));
    fxPixel(g, ax + 1, bx, g.b(0x13c6fc));
    fxPixel(g, ax + 1, bx + 1, g.b(0x13c6fd));
    putPixel(g, ax, bx, g.b(0x13c6fb));
    putPixel(g, ax, bx + 1, g.b(0x13c6fc));
    putPixel(g, ax + 1, bx, g.b(0x13c6fc));
    putPixel(g, ax + 1, bx + 1, g.b(0x13c6fd));
    return;
  }
  drawBoundary(g, site, `particle plot [0x${ptr.toString(16)}] = 0x${t.toString(16)}`);
}

// 0x6c3ef..0x6c4c9: colour slot +0x1b & 3 ([0xf44dc + slot * 4]), then sprite +0x19 + +0x1c
// at (AX, BX): rotated/zoomed (zoom -(+4) >> 3, angle +0x1e += +0x20 at detail > 2) for +0x18
// bit 3 at detail [0xff36d] > 1, else plain; frame +0x19 advances (wrapping after +0x1a,
// signed) unless +0x10 is set
function particleSprite(g, ebp, ax, bx) { // returns 'sprite' / 'roto' when that draw call ran, else 'none'
  const m = g.m;
  let how = 'none';
  const d = new Draw(g);
  d.colour(m.u8(ebp + 0x1b) & 3);
  const cx = (m.u8(ebp + 0x19) + m.u16(ebp + 0x1c)) & 0xffff;
  if ((m.u8(ebp + 0x18) & 8) && g.b(0xff36d) > 1) {
    d.done();
    g.setw(0xd052c, ((-m.u8(ebp + 4)) & 0xff) >> 3);
    g.setd(0xf4130, 0);
    if (g.b(0xff36d) > 2) {
      const dx = (m.u16(ebp + 0x1e) + m.u16(ebp + 0x20)) & 0xff;
      m.w16(ebp + 0x1e, dx);
      g.setd(0xf4130, dx);
    }
    if (!drawSkipped(g)) {
      const d2 = new Draw(g);
      d2.rotozoom(ax, bx, cx);
      d2.done();
      how = 'roto';
    }
    g.setd(0xf4130, 0);
  } else {
    if (!drawSkipped(g)) { d.sprite(0xf42ec, ax, bx, cx); how = 'sprite'; }
    d.done();
  }
  if (m.u8(ebp + 0x10) !== 0) return how;
  const f = (m.u8(ebp + 0x19) + 1) & 0xff;
  m.w8(ebp + 0x19, f);
  if (!(s8(m.u8(ebp + 0x1a)) >= s8(f))) m.w8(ebp + 0x19, 0);
  return how;
}

// 0x6c212..0x6c60f: draw decision and motion of one particle; returns 'next' or 'expire'
function particleStep(g, ebp) {
  const m = g.m;
  g.setw(0x1398a8, m.u16(ebp));
  g.setw(0x1398aa, m.u16(ebp + 2));
  g.setw(0x1398ac, m.u16(ebp + 4));
  project(g);
  let ax = s16(g.w(0x1398c0) + m.u16(ebp + 6) - g.w(0xf3f60));
  let bx = s16(g.w(0x1398c2) + m.u16(ebp + 8) - g.w(0xf3f64));
  let rb = bx & 0xffff; // the register BX as the loop leaves it (null: a draw call left it unknown)
  const k = m.u8(ebp + 0x18);
  if (!(k & 4)) {
    if (ax > g.sw(0xf40fc) && bx > g.sw(0xf4100)) {
      if (k & 2 || k & 0x80) {
        if (ax < s16(g.w(0xf4104) - 1) && bx < s16(g.w(0xf4108) - 1)) {
          pixelDriver(g, k & 2 ? 0xf4328 : 0xf4384, k & 2 ? 0x6c2e2 : 0x6c316, ax, bx, m.u8(ebp + 0xf));
          rb = driverBx(g, k & 2 ? 0xf4328 : 0xf4384, rb);
        }
      } else if (ax < g.sw(0xf4104) && bx < g.sw(0xf4108)) {
        pixelDriver(g, 0xf4324, 0x6c2ae, ax, bx, m.u8(ebp + 0xf));
        rb = driverBx(g, 0xf4324, rb);
      }
    }
  } else if (m.u16(ebp + 0x1c) === 0xfa) {
    if (ax > g.sw(0xf40fc) && bx > g.sw(0xf4100) && ax < g.sw(0xf4104) && bx < g.sw(0xf4108)) {
      // 0x6c4ef: frame +0x19 of the height step (-(+4) >> 5, at most 4) from sprite 0xfa
      let dl = (((-m.u8(ebp + 4)) & 0xff) >> 5) & 0xff;
      if (s8(dl) > 4) dl = 4;
      const cx = (m.u8(ebp + 0x19) + dl * 4 + 0xfa) & 0xffff;
      if (!drawSkipped(g)) {
        const d = new Draw(g);
        d.sprite(0xf42ec, ax, bx, cx);
        d.done();
        rb = afterSprite(g, rb, ax, bx, cx);
      }
      m.w8(ebp + 0x19, (m.u8(ebp + 0x19) + 1) & 3);
    }
  } else {
    const f1b = m.u8(ebp + 0x1b);
    if (f1b & 4) {
      if (f1b & 8) {
        // trail point record (+0x24 cursor, stride +0x22 * 10)
        const edi = m.u32(ebp + 0x24);
        m.w16(edi, (g.w(0x1398c0) + m.u16(ebp + 6)) & 0xffff);
        m.w16(edi + 2, (g.w(0x1398c2) + m.u16(ebp + 8)) & 0xffff);
        m.w16(edi + 4, (m.u8(ebp + 0x19) + m.u16(ebp + 0x1c)) & 0xffff);
        m.w8(edi + 6, (m.u16(ebp + 0x1e) + m.u16(ebp + 0x20)) & 0xff);
        m.w8(edi + 7, (((-m.u8(ebp + 4)) & 0xff) >> 3));
        m.w8(edi + 8, m.u8(ebp + 0x23));
        m.w8(ebp + 0x23, (m.u8(ebp + 0x23) + 1) & 0xff);
        m.w32(ebp + 0x24, (edi + m.u8(ebp + 0x22) * 10) >>> 0);
      }
      m.w8(ebp + 0x1b, m.u8(ebp + 0x1b) ^ 8);
    }
    ax = s16(ax + 0xc8);
    if (ax > g.sw(0xf40fc)) {
      ax = s16(ax - 0x10e);
      if (ax < g.sw(0xf4104)) {
        bx = s16(bx + 0xc8);
        rb = bx & 0xffff;
        if (bx > g.sw(0xf4100)) {
          bx = s16(bx - 0x10e);
          rb = bx & 0xffff;
          if (bx < g.sw(0xf4108)) {
            rb = (bx + 0x46) & 0xffff; // 0x6c3eb ADD BX,0x46
            const spr = (m.u8(ebp + 0x19) + m.u16(ebp + 0x1c)) & 0xffff; // the frame is advanced after the draw
            const how = particleSprite(g, ebp, s16(ax + 0x46), s16(bx + 0x46));
            if (how === 'sprite') rb = afterSprite(g, rb, s16(ax + 0x46), s16(bx + 0x46), spr);
            else if (how === 'roto') rb = null; // CALL [0xf4308] (0x466a8): EBX not modelled
          }
        }
      }
    }
  }
  // 0x6c53e: motion
  m.w16(ebp, (m.u16(ebp) + s8(m.u8(ebp + 0xa))) & 0xffff);
  m.w16(ebp + 2, (m.u16(ebp + 2) + s8(m.u8(ebp + 0xb))) & 0xffff);
  const out = (v) => ((v - 0xffe0) & 0x8000) !== 0;
  let v = (g.w(0x1398c0) + m.u16(ebp + 6)) & 0xffff;
  if (out(v) || g.sw(0xf3d17) <= s16(v)) {
    m.w16(ebp, FREE);
    g.exitAx = v; // 0x6c649: AX = the x sum just compared
    g.exitBx = rb;
    return 'next';
  }
  v = (g.w(0x1398c2) + m.u16(ebp + 8)) & 0xffff;
  if (out(v) || g.sw(0xf3d19) <= s16(v)) {
    m.w16(ebp, FREE);
    g.exitAx = v; // AX = the y sum
    g.exitBx = rb;
    return 'next';
  }
  const z = m.s16(ebp + 4) + s8(m.u8(ebp + 0xc));
  m.w16(ebp + 4, z & 0xffff);
  const cbw = s8(m.u8(ebp + 0xc)) & 0xffff; // AX at a landing expiry: CBW of +0xc (0x6c595)
  g.particleAx = cbw;
  g.particleBx = rb; // BX there: the screen y of the particle (0x6c24e) as the draw calls left it
  if (z > 0) {
    m.w16(ebp + 4, 0);
    if (!(m.u8(ebp + 0x18) & 1)) return 'expire';
    const bounce = ((-m.u8(ebp + 0xc)) + 1) & 0xff;
    m.w8(ebp + 0xc, bounce);
    if (bounce === 0) return 'expire';
  }
  // 0x6c5b3: drag
  let axr = cbw; // AX: CBW of +0xc; AL is replaced by the new +0xb in the drag block and by +0x11 in the colour fade
  const e = (m.u8(ebp + 0xe) - 1) & 0xff;
  m.w8(ebp + 0xe, e);
  if (e & 0x80) {
    m.w8(ebp + 0xe, m.u8(ebp + 0xd));
    const k2 = m.u8(ebp + 0x18);
    const toward0 = (b) => (b === 0 ? 0 : (b & 0x80 ? b + 1 : b - 1) & 0xff);
    if (!(k2 & 0x10)) m.w8(ebp + 0xa, toward0(m.u8(ebp + 0xa)));
    if (!(k2 & 0x20)) m.w8(ebp + 0xb, toward0(m.u8(ebp + 0xb)));
    if (!(k2 & 0x40)) m.w8(ebp + 0xc, (m.u8(ebp + 0xc) + 1) & 0xff);
    axr = (axr & 0xff00) | m.u8(ebp + 0xb);
  }
  // 0x6c5f7: colour fade
  const c = (m.u8(ebp + 0x10) - 1) & 0xff;
  m.w8(ebp + 0x10, c);
  if (c & 0x80) {
    m.w8(ebp + 0x10, m.u8(ebp + 0x11));
    const f = (m.u8(ebp + 0xf) - 1) & 0xff;
    m.w8(ebp + 0xf, f === 0x3f ? 0x40 : f);
    axr = (axr & 0xff00) | m.u8(ebp + 0x11);
  }
  g.exitAx = axr;
  g.exitBx = rb;
  return 'next';
}

register(0x6c1b4, doPixelFx);
