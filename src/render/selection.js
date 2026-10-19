// Selection and pointer HUD drawers of the main loop: their pixel output into the viewport,
// read from the game state (DOM-free, no writes to the game memory). Called by Playfield.render
// in main-loop order; `pf` is the Playfield (draw state pf.st: remap, clip window, silhouette
// flag), `fb` the indexed framebuffer. All addresses are static LE addresses. The state effects
// of the same routines (counters, scratch globals, the SVGA bank) are ported in
// src/game/subsys/hud.js and control.js; docs/evidence/playfield.md ("Selection drawers").
//
//   show_current_order 0x4d149 (step 0x14ffa, before the simulation step)
//   print_lock 0x5eb6a (0x1621f), call_command_select 0x1a23d -> 0x4d074 (0x162e7),
//   target_aquired 0x729c1 (0x16349), show_selected_name 0x19059 (0x16481) and
//   draw_pointed_name 0x19098 (0x164ea)
import { S } from '../game/memory.js';
import { drawDragBox as dragBoxCore } from '../game/subsys/dragbox.js';
import { polyline } from '../game/subsys/polyline.js';

const sx16 = (v) => (v << 16) >> 16;
const lo16 = (r, v) => ((r & 0xffff0000) | (v & 0xffff)) >>> 0; // 16-bit op on a 32-bit register
const codeTarget = (g, ptr) => (g.d(ptr) - S(0x10000) + 0x10000) >>> 0;
const RET_STUB = 0x69ae2;

// FUN_000676b2: the selected unit [0xf3ce1] - 1 (MUL CX keeps AX only) and its CL
export function selectedUnit(g) {
  return S(0x162e54) + ((((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) & 0xffff);
}

// ---- line drawers [0xf432c] = 0x3d673 (horizontal) and [0xf4330] = 0x3d70d (vertical) ----
// AX, BX, length CX (16-bit, sign-extended), colour DL. The horizontal one rejects rows with
// EBX >= [0xf4108] unsigned (so y < 0 too), clips x < 0 to 0 (not to the clip minimum) and the
// right end at [0xf4104]; the vertical one is the transpose. The straddling-row and bank
// carries of the original (0x131551, INC DI / ADD DI,0x280 with the bank + 1) are the same
// pixels in a linear framebuffer.
function lineTarget(pf, ptr, want) {
  const t = codeTarget(pf.g, ptr);
  if (t !== want) pf.g.unsupported(ptr, `line drawer -> 0x${t.toString(16)}`);
}

export function hline(pf, fb, ax, bx, cx, dl) {
  lineTarget(pf, 0xf432c, 0x3d673);
  const st = pf.st;
  let eax = sx16(ax & 0xffff);
  const ebx = sx16(bx & 0xffff);
  let ecx = sx16(cx & 0xffff);
  if (ecx === 0) return;
  if ((ebx >>> 0) >= (st.ymax >>> 0)) return;
  if (eax < 0) {
    ecx += eax;
    if (ecx <= 0) return;
    eax = 0;
  }
  const ebp = (eax + ecx - st.xmax) | 0;
  if (ebp >= 0) {
    ecx -= ebp;
    if (ecx <= 0) return;
  }
  if (ecx < 0) { pf.g.unsupported(0x3d6e9, `horizontal line length ${ecx}`); return; }
  const o = ebx * fb.width + eax;
  fb.pixels.fill(dl & 0xff, o, o + ecx);
}

export function vline(pf, fb, ax, bx, cx, dl) {
  lineTarget(pf, 0xf4330, 0x3d70d);
  const st = pf.st;
  const eax = sx16(ax & 0xffff);
  let ebx = sx16(bx & 0xffff);
  let ecx = sx16(cx & 0xffff);
  if (ecx === 0) return;
  if ((eax >>> 0) >= (st.xmax >>> 0)) return;
  if (ebx < 0) {
    ecx += ebx;
    if (ecx <= 0) return;
    ebx = 0;
  }
  const ebp = (ebx + ecx - st.ymax) | 0;
  if (ebp >= 0) {
    const c = (ecx - ebp) & 0xffff; // SUB CX,BP; JLE
    if (sx16(c) <= 0) return;
    ecx = (ecx & ~0xffff) | c;
  }
  if (ecx < 0 || ebx + ecx > fb.height) { pf.g.unsupported(0x3d76f, `vertical line ${ebx}+${ecx}`); return; }
  for (let i = 0; i < ecx; i++) fb.pixels[(ebx + i) * fb.width + eax] = dl & 0xff;
}

// ---- FUN_0007f995 ([0xf4374]): 2x2 dot through [0xf4328] = 0x3d646, clipped by word compares
// against the clip window (BX - ymin tested by its sign) ----
function dot(pf, fb, ax, bx, dl) {
  const st = pf.st;
  if (sx16(ax) < sx16(st.xmin & 0xffff)) return;
  if (((bx - st.ymin) & 0x8000) !== 0) return;
  if (sx16(ax) >= sx16(st.xmax & 0xffff)) return;
  if (sx16(bx) >= sx16(st.ymax & 0xffff)) return;
  const x = sx16(ax);
  const y = sx16(bx);
  // 0x3d646: four put pixels (0x3d5d9, no clipping) at (x, y), (x+1, y), (x+1, y+1), (x, y+1)
  if (x < 0 || y < 0 || x + 1 >= fb.width || y + 1 >= fb.height) { pf.g.unsupported(0x3d60e, `dot at ${x},${y}`); return; }
  const o = y * fb.width + x;
  fb.pixels[o] = dl;
  fb.pixels[o + 1] = dl;
  fb.pixels[o + fb.width + 1] = dl;
  fb.pixels[o + fb.width] = dl;
}

// ---- FUN_0007f853: dashed circle (map centre AX/BX, radius BP, colour DL): Bresenham
// octant steps; the eight symmetric dots (0x7f8c8) are drawn every 23rd step, phase
// [0xfe988] ----
function dashedCircle(pf, fb, ax, bx, r, dl) {
  const g = pf.g;
  if (codeTarget(g, 0xf436c) !== RET_STUB) g.unsupported(0x7f853, 'video hook [0xf436c]');
  if (codeTarget(g, 0xf4374) !== 0x7f995) g.unsupported(0x7f90b, 'dot driver [0xf4374]');
  if (codeTarget(g, 0xf4328) !== 0x3d646) g.unsupported(0x7f9bb, 'pixel driver [0xf4328]');
  ax = (ax + g.w(0xf3d41)) & 0xffff;
  const si = ax;
  const di = bx & 0xffff;
  let cx = r & 0xffff;
  let dx = 0;
  let a = (3 - ((r + r) & 0xffff)) & 0xffff;
  let bl = g.b(0xfe988);
  for (;;) {
    if (bl === 0) octants(pf, fb, si, di, cx, dx, dl);
    if (a & 0x8000) a = (a + ((dx << 2) & 0xffff) + 6) & 0xffff;
    else {
      a = (a + ((((dx - cx) & 0xffff) << 2) & 0xffff) + 0xa) & 0xffff;
      cx = (cx - 1) & 0xffff;
    }
    bl = (bl - 1) & 0xff;
    if (bl & 0x80) bl = 0x16;
    dx = (dx + 1) & 0xffff;
    if (!(sx16(cx) >= sx16(dx))) break;
  }
}

// FUN_0007f8c8: the clip window's xmax/ymax words are lowered by one around the eight dots
function octants(pf, fb, si, di, ox, oy, dl) {
  const g = pf.g;
  const st = pf.st;
  const saved = [st.xmax, st.ymax];
  st.ymax = (st.ymax & ~0xffff) | ((st.ymax - 1) & 0xffff);
  st.xmax = (st.xmax & ~0xffff) | ((st.xmax - 1) & 0xffff);
  const ax = (si - g.w(0xf3f60)) & 0xffff;
  const bx = (di - g.w(0xf3f64)) & 0xffff;
  const p = (x, y) => dot(pf, fb, x & 0xffff, y & 0xffff, dl);
  p(ax + ox, bx + oy);
  p(ax - ox, bx + oy);
  p(ax + ox, bx - oy);
  p(ax - ox, bx - oy);
  [ox, oy] = [oy, ox];
  p(ax - ox, bx + oy);
  p(ax - ox, bx - oy);
  p(ax + ox, bx - oy);
  p(ax + ox, bx + oy);
  [st.xmax, st.ymax] = saved;
}

// ---- show_current_order 0x4d149 (before the simulation step) ----
// With a selection and [0x135281] set it builds the point list of the selected unit's order
// path (from the chain +0x14, or +0xc with +0x31 bit 5) and draws it from 0x4d1f7 on (polyline
// 0x804c2, line 0x80516, end marker 0x4d424). Nothing is drawn while the chain is empty or has
// a single record; drawing a path is not translated and no capture covers it. Note for a port:
// the step runs before do_robots, so the loop-head position of a walking unit is not the one it
// saw, but the point list it writes downwards from 0x1a43fc before drawing may be the drawn
// input (docs/evidence/playfield.md, "Captures needed (selection)").
export function drawCurrentOrder(pf, fb) {
  const g = pf.g;
  const m = pf.m;
  if (g.w(0xf3ce1) === 0 || g.b(0x135281) === 0) return;
  const ebp = selectedUnit(g);
  const esi = m.u8(ebp + 0x31) & 0x20 ? m.u32(ebp + 0xc) : m.u32(ebp + 0x14);
  if (esi === 0 || esi === 0xffffffff) return;
  if (m.u32(esi + 4) === 0xffffffff) return;
  // drawn from the point list and dash phase the pass recorded (src/game/subsys/hud.js
  // showCurrentOrder: the unit walks after this step, so the loop head cannot give them)
  // (a session that ran the pass without a record drew no path: the selection came later in it)
  if (pf.drawn && !pf.drawn.orderPath) return;
  const rec = pf.drawn && pf.drawn.orderPath;
  if (!rec) { g.unsupported(0x4d1f7, 'order path of the selection: no record of the pass'); return; }
  const at = S(0x1a4404) - rec.points.length;
  m.set(at, rec.points); // the renderer's copy of the state
  m.w8(S(0x13c6fe), rec.phase);
  polyline(g, at, 0x5a, (x, y, dl) => {
    if (x < 0 || y < 0 || x + 1 >= fb.width || y + 1 >= fb.height) { g.unsupported(0x3d60e, `dot at ${x},${y}`); return; }
    const o = y * fb.width + x;
    fb.pixels[o] = dl;
    fb.pixels[o + 1] = dl;
    fb.pixels[o + fb.width + 1] = dl;
    fb.pixels[o + fb.width] = dl;
  });
}

// ---- draw_drag_box 0x68a38: the dotted rectangle (polyline 0x804c2, 2x2 dots of 0x3d646 in
// the colour team * 16 + 0x15) and the brackets of the squads inside (0x68acb), from the
// state (src/game/subsys/dragbox.js; the dash phase 0x13c6fe is restored by the loop-head
// adapter) ----
export function drawDragBox(pf, fb) {
  const g = pf.g;
  dragBoxCore(g, (x, y, dl) => {
    if (x < 0 || y < 0 || x + 1 >= fb.width || y + 1 >= fb.height) { g.unsupported(0x3d60e, `dot at ${x},${y}`); return; }
    const o = y * fb.width + x;
    fb.pixels[o] = dl;
    fb.pixels[o + 1] = dl;
    fb.pixels[o + fb.width + 1] = dl;
    fb.pixels[o + fb.width] = dl;
  }, (ebp) => lockMarker(pf, fb, ebp));
}

// ---- print_lock 0x5eb6a ----
// Corner brackets (FUN_0005ec72) around the selected unit, or around every unit of its squad
// group (FUN_0006dae1: group record 0x18e804 holding [+0x5d], when +0x5c < 0); colour DL =
// (team & 3) * 16 + 0x18 with team = +0x62, then colour slot team & 3 (table 0xf44dc). Without a
// selection: the followed unit [0xf3de9] gets sprite 0x2cd in the first five passes of the
// 8-pass cycle [0xfe92e].
export function drawLock(pf, fb) {
  const g = pf.g;
  const m = pf.m;
  if (g.w(0xf3ce1) !== 0) {
    const ebp = selectedUnit(g);
    const group = m.s8(ebp + 0x5c) < 0 ? squadGroup(g, m.u8(ebp + 0x5d)) : null;
    if (group === null) {
      lockMarker(pf, fb, ebp);
      return;
    }
    for (let i = 1; i <= 0xf0; i++) {
      const b = m.u8(group + i);
      if (b === 0xff) continue;
      const rec = S(0x1857a4) + ((0x48 * b) & 0xffff);
      lockMarker(pf, fb, S(0x162e54) + ((0xb8 * m.u8(rec + 0x13)) & 0xffff));
    }
    return;
  }
  if (g.w(0xf3de9) === 0) return;
  if (g.sb(0xfe92e) > 4) return;
  // 0x5ebf9 [static]
  pf.setColour(g.b(0xfe948)); // set_team_colours 0x438d0
  const ebp = S(0x162e54) + ((0xb8 * ((g.w(0xf3de9) - 1) & 0xff)) & 0xffff);
  const type = S(0xd5974) + ((0x19 * m.u8(ebp + 0x30)) & 0xffff);
  const cl = m.u8(type + 0x14) >> 1;
  let ax = (m.u16(ebp + 0x2c) - g.w(0xf3f60)) & 0xffff;
  let bx = (m.u16(ebp + 0x2e) - g.w(0xf3f64)) & 0xffff;
  if (m.u8(ebp + 0x79) === 1) ax = (ax - 4) & 0xffff;
  if (m.u8(ebp + 0x30) !== 0xff) bx = (bx + kindOffsets(m, ebp, S(0x13963b))[1]) & 0xffff; // 0x5ed26 (AX is restored)
  bx = (bx - 5) & 0xffff;
  ax = (ax + cl - 0xf) & 0xffff;
  pf.blit(fb, ax, bx, 0x2cd); // [0xf42ec]
}

// the four signed box offsets of the unit's kind (FUN_00078f25: table [0xf404c] + 4 *
// [0x1394e8 + +0x30], the index shifted in 8 bits)
function kindOffsets(m, ebp, table) {
  const t = (table + ((m.u8(S(0x1394e8) + m.u8(ebp + 0x30)) << 2) & 0xff)) >>> 0;
  return [m.s8(t), m.s8(t + 1), m.s8(t + 2), m.s8(t + 3)];
}

// FUN_0006dae1: the squad group record (0xf0 records of 0xf4 bytes at 0x18e804, first byte
// 0xff = free) holding AL in its first 0xf1 bytes, or null (CF)
function squadGroup(g, al) {
  const m = g.m;
  if (al === 0xff) return null;
  let esi = S(0x18e804);
  for (let n = 0xf0; n > 0; n--, esi += 0xf4) {
    if (m.u8(esi) === 0xff) continue;
    for (let i = 0; i <= 0xf0; i++) if (m.u8(esi + i) === al) return esi;
  }
  return null;
}

// FUN_0005ec72: the eight bracket lines around unit EBP (box from FUN_0005ed26 with the table
// 0x13963b), then the unit's colour slot
function lockMarker(pf, fb, ebp) {
  const g = pf.g;
  const m = pf.m;
  let ax = (m.u16(ebp + 0x2c) - 1 - g.w(0xf3f60)) & 0xffff;
  let bx = (m.u16(ebp + 0x2e) - 1 - g.w(0xf3f64)) & 0xffff;
  let si = 0;
  let di = 0;
  if (m.u8(ebp + 0x30) !== 0xff) {
    const [b0, b1, b2, b3] = kindOffsets(m, ebp, S(0x13963b));
    si = (b2 - b0) & 0xffff; // SUB SI,AX after both got their offsets
    di = (b3 - b1) & 0xffff;
    ax = (ax + b0) & 0xffff;
    bx = (bx + b1) & 0xffff;
  }
  const team = m.u8(ebp + 0x62) & 3;
  const dl = ((team << 4) + 0x18) & 0xff;
  hline(pf, fb, ax, bx, 5, dl);
  vline(pf, fb, ax, bx, 5, dl);
  ax = (ax + 0xe + si) & 0xffff;
  hline(pf, fb, ax, bx, 4, dl);
  ax = (ax + 4) & 0xffff;
  vline(pf, fb, ax, bx, 5, dl);
  ax = (ax - 0x12 - si) & 0xffff;
  bx = (bx + 0x12 + di) & 0xffff;
  hline(pf, fb, ax, bx, 5, dl);
  bx = (bx - 4) & 0xffff;
  vline(pf, fb, ax, bx, 4, dl);
  ax = (ax + 0x12 + si) & 0xffff;
  vline(pf, fb, ax, bx, 4, dl);
  ax = (ax - 4) & 0xffff;
  bx = (bx + 4) & 0xffff;
  hline(pf, fb, ax, bx, 5, dl);
  pf.setColour(team); // CALL [EBX + 0xf44dc], EBX = team * 4
}

// ---- call_command_select 0x1a23d -> FUN_0004d074: the dashed range circle of the selected
// unit. 0x1a23d swaps the alternative pointer 0xf3d51/53 into 0xf3cdb/dd around the call when
// [0xfe97b] is set; 0x4d074 does not read the pointer. set_team_colours (slot [0xfe948]) first;
// colour CL + 4 with CL from FUN_000676b2 = (+0x62 & 3) * 16 + 0x14. Radius: type 4 (+0x30)
// [+0x71] * 8 around (+8, +8); others [[+8] + 5] * 8 around (+0xc, +8), none for type 0x24.
// FUN_0004d0fb is a RET. ----
export function drawCommandSelect(pf, fb) {
  const g = pf.g;
  const m = pf.m;
  if (g.w(0xf3ce1) === 0) return;
  pf.setColour(g.b(0xfe948)); // set_team_colours 0x438d0
  const ebp = selectedUnit(g);
  const dl = ((((m.u8(ebp + 0x62) & 3) << 4) + 0x14 + 4) & 0xff);
  let ax = m.u16(ebp + 0x2c);
  let bx = m.u16(ebp + 0x2e);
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
  dashedCircle(pf, fb, ax, bx, r, dl);
}

// ---- target_aquired 0x729c1: the order marker. Reads the state before the routine: the
// counter [0xfe928] (0: nothing), the reset path (the selected unit is [0x1156a1]: counter
// cleared, nothing drawn), else DEC (the routine's own update, done by the simulation) and the
// sprite: kind [0xfe95c] (0 -> 0xad7, animated kinds + [0x1d59ea] >> 1), at the unit [0xfe963]
// or at 0xfe958/0xfe95a, drawn with the current remap through [0xf42ec]. At a loop head the
// counter holds the decremented value: src/render/loophead.js restores it. ----
const MARKER_SPRITE = new Map([[4, 0xadf], [0x2d, 0xac3], [3, 0xabb], [0x2b, 0xacb], [0x2c, 0xad3],
  [0xa, 0xb19], [0xae4, 0xae4], [6, 0xb11]]);
export function drawTargetAcquired(pf, fb) {
  const g = pf.g;
  const m = pf.m;
  if (g.b(0xfe928) === 0) return;
  if (g.w(0xf3ce1) !== 0 && selectedUnit(g) === g.d(0x1156a1)) return;
  let cx = g.w(0xfe95c);
  if (cx === 0) cx = 0xad7;
  else if (MARKER_SPRITE.has(cx)) cx = MARKER_SPRITE.get(cx) + (g.b(0x1d59ea) >> 1);
  let ax;
  let bx;
  if (g.d(0xfe963) !== 0xffffffff) {
    const e = g.d(0xfe963);
    ax = m.u16(e + 0x2c);
    bx = m.u16(e + 0x2e);
  } else {
    ax = g.w(0xfe958);
    bx = g.w(0xfe95a);
  }
  pf.blit(fb, (ax - g.w(0xf3f60)) & 0xffff, (bx - g.w(0xf3f64)) & 0xffff, cx);
}

// ---- show_selected_name 0x19059: the selected unit's name while the pass counter 0x11d6e0
// (incremented before the test, so the drawn state holds the incremented value) is <= 0x22,
// through draw_pointed_name with 0x1dfc8d = the selected unit ----
export function drawSelectedName(pf, fb) {
  const g = pf.g;
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x11d6e0) > 0x22) return;
  if (g.w(0xf3ce1) === 0) return;
  drawPointedName(pf, fb, selectedUnit(g));
}

// ---- draw_pointed_name 0x19098 (EBP = [0x1dfc8d]): the name of the unit's squad leader (squad
// record 0x1857a4 + 0x48 * [+0x5d], leader +0x13) in the small font 0x5b9d0 centred above the
// leader, then the rank icon 0x2ce + [record + 0x43] after the last character (0x138de1/3 + 2).
// "BMT"/"VTB"/"APC" (by the language 0x10d44b) are replaced by the string [0x141394]; a name
// "Flamer" is shown (and rewritten in place by the original, a quirk) as "Pyros". ----
export function drawPointedName(pf, fb, ebp) {
  const g = pf.g;
  const m = pf.m;
  if (ebp === 0) return;
  if (g.d(0xf3f68) !== 0) return;
  if (g.b(0xfe91d) !== (m.u8(ebp + 0x31) & 3) && !(m.u8(ebp + 0x87) & 0x80)) return;
  const rec = (S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff)) >>> 0;
  if (m.u8(rec + 0x13) === 0xff) return;
  ebp = S(0x162e54) + ((0xb8 * m.u8(rec + 0x13)) & 0xffff);
  let p = (m.u32(rec) + 2) >>> 0;
  const lang = g.b(0x10d44b);
  const tag = lang === 3 ? [0x4d42, 0x54] : lang === 2 ? [0x5456, 0x42] : [0x5041, 0x43];
  if (m.u16(p) === tag[0] && m.u8(p + 2) === tag[1]) p = g.d(0x141394);
  let str = [];
  if (m.u32(p) === 0x6d616c46 && m.u16(p + 4) === 0x7265) str = [0x50, 0x79, 0x72, 0x6f, 0x73]; // "Pyros"
  else for (let i = 0; m.u8(p + i) !== 0; i++) str.push(m.u8(p + i));
  let eax = 0xfffffff6;
  let ebx = 0xfffffff5;
  let half = 0xe;
  if (m.u8(ebp + 0x79) !== 0 && m.u8(ebp + 0x79) !== 3) {
    eax = 0xfffffff8;
    half = 0x12;
  }
  eax = lo16(eax, eax + m.u16(ebp + 0x2c) - 1 - g.w(0xf3f60));
  ebx = lo16(ebx, ebx + m.u16(ebp + 0x2e) - 1 - g.w(0xf3f64));
  if (m.u8(ebp + 0x30) !== 0xff) { // FUN_00019235 (table 0x11d8fd by 0x1394e8)
    const c = g.b(0x1394e8 + m.u8(ebp + 0x30));
    eax = lo16(eax, eax + g.w(0x11d8fd + c * 4));
    ebx = lo16(ebx, ebx + g.w(0x11d8ff + c * 4));
  }
  eax = lo16(eax, eax + 3);
  ebx = lo16(ebx, ebx + 2);
  const edx = (half - (textWidth(g, str) >>> 1)) >>> 0;
  eax = lo16(eax, eax + edx);
  const last = smallText(pf, fb, eax, ebx, str, 0x1272, 0x80); // 0x5b9d0
  if (last === null) {
    // no character drawn: the icon goes to the position the previous text left in 0x138de1/3
    g.unsupported(0x1921b, 'empty unit name (rank icon at the previous text position)');
    return;
  }
  pf.blit(fb, (last[0] + 2) & 0xffff, (last[1] + 2) & 0xffff, (m.u8(rec + 0x43) + 0x2ce) & 0xffff);
}

// FUN_0005bba6: width of a string in the small font (advance table 0x138e02)
function textWidth(g, str) {
  let bp = 0;
  for (let al of str) {
    if (al === 0x93) al = 0x6f;
    else if (al === 0x9a) al = 0x75;
    else if (al === 0x84) al = 0x61;
    if (al & 0x80) break;
    if (al > 0x5a) al -= 0x20;
    bp = (bp + g.b(0x138e02 + al)) & 0xffff;
  }
  return bp;
}

// characters FUN_0005c439 draws from extra sprites (accents, symbols): not translated
const SMALL_FONT_SPECIAL = new Set([0x84, 0x94, 0x81, 0x85, 0x83, 0x87, 0x82, 0x8a, 0x88, 0x8b, 0x8c,
  0x93, 0x96, 0xa3, 0x91, 0xa0, 0xa1, 0xa2, 0x95, 0x97, 0x92, 0x80, 0x8e, 0x99, 0x9a, 0xf8, 0xe1, 0xae,
  0xaf, 0xa8, 0xad, 0xa5, 0xa4, 0x02, 0x23, 0x24, 0x5f, 0x26, 0x7e, 0x5e, 0x5c, 0x7c, 0x9c]);

// FUN_0005bd14: text at (EAX, EBX) with the font ECX - 0x20, stopping once EAX (32-bit, signed)
// reaches EAX + EDX; returns the last position written to 0x138de1/0x138de3 (AX, BX) or null
function smallText(pf, fb, eax, ebx, str, ecx, edx) {
  const g = pf.g;
  let font = (ecx - 0x20) >>> 0;
  if (g.b(0x1d5b1c) !== 0 && (font === 0x1252 || font === 0x133f)) {
    g.unsupported(0x5bd39, 'double-size small font (0x1d5b1c)');
    return null;
  }
  const limit = (edx + eax) | 0;
  let last = null;
  for (let dl of str) {
    if (font === 0x12ea || font === 0x1aeb) {
      g.unsupported(font === 0x12ea ? 0x5bde3 : 0x5bdd6, `small font 0x${font.toString(16)}`);
      return null;
    }
    if (font === 0x1252 && SMALL_FONT_SPECIAL.has(dl)) {
      g.unsupported(0x5c44d, `small font special character 0x${dl.toString(16)}`);
      return null;
    }
    if (((dl << 24) >> 24) > 0x5a) dl -= 6;
    pf.blit(fb, eax & 0xffff, ebx & 0xffff, (dl + font) & 0xffff); // [0xf42ec]
    eax = (eax + g.b(0x138e02 + dl)) >>> 0;
    last = [eax & 0xffff, ebx & 0xffff];
    if (!((eax | 0) < limit)) break;
  }
  return last;
}
