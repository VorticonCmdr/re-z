// A building destroyed (FUN_0003ea87, called by FUN_0003f7cb when an explosion takes its last hit
// point): the level's "something changed" flag, the building panel closed if it showed it, the
// terrain under it restamped with its destroyed pattern, the per-type debris effects (table 0x402d1:
// destroyfx.js, generated), two smoke stationary effects (FUN_000402f5), the destroyed-state effect
// record found for the damage list (FUN_0003f8be), the vehicle being repaired inside it killed, and
// every unit inside its footprint killed by the explosion (FUN_000638dc, FUN_0008479d). Static
// addresses [static; oracle: tests/unit/economy.test.js].
import { cover } from '../cover.js';
import { S } from '../memory.js';
import { randAlt } from '../core.js';
import { spawnParticles } from './particles.js';
import { stampTerrain } from '../screen-panel.js';
import { unitDies, unitKilled } from './damage.js';
import { destroyType0, destroyType1, destroyType4, destroyType7, destroyType8 } from './destroyfx.js';

const w16 = (v) => v & 0xffff;

// FUN_0003f890: one debris particle at (AX, BX) (FUN_0006af34: the debris particle kind), the
// trail pointer [0x132ff1] on to the next record
export function debris3f890(g, ax, bx) {
  g.setw(0xf3d47, w16(ax - 0xa0));
  g.setw(0xf3d49, w16(bx - 0x5c));
  g.setd(0xf409c, S(0x6af43));
  spawnParticles(g, 1);
  g.setd(0x132ff1, g.d(0x132ff1) + 0xa);
}

// the destroy routines of the building types, the table at 0x402d1 (types 2, 5, 6: a RET)
const DESTROY = { 0: destroyType0, 1: destroyType1, 4: destroyType4, 7: destroyType7, 8: destroyType8 };

// FUN_0002bdfe: the first free stationary-effect record (word 0 = 0xffff) or null
function freeEffect(g) {
  let edi = S(0x181334);
  for (let i = 0; i < 0x96; i++, edi += 0x30) if (g.m.u16(edi) === 0xffff) return edi;
  return null;
}

// FUN_000402f5 (ESI = the type record): a large smoke column at (x, y + 0x1e) and two small ones
// at random offsets (secondary RNG, 0x1f + (r & 0x1f) below and (r & 0x1f) right of the building)
function smokeColumns(g, ebp, type) {
  const m = g.m;
  let edi = freeEffect(g);
  if (edi === null) return;
  m.w16(edi, m.u16(ebp));
  m.w16(edi + 2, w16(m.u16(ebp + 2) + 0x1e));
  m.w8(edi + 0x26, 0xe2);
  m.w16(edi + 0x14, 0x1d9);
  m.w16(edi + 0x16, 0x1e0);
  m.w8(edi + 0x20, 2);
  m.w8(edi + 0x22, 2);
  m.w8(edi + 0x21, 0);
  m.w8(edi + 0x1f, 0);
  m.w8(edi + 0x27, 8);
  m.w8(edi + 0x23, (m.u8(type + 0x30) << 2) & 0xff);
  for (let n = 2; n > 0; n--) {
    edi = freeEffect(g);
    if (edi === null) return;
    const bx = w16((randAlt(g) & 0x1f) + 0x1f + m.u16(ebp + 2));
    const ax = w16((randAlt(g) & 0x1f) + m.u16(ebp));
    m.w16(edi, ax);
    m.w16(edi + 2, bx);
    m.w8(edi + 0x26, 0xe1);
    m.w16(edi + 0x14, 0x18b);
    m.w16(edi + 0x16, 0x197);
    m.w8(edi + 0x20, 3);
    m.w8(edi + 0x22, 3);
    m.w8(edi + 0x21, 0);
    m.w8(edi + 0x1f, 0);
    m.w8(edi + 0x27, 8);
    m.w8(edi + 0x23, 8);
  }
}

// FUN_0003f8be: the building's damage effect list (+0x16) starts at its first record whose damage
// threshold (+0xa) is 0xfffe ("destroyed"); unchanged when there is none before the end (0xffff)
function destroyedEffects(g, ebp) {
  const m = g.m;
  let edi = m.u32(ebp + 0x16);
  for (let n = 0x32; n > 0; n--, edi += 0x12) {
    if (m.u16(edi) === 0xffff) return;
    if (m.u16(edi + 0xa) === 0xfffe) { m.w32(ebp + 0x16, edi); return; }
  }
}

// FUN_0003ea87 (EBP = the building record)
export function buildingDestroyed(g, ebp) {
  const m = g.m;
  g.setb(0x11d5d2, 1);
  if (g.d(0x11eab4) === ebp) g.setd(0x11eab4, 0);
  const type = m.u8(ebp + 4);
  cover('buildingDestroyed:' + type);
  if (type === 2) { // the fort's factory record: just freed
    m.w32(ebp + 0x4b, 0xffffffff);
    m.w8(ebp + 4, 0xff);
    return;
  }
  const rec = S(0xd6120) + ((0x4a * type) & 0xffff);
  const ax = m.u16(ebp);
  let bx = m.u16(ebp + 2);
  g.setw(0xf3e97, type);
  const pattern = m.u32(S(0x132a08) + type * 4);
  const cl = m.u8(rec + 0x30), dl = m.u8(rec + 0x31);
  if (type !== 0) bx = w16(bx + 0x20);
  stampTerrain(g, ax, bx, cl, dl, pattern); // FUN_0003f786
  const effect = DESTROY[type];
  if (effect) effect(g, ebp);
  else if (type !== 5 && type !== 6) {
    // types 5 / 6: the RET 0x3fd4e [oracle: building-damage-t5 / t6]; type 3: the table entry 0x402d1 + 12 is
    // 0xffffffff, the original calls it (a crash): no level has a building of type 3 [static]
    // type 3: CALL dword [ECX * 4 + 0x402d1] (0x3eafa) with the entry 0xffffffff: a call to the wild address 0xffffffff [oracle: poke crash-bld3: the call faults at
    // 0xffffffff, EBP = the building record, ECX = 3; ESI / EAX / EBX / EDI are what FUN_0003f786 left (it advances ESI along the pattern), EDX / ESP depend on the caller (not tracked)].
    // [obs] What the real CPU does there is not determined: DOSBox reads unmapped memory as 0xff and the extender's exception processing depends on the registers (DOS/4GW +
    // DOSBox 0.84: with the registers of a main-loop head (EAX = EBX = EDX = ESI = 0) a #GP reaches the game's handler (screen "Error - General protection fault", addr
    // 0x00700107, EAX 0x382CBE89, ESP 0x3DC); with the oracle's registers at this CALL the run never returns from DOS/4GW's own fatal handler (a spin on a serial port status
    // bit: the program hangs)), so the outcome is reported as the wild call
    return g.crash({ wild: { landing: 0xffffffff, why: 'Destroying a building of type 3: its destroy routine table entry (0x402d1 + 12) is 0xffffffff and FUN_0003ea87 calls it (CALL at 0x3eafa).' },
      where: 'building type 3 destroyed (CALL 0xffffffff at 0x3eafa)', regs: { eax: null, ebx: null, ecx: type, edx: null, esi: null, edi: null, ebp, esp: null } });
  }
  smokeColumns(g, ebp, rec);
  m.w32(ebp + 0x4b, 0xffffffff);
  destroyedEffects(g, ebp);
  const unit = m.u16(ebp + 8);
  if (unit !== 0xffff) unitDies(g, S(0x162e54) + unit); // FUN_000604cc
  // FUN_000638dc over the footprint: every active unit whose position lies inside is killed
  const x = m.u16(ebp), y = m.u16(ebp + 2);
  const x0 = x + 0x10, y0 = y + 0x10;
  const x1 = (cl << 4) + x - 0x10, y1 = (dl << 4) + y - 0x10;
  g.setb(0x1cd38b, 0);
  g.setd(0xf4138, x0);
  g.setd(0xf413c, y0);
  g.setd(0xf4140, x1);
  g.setd(0xf4144, y1);
  for (let i = 0, u = S(0x162e54); i < 0xf0; i++, u += 0xb8) {
    if (!(m.u8(u + 0x31) & 4)) continue;
    const px = m.u16(u + 0x2c), py = m.u16(u + 0x2e);
    if ((px | 0) < (g.d(0xf4138) | 0) || (px | 0) > (g.d(0xf4140) | 0)) continue;
    if ((py | 0) < (g.d(0xf413c) | 0) || (py | 0) > (g.d(0xf4144) | 0)) continue;
    // PUSH of the box globals around the call: unitKilled may reuse them
    const box = [0xf4138, 0xf413c, 0xf4140, 0xf4144].map((a) => g.d(a));
    unitKilled(g, u); // FUN_0008479d
    [0xf4138, 0xf413c, 0xf4140, 0xf4144].forEach((a, k) => g.setd(a, box[k]));
  }
}
