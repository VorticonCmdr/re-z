// Main-loop subsystems of the player's input -> selection -> order path (static addresses in
// comments). The mouse state they read comes from the INT 33h callback (src/game/input.js):
// cursor 0xf3cdb/0xf3cdd, buttons 0xfe968, edge latches 0xfe97d (left) / 0xfe97e (right) /
// 0xff35b (middle). Drawing is only reproduced for its memory effects (SVGA bank state).
import { S, D_CODE } from '../memory.js';
import { shiftKeysHeld } from '../input.js';
import { register, checkQuitKeys, TAIL } from '../pass.js';
import { buildingAt } from './unitsprites.js';
import { gunFinished } from './gunplace.js';
import { playfieldLeftClick, unlock, selectedUnit, dragSelect } from './orders.js';
import { loadSprite } from '../sprites.js';
import { Playfield, MemorySprites } from '../../render/playfield.js';
import { drawPage, svgaOf } from '../svga.js';

// ---- draw calls (memory effects only; pixels come from src/render) -----------------------

function playfieldState(g) {
  const pf = new Playfield(g.m, new MemorySprites(g), { strict: g.strict });
  pf.g = g;
  pf.loadSprite = (i) => loadSprite(g, i); // FUN_000438ed in the sprite core (0x3cf67)
  pf.initState();
  return pf;
}

// [0xf42ec] sprite draw (SVGA 0x3cf5a): AX x, BY y, CX sprite
function drawSprite(g, ax, bx, cx, site) {
  if (g.b(0xff352) === 0) { g.vgaCallPtr(0xf42ec, ax & 0xffff, bx & 0xffff, cx & 0xffff); return; } // VGA
  const t = (g.d(0xf42ec) - D_CODE) >>> 0;
  if (t !== 0x3cf5a) {
    g.unsupported(site, `sprite driver 0x${t.toString(16)}`);
    return;
  }
  const pf = playfieldState(g);
  pf.blit(drawPage(g), ax & 0xffff, bx & 0xffff, cx & 0xffff);
  if (pf.onDemand.length) g.unsupported(0x438fe, `sprite ${cx} loaded on demand`);
  pf.commitDrawState();
}

// FUN_000438d0 set_team_colours: colour slot [0xfe948] through table 0xf44dc
const COLOUR_SLOTS = [0x5f3c9, 0x5f3e2, 0x5f3fb, 0x5f414, 0x5f42d, 0x5f42d, 0x5f42d, 0x5f42d, 0x5f3b7];
export function setTeamColours(g) {
  const n = g.b(0xfe948);
  const t = (g.d(0xf44dc + n * 4) - D_CODE) >>> 0;
  if (n >= COLOUR_SLOTS.length || t !== COLOUR_SLOTS[n]) {
    g.unsupported(0x438e1, `colour slot ${n} -> 0x${t.toString(16)}`);
    return;
  }
  const pf = playfieldState(g);
  pf.setColour(n);
  pf.commitDrawState();
}

// FUN_00037bb1 (VESA chipset 0x1b): select SVGA bank AX (the window position 0x1e649c for
// INT 10h/4F05, see src/render/playfield.js commitDrawState)
function selectBank(g, b) {
  b &= 0xffff;
  if (b === g.w(0x1e6652) && g.w(0x1e6652) !== 0xffff) return;
  g.setw(0x1e6652, b);
  if (g.b(0x1e6896) !== 0x1b) g.unsupported(0x37c7d, `SVGA chipset ${g.b(0x1e6896)}`);
  const gran = s16(g.d(0x1e6656) >>> 16);
  g.setw(0x1e649c, Math.trunc((s16(b) << 6) / gran));
  g.setw(0x1e6494, 1);
}

// FUN_0003d5d9: put pixel (bank of the row table entry + carry of the 16-bit x add); the
// pixel itself goes to the video window: colour `dl` into the SVGA model when there is one
// (window offset + bank relative to the page [0x131365])
export function putPixel(g, x, y, dl = null) {
  const m = g.m;
  const eax = (x + g.d(0x131349)) | 0;
  const ebx = (y + g.d(0x13134d)) | 0;
  const edi = m.u32((S(0x131cd1) + ebx * 4) >>> 0);
  const sum = (edi & 0xffff) + (eax & 0xffff);
  const cf = sum > 0xffff ? 1 : 0;
  const rel = m.u8((ebx + S(0x131371)) >>> 0) + cf;
  const bank = (rel + g.d(0x131365)) >>> 0;
  selectBank(g, bank);
  if (dl !== null && svgaOf(g)) drawPage(g).pixels[rel * 0x10000 + (sum & 0xffff)] = dl & 0xff;
}

// FUN_0007f995 ([0xf4374]): clipped 2x2 dot through [0xf4328] (SVGA 0x3d646)
function dot(g, ax, bx, dl) {
  if (s16(ax) < g.sw(0xf40fc)) return;
  if (((bx - g.w(0xf4100)) & 0x8000) !== 0) return; // CMP BX,[0xf4100]; JS
  if (s16(ax) >= g.sw(0xf4104)) return;
  if (s16(bx) >= g.sw(0xf4108)) return;
  if (g.b(0xff352) === 0) { g.vgaCallPtr(0xf4328, ax & 0xffff, bx & 0xffff, 0, dl); return; } // VGA: FUN_0008004b
  const t = (g.d(0xf4328) - D_CODE) >>> 0;
  if (t !== 0x3d646) {
    g.unsupported(0x7f9bb, `pixel driver 0x${t.toString(16)}`);
    return;
  }
  const x = s16(ax), y = s16(bx);
  putPixel(g, x, y, dl);
  putPixel(g, x + 1, y, dl);
  putPixel(g, x + 1, y + 1, dl);
  putPixel(g, x, y + 1, dl);
}

// FUN_0007f853: dashed circle (map centre AX/BX, radius BP): one octant point set every 23
// steps, phase [0xfe988]
function dashedCircle(g, ax, bx, r, dl) {
  if (g.b(0xff352) === 0) g.vgaCallPtr(0xf436c); // VGA: FUN_00081513
  else if ((g.d(0xf436c) - D_CODE) >>> 0 !== 0x69ae2) g.unsupported(0x7f853, 'video hook [0xf436c]');
  ax = (ax + g.w(0xf3d41)) & 0xffff;
  const si = ax, di = bx & 0xffff;
  let cx = r & 0xffff;
  let dx = 0;
  let a = (3 - ((r + r) & 0xffff)) & 0xffff;
  let bl = g.b(0xfe988);
  for (;;) {
    if (bl === 0) octants(g, si, di, cx, dx, dl); // FUN_0007f8c8
    if (a & 0x8000) a = (a + ((dx << 2) & 0xffff) + 6) & 0xffff;
    else {
      a = (a + ((((dx - cx) & 0xffff) << 2) & 0xffff) + 0xa) & 0xffff;
      cx = (cx - 1) & 0xffff;
    }
    bl = (bl - 1) & 0xff;
    if (bl & 0x80) bl = 0x16;
    dx = (dx + 1) & 0xffff;
    if (!(s16(cx) >= s16(dx))) break;
  }
}

// FUN_0007f8c8: the 8 symmetric dots, clip window shrunk by one
function octants(g, si, di, ox, oy, dl) {
  const ymax = g.w(0xf4108), xmax = g.w(0xf4104);
  g.setw(0xf4108, ymax - 1);
  g.setw(0xf4104, xmax - 1);
  const ax = (si - g.w(0xf3f60)) & 0xffff;
  const bx = (di - g.w(0xf3f64)) & 0xffff;
  const p = (x, y) => dot(g, x & 0xffff, y & 0xffff, dl);
  p(ax + ox, bx + oy);
  p(ax - ox, bx + oy);
  p(ax + ox, bx - oy);
  p(ax - ox, bx - oy);
  [ox, oy] = [oy, ox];
  p(ax - ox, bx + oy);
  p(ax - ox, bx - oy);
  p(ax + ox, bx - oy);
  p(ax + ox, bx + oy);
  g.setw(0xf4104, xmax);
  g.setw(0xf4108, ymax);
}

// FUN_0001a23d call_command_select -> FUN_0004d074: range circle of the selected unit
function callCommandSelect(g) {
  if (g.b(0xfe97b) !== 0) {
    // 0x1a246: the drag's saved cursor 0xf3d51/53 stands in for the cursor around FUN_0004d074
    const x = g.w(0xf3cdb), y = g.w(0xf3cdd);
    g.setw(0xf3cdb, g.w(0xf3d51));
    g.setw(0xf3cdd, g.w(0xf3d53));
    commandSelectBody(g);
    g.setw(0xf3cdd, y);
    g.setw(0xf3cdb, x);
    return;
  }
  commandSelectBody(g);
}

function commandSelectBody(g) {
  const m = g.m;
  if (g.w(0xf3ce1) === 0) return;
  setTeamColours(g);
  const ebp = selectedUnit(g);
  let ax = m.u16(ebp + 0x2c), bx = m.u16(ebp + 0x2e);
  let r;
  if (m.u8(ebp + 0x30) === 4) {
    ax = (ax + 8) & 0xffff;
    bx = (bx + 8) & 0xffff;
    r = (m.u8(ebp + 0x71) << 3) & 0xffff;
  } else {
    ax = (ax + 0xc) & 0xffff;
    bx = (bx + 8) & 0xffff;
    if (m.u8(ebp + 0x30) === 0x24) return;
    r = (m.u8(m.u32(ebp + 8) + 5) << 3) & 0xffff;
  }
  g.setw(0xf3df9, r);
  dashedCircle(g, ax, bx, r, ((m.u8(ebp + 0x62) & 3) * 16 + 0x18) & 0xff); // CL of 0x676b2 + 4
  // FUN_0004d0fb: RET
}

// FUN_000729c1 target_aquired: order marker countdown 0xfe928 and its sprite (kind 0xfe95c,
// animated by 0x1d59ea) at 0xfe958/0xfe95a or on the unit [0xfe963]
const MARKER_SPRITE = new Map([[4, 0xadf], [0x2d, 0xac3], [3, 0xabb], [0x2b, 0xacb], [0x2c, 0xad3],
  [0xa, 0xb19], [0xae4, 0xae4], [6, 0xb11]]);
function targetAquired(g) {
  const m = g.m;
  if (g.b(0xfe928) === 0) return;
  if (g.w(0xf3ce1) !== 0 && selectedUnit(g) === g.d(0x1156a1)) {
    g.setb(0xfe928, 0);
    return;
  }
  g.setb(0xfe928, g.b(0xfe928) - 1);
  let cx = g.w(0xfe95c);
  if (cx === 0) cx = 0xad7;
  else if (MARKER_SPRITE.has(cx)) cx = MARKER_SPRITE.get(cx) + (g.b(0x1d59ea) >> 1);
  let ax, bx;
  if (g.d(0xfe963) !== 0xffffffff) {
    const e = g.d(0xfe963);
    ax = m.u16(e + 0x2c);
    bx = m.u16(e + 0x2e);
  } else {
    ax = g.w(0xfe958);
    bx = g.w(0xfe95a);
  }
  drawSprite(g, ax - g.w(0xf3f60), bx - g.w(0xf3f64), cx, 0x72b0c);
}

const s16 = (v) => (v << 16) >> 16;
const UNIT0 = 0x162e54;

// ---- drag boxes -------------------------------------------------------------------------

// FUN_00068899 check_drag_box: while a drag box is open (0xff37c), a released left button
// closes it and selects the squads in it (FUN_000688ee); otherwise the end is clamped to the
// view (FUN_00067d72: the cursor; only a clamped end is stored)
function checkDragBox(g) {
  if (g.b(0xff37c) === 0) return;
  if (!(g.b(0xfe968) & 1)) {
    g.setb(0xff37c, 0);
    dragSelect(g);
    return;
  }
  let cl = 0;
  let eax = g.b(0xfe97b) !== 0 ? g.w(0xf3d51) : g.w(0xf3cdb);
  let ebx = g.b(0xfe97b) !== 0 ? g.w(0xf3d53) : g.w(0xf3cdd);
  if (!(eax < (g.d(0xf4104) | 0))) { eax = g.d(0xf4104); cl = 1; }
  if (!(ebx < (g.d(0xf4108) | 0))) { ebx = g.d(0xf4108); cl = 1; }
  if (cl === 0) return;
  g.setd(0xf41dc, eax);
  g.setd(0xf41e0, ebx);
}

// FUN_0001830a: pending request 0x1d5b1b (command 0xfd through FUN_00018b97)
function pending1830a(g) {
  if (g.b(0x1d5b1b) === 0) return;
  g.unsupported(0x18313, 'pending 0x1d5b1b request (FUN_00018b97, command 0xfd)');
}

// FUN_0001833a: pending request 0x1d5b25 (command 0xf5 through FUN_0001851a)
function pending1833a(g) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.b(0x1d5b25) === 0) return;
  g.unsupported(0x1834c, 'pending 0x1d5b25 request (FUN_0001851a, command 0xf5)');
}

// FUN_00068b00: the A key's request 0x1d5aba: a drag box over the whole view (SVGA: 2..0x21c
// x 2..0x16c, or 2..0x1bc with 480 rows; VGA 2..0x10e x 2..0xb6) is selected at once
function pending68b00(g) {
  if (g.b(0x1d5aba) === 0) return;
  let x1, y1;
  if (g.b(0xff352) === 0) { x1 = 0x10e; y1 = 0xb6; } else if (g.d(0xf412c) !== 0x1e0) { x1 = 0x21c; y1 = 0x16c; } else { x1 = 0x21c; y1 = 0x1bc; }
  g.setd(0xf41d4, 2);
  g.setd(0xf41dc, x1);
  g.setd(0xf41d8, 2);
  g.setd(0xf41e0, y1);
  dragSelect(g);
  if (g.b(0xfe91e) !== 0 && g.b(0x1d5abb) !== 0) return;
  g.setb(0x1d5aba, 0);
}

// FUN_000266ee check_drag_building_box: a released left button ends building placement
function checkDragBuildingBox(g) {
  if (g.b(0x11ed81) === 0) return;
  if (g.b(0xfe968) & 1) return;
  g.setb(0x11ed81, 0);
}

// ---- hotspots ---------------------------------------------------------------------------

// Hotspot handlers by static address (the table holds live code pointers)
const HOTSPOT = new Map([
  [0x69ae2, () => {}], // RET
  [0x69bbc, (g) => g.setb(0xfe979, 0xff)], // FUN_00069bbc: pointer over the playfield
  [0x69bc4, playfieldLeftLatch], // FUN_00069bc4
  [0x67d9a, (g) => playfieldLeftClick(g)], // FUN_00067d9a: left click in the playfield
  [0x6735b, radarClick], // FUN_0006735b: left button in the radar
]);

// FUN_0006735b: left button held in the radar: the map point under the cursor becomes the
// radar target 0xf3ce3/0xf3ce5 (view position: map - (0x70, -0x20), SVGA - (0xa0, 0x5c),
// & ~3 without [0xf3d3f]) that radar_scroll (0x6730a) glides to; the left latch is released
// (so it repeats while held), 0xd6876 = 1, the pointed unit is dropped
function radarClick(g) {
  if (g.d(0xf3f68) !== 0) { g.setb(0xfe97d, 0); return; }
  if (shiftKeysHeld(g)) return;
  for (const a of [0x11d5cf, 0x11d5d1, 0x11d5d2, 0x11d5d0, 0x11d5d3]) g.setb(a, 1);
  const out = () => g.setb(0xfe97d, 0); // 0x674d5
  if (g.b(0xfe91c) === 0 || g.b(0xff37c) !== 0 || g.b(0x11ed81) !== 0) { out(); return; }
  if (g.w(0xf3ce3) === 0xffff) {
    g.setw(0xf3ce7, g.w(0xf3f60));
    g.setw(0xf3ce9, g.w(0xf3f64));
  }
  // y: margin = (box height - radar height) >> 1 (SHR), signed compares
  let eax = ((g.d(0x1396cc) - g.d(0x12a974)) >>> 0) >>> 1;
  let ebx = (g.w(0xf3cdd) - g.d(0x1396d0)) | 0;
  if (ebx < (eax | 0) || ebx > ((eax + g.d(0x12a974)) | 0)) { out(); return; }
  ebx = (ebx - eax) >>> 0;
  // MUL word / DIV word: AX only, the upper half of EAX (EBX's) is kept
  const muldiv = (v, mul, div, site) => {
    const p = (v & 0xffff) * mul;
    const q = Math.floor(p / div);
    if (div === 0 || q > 0xffff) return g.divideError(site, 'radar click: DIV word');
    return ((v & 0xffff0000) | (q & 0xffff)) >>> 0;
  };
  const esi = muldiv(ebx, g.w(0xf3d19), g.d(0x12a974) & 0xffff, 0x6742a);
  eax = ((g.d(0x1396d4) - g.d(0x12a970)) >>> 0) >>> 1;
  ebx = (g.w(0xf3cdb) - g.d(0x1396d8)) | 0;
  if (ebx < (eax | 0) || ebx > ((eax + g.d(0x12a970)) | 0)) { out(); return; }
  ebx = (ebx - eax) >>> 0;
  eax = muldiv(ebx, g.w(0xf3d17), g.d(0x12a970) & 0xffff, 0x6746c);
  eax = (eax - 0x70) >>> 0;
  ebx = (esi + 0x20) >>> 0;
  if (g.b(0xff352) !== 0) {
    eax = (eax - 0xa0) >>> 0;
    ebx = (ebx - 0x5c) >>> 0;
  }
  if (g.w(0xf3d3f) === 0) {
    eax &= 0xfffc;
    ebx &= 0xfffc;
  }
  g.setw(0xf3ce3, eax & 0xffff);
  g.setw(0xf3ce5, ebx & 0xffff);
  g.setb(0xfe97d, 0);
  g.setb(0xd6876, 1);
  if (g.w(0xf3de9) !== 0) g.setw(0xf3de9, 0); // FUN_00067a4c -> FUN_00067a1d; FUN_0004d12a: RET
  g.setb(0xff331, 0);
  g.setb(0xfe97d, 0);
}

// handlers of other screens (the front end registers its menu hot spots)
export function registerHotspot(addr, f) { HOTSPOT.set(addr, f); }

// FUN_00069bc4: the second playfield hotspot releases the left latch while a drag box, a
// building box or 0xd6876 is active
function playfieldLeftLatch(g) {
  if (g.b(0xff37c) !== 0 || g.b(0x11ed81) !== 0 || g.b(0xd6876) !== 0) g.setb(0xfe97d, 0);
}

function callHotspot(g, live, site) {
  const t = (live - D_CODE) >>> 0;
  const f = HOTSPOT.get(t);
  if (!f) {
    g.unsupported(site, `hotspot handler 0x${t.toString(16)}`);
    return;
  }
  f(g);
}

// FUN_00048d64: keyboard check when the pass did not run inkey (0x11566d = 0)
export function keyCheck48d64(g) {
  if (g.b(0x115e67) !== 0) g.unsupported(0x48d6d, 'print_syncs FUN_00069bf5');
  const quit = checkQuitKeys(g);
  g.setd(0x11598d, 0x15);
  if (quit) g.unsupported(0x48d81, 'quit/abort level (JC 0x13ae4)');
  if (g.b(0xfe91e) !== 0) g.unsupported(0x48d91, 'multiplayer keyboard path');
}

// FUN_00069ae3 check_hotspots: table 0x1b10b8 of 20-byte entries (x0, y0, x1, y1 signed
// words, then live pointers: hover, left, right), ended by x0 = -1. For every entry that
// contains the cursor: a left press not yet latched (0xfe97d) runs `left` and sets the latch
// (so later entries with the same rectangle get `hover` on that pass); else a right press not
// latched (0xfe97e) runs `right` (or `left` when the right pointer's high byte is 0xff); else
// `hover`. No hit at all sets 0xfe979 = 0xff.
function checkHotspots(g) {
  const m = g.m;
  if (g.b(0x11566d) === 0) keyCheck48d64(g);
  g.setb(0x1396e3, 0);
  g.setb(0x11566d, 0);
  let esi = S(0x1b10b8);
  const cx = s16(g.w(0xf3cdb));
  const bp = s16(g.w(0xf3cdd));
  let hits = 0;
  for (;;) {
    const x0 = m.u16(esi);
    if (x0 === 0xffff) break;
    const e = esi;
    esi += 0x14;
    if (cx < s16(x0)) continue;
    if (bp < m.s16(e + 2)) continue;
    if (cx >= m.s16(e + 4)) continue;
    if (bp >= m.s16(e + 6)) continue;
    hits = (hits + 1) & 0xff;
    if ((g.b(0xfe968) & 1) && g.b(0xfe97d) === 0) {
      g.setb(0xfe97d, 1);
      callHotspot(g, m.u32(e + 0xc), 0x69b6b);
    } else if ((g.b(0xfe968) & 2) && g.b(0xfe97e) === 0) {
      g.setb(0xfe97e, 1);
      if (m.u8(e + 0x13) !== 0xff) callHotspot(g, m.u32(e + 0x10), 0x69b91);
      else callHotspot(g, m.u32(e + 0xc), 0x69b97);
    } else {
      callHotspot(g, m.u32(e + 8), 0x69b9e);
    }
  }
  if (hits === 0) g.setb(0xfe979, 0xff);
}

// FUN_00018ebd check_middle_button: a new middle press (bit 2, latch 0xff35b) runs 0x18de1
function checkMiddleButton(g) {
  if (g.b(0xff35a) === 2) return;
  if (!(g.b(0xfe968) & 4)) return;
  if (g.b(0xff35b) !== 0) return;
  TAIL.spaceCommand(g, true); // FUN_00018de1, the routine behind Space too (leave.js spaceKey); EBX at this call is what the previous step left
  g.setb(0xff35b, 1);
}

// ---- lock / target ----------------------------------------------------------------------

// FUN_00067992 test_lock_validity: drop the selected unit 0xf3ce1 (1-based) when it is in
// state 0x12, inactive or off the map; drop the pointed unit 0xf3de9 when inactive
function testLockValidity(g) {
  const m = g.m;
  if (g.w(0xf3ce1) !== 0) {
    const ebp = S(0x162d9c) + ((0xb8 * g.w(0xf3ce1)) & 0xffff); // MUL word: DX:AX, EAX keeps AX
    let bad = m.u8(ebp + 0x35) === 0x12 || !(m.u8(ebp + 0x31) & 4);
    if (!bad) {
      bad = m.s16(ebp + 0x2c) < 0 || m.s16(ebp + 0x2e) < 0 || m.s16(ebp + 0x2c) > 0x800 || m.s16(ebp + 0x2e) > 0x800;
    }
    if (bad) unlock(g); // FUN_00067945, then FUN_000699d1 (RET)
  }
  if (g.w(0xf3de9) !== 0) {
    const ebp = S(0x162d9c) + ((0xb8 * g.w(0xf3de9)) & 0xffff);
    if (!(m.u8(ebp + 0x31) & 4)) {
      g.setw(0xf3deb, 0);
      g.setw(0xf3de9, 0);
    }
  }
}

// FUN_00018e5a cancel_goto_or_attack: cursor map position; outside every building clears
// 0xff350 (FUN_00028e6e stores the position at 0xf3e93/0xf3e95)
function cancelGotoOrAttack(g) {
  const ax = (g.w(0xf3cdb) + g.w(0xf3f60)) & 0xffff;
  const bx = (g.w(0xf3cdd) + g.w(0xf3f64)) & 0xffff;
  if (buildingAt(g, ax, bx, false)) return;
  g.setb(0xff350, 0);
}

// ---- small per-pass bookkeeping ---------------------------------------------------------

// FUN_00069a06 wait_message: message countdown 0xf3cfb (values >= 0xff0 = none)
function waitMessage(g) {
  if (g.w(0xf3cfb) >= 0xff0) return;
  const v = (g.w(0xf3cfb) - 1) & 0xffff;
  g.setw(0xf3cfb, v);
  // JNS: FUN_000699d1 (a bare RET) when the result is negative
}

// FUN_0001bd9a: 0x10cbf5 = the player has an active unit with +0x67 bit 7; 0x1d5b0f = it
function flagged1bd9a(g) {
  const m = g.m;
  let esi = S(UNIT0);
  for (let n = 0; n < 0xf0; n++, esi += 0xb8) {
    if ((m.u8(esi + 0x31) & 3) !== g.b(0xfe91d)) continue;
    if (!(m.u8(esi + 0x31) & 4)) continue;
    if (!(m.u8(esi + 0x67) & 0x80)) continue;
    g.setb(0x10cbf5, 1);
    g.setd(0x1d5b0f, esi);
    return;
  }
  g.setb(0x10cbf5, 0);
}

// FUN_0002b6d8 check_invisible_flags: 200 records of 0x28 bytes at 0x1b188c; those with
// +1 >= 0 and +4 = 0xd5c30 get +0x13 = ~(1 << [[+8] + 8])
function checkInvisibleFlags(g) {
  const m = g.m;
  let esi = S(0x1b188c);
  for (let n = 0; n < 0xc8; n++, esi += 0x28) {
    if (m.s8(esi + 1) < 0) continue;
    if (m.u32(esi + 4) !== S(0xd5c30)) continue;
    const cl = m.u8(m.u32(esi + 8) + 8);
    m.w8(esi + 0x13, ~((1 << (cl & 0x1f)) & 0xff) & 0xff); // SHL CH,CL (count mod 32)
  }
}

// FUN_0004df71 stop_gun_placement: buildings whose type record has +8 = 1 and a queued item
// (+0x4b != 0xff) advance their queue (FUN_0004dfa9)
function stopGunPlacement(g) {
  const m = g.m;
  if (g.b(0xfe91e) !== 0) return;
  let ebp = S(0x17c0d8);
  for (let n = 0; n < 0x23; n++, ebp += 0x50) {
    if (m.s8(ebp + 4) < 0) continue;
    if (m.u8(m.u32(ebp + 0x1e) + 8) !== 1) continue;
    if (m.u8(ebp + 0x4b) === 0xff) continue;
    // FUN_0004dfa9: the queued items leave the queue one by one and are placed as finished guns
    // (FUN_000424eb) until one finds no place (CF) [static; a computer team's buildings never queue in
    // single player (FUN_000424eb places at once), so this does not run there]
    for (;;) {
      const al = m.u8(ebp + 0x4b);
      if (al === 0xff) break;
      m.w16(ebp + 0x4b, m.u16(ebp + 0x4c));
      m.w8(ebp + 0x4d, m.u8(ebp + 0x4e));
      m.w8(ebp + 0x4e, 0xff);
      if (gunFinished(g, ebp, al)) break;
    }
  }
}

// FUN_0004c6f4 update_status_vars: status panel values of the selected group's leader
// [0xf4174] (or nothing selected), plus the level clock 0xd6a5c as h/m/s
function updateStatusVars(g) {
  const m = g.m;
  let ebp = g.d(0xf4174);
  let selected = false;
  if (ebp !== 0) selected = true;
  else if (g.d(0xf41a8) !== 0xffffffff) {
    const eax = g.d(0x129d94);
    if (eax === 3 || eax === 4) selected = true; // then [0xf4174] = 0 below: no panel
  }
  ebp = g.d(0xf4174);
  if (selected && ebp !== 0) {
    const esi = S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
    g.setd(0xf41b8, 0);
    g.setd(0xf41b4, 0);
    g.setd(0xf41b0, 0);
    const al = m.u8(ebp + 0x30);
    g.setb(0xf3d6b, al);
    if (al === 4) {
      g.setw(0xf3d71, g.w(0x12e9fe));
      g.setb(0xf3d67, groupSum78d2a(g, ebp) & 0xff);
      let a = m.u8(ebp + 0x79);
      if (a === 0 && m.s8(ebp + 0x75) >= 0x5c) a = 0x12;
      g.setb(0xf3d6c, a);
      let ax = m.u8(ebp + 0x3b);
      if (ax === 0) ax = 1;
      g.setw(0xf3d6f, ax);
      g.setw(0xf3d6d, m.u8(ebp + 0x3a));
    } else {
      g.setw(0xf3d71, g.w(0x12ea00));
      const edi = m.u32(ebp + 8);
      g.setw(0xf3d6d, m.u16(edi + 8));
      let ax = m.u16(edi + 0xa);
      if (s16(ax) < g.sw(0xf3d6d)) ax = g.w(0xf3d6d);
      if (ax === 0) ax = 1;
      g.setw(0xf3d6f, ax);
    }
    g.setd(0xf418c, (ebp + 0xa1) >>> 0);
    const ebx = (0xb8 * m.u8(esi + 0x13)) >>> 0;
    const t = m.u8(S(0x162eb2) + ebx);
    g.setd(0xf4190, ((0x2c * t) + g.d(0xf3f94) + 2) >>> 0);
    g.setw(0xf3d73, m.u8(esi + 0x12));
    let eax = g.d(0xf3f74) | 0;
    for (const a of [0xf3f50, 0xf3f54, 0xf3f58, 0xf3f5c]) if (eax < (g.d(a) | 0)) eax = g.d(a) | 0;
    g.setd(0xf3f74, eax >>> 0);
    g.setd(0xf41a4, eax >>> 0);
    g.setd(0xf419c, g.d(0xf3f50));
    g.setd(0xf41a0, g.d(0xf3f54));
  } else {
    g.setb(0xf3d6b, 0);
  }
  // FUN_00089abe: 16-bit DIVs of the low word of the level clock
  const ecx = g.d(0xd6a5c);
  const ax = ecx & 0xffff;
  const hours = Math.floor(ax / 0xe10);
  const rem = ax % 0xe10;
  g.setb(0xf3d69, Math.floor(rem / 0x3c) & 0xff);
  g.setb(0xf3d6a, (rem % 0x3c) & 0xff);
  g.setb(0xf3d68, hours & 0xff);
}

// FUN_00078d2a: sum of +0x95 over the members listed in the group record (+0x13.., 0x15)
export function groupSum78d2a(g, ebp) {
  const m = g.m;
  let ebx = S(0x1857b7) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  let esi = 0;
  for (let i = 0; i < 0x15; i++, ebx++) {
    const u = m.u8(ebx);
    if (u === 0xff) continue;
    esi = (esi + m.u8(S(0x162ee9) + ((0xb8 * u) & 0xffff))) >>> 0;
  }
  return esi;
}

// FUN_000479bd check_command_queue: a command code queued in 0xff20f (0xff/0xfe = none)
function checkCommandQueue(g) {
  const c = g.b(0xff20f);
  if (c === 0xff || c === 0xfe) return;
  g.unsupported(0x479cf, `queued command 0x${c.toString(16)} (FUN_000479f8)`);
}

// multiplayer-only steps: FUN_00046ce7 check_pending_orders, FUN_00047793 check_for_commands,
// FUN_0001836b
function multiplayerOnly(addr) {
  return (g) => {
    if (g.b(0xfe91e) !== 0) g.unsupported(addr, 'multiplayer path');
  };
}

register(0x68899, checkDragBox);
register(0x1830a, pending1830a);
register(0x1833a, pending1833a);
register(0x68b00, pending68b00);
register(0x266ee, checkDragBuildingBox);
register(0x69ae3, checkHotspots);
register(0x18ebd, checkMiddleButton);
register(0x67992, testLockValidity);
register(0x18e5a, cancelGotoOrAttack);
register(0x69a06, waitMessage);
register(0x1bd9a, flagged1bd9a);
register(0x2b6d8, checkInvisibleFlags);
register(0x4df71, stopGunPlacement);
register(0x4c6f4, updateStatusVars);
register(0x479bd, checkCommandQueue);
register(0x46ce7, multiplayerOnly(0x46cf1));
register(0x47793, multiplayerOnly(0x4779d));
register(0x1a23d, callCommandSelect);
register(0x729c1, targetAquired);

// wibble_near_timer 0x1beee, sync_wait 0x46a5c, 0x1836b and the RET steps are registered in
// timers.js / frame.js / cheats.js.
