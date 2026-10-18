// Vehicle / gun unit state handlers (+0x79 = 2). Static addresses in comments.
// +0x08 points to a 0x2c-byte record per gun (level 1: 0x177f74.., +0x12 = allowed facing
// mask, +0x20: the firing code sets +0x78 = 0x64 - this, +0x0e/+0x10 = a target position
// written by the order code 0x7b361).
import { S } from '../memory.js';
import { findEnemyUnit } from './targeting.js';

const UNITS = 0x162e54;
const UNIT = 0xb8;

// FUN_00027b24: state 0x33. Runs the state-4 guard routine as state 4, then, if the unit is
// still in state 4, puts it back into 0x33 and sets +0x32 = 1 when the countdown +0x78
// equals 0x64 - [rec+0x20] (the value the firing code stores there), else 0.
export function stateVehicleGuard33(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x35, 4);
  vehicleGuard(g, ebp);
  if (m.u8(ebp + 0x35) !== 4) return;
  m.w8(ebp + 0x35, 0x33);
  const dl = (0x64 - m.u8(m.u32(ebp + 8) + 0x20)) & 0xff;
  m.w8(ebp + 0x32, m.u8(ebp + 0x78) === dl ? 1 : 0);
}

// FUN_0009a349: CF clear (true here) when unit DH is active and of another team
function isLiveEnemy(g, ebp, dh) {
  const m = g.m;
  const edi = S(UNITS) + ((UNIT * dh) & 0xffff);
  if (!(m.u8(edi + 0x31) & 4)) return false;
  return (m.u8(ebp + 0x31) & 3) !== (m.u8(edi + 0x31) & 3);
}

// FUN_0007674c: state 4 (also the body of state 0x33): a stationary gun turns through its
// allowed facings and scans for enemy units; a target in range starts the firing code.
export function vehicleGuard(g, ebp) {
  const m = g.m;
  if (m.u16(ebp + 0x81) !== 0xffff) {
    // 0x76757: the CMP [0xfe91b] there is dead (INC sets the flags)
    const v = (m.u16(ebp + 0x81) + 1) & 0xffff;
    m.w16(ebp + 0x81, v);
    if (v !== 7) return;
    m.w16(ebp + 0x81, 0xffff);
  }
  // 0x7677a
  if (m.u8(ebp + 0x67) & 0x20) {
    // 0x76795 (the second TEST of bit 5 is always taken)
    m.w8(ebp + 0x3d, 4);
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0xdf);
    if (m.u8(ebp + 0x78) !== 0) return;
    g.unsupported(0x767bf, 'gun fires at the record +0x08 position (FUN_0006373b/0007698b)');
    return;
  }
  // FUN_00057a18 is TEST EBP,EBP: never zero here
  if (m.u8(ebp + 0x31) & 0x10) { g.unsupported(0x76af4, 'gun path 0x76af4 (+0x31 bit 4, set by 0x7b361)'); return; }
  // 0x767fd
  if (m.u8(ebp + 0x62) & 8) { g.unsupported(0x76af4, 'gun path 0x76af4 (+0x62 bit 3, set by 0x75635/0x74a95/0x7ae1d..)'); return; }
  if (m.u8(ebp + 0x67) & 0x80) { g.unsupported(0x76af4, 'gun path 0x76af4 (+0x67 bit 7, set by 0x75635/0x74020)'); return; }
  if (g.b(0xfe91b) === 0) { sweepScan(g, ebp); return; }
  // 0x7681e
  const edi = m.u32(ebp + 8);
  let d = (m.u8(ebp + 0x3d) - 1) & 0xff;
  if (d & 0x80) d = 0;
  m.w8(ebp + 0x3d, d);
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (c & 0x80) {
    // 0x7682f: turn to the next facing if the mask allows any other one
    const mask = m.u8(edi + 0x12);
    const bit = (cl) => ((cl & 0x1f) < 8 ? (1 << (cl & 0x1f)) & 0xff : 0); // SHL AL,CL
    if (mask & (~bit(m.u8(ebp + 0x39)) & 0xff)) {
      const dir = (m.u8(ebp + 0x39) + 1) & 7;
      m.w8(ebp + 0x39, dir);
      // a facing outside the mask: return with +0x3c still negative, so the next
      // counting pass turns again (0x7684e) [static: level-1 guns have mask 0xff]
      if (!(mask & bit(dir))) return;
    }
    m.w8(ebp + 0x3c, 0xf);
  }
  // 0x76858
  if (m.u8(ebp + 0x3d) !== 0) return;
  const r = findEnemyUnit(g, ebp, 0);
  if (r.dh === 0xff) return;
  if (((r.dl * 2) & 0xff) > m.u8(ebp + 4)) return; // ADD DL,DL; CMP DL,[EBP+4]; JA
  if (!isLiveEnemy(g, ebp, r.dh)) return;
  g.unsupported(0x76888, 'gun target in range: aim and fire (0x76888)');
}

// 0x7694c: on the other passes scan the facing +0x74 (cycling 0..7) without turning
function sweepScan(g, ebp) {
  const m = g.m;
  const dir = (m.u8(ebp + 0x74) + 1) & 7;
  m.w8(ebp + 0x74, dir);
  const ah = m.u8(ebp + 0x39); // XCHG [EBP+0x39],AH
  m.w8(ebp + 0x39, dir);
  const r = findEnemyUnit(g, ebp, 0);
  m.w8(ebp + 0x39, ah);
  if (r.dh === 0xff) return;
  if (r.dl * 2 > m.u8(ebp + 4)) return; // 32-bit SHL ECX,1; CMP ECX,EAX; JA
  if (!isLiveEnemy(g, ebp, r.dh)) return;
  m.w8(ebp + 0x39, m.u8(ebp + 0x74));
  g.unsupported(0x76888, 'gun target in range: aim and fire (0x76888)');
}
