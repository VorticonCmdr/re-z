// play_shwing (0x3eb7d): the "shwing" build-up animation of new guns/buildings. 64 slots of
// 0x18 bytes at 0x1c4104: +0 live pointer to the animation (+0 part count | 0x80 flag,
// +6/+8 origin, +0xa/+0xb, +0xc.. steps of count x 10-byte parts), +4 the object being
// built, +8/+0xa position, +0xc step, +0x10 object for the speech, +0x14 start delay.
// Parts are drawn at once with the rotozoom routine (src/game/subsys/draw.js Draw); the
// state effects (part copy 0x1ebba8, 0xf4130, 0xd052c, 0x132ffc/0x132ffe, counters, sounds,
// completion) are ported.
import { S } from '../memory.js';
import { register } from '../pass.js';
import { callCode, s16, s8, CODE_CALLBACKS } from './fxcommon.js';
import { BUILDING_INIT } from '../screen-panel.js';
import { playSample, panToScreenX, nearView } from './sound.js';
import { Draw } from './draw.js';
import { speechRequest } from './speech.js';

// sample 0x2e/0x2c near (AX, BX) with the 100-pass repeat guard 0x10cd23
function shwingSound(g, ax, bx, id, guard, skipNone) {
  if (!nearView(g, ax, bx)) return;
  if (guard && g.d(0x10cd23) !== 0) return;
  g.setb(0x134471, 0xff);
  if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, id));
  g.setd(0x10cd23, 0x64);
  const al = g.b(0x134471);
  if (skipNone && al === 0xff) return;
  panToScreenX(g, al);
}

// FUN_000462e4 / FUN_00046264: "construction complete" speech for the player's own objects
function completionSpeech(g, ebp, phrase) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  // a record never used has +0x10 = 0: the byte is read from the real-mode vector table (DOSBox: 0x13 at 0x31)
  let team;
  if (ebp === 0) team = 0x13; // [approx, oracle: tick0.mem byte 0x31; the DOSBox IVT model does not hold it]
  else if (ebp < 0x400) { g.unsupported(0x462f0, 'speech object in low memory'); return; } else team = g.m.u8(ebp + 0x31);
  if ((team & 3) !== g.b(0xfe91d)) return;
  g.setd(0xf4174, ebp);
  speechRequest(g, 4, phrase);
}

// FUN_0009c1c5: building record (0x17de88, 64 x 0x1e) whose cell box contains (AX, BX)
export function buildingAt(g, ax, bx) {
  const m = g.m;
  const cx = (ax & 0xffff) >> 4, cy = (bx & 0xffff) >> 4;
  let esi = S(0x17de88);
  for (let n = 0x40; n > 0; n--, esi += 0x1e) {
    if (m.u16(esi) === 0xffff) continue;
    if (cx < m.u16(esi)) continue;
    if (s16(cx) >= m.s16(esi + 4)) continue;
    if (cy < m.u16(esi + 2)) continue;
    if (s16(cy) >= m.s16(esi + 6)) continue;
    return esi;
  }
  return null;
}

// the per-type routines [type record + 0x36] that FUN_0002589d calls for a rebuilt building: the level
// start's building initialisers (src/game/screen-panel.js fn3f612), ESI = the type record of EBP
for (const [fn, f] of Object.entries(BUILDING_INIT)) {
  CODE_CALLBACKS.set(Number(fn), (g, { ebp }) => f(g, ebp, S(0xd6120) + ((g.m.u8(ebp + 4) * 0x4a) & 0xffff)));
}

// FUN_00025837: reset a gun object after its build-up (EBP = object, AL = type)
function gunReady(g, ebp, al) {
  const m = g.m;
  m.w32(ebp + 0x1e, 0xffffffff);
  const esi = S(0xd6120) + ((al * 0x4a) & 0xffff);
  m.w16(ebp + 0x1c, m.u16(ebp + 0x1a));
  m.w16(ebp + 8, 0xffff);
  for (const o of [0x11, 0x12, 0x13, 0x14, 0x15, 0xa]) m.w8(ebp + o, 0);
  m.w8(ebp + 0x33, 2);
  m.w16(ebp + 0x39, 0);
  m.w8(ebp + 7, 0xff);
  m.w16(ebp + 0x34, 0);
  m.w32(ebp + 0x4b, 0xffffffff);
  m.w8(ebp + 6, m.u8(ebp + 6) & 0xf2);
  let edi = m.u32(ebp + 0x3c);
  m.w32(ebp + 0x16, edi);
  for (let n = 0x32; n > 0; n--, edi += 0x12) m.w16(edi, 0xffff); // FUN_0008281d
  callCode(g, m.u32(esi + 0x36), { ebp }, 0x2589d); // per-type routine
  const b = buildingAt(g, m.u16(ebp), m.u16(ebp + 2)); // FUN_0003f745
  if (b !== null) m.w32(ebp + 0x1e, b);
}

export function playShwing(g) {
  const m = g.m;
  let esi = S(0x1c4104);
  for (let n = 0x40; n > 0; n--, esi += 0x18) {
    const anim = m.u32(esi);
    if (anim === 0) continue;
    g.setw(0x132fe9, m.u16(anim + 6));
    g.setw(0x132feb, m.u16(anim + 8));
    g.setw(0x132fed, m.u16(esi + 8));
    g.setw(0x132fef, m.u16(esi + 0xa));
    if (m.u16(esi + 0x14) !== 0) {
      m.w16(esi + 0x14, m.u16(esi + 0x14) - 1);
      continue;
    }
    const step = (m.u8(esi + 0xc) - 1) & 0xffff;
    g.setw(0x132ffa, step);
    m.w8(esi + 0xc, (m.u8(esi + 0xc) - 1) & 0xff);
    g.setd(0x132888, esi);
    g.setd(0xf40c0, anim);
    const parts = m.u16(anim) & 0x7f;
    g.setw(0xf3e93, parts);
    const src = (anim + ((((step * parts) & 0xffff) * 0xa) & 0xffff) + 0xc) >>> 0;
    if (s16(parts) >= 0x28) return g.crash({ entry: 0x646b7, where: 'shwing with >= 0x28 parts (JMP 0x646b7 at 0x3ec19)', regs: { eax: null, ebx: null, ecx: parts, edx: null, esi: null, edi: null, ebp: null, esp: null } }); // [static]
    if (parts === 0) g.loopWrap(0x3ec22, 'shwing with 0 parts (LOOP with ECX = 0)');
    m.copy(S(0x1ebba8), src, parts * 10);
    let edi = S(0x1ebba8);
    for (let k = parts; k > 0; k--, edi += 0xa) {
      g.setd(0xf4130, m.u8(edi + 6));
      g.setw(0xd052c, s8(g.b(0xff36d)) > 2 ? m.u8(edi + 7) : 0);
      const x = m.u16(edi), y = m.u16(edi + 2), c = m.u16(edi + 4);
      if ((x | y | c) === 0) continue;
      let ax = (x - g.w(0x132fe9) + g.w(0x132fed)) & 0xffff;
      let bx = (y - g.w(0x132feb) + g.w(0x132fef)) & 0xffff;
      g.setw(0x132ffc, ax);
      g.setw(0x132ffe, bx);
      ax = s16(ax - g.w(0xf3f60) + 0xc8);
      bx = s16(bx - g.w(0xf3f64));
      if (ax <= g.sw(0xf40fc)) continue;
      if (s16(ax - 0x10e) >= g.sw(0xf4104)) continue;
      bx = s16(bx + 0xc8);
      if (bx <= g.sw(0xf4100)) continue;
      if (s16(bx - 0x10e) >= g.sw(0xf4108)) continue;
      // 0x3ece9: at the screen position, sprite CX (+ [0x133096] for CX <= 0x10, signed)
      let cx = c;
      if (s16(cx) <= 0x10) cx = (cx + g.w(0x133096)) & 0xffff;
      const d = new Draw(g);
      d.rotozoom(s16(ax - 0xc8) & 0xffff, s16(bx - 0xc8) & 0xffff, cx);
      d.done();
    }
    const slot = g.d(0x132888);
    if (g.w(0x132ffa) === 7) {
      const obj = m.u32(slot + 4);
      shwingSound(g, m.u16(obj), m.u16(obj + 2), 0x2c, true, false);
    }
    if (g.w(0x132ffa) !== 1) continue;
    // 0x3edfb: last step: the object is complete
    if (!(m.u16(anim) & 0x80)) {
      const ebp = m.u32(esi + 4);
      gunReady(g, ebp, m.u8(ebp + 4));
      m.w8(ebp + 0x37, 0);
      const r = m.u16(ebp + 0x49);
      const v = r === 0xffff ? 0xffffffff : (((r * 0x11) & 0xffff) * 0x64) >>> 0;
      m.w32(ebp + 0x45, v);
      shwingSound(g, m.u16(ebp), m.u16(ebp + 2), 0x2e, false, true);
      if (g.b(0xfe91e) !== 0) g.unsupported(0x3eea0, 'multiplayer shwing completion');
      completionSpeech(g, m.u32(esi + 0x10), 0x830);
    } else {
      const ebp = m.u32(esi + 4);
      const c = (m.u8(ebp + 0x10) - 1) & 0xff;
      m.w8(ebp + 0x10, c);
      if (c === 0) {
        m.w8(ebp + 0xf, m.u8(ebp + 0xf) & 0xd1);
        m.w8(ebp + 0x19, 0);
        const a = m.u16(ebp + 0xa);
        m.w16(ebp + 8, a === 0 ? 0x12c : a);
        m.w32(ebp + 0x140, ((m.u8(ebp + 0x12) * 0x11) & 0xffff) * 0x64 >>> 0);
        g.setb(0x1f21bc, 1);
        shwingSound(g, m.u16(ebp), m.u16(ebp + 2), 0x2e, false, true);
        if (g.b(0xfe91e) !== 0) g.unsupported(0x3ef6a, 'multiplayer shwing completion');
        completionSpeech(g, m.u32(esi + 0x10), 0x82f);
      }
    }
    m.w32(esi, 0);
    m.w8(anim + 0xb, m.u8(anim + 0xa));
  }
  if (g.d(0x10cd23) !== 0) g.setd(0x10cd23, g.d(0x10cd23) - 1);
}

// the effect draws of the pass end here (opened by do_pixel_fx)
function playShwingStep(g) {
  try {
    playShwing(g);
  } finally {
    g.fxLog = null;
  }
}

register(0x3eb7d, playShwingStep);
