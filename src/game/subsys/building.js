// The building panel ("building box"): production in the player's forts and factories.
// A left click on an own building (FUN_00067d9a 0x685c9) stores it in [0x11eab4], centres the
// view (FUN_000686d4) and opens the panel (FUN_00025c29); draw_building_box 0x25974 draws it
// every pass at the building (box origin 0x1e50dc/0x1e50e0), a click inside goes to
// FUN_0002660b (Ok, Cancel, the item arrows, the portrait, dragging the box), a click outside
// closes it (FUN_00026950). Production is started and stopped through command 0xff (0x470a1).
// Static addresses in comments; every untranslated branch stops at its own address.
//
// The panel is drawn straight onto the draw page after the playfield (Draw { screen: true }:
// the host's screen layer, see src/game/subsys/draw.js screenTarget).
import { S } from '../memory.js';
import { cover } from '../cover.js';
import { register, IMPL } from '../pass.js';
import { Draw, digits69cfe, productionRate, productionTime, itemRecord, itemValue, unitLimit, gunLimit, gunCheck } from './draw.js';
import { speechStart, compMessage } from './speech.js';
import { randAltEax } from './fxcommon.js';
import { issueCommand } from './orders.js';
import { appendUnitSprites, compositeSprites, doSpriteList } from './unitsprites.js';
import { screenTarget } from './draw.js';

const B0 = 0x17c0d8; // building records (0x23 x 0x50)
const SPECIAL = 0x12345678; // EBP of the building-placement preview (no record)

// CALL [0xf42ec] onto the screen
function sprite(g, eax, ebx, ecx) {
  const d = new Draw(g, { screen: true });
  d.sprite(0xf42ec, eax >>> 0, ebx >>> 0, ecx >>> 0);
  d.done();
}

const setTeamColours = (g) => IMPL.get(0x438d0)(g);

// FUN_0002cc10 / FUN_0002cbf7: select speech state block 0 / 1 (swap 0x129d90 <-> 0x129dd1)
function swapSpeechState(g) {
  const m = g.m;
  const a = S(0x129d90), b = S(0x129dd1);
  for (let i = 0; i < 0x41; i++) {
    const t = m.u8(a + i);
    m.w8(a + i, m.u8(b + i));
    m.w8(b + i, t);
  }
}
function speechBlock0(g) {
  if (g.d(0x129d8c) !== 0) { g.setd(0x129d8c, 0); swapSpeechState(g); }
}
function speechBlock1(g) {
  if (g.d(0x129d8c) !== 1) { g.setd(0x129d8c, 1); swapSpeechState(g); }
}

// replay recording hooks (FUN_000963bd, FUN_000963ff, FUN_00096474, FUN_0009643d): only while
// recording ([0x1a4709] = 1)
function record(g, site) {
  if (g.b(0x1a4709) === 1) g.unsupported(site, 'replay recording of a building panel event');
}

// FUN_00005bcd6: text ESI in the small font 0x1252 at (EAX, EBX); advance from 0x138e02
function text(g, eax, ebx, esi) {
  g.setd(0x138dcc, 0x1252);
  for (;;) {
    let dl = g.m.u8(esi++);
    if (dl === 0) return;
    if (((dl << 24) >> 24) > 0x5a) dl = (dl - 6) & 0xff; // CMP DL,0x5a; JLE (signed)
    sprite(g, eax, ebx, (dl + g.d(0x138dcc)) >>> 0);
    eax = (eax + g.b(0x138e02 + dl)) >>> 0;
  }
}

// FUN_00028da6: the building under map position (AX, BX) -> record (also in [0xf4154]) or null
export function buildingAtMap(g, ax, bx) {
  const m = g.m;
  const s16 = (v) => (v << 16) >> 16;
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  let ebp = S(B0);
  for (let n = 0; n < 0x23; n++, ebp += 0x50) {
    if (m.u8(ebp + 4) === 0xff || m.u16(ebp + 0x1c) === 0) continue;
    g.setb(0x10d445, m.u8(ebp + 0x38));
    const si = m.u16(ebp), di = m.u16(ebp + 2);
    if (s16(si) > s16(g.w(0xf3e93))) continue;
    if (s16(di) > s16(g.w(0xf3e95))) continue;
    const rec = S(0xd6120) + ((0x4a * m.u8(ebp + 4)) & 0xffff);
    const x1 = ((m.u8(rec + 0x30) << 4) + si) & 0xffff;
    const y1 = (g.b(0x10d445) + di) & 0xffff;
    if (s16(x1) < s16(g.w(0xf3e93))) continue;
    if (s16(y1) < s16(g.w(0xf3e95))) continue;
    g.setd(0xf4154, ebp);
    return ebp;
  }
  return null;
}

// FUN_000686d4: centre the view on building EBP (target scroll 0xf3ce3/0xf3ce5)
export function centreOnBuilding(g, ebp) {
  let ax = (g.m.u16(ebp) - 0x60) & 0xffff;
  let bx = (g.m.u16(ebp + 2) - 0x30) & 0xffff;
  if (g.b(0xff352) !== 0) {
    ax = (ax - 0xa0) & 0xffff;
    bx = (bx - 0x64) & 0xffff;
    if (g.d(0xf412c) !== 0x190) bx = (bx - 0x28) & 0xffff;
  }
  g.setw(0xf3ce3, ax);
  g.setw(0xf3ce5, bx);
  g.setw(0xf3ce7, g.w(0xf3f60));
  g.setw(0xf3ce9, g.w(0xf3f64));
}

// 0x685d0..0x68629: open the panel of the own building EBP found by FUN_00028da6
export function selectBuilding(g, ebp) {
  g.setd(0x11eab4, ebp);
  g.setb(0x11ed83, 0);
  g.setb(0x11ed82, 0);
  record(g, 0x963c6);
  centreOnBuilding(g, ebp);
  g.setw(0xf3ce3, g.w(0xf3ce3) - 0x40);
  g.setw(0xf3ce5, g.w(0xf3ce5) - 0x20);
  openPanel(g, ebp);
}

// FUN_00025c29: panel state for building EBP; forts and factories start the item's speech
export function openPanel(g, ebp) {
  const m = g.m;
  g.setb(0x11ed9a, m.u8(ebp + 7));
  g.setb(0x11ee01, 0);
  g.setb(0x11ed89, 0);
  for (const a of [0x1e50e4, 0x1e50e8, 0x1e50ec, 0x1e50f0, 0x1e50f4]) g.setd(a, 0);
  g.setb(0x11ed81, 0);
  if (ebp === SPECIAL) { g.unsupported(0x25c9c, 'building panel of the placement preview'); return; }
  g.setd(0x1e50f8, (m.u16(ebp) - 0x60) >>> 0);
  g.setd(0x1e50fc, (m.u16(ebp + 2) - 0x30) >>> 0);
  boxPosition(g);
  const t = m.u8(ebp + 4);
  if (t === 4 || t === 2) {
    g.setb(0x11ed7f, m.u8(ebp + 7));
    speechBlock0(g);
    const ebx = itemRecord(g, g.b(0x11ed7f));
    g.setd(0xf413c, ebx);
    const edx = (((0x2c * m.u8(ebx + 0x1c)) & 0xffff) + g.d(0xf3f94)) >>> 0;
    g.setd(0x129dc5, m.u8(edx + 0x23));
    g.setd(0x129dc9, g.b(0x107dc7));
    speechStart(g, 3, 0x5e);
    speechBlock1(g);
  } else if (t === 1) {
    g.setb(0x11ed7f, m.u8(ebp + 7));
  }
}

// FUN_00025b06: the box origin on the screen: building - 0x60/0x30 - scroll + drag offset
function boxPosition(g) {
  const eax = (g.d(0x1e50f8) - g.d(0xf3f60) + g.d(0x1e50e8) - g.d(0x1e50f0)) >>> 0;
  const ebx = (g.d(0x1e50fc) - g.d(0xf3f64) + g.d(0x1e50ec) - g.d(0x1e50f4)) >>> 0;
  g.setd(0x1e50dc, eax);
  g.setd(0x1e50e0, ebx);
  return [eax, ebx];
}

// FUN_00026950: close the panel (an item chosen while nothing is produced starts first,
// 0x267ec); STC
export function closePanel(g) {
  const al = g.b(0x11ed9a);
  if (al !== 0xff) {
    g.setb(0x11ed7f, al);
    if (g.b(0x11edc0) === 0) startItem(g);
  }
  g.setd(0x11eab4, 0);
  record(g, 0x96408);
}

// FUN_00025b47: CF clear while the box is on the screen; off the screen for 0x11 passes in a
// row closes the panel (JMP 0x26950: STC)
function boxOffScreen(g) {
  const x = g.d(0x1e50dc) | 0, y = g.d(0x1e50e0) | 0;
  if (x < (g.d(0xf4104) | 0) && x > -0x70 && y < (g.d(0xf4108) | 0) && y > -0x50) {
    g.setb(0x11ed89, 0);
    return false;
  }
  g.setb(0x11ed89, g.b(0x11ed89) + 1);
  if (((g.b(0x11ed89) << 24) >> 24) < 0x11) return false;
  closePanel(g);
  return true;
}

// FUN_00025974 draw_building_box
function drawBuildingBox(g) {
  const m = g.m;
  if (g.d(0x11eab4) === 0) return;
  if (g.b(0x11ee01) !== 0) { g.setb(0x11ee01, g.b(0x11ee01) - 1); return; }
  if (g.d(0x1e50e4) !== 0) {
    g.setd(0x1e50e4, g.d(0x1e50e4) - 1);
    if (g.d(0x1e50e4) === 0) {
      g.setd(0x11eab4, 0);
      record(g, 0x96408);
      return;
    }
  }
  if (boxOffScreen(g)) return;
  const ebp = g.d(0x11eab4);
  if (m.u8(m.u32(ebp + 0x1e) + 8) !== g.b(0xfe91d)) {
    g.setd(0x11eab4, 0);
    record(g, 0x96408);
    return;
  }
  g.setb(0x11ed94, m.u8(ebp + 4));
  g.setd(0x11ed95, m.u32(ebp + 0xc));
  const t = m.u8(ebp + 4);
  if (t !== 1 && t !== 2 && t !== 4) return;
  const [eax, ebx] = boxPosition(g);
  setTeamColours(g);
  frame(g, eax, ebx); // 0x26c53
  buildingIcon(g, ebp, eax, ebx); // 0x26b71
  statusSign(g, ebp, eax, ebx); // 0x26c91
  itemTime(g, ebp, eax, ebx); // 0x26dbd
  damage(g, ebp, eax, ebx); // 0x26bae
  portrait(g, ebp, eax, ebx); // 0x2644b
  setTeamColours(g);
  buttons(g, ebp, eax, ebx); // 0x26ad0
  progressBar(g, ebp, eax, ebx); // 0x26a1d
  itemName(g, ebp, eax, ebx); // 0x263bf
  stars(g, ebp, eax, ebx); // 0x25b88
  for (let i = 0; i < 0x10; i++) m.w8(S(0xd0018) + i, 0x10 + i); // FUN_0005f3c9
  g.setb(0xff324, 0);
  if (m.u8(ebp + 7) === 0xff) {
    const al = g.b(0x11ed99);
    let sign = unitLimit(g, ebp);
    if (!sign && (al === 2 || al === 4 || al === 5 || al === 6)) sign = gunLimit(g, ebp);
    if (sign) limitIcon(g); // 0x25ade
  }
  if (unitLimit(g, ebp)) limitSign(g); // 0x26d64
  for (const a of [0x11ed7d, 0x11ed7e, 0x11ed83, 0x11ed82]) {
    const v = (g.b(a) - 1) & 0xff;
    g.setb(a, v & 0x80 ? 0 : v);
  }
}

// FUN_00026c53: the box frame and the planet badge
function frame(g, eax, ebx) {
  sprite(g, eax, ebx, 0x1256);
  sprite(g, eax + 6, ebx + 0x16, 0x761);
}

// FUN_00026b71: the building kind icon
function buildingIcon(g, ebp, eax, ebx) {
  let ecx;
  if (ebp === SPECIAL) ecx = 0x125a;
  else ecx = g.m.u8(ebp + 4) === 4 ? 0x1257 : g.m.u8(ebp + 4) === 2 ? 0x1258 : 0x1259;
  sprite(g, eax + 8, ebx + 6, ecx);
}

// FUN_00026c91 (+ FUN_00026da8): the status label ("Select" / producing / queued), blinking
// overlay while [0xf3d07] bit 1
function statusSign(g, ebp, eax, ebx) {
  const m = g.m;
  g.setb(0x11edc0, 0);
  if (ebp === SPECIAL) { g.unsupported(0x26d0d, 'building panel of the placement preview'); return; }
  const pick = (a, b, c) => (m.u8(ebp + 0x4b) !== 0xff ? a : m.u8(ebp + 7) === 0xff ? b : c);
  sprite(g, eax + 0x40, ebx + 0x13, pick(0x125d, 0x125b, 0x125c));
  g.setb(0x11edc0, m.u8(ebp + 0x4b) !== 0xff ? 1 : 0);
  if (g.b(0xf3d07) & 2) sprite(g, eax + 0x40, ebx + 0x13, pick(0x126a, 0x1268, 0x1269));
}

// production time -> 0x13d78f minutes, 0x13d793 seconds: EAX / rate (with CDQ first on the
// running item's path), then CDQ, DIV 0x11, DIV 0x3c
function timeOf(g, eax, rate, cdq, site) {
  if (cdq && (eax & 0x80000000)) return g.divideError(site, 'production counter negative: CDQ makes the DIV overflow');
  let q = Math.floor(eax / rate);
  if (q & 0x80000000) return g.divideError(site + 8, 'time quotient >= 2^31: CDQ makes the DIV overflow');
  q = Math.floor(q / 0x11);
  g.setd(0x13d78f, Math.floor(q / 0x3c));
  g.setd(0x13d793, q % 0x3c);
  return true;
}

// FUN_00026dbd: the time label ("Time m:ss"; while queued, blinking 0:00)
function itemTime(g, ebp, eax, ebx) {
  const m = g.m;
  if (ebp === SPECIAL) { g.unsupported(0x26dc8, 'building panel of the placement preview'); return; }
  if (m.u8(ebp + 0x4b) !== 0xff) {
    if (g.b(0xf3d07) & 2) {
      g.setd(0x13d78f, 0);
      g.setd(0x13d793, 0);
      clock(g, eax + 0x5c, ebx + 0x23);
    }
    return;
  }
  let left, rate;
  if (m.u8(ebp + 7) !== 0xff) {
    rate = productionRate(g, ebp, 0x26df8);
    left = m.u32(ebp + 0x22);
  } else {
    const v = Math.imul(itemValue(g, itemRecord(g, g.b(0x11ed7f))), 0xdd) >>> 0;
    const div = g.d(0xf3d81);
    if (div === 0) return g.divideError(0x26e8b, 'DIV by [0xf3d81] = 0');
    left = Math.floor(v / div);
    rate = productionRate(g, ebp, 0x26ea0);
  }
  if (rate === 0) { text(g, eax + 0x58, ebx + 0x23, S(0x11edbb)); return; }
  const running = m.u8(ebp + 7) !== 0xff;
  if (!timeOf(g, left, rate, running, running ? 0x26df8 : 0x26ea0)) return;
  clock(g, eax + 0x5c, ebx + 0x23);
}

// FUN_00027020: "m:ss" (at most 9:59) into 0x1a4208, drawn at (EAX, EBX)
function clock(g, eax, ebx) {
  const m = g.m;
  let edx = g.d(0x13d78f);
  if (edx >= 0xa) {
    edx = 9;
    g.setd(0x13d793, 0x3b);
  }
  digits69cfe(g, edx, 1);
  const edi = S(0x1a4208);
  m.w8(edi, g.b(0xff397));
  m.w8(edi + 1, 0x3a);
  digits69cfe(g, g.d(0x13d793), 2);
  m.w16(edi + 2, g.w(0xff397));
  m.w8(edi + 4, 0);
  text(g, eax, ebx, edi);
}

// FUN_0007faa0 + [0xf4318] (SVGA FUN_0003d449): the clipped box (AX + [0xf3d41], BX)..(CX, DX) filled with colour `col`, a row
// of FUN_0003d673 each (the compare of BX with the right edge [0xf4104] is the original's, not a typo of ours) [static]
// In the VGA mode [0xf4318] is FUN_0007fb23 (planar, the right and bottom edges excluded: src/game/subsys/vgadraw.js vgaBoxFill) [oracle: tests/unit/displaygates.test.js building_damage_vga]
function boxFill(g, d, x1, y1, x2, y2, col) {
  const s16 = (v) => (v << 16) >> 16;
  let ax = s16(x1 + g.w(0xf3d41)), bx = s16(y1), cx = s16(x2), dx = s16(y2);
  const L = s16(g.w(0xf40fc)), T = s16(g.w(0xf4100)), R = s16(g.w(0xf4104)), B = s16(g.w(0xf4108));
  if (cx <= L || ax >= R || dx <= T || bx >= R) return;
  if (!(ax > L)) ax = L;
  if (!(cx < R)) cx = R;
  if (!(bx > T)) bx = T;
  if (!(dx < B)) dx = B;
  if (ax >= cx || bx >= dx) return;
  if (g.b(0xff352) === 0) { g.vgaBoxFill(ax, bx, cx, dx, col); return; }
  for (let y = bx; y <= dx; y++) d.hline(ax, y, cx - ax + 1, col);
}

// FUN_00026bae: the building's state: undamaged = the label 0x11ed78; damaged: a bar and the percentage
function damage(g, ebp, eax, ebx) {
  const m = g.m;
  const hp = m.u16(ebp + 0x1c), max = m.u16(ebp + 0x1a);
  if (hp !== max) {
    if (max === 0) return g.divideError(0x26bca, 'damaged building bar: maximum hit points 0 (DIV EBX)');
    cover(g.b(0xff352) === 0 ? 'building:damageBarVga' : 'building:damageBar');
    const pct = Math.floor((hp * 100) / max); // 0x26bbc
    g.setd(0xf4138, pct);
    const dl = (10 - Math.floor(pct / 10)) & 0xf;
    const d = new Draw(g, { screen: true });
    boxFill(g, d, eax + 0x58, ebx + 5, eax + 0x58 + 0x13, ebx + 5 + dl, 0x79);
    d.done();
    digits69cfe(g, pct, 2);
    g.setb(0xff399, 0x25);
    g.setb(0xff39a, 0);
    text(g, eax + 0x5b, ebx + 6, S(0xff397));
    return;
  }
  text(g, eax + 0x59, ebx + 6, S(0x11ed78));
}

// FUN_0002644b: the item: its portrait (or the vehicle / gun preview 0x270e6) and the number
// of units it makes
function portrait(g, ebp, eax, ebx) {
  const m = g.m;
  let al = m.u8(ebp + 0x4b);
  if (al === 0xff) al = m.u8(ebp + 7);
  if (al === 0xff) {
    al = g.b(0x11ed7f);
    if (al === 0xff) {
      const t = m.u8(ebp + 4);
      al = (t === 4 || t === 2) ? g.b(0xf3d79) : g.b(0xf3d7b);
      g.setb(0x11ed7f, al);
      g.setb(0x11ed9a, al);
    }
  }
  const base = g.d(0xf3f94);
  let rec = (((al * 0x52) >>> 0) + base + 0x4650) >>> 0;
  g.setd(0xf413c, rec);
  const kind = m.u8(rec + 0x1c);
  g.setb(0x11ed80, kind);
  const ekind = (((0x2c * kind) & 0xffff) + base) >>> 0;
  const wpn = (((0x2a * m.u8(ekind + 0x22)) & 0xffff) + base + 0x55f0) >>> 0;
  const cls = m.u8(wpn + 1);
  g.setb(0x11ed99, cls);
  if (g.d(0x11ead8 + cls * 4) !== 0) {
    preview(g, ebp, eax, ebx, g.b(0x11ed9b + cls)); // 0x270e6
    return;
  }
  face(g, ebp, eax, ebx, g.b(0x11ed80)); // 0x26569
  let n = 0;
  for (let i = 0, p = (g.d(0xf413c) + 0x1c) >>> 0; i < 0x15; i++, p += 2) if (m.u16(p) !== 0xffff) n = (n + 1) & 0xff;
  digits69cfe(g, n, 2);
  if (g.b(0xff397) === 0x30) {
    g.setb(0xff397, g.b(0xff398));
    g.setb(0xff398, 0);
  }
  text(g, eax + 8, ebx + 0x18, S(0xff397));
}

// FUN_00026569: the portrait of unit kind DL: the face image [0x11f8b0] converted into the
// sprite at 0x1ee5ac (FUN_0005f7bb) and drawn as sprite slot 0x2a; grey (remap 0x50..) unless
// the building produces (team colours)
function face(g, ebp, eax, ebx, dl) {
  const m = g.m;
  speechBlock0(g);
  const edx = (((dl & 0xff) * 0x2c) + g.d(0xf3f94)) >>> 0;
  g.setd(0x129dc5, m.u8(edx + 0x23));
  g.setd(0x129dc9, g.b(0x107dc7));
  for (let i = 0; i < 0x10; i++) m.w8(S(0xd0018) + i, 0x50 + i); // FUN_0005f3b7
  if (m.u8(ebp + 7) !== 0xff) setTeamColours(g);
  faceSprite(g);
  const slot = S(0x19cd68) + 0x2a * 4;
  const saved = m.u32(slot);
  m.w32(slot, S(0x1ee5ac));
  sprite(g, eax + 5, ebx + 0x15, 0x2a);
  m.w32(slot, saved);
  sprite(g, eax + 0x32, ebx + 0x14, 0x126d);
  speechBlock1(g);
}

// FUN_0005f7bb: sprite 0x1ee5ac (0x26 rows of 48 pixels, row type 4 = remapped) from the face
// image [0x11f8b0] + 0x30 (rows of 0x30 bytes, from column 1), written plane by plane and
// made linear by [0xf4370] (FUN_0003c5e1 through the scratch 0x1e6898)
function faceSprite(g) {
  const m = g.m;
  let esi = (g.d(0x11f8b0) + 0x30) >>> 0;
  const p = S(0x1ee5ac);
  m.w8(p, 0x26);
  m.w8(p + 1, 6);
  for (let i = 2; i < 0x28; i++) m.w8(p + i, 4);
  let edi = (p + 0x2b) & ~3;
  for (let pl = 0; pl < 4; pl++, esi++) {
    let s = esi;
    for (let r = 0; r < 0x26; r++, s += 0x30, edi += 0xc) {
      for (let j = 0; j < 0xc; j++) m.w8(edi + j, m.u8(s + 1 + 4 * j));
    }
  }
  const saved = g.d(0x1dccf0);
  g.setb(0x1dccf0, 0);
  g.setw(0xf3e53, 0);
  deplanar(g, p);
  g.setd(0x1dccf0, saved);
}

// [0xf4370] = FUN_0003c5e1: sprite ESI from four planes to linear (once per [0xf3e53] flag)
function deplanar(g, esi) {
  const m = g.m;
  const t = (g.d(0xf4370) - S(0x10000) + 0x10000) >>> 0;
  if (t === 0x69ae2) return; // VGA ([0xff352] = 0): the entry is a RET, the sprite stays in planes (the VGA sprite cores draw planar data)
  if (t !== 0x3c5e1) { g.unsupported(0xf4370, `sprite conversion entry 0x${t.toString(16)}`); return; }
  const f = S(0x1dccf0) + g.w(0xf3e53);
  if (m.u8(f) !== 0) return;
  m.w8(f, 1);
  const h = m.u8(esi), w = m.u8(esi + 1) * 8;
  const pix = (esi + 2 + h + 3) & ~3;
  const q = (h * w) >>> 2;
  const scr = S(0x1e6898);
  let s = pix;
  for (let pl = 0; pl < 4; pl++) for (let i = 0; i < q; i++) m.w8(scr + pl + 4 * i, m.u8(s++));
  for (let i = 0; i < q * 4; i++) m.w8(pix + i, m.u8(scr + i));
}

// FUN_000270e6: preview of a vehicle or gun item: a unit record at 0x1e5798 (sprite chain
// 0x1e5850) put into a fresh sprite list and drawn with do_sprite_list. The list of the pass
// (drawn by do_sprite_list before) is kept for the host's renderer first (g.drawn).
function preview(g, ebp, eax, ebx, dl) {
  const m = g.m;
  keepSpriteList(g);
  g.setb(0x10cc16, m.u8(ebp + 7) === 0xff ? 1 : 0);
  eax = (eax + g.d(0x11eb38 + dl * 8)) >>> 0;
  ebx = (ebx + g.d(0x11eb3c + dl * 8)) >>> 0;
  g.setd(0xf4010, S(0xf4978));
  g.setd(0xf401c, S(0xf55fa));
  const esi = S(0x1e5798), edi = S(0x1e5850);
  m.w32(esi + 8, edi);
  m.w8(esi + 0x30, dl);
  m.w8(esi + 0x62, g.b(0xfe91d) & 3);
  m.w8(esi + 0x94, 7);
  eax = (eax + 0x13) >>> 0;
  ebx = (ebx + 0x1d) >>> 0;
  const edx = g.d(0xf4010);
  m.w16(edx, eax);
  m.w16(edx + 2, ebx);
  const k = m.u8(esi + 0x30);
  if (k === 5 || k === 0x15 || k === 0x16 || k === 0x17) {
    // 0x27263: a robot-carried gun drawn as a unit
    m.w16(esi + 0x2c, (eax + g.w(0xf3f60)) & 0xffff);
    m.w16(esi + 0x2e, (ebx + g.w(0xf3f64)) & 0xffff);
    if (g.b(0xf3d07) === 0 && g.b(0xfe91b) === 0) m.w8(esi + 0x39, (m.u8(esi + 0x39) - 1) & 7);
    m.w8(esi + 0x79, 2);
    g.setw(0xf3e97, 0);
    g.setw(0xf3e95, 0);
    m.w8(esi + 0x67, m.u8(esi + 0x67) | 4);
    m.w32(esi + 0x10, S(0x11ed84));
    m.w8(esi + 0x73, 0);
    m.w16(esi + 0x32, 0);
    m.w8(esi + 0x35, 4);
    m.w16(esi + 0x81, 0xffff);
    if (k !== 5) {
      m.w8(esi + 0x35, 0x32);
      m.w16(esi + 0x81, 0xffff);
      if (k !== 0x15) {
        m.w8(esi + 0x35, 0x33);
        if (k !== 0x16) m.w8(esi + 0x35, 0x34);
      }
    }
    g.setb(0x11ed8a, 1);
    appendUnitSprites(g, esi); // CALL 0x7b8cb (PUSH ECX; the producer 0x7b8cc)
    g.setb(0x11ed8a, 0);
  } else {
    m.w8(esi + 0x39, 6);
    m.w8(esi + 0x32, m.u8(esi + 0x32) + 1);
    if (m.u8(esi + 0x32) >= 3) m.w8(esi + 0x32, 0);
    m.w16(edi + 8, 0x64);
    m.w16(edi + 0xa, 0x64);
    if (m.u8(esi + 0x30) === 0x24) {
      g.unsupported(0x271c5, 'building panel preview of unit type 0x24');
      return;
    }
    if (g.b(0xf3d07) === 0 && g.b(0xfe91b) !== 0) m.w8(edi + 0x15, (m.u8(edi + 0x15) - 1) & 7);
    m.w8(edi + 4, 0);
    m.w8(edi + 0x19, 0xff);
    g.setw(0xf3e97, 0);
    g.setw(0xf3e95, 0);
    compositeSprites(g, esi, (edx + 4) >>> 0); // CALL 0x7c8df
  }
  doSpriteList(g, screenTarget(g));
  g.setb(0x10cc16, 0);
  g.setd(0xf4010, S(0xf4978));
  g.setd(0xf401c, S(0xf55fa));
}

// the sprite list do_sprite_list drew this pass, before the building panel's preview
// resets it (for the host's loop-head renderer: src/render/loophead.js opts.drawn)
function keepSpriteList(g) {
  if (!g.drawn || g.drawn.spriteList) return;
  const m = g.m;
  const list = [S(0xf4978), g.d(0xf4010)];
  const chain = [S(0xf55fa), g.d(0xf401c)];
  g.drawn.spriteList = {
    f4010: g.d(0xf4010), f401c: g.d(0xf401c), b10cc16: g.b(0x10cc16),
    list: m.get(list[0], Math.max(0, list[1] - list[0])).slice(),
    chain: m.get(chain[0], Math.max(0, chain[1] - chain[0])).slice(),
  };
}

// FUN_00026ad0: the Cancel and Ok buttons (pressed while their counters run), and the item
// arrows while nothing is produced
function buttons(g, ebp, eax, ebx) {
  const m = g.m;
  sprite(g, eax + 0x43, ebx + 0x2f, 0x125e + (g.b(0x11ed82) !== 0 ? 1 : 0));
  let ecx = m.u8(ebp + 0x4b) !== 0xff ? 0x126e : 0x1260;
  if (g.b(0x11ed83) !== 0) ecx++;
  sprite(g, eax + 0x43, ebx + 0x3e, ecx);
  if (m.u8(ebp + 7) !== 0xff) return;
  sprite(g, eax + 0x32, ebx + 0x15, 0x1262 + (g.b(0x11ed7d) !== 0 ? 1 : 0));
  sprite(g, eax + 0x32, ebx + 0x40, 0x1264 + (g.b(0x11ed7e) !== 0 ? 1 : 0));
}

// FUN_00026a1d: the progress bar of the running item: sprite 0x1267 clipped at the bottom
// (word [0xf4108] lowered to the bar's end)
function progressBar(g, ebp, eax, ebx) {
  const m = g.m;
  if (m.u8(ebp + 7) === 0xff) return;
  sprite(g, eax + 0x35, ebx + 0x15, 0x1266);
  if (m.u8(ebp + 0x4b) !== 0xff) return;
  const num = Math.imul(m.u32(ebp + 0x22), 0x25) >>> 0;
  if (num & 0x80000000) return g.divideError(0x26a8d, 'progress counter negative: CDQ makes the DIV overflow');
  const v = Math.imul(itemValue(g, itemRecord(g, m.u8(ebp + 7))), 0xdd) >>> 0;
  const div = g.d(0xf3d81);
  if (div === 0) return g.divideError(0x26a83, 'DIV by zero ([0xf3d81])');
  const d = Math.floor(v / div);
  if (d === 0) return g.divideError(0x26a8d, 'DIV by zero (item time 0)');
  const q = Math.floor(num / d);
  if (q > 0xffffffff) return g.divideError(0x26a8d, 'progress quotient above 32 bits');
  const ecx = (q + ebx + 0x15) | 0;
  if (ecx >= (g.d(0xf4108) | 0) || ecx <= 0) return;
  const saved = g.d(0xf4108);
  g.setd(0xf4108, ecx >>> 0);
  sprite(g, eax + 0x35, ebx + 0x15, 0x1267);
  g.setd(0xf4108, saved);
}

// FUN_00025e8e: the item's name sprite (table 0x11edd9 by the item's place in the list
// 0x11edc5; an item not in the list, or the last one, gives entry -1)
function nameSprite(g, al) {
  if (al === 0xff) al = 0;
  let i = 0;
  let ecx = 0x15;
  for (; i < 0x15; i++) { ecx--; if (g.b(0x11edc5 + i) === al) break; }
  if (ecx === 0) ecx = 0x15;
  const eax = 0x14 - ecx;
  g.setw(0x11566e, g.w(0x11edd9 + eax * 2));
}

// FUN_000263bf: the item's name ("Flamer" renamed "Pyros" in the item record)
function itemName(g, ebp, eax, ebx) {
  const m = g.m;
  let dl = m.u8(ebp + 0x4b);
  if (dl === 0xff) dl = m.u8(ebp + 7);
  if (dl === 0xff) dl = g.b(0x11ed7f);
  const edx = itemRecord(g, dl);
  g.setd(0x11d6dc, 0x14);
  const esi = edx + 2;
  if (m.u32(esi) === 0x6d616c46 && m.u16(esi + 4) === 0x7265) {
    m.w32(esi, 0x6f727950);
    m.w8(esi + 4, 0x73);
    m.w8(esi + 5, 0);
  }
  let al = g.b(0x11ed7f);
  if (g.b(0x11edc0) !== 0) al = m.u8(ebp + 0x4b);
  nameSprite(g, al);
  sprite(g, eax + 3, ebx + 0x3e, g.w(0x11566e));
}

// FUN_00025b88: rank stars of the building's level +0xc
function stars(g, ebp, eax, ebx) {
  const v = g.m.u32(ebp + 0xc) | 0;
  if (v >= 0xfa0) sprite(g, eax + 0x4f, ebx + 0xa, 0x1271);
  if (v >= 0xbb8) sprite(g, eax + 0x47, ebx + 0xa, 0x1271);
  if (v >= 0x7d0) sprite(g, eax + 0x4f, ebx + 5, 0x1271);
  if (v >= 0x3e8) sprite(g, eax + 0x47, ebx + 5, 0x1271);
  if (v >= 0x1388) sprite(g, eax + 0x4b, ebx + 7, 0x1271);
}

// FUN_00025ade: the limit icon over the portrait
function limitIcon(g) {
  if (g.b(0x11edc0) !== 0) return;
  sprite(g, g.d(0x1e50dc) + 0x14, g.d(0x1e50e0) + 0x22, 8);
}

// FUN_00026d64: the limit label over the status (blinking)
function limitSign(g) {
  if (g.b(0x11edc0) !== 0) return;
  const eax = g.d(0x1e50dc), ebx = g.d(0x1e50e0);
  sprite(g, eax + 0x40, ebx + 0x13, 0x126c);
  if (g.b(0xf3d07) & 2) sprite(g, eax + 0x40, ebx + 0x13, 0x126b);
}

// ---- clicks ------------------------------------------------------------------------------

const inRect = (si, di, x0, y0, x1, y1) => si >= x0 && si <= x1 && di >= y0 && di <= y1; // FUN_00028ffd

function cursorWords(g) {
  if (g.b(0xfe97b) !== 0) return [g.w(0xf3d51), g.w(0xf3d53)];
  return [g.w(0xf3cdb), g.w(0xf3cdd)];
}

// FUN_00068831: a left click while the panel is open: inside the box FUN_0002660b, outside
// it closes the panel (JMP 0x26950); the click is taken either way (STC)
export function panelClick(g) {
  const [si, di] = cursorWords(g);
  const x = g.d(0x1e50dc) | 0, y = g.d(0x1e50e0) | 0;
  if (inRect(si, di, x, y, x + 0x70, y + 0x4e)) boxClick(g);
  else closePanel(g);
  return true;
}

// FUN_0002660b
function boxClick(g) {
  const [ax, bx] = cursorWords(g);
  const esi = (ax - (g.d(0x1e50dc) | 0)) | 0;
  const edi = (bx - (g.d(0x1e50e0) | 0)) | 0;
  if (inRect(esi, edi, 0x43, 0x3e, 0x69, 0x4c)) return okClick(g);
  if (inRect(esi, edi, 0x43, 0x2f, 0x69, 0x3d)) return cancelClick(g);
  if (inRect(esi, edi, 0x35, 0x15, 0x3d, 0x1c)) return arrowClick(g, 0x11ed7d, { 1: 0x25ec5, 2: 0x262b6, other: 0x26043 });
  if (inRect(esi, edi, 0x35, 0x41, 0x3d, 0x48)) return arrowClick(g, 0x11ed7e, { 1: 0x25f82, 2: 0x261ad, other: 0x260f8 });
  if (inRect(esi, edi, 6, 0x16, 0x31, 0x3b)) return okClick(g);
  return dragBox(g);
}

// FUN_00026708: drag the box (offset from the click point, 0x1e50e8.. / 0x1e50f0..)
function dragBox(g) {
  g.setb(0xfe97d, 0);
  const [ax, bx] = cursorWords(g);
  const mx = (ax + g.d(0xf3f60)) >>> 0, my = (bx + g.d(0xf3f64)) >>> 0;
  if (g.b(0x11ed81) !== 0) {
    g.setd(0x1e50e8, mx);
    g.setd(0x1e50ec, my);
    return;
  }
  if ((g.d(0x1e50f0) | g.d(0x1e50f4)) !== 0) {
    const [eax, ebx] = boxPosition(g);
    g.setd(0x1e50f8, (eax + g.d(0xf3f60)) >>> 0);
    g.setd(0x1e50fc, (ebx + g.d(0xf3f64)) >>> 0);
  }
  g.setd(0x1e50f0, mx);
  g.setd(0x1e50f4, my);
  g.setd(0x1e50e8, mx);
  g.setd(0x1e50ec, my);
  g.setb(0x11ed81, 1);
}
export { dragBox as panelDrag };

// FUN_000267d1: Ok (or the portrait): the button shows, then 0x267ec
function okClick(g) {
  if (g.d(0x1e50e4) !== 0) return;
  if (g.b(0x11ed82) !== 0) return;
  g.setb(0x11ed83, 3);
  startItem(g);
}

// 0x267ec: start producing the chosen item [0x11ed7f] (command 0xff), or close the panel
// after a moment when something is produced already
function startItem(g) {
  const m = g.m;
  const ebp = g.d(0x11eab4);
  if (m.u8(ebp + 0x4b) !== 0xff) { // 0x26888: take the queued gun (command 0xf7), the panel closes
    g.setb(0xff210, 0xf7); // FUN_000268a4
    g.setd(0xf4048, (ebp - S(0x17c0d8)) >>> 0);
    g.setb(0xf3e0f, g.b(0xfe91d));
    issueCommand(g); // FUN_00046a75
    g.setb(0x11ed93, 2);
    g.setd(0x11eab4, 0);
    record(g, 0x96408); // FUN_000963ff
    return;
  }
  if (m.u8(ebp + 7) !== 0xff) {
    if (g.d(0x1e50e4) === 0) g.setd(0x1e50e4, 4);
    return;
  }
  if (gunCheck(g, ebp, g.b(0x11ed7f))) return;
  g.setd(0x1e50e4, 0x16);
  if (g.b(0xfe91e) !== 0) g.setd(0x1e50e4, g.d(0x1e50e4) + 0xa);
  productionCommand(g, ebp, g.b(0x11ed7f));
  compMessage(g, 4);
  if (m.u8(ebp + 4) === 1) {
    g.setd(0x1e50e4, g.d(0x1e50e4) - 0x12);
    return;
  }
  speechBlock0(g);
  const ebx = g.d(0x11eb28 + (randAltEax(g) & 3) * 4);
  speechStart(g, 4, ebx);
  speechBlock1(g);
}

// FUN_000268f3: Cancel: stop the running item (message 5, command 0xff with item 0xff), or
// close the panel after a moment
function cancelClick(g) {
  const m = g.m;
  if (g.d(0x1e50e4) !== 0) return;
  if (g.b(0x11ed83) !== 0) return;
  g.setb(0x11ed82, 3);
  const ebp = g.d(0x11eab4);
  if (m.u8(ebp + 0x4b) === 0xff && m.u8(ebp + 7) !== 0xff) {
    compMessage(g, 5);
    productionCommand(g, ebp, 0xff);
    return;
  }
  g.setd(0x1e50e4, 4);
  closePanel(g);
}

// FUN_000268c9: command 0xff for building EBP: item AL (0xff stops) for the local team
function productionCommand(g, ebp, al) {
  g.setb(0xff210, 0xff);
  g.setd(0xf4048, (ebp - S(B0)) >>> 0);
  g.setb(0xf3e0f, al);
  g.setb(0xf3e11, g.b(0xfe91d));
  issueCommand(g);
}

// FUN_0002697f / FUN_000269ce: the item arrows (only while nothing is produced): the next
// valid item of the building kind's list
function arrowClick(g, flag, fns) {
  const m = g.m;
  if (g.d(0x1e50e4) !== 0) return;
  if (g.b(0x11ed82) !== 0) return;
  if (g.b(0x11ed83) !== 0) return;
  const ebp = g.d(0x11eab4);
  if (m.u8(ebp + 7) !== 0xff) return;
  g.setb(flag, 3);
  const t = m.u8(ebp + 4);
  const f = t === 1 ? fns[1] : t === 2 ? fns[2] : fns.other;
  ITEM_SCAN[f](g, ebp);
}

// FUN_00025dc0 / FUN_00025e28: the previous / next item of the list 0x11edc5 (and its name
// sprite); before the list's start the next step wraps to the end (0x10, multiplayer 0xf)
function stepItem(g, dir) {
  record(g, dir > 0 ? 0x96446 : 0x9647d);
  let al = g.b(0x11ed7f);
  if (al === 0xff) al = 0;
  let ecx = 0x15;
  for (let i = 0; i < 0x15; i++) { ecx--; if (g.b(0x11edc5 + i) === al) break; }
  if (ecx === 0) ecx = 0x15;
  let eax = 0x14 - ecx;
  if (dir > 0) {
    eax++;
    if (g.b(0xfe91e) !== 0 ? !(eax < 0x10) : !(eax < 0x11)) eax = 0;
  } else {
    eax--;
    if (eax < 0) eax = g.b(0xfe91e) !== 0 ? 0xf : 0x10;
  }
  g.setw(0x11566e, g.w(0x11edd9 + eax * 2));
  g.setb(0x11ed7f, g.b(0x11edc5 + eax));
}

// the item scans: up to 0x20 steps until an item that is available (tier byte `tier` of the
// item record, x 1000 <= the building's level +0xc), used, with a first unit kind whose weapon
// class is in `classes`
function itemScan(dir, tier, classes) {
  const ok = new Set(classes);
  return (g, ebp) => {
    const m = g.m;
    for (let n = 0x20; n > 0; n--) {
      stepItem(g, dir);
      const ebx = itemRecord(g, g.b(0x11ed7f));
      const t = m.u8(ebx + tier);
      if (t === 0) continue;
      if ((t * 0x3e8) > (m.u32(ebp + 0xc) | 0)) continue;
      if (m.u8(ebx) === 0) continue;
      if (m.u16(ebx + 0x1c) === 0xffff) continue;
      const base = g.d(0xf3f94);
      const ek = (((0x2c * m.u8(ebx + 0x1c)) & 0xffff) + base) >>> 0;
      const w = (((0x2a * m.u8(ek + 0x22)) & 0xffff) + base + 0x55f0) >>> 0;
      if (ok.has(m.u8(w + 1))) return;
    }
  };
}
const ROBOTS = [2, 1, 8, 7, 4, 9, 5, 6, 0xb, 0xa, 0xc, 0xd];
const VEHICLES = [0, 0x11, 0x12, 3, 0xf, 0x10, 2, 4, 5, 6];
const ITEM_SCAN = {
  0x25ec5: itemScan(1, 0x49, ROBOTS), // type 1, up
  0x25f82: itemScan(-1, 0x49, ROBOTS), // type 1, down (same classes, other order)
  0x26043: itemScan(1, 0x4a, VEHICLES), // factory, up
  0x260f8: itemScan(-1, 0x4a, VEHICLES), // factory, down
  0x261ad: itemScan(-1, 0x4b, [...VEHICLES, ...ROBOTS]), // fort factory, down
  0x262b6: itemScan(1, 0x4b, [...ROBOTS, ...VEHICLES]), // fort factory, up
};

// 0x470a1 command 0xff: building [0xf4048] (offset) of team [0xf3e11] produces item [0xf3e0f]
// (0xff: stop, keeping the item in +0x40 and the time left in +0x2a)
export function productionCommandExec(g) {
  const m = g.m;
  const ebp = (S(B0) + g.w(0xf4048)) >>> 0;
  const ebx = m.u32(ebp + 0x1e);
  if (g.b(0xf3e11) !== m.u8(ebx + 8)) return;
  const al = g.b(0xf3e0f);
  if (al === 0xff) {
    m.w8(ebp + 0x40, m.u8(ebp + 7));
    m.w8(ebp + 7, 0xff);
    m.w32(ebp + 0x2a, (m.u32(ebp + 0x26) - m.u32(ebp + 0x22)) >>> 0);
    m.w32(ebp + 0x22, 0);
    m.w8(ebp + 0xa, 0);
    return;
  }
  // FUN_00026ace: CLC
  m.w8(ebp + 7, al);
  if (al !== m.u8(ebp + 0x40)) {
    if (!(g.b(0xfe91e) === 0 && m.u8(ebx + 8) === 1)) m.w32(ebp + 0x2a, 0);
  }
  productionTime(g, ebp); // type 1: FUN_000416a1, the others FUN_00041710: the same instructions
  m.w32(ebp + 0x2a, 0);
}

register(0x25974, drawBuildingBox);
