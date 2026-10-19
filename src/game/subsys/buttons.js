// The in-game hot spots of the control panel and the bottom bar (SVGA table 0xd07cc, VGA
// 0xd05fc): the radar click (view target), the radar mode buttons, the unit-kind buttons (as
// F1, F2, F4, F3 and F5), the menu button, the portrait (its group's leader), the screen-edge
// scrolling. Static addresses; the handlers are called by check_hotspots (src/game/subsys/
// control.js) with the button state of the pass.
import { S } from '../memory.js';
import { registerHotspot } from './control.js';
import { fKey } from './fkeys.js';
import { closePanel } from './building.js';
import { selectUnit } from './orders.js';

const busy = (g) => g.b(0xff37c) !== 0 || g.b(0x11ed81) !== 0; // a drag box or a building being placed
const shiftDown = (g) => {
  const edi = g.d(0xf4158);
  return (g.m.u8(edi + S(0xc00ec)) | g.m.u8(edi + S(0xc00ed))) !== 0;
};
// FUN_00067a4c: the pointed unit dropped
function dropPointed(g) {
  if (g.w(0xf3de9) !== 0) g.setw(0xf3de9, 0); // FUN_00067a1d with [0xf3de9] set
}

// FUN_0006735b: a click in the radar sets the view's target ([0xf3ce3] / [0xf3ce5]) to the map
// point under the pointer (minus half a screen; multiples of 4 unless [0xf3d3f])
function radarClick(g) {
  if (g.d(0xf3f68) !== 0) { g.setb(0xfe97d, 0); return; }
  if (shiftDown(g)) return;
  for (const a of [0x11d5cf, 0x11d5d1, 0x11d5d2, 0x11d5d0, 0x11d5d3]) g.setb(a, 1);
  if (g.b(0xfe91c) === 0 || busy(g)) { g.setb(0xfe97d, 0); return; }
  if (g.w(0xf3ce3) === 0xffff) {
    g.setw(0xf3ce7, g.w(0xf3f60));
    g.setw(0xf3ce9, g.w(0xf3f64));
  }
  const axis = (pos, origin, size, extent, inner) => {
    const half = ((g.d(size) - g.d(extent)) >>> 0) >>> 1; // SUB, SHR
    const v = (g.w(pos) - g.d(origin)) | 0;
    if (v < (half | 0)) return null;
    if (v > ((half + g.d(extent)) | 0)) return null;
    const ax = ((v - half) >>> 0) & 0xffff; // MUL word: AX of EAX
    const prod = ax * g.w(inner);
    const div = g.w(extent);
    if (div === 0) { g.unsupported(0x6742a, 'radar click: DIV by zero'); return null; }
    const q = Math.floor(prod / div);
    if (q > 0xffff) { g.unsupported(0x6742a, 'radar click: DIV overflow (#DE)'); return null; }
    return ((((v - half) >>> 0) & 0xffff0000) | q) >>> 0;
  };
  const esi = axis(0xf3cdd, 0x1396d0, 0x1396cc, 0x12a974, 0xf3d19);
  if (esi === null) { g.setb(0xfe97d, 0); return; }
  let eax = axis(0xf3cdb, 0x1396d8, 0x1396d4, 0x12a970, 0xf3d17);
  if (eax === null) { g.setb(0xfe97d, 0); return; }
  let ebx = esi;
  eax = (eax - 0x70) >>> 0;
  ebx = (ebx + 0x20) >>> 0;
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
  dropPointed(g);
  // FUN_0004d12a: RET
  g.setb(0xff331, 0);
  g.setb(0xfe97d, 0);
}
registerHotspot(0x6735b, radarClick);

// FUN_0004ce9f / 4cec0 / 4cee1: the radar's three mode buttons (toggles; flash flags)
for (const [h, flag, flash] of [[0x4ce9f, 0x12e9f4, 0x12e9f0], [0x4cec0, 0x12e9f5, 0x12e9f1], [0x4cee1, 0x12e9f6, 0x12e9f2]]) {
  registerHotspot(h, (g) => {
    if (busy(g)) return;
    g.setb(flag, g.b(flag) ^ 1);
    g.setb(flash, 1);
  });
}

// FUN_0004ce77: the panel's top button: as F5 ([0x10cbf5] set), FUN_00018808
registerHotspot(0x4ce77, (g) => {
  if (g.b(0x10cbf5) === 0 || busy(g)) return;
  fKey(g, 5, closePanel, true);
  g.setb(0x12e9f3, 1);
});

// the bottom bar's kind buttons: [0xfe940 / fe944 / fe93c / fe938 + team] enables each
function kindButton(g, enable, flash, act) {
  if (g.b(0x11587b) !== 0) { g.unsupported(0x4cd87, 'kind button while the message line is edited'); return; }
  if (g.b(enable + (g.b(0xfe91d) & 3)) === 0 || busy(g)) return;
  act();
  g.setb(flash, 1);
}
registerHotspot(0x4ccce, (g) => kindButton(g, 0xfe940, 0x12e9fa, () => fKey(g, 1, closePanel))); // FUN_0001881d
registerHotspot(0x4cd49, (g) => kindButton(g, 0xfe938, 0x12e9fc, () => fKey(g, 2, closePanel))); // FUN_00018832
registerHotspot(0x4cd10, (g) => { // FUN_00018847 (no message-line branch)
  if (g.b(0x11587b) !== 0) return;
  if (g.b(0xfe93c + (g.b(0xfe91d) & 3)) === 0 || busy(g)) return;
  fKey(g, 4, closePanel);
  g.setb(0x12e9fb, 1);
});
registerHotspot(0x4cc8a, (g) => { // the next building (in the tail: 0x187de)
  if (g.b(0x11587b) !== 0) { g.unsupported(0x4cd87, 'kind button while the message line is edited'); return; }
  if (g.b(0xfe944 + (g.b(0xfe91d) & 3)) === 0 || busy(g)) return;
  g.setb(0x12e9f9, 1);
  g.setb(0x10cbf8, 1);
});

// FUN_0004cc60: multiplayer messages
registerHotspot(0x4cc60, (g) => {
  if (g.b(0xfe91e) !== 0 && !busy(g)) g.unsupported(0x4cc7b, 'multiplayer message button');
});

// FUN_0004cc00: the menu button: the menu opens in the tail when the countdown [0x1e02b1] (3)
// reaches 1 (0x1796c)
registerHotspot(0x4cc00, (g) => {
  if (g.b(0x11587b) !== 0) {
    if (!busy(g) && g.d(0xf3f68) === 0) g.setb(0x11587c, 1);
    return;
  }
  if (busy(g) || g.b(0xfe91e) !== 0 || g.d(0xf3f68) !== 0) return;
  g.setb(0x12e9f7, 1);
  g.setb(0x1e02b1, 3);
});

// FUN_0004317c: the bottom bar's message lines (multiplayer only)
registerHotspot(0x4317c, (g) => {
  if (g.b(0xfe91e) !== 0 && g.b(0x11587b) === 0) g.unsupported(0x43190, 'multiplayer message line click');
});

// FUN_00018fca: the portrait: the leader of the shown unit's group selected
registerHotspot(0x18fca, (g) => {
  if (g.d(0xf3f68) !== 0 || busy(g)) return;
  const esi = g.d(0xf4174);
  if (esi === 0) return;
  const grp = g.m.u8(esi + 0x5d);
  if (grp === 0xff) return;
  const al = g.b(0x1857b7 + ((0x48 * grp) & 0xffff));
  if (al === 0xff) return;
  selectUnit(g, al + 1);
});

// FUN_0006771b / 677a7 / 67830 / 678bc: the pointer at the top / bottom / left / right edge
// (hover): the view target is dropped and the scroll speed [0xf3db5] (y) / [0xf3db3] (x) moves
// by [0xf3d45] towards that side, at most [0xf3d43], once per pass ([0xfe91a] / [0xfe919])
function edge(g, word, once, dir) {
  if (busy(g) || g.d(0xf3f68) !== 0 || shiftDown(g)) return;
  dropPointed(g);
  // FUN_0004d12a: RET
  g.setb(0xff331, 0);
  g.setw(0xf3ce3, 0xffff);
  if (g.b(once) !== 0) return;
  g.setb(once, 1);
  g.setb(0xfe97d, 0);
  const s16 = (v) => (v << 16) >> 16;
  const step = g.w(0xf3d45), max = g.w(0xf3d43);
  if (dir < 0) {
    g.setw(word, g.w(word) - step);
    const lim = (-max) & 0xffff;
    if (s16(g.w(word)) < s16(lim)) g.setw(word, lim);
  } else {
    g.setw(word, g.w(word) + step);
    if (s16(g.w(word)) > s16(max)) g.setw(word, max);
  }
}
registerHotspot(0x6771b, (g) => edge(g, 0xf3db5, 0xfe91a, -1));
registerHotspot(0x677a7, (g) => edge(g, 0xf3db5, 0xfe91a, 1));
registerHotspot(0x67830, (g) => edge(g, 0xf3db3, 0xfe919, -1));
registerHotspot(0x678bc, (g) => edge(g, 0xf3db3, 0xfe919, 1));
