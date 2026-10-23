import { S } from './memory.js';
// Mouse input environment of ZED.EXE.
//
// The original installs an INT 33h event handler (function 0Ch) whose protected-mode
// callback is 0x11ec3. The driver calls it asynchronously with AX = event mask (bit 0 move,
// bit 1 left press, bit 2 left release, ...), BX = button state, CX/DX = driver coordinates
// (range 0..0x9f8 x 0..0x638, FUN_0006ec4c). The callback stores the registers at
// 0xf3ef5..0xf3efb and runs FUN_0006ee6f, which updates the cursor (0xf3cdb/0xf3cdd), the
// button byte 0xfe968, the edge latches and the double-click state.
//
// Port contract: the host collects driver events and hands them to the game; they are applied
// in order at the main-loop head (before 0x14741's code), which is where the reference
// captures deliver them (tools/dosbox/capture_scenario.py). `g.env.input.takeMouseEvents()`
// returns the pending events [{ax, bx, cx, dx}] (16-bit values) and runPass applies them.
// The double-click window reads the 70 Hz counter 0x1d59f0 (advanced by the timer model).

// one driver event: the callback 0x11ec3
export function mouseEvent(g, { ax, bx, cx, dx }) {
  if (g.b(0x10d361) !== 0) return; // 0x11ee4: events ignored
  g.setw(0xf3ef5, ax);
  g.setw(0xf3ef7, bx);
  g.setw(0xf3ef9, cx);
  g.setw(0xf3efb, dx);
  mouseUpdate(g);
}

const s16 = (v) => (v << 16) >> 16;

// FUN_0006ee6f: apply the stored event
export function mouseUpdate(g) {
  const ax = g.w(0xf3ef5);
  const bl = g.b(0xf3ef7);
  let cx = g.w(0xf3ef9);
  let dx = g.w(0xf3efb);
  if (g.b(0xff352) === 2 && g.b(0xff355) === 0) {
    cx = (cx << 1) & 0xffff;
    dx = (dx << 1) & 0xffff;
  }
  if (ax & 1) {
    cx >>>= 3;
    dx >>>= 3;
    if (g.b(0xff355) === 0) {
      [cx, dx] = clampDragBox(g, cx, dx);
      [cx, dx] = clampBuildingBox(g, cx, dx);
    }
    g.setw(0xf3cdb, cx);
    g.setw(0xf3cdd, dx);
  }
  g.setb(0xfe968, bl);
  if (!(bl & 1)) g.setb(0xfe97d, 0);
  if (!(bl & 2)) g.setb(0xfe97e, 0);
  if (!(bl & 4)) g.setb(0xff35b, 0);
  doubleClick(g, bl, cx, dx);
  // 0x6ef0e: two compares without effect
}

// 0x6ef5e.. / 0x6efec..: signed clamp of CX/DX against 0x10d562/0x10d564 (max)
function clampMax(g, cx, dx) {
  if (s16(cx) > g.sw(0x10d562)) cx = g.w(0x10d562);
  if (s16(dx) > g.sw(0x10d564)) dx = g.w(0x10d564);
  return [cx, dx];
}

function setPlayfieldMax(g) {
  g.setw(0x10d562, 0x10e);
  g.setw(0x10d564, 0xb6);
  if (g.b(0xff352) !== 0) {
    g.setw(0x10d562, 0x21c);
    g.setw(0x10d564, (g.d(0xf412c) - 0x24) & 0xffff);
  }
}

// FUN_0006ef21: while a drag box is open (0xff37c) the cursor stays inside the playfield
function clampDragBox(g, cx, dx) {
  if (g.b(0xff37c) === 0) return [cx, dx];
  setPlayfieldMax(g);
  [cx, dx] = clampMax(g, cx, dx);
  if (s16(cx) < 2) cx = 2;
  if (s16(dx) < 2) dx = 2;
  return [cx, dx];
}

// FUN_0006ef93: same while a building box is dragged (0x11ed81 with 0x11eab4 set); the
// minimum comes from 0x115671/0x115673 (set to 2 here)
function clampBuildingBox(g, cx, dx) {
  if (g.b(0x11ed81) === 0) return [cx, dx];
  if (g.d(0x11eab4) === 0) return [cx, dx];
  g.setw(0x115671, 2);
  g.setw(0x115673, 2);
  setPlayfieldMax(g);
  [cx, dx] = clampMax(g, cx, dx);
  if (s16(cx) < g.sw(0x115671)) cx = g.w(0x115671);
  if (s16(dx) < g.sw(0x115673)) dx = g.w(0x115673);
  return [cx, dx];
}

// FUN_0006f02d: double-click detection. 0x1d5a2b bit 0 = button was down; 0x1d5a22/24 = the
// position of the last release (driver units, doubled, unless the event also moved);
// 0x1d59f0 = 70 Hz ticks since that release. A press within 0x14 ticks and 8 units records
// the cursor (0x1d5a00/02) and the pass (0x1d59fc).
function doubleClick(g, bl, cx, dx) {
  if (!(bl & 1)) {
    if (!(g.b(0x1d5a2b) & 1)) return;
    g.setw(0x1d5a22, cx);
    g.setw(0x1d5a24, dx);
    g.setd(0x1d59f0, 0);
    g.setb(0x1d5a2b, bl);
    return;
  }
  if (g.b(0x1d5a2b) & 1) return;
  if (g.d(0x1d59f0) <= 0x14) {
    let ddx = s16((cx - g.w(0x1d5a22)) & 0xffff);
    if (ddx < 0) ddx = -ddx; // NEG: 0x8000 stays negative, then passes the JG test
    if (s16(ddx & 0xffff) <= 8) {
      let ddy = s16((dx - g.w(0x1d5a24)) & 0xffff);
      if (ddy < 0) ddy = -ddy;
      if (s16(ddy & 0xffff) <= 8) {
        g.setw(0x1d5a00, g.w(0xf3cdb));
        g.setw(0x1d5a02, g.w(0xf3cdd));
        g.setd(0x1d59fc, g.d(0xf3f78));
      }
    }
  }
  g.setb(0x1d5a2b, 1);
  g.setw(0x1d5a22, 0xfc18);
  g.setw(0x1d5a24, 0xfc18);
}

// Left or right Shift held ([EDI + 0xc00ec] | [EDI + 0xc00ed] of the INT 9 handler's state; EDI = [0xf4158] is a DS-relative
// offset that wraps, so the live address is taken modulo 2^32).
export function shiftKeysHeld(g) {
  const edi = g.d(0xf4158);
  return (g.m.u8((edi + S(0xc00ec)) >>> 0) | g.m.u8((edi + S(0xc00ed)) >>> 0)) !== 0;
}

// Keyboard: the protected-mode INT 9 handler 0x6e5c7 (installed by FUN_0006e511) with the
// scan code `al` the host's keyboard controller delivers (port 0x60). Its state lives in the
// obj2 copy in DOS memory ([0xf4158] + static obj2 offsets): shift/ctrl/alt flags 0xc00ea..
// 0xc00ee, the last key word 0xc00f0 (scan << 8 | translated character from the table at
// 0xc00f2, pairs of bytes per scan code), the key-down flags in the table's second bytes.
export function keyEvent(g, al) {
  al &= 0xff;
  if (al === 0xe0) return; // extended prefix: ignored (0x6e5d4)
  const m = g.m;
  const o = (off) => (g.d(0xf4158) + S(off)) >>> 0; // [EDI + obj2 static offset]
  if (al === 0x1d) m.w8(o(0xc00eb), 1);
  if (al === 0x9d) m.w8(o(0xc00eb), 0);
  if (al === 0x38) m.w8(o(0xc00ea), 1);
  if (al === 0xb8) m.w8(o(0xc00ea), 0);
  if (al === 0x2a) m.w8(o(0xc00ec), 1);
  if (al === 0xaa) m.w8(o(0xc00ec), 0);
  if (al === 0x36) m.w8(o(0xc00ed), 1);
  if (al === 0xb6) m.w8(o(0xc00ed), 0);
  m.w8(o(0xc00ee), m.u8(o(0xc00ed)) | m.u8(o(0xc00ec)));
  let stored = false;
  if (al !== 0) {
    let esi = o(0xc00f2) + (al & 0x7f) * 2;
    if (esi <= o(0xc01a4)) {
      const ch = m.u8(esi);
      esi++;
      m.w8(esi, 0);
      if (!(al & 0x80)) {
        m.w16(o(0xc00f0), (al << 8) | ch);
        m.w8(esi, 0xff);
        stored = true;
      }
    }
  }
  if (!stored) m.w8(o(0xc0c3e), 0xff);
  if (m.u8(o(0xc00eb)) === 1 && g.b(0x10d40e) === 0) {
    if (m.u8(o(0xc00f0)) === 0x1b) g.unsupported(0x6e6ab, 'Ctrl+Esc in the keyboard handler (FUN_0006e6f5)');
  }
  // FUN_0006e6e6: acknowledge (ports only)
}

// Apply all pending host events (called by runPass at the loop head, and by runModalFrame at
// the start of a dialog frame). takeEvents(): [{ mouse: {ax, bx, cx, dx} } | { key: scan }] in
// the order they happened (mouse driver callback / INT 9 handler); takeMouseEvents(): mouse only.
export function applyPendingInput(g) {
  const inp = g.env && g.env.input;
  if (!inp) return;
  if (typeof inp.takeEvents === 'function') {
    for (const ev of inp.takeEvents()) {
      if (ev.mouse) mouseEvent(g, ev.mouse);
      else if (ev.key !== undefined) keyEvent(g, ev.key);
      else throw new Error(`input event of unknown shape: ${JSON.stringify(ev)}`);
    }
    return;
  }
  if (typeof inp.takeMouseEvents !== 'function') return;
  for (const ev of inp.takeMouseEvents()) mouseEvent(g, ev);
}
