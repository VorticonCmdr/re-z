// Scenarios for the player-input gates closed by the input / order / pointer work (docs/STATUS.md "Level 1 playability"):
// each reaches an original path that no earlier scenario ran, from level 1 with a start-state patch, and is compared with
// the Unicorn oracle (tests/unit/inputscen.test.js, tools/dev/input_fixture.mjs). A patch is a statement about the start
// state only; the oracle starts from the same patched memory.
import { Scenario } from '../../../tests/unit/scen.js';

// 0x68113: a click on the "manufactured" banner while the banner points at the fort camera ([0x11eac0] = 0x4d2)
export const banner = new Scenario()
  .withPatch((g) => { g.setd(0x11eab8, 0xdd); g.setd(0x11eac0, 0x4d2); })
  .click(30, 300, 12);

// 0x19cdb / 0x67f3a / 0x683d9: the unit under the cursor is the selected gun (cursor type 5), then a click on it: the order 0xd
export const gunself = new Scenario().clickUnit(60, 9, { dx: 4, dy: 4 }).move(70, 300, 120).move(80, 0, 0).clickUnit(90, 9, { dx: 4, dy: 4 }).move(120, 300, 120);

// ground attacks of a selection list (FUN_0006d5fc, command 5 with the point word 0xd80): grenades for every squad, the three squads
// selected by a drag box, an attack click on blocked terrain; the variants make a squad's class 0xf (flamer, +0x79) or 0xd
const grenades = (cls, gr = [0, 1, 2, 3, 4, 5, 6, 7, 8]) => (g) => {
  gr.forEach((u) => g.m.w8(0x162e54 + 0x1fe000 + u * 0xb8 + 0x95, 3));
  for (const [u, c] of Object.entries(cls)) g.m.w8(0x162e54 + 0x1fe000 + Number(u) * 0xb8 + 0x79, c);
};
const boxAll = (sc) => sc.move(60, 150, 70).down(61).move(63, 250, 150).move(65, 430, 230).up(67);
const all = (c) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7, 8].map((u) => [u, c]));
const only = (us, c) => Object.fromEntries(us.map((u) => [u, c]));
const gclick = (cls, gr) => boxAll(new Scenario().withPatch(grenades(cls, gr))).click(100, 420, 190);
export const gatk = gclick({});
export const gatkf = gclick(all(0xf));       // every squad class 0xf: the selected unit's class decides at 0x6d681
export const gatkg = gclick(only([0, 1, 2], 0xf));
export const gatkh = gclick(only([3, 4, 5], 0xf));
export const gatki = gclick(only([6, 7, 8], 0xf));
export const gatkd = gclick(all(0xd));
// squads without grenades (DH = 0) of class 0xf next to squads with grenades: 0x6d6c1 (the box / building probe), then 0x6d739
export const gatkj = gclick(only([3, 4, 5, 6, 7, 8], 0xf), [0, 1, 2]);
export const gatkk = gclick(only([0, 1, 2], 0xf), [3, 4, 5, 6, 7, 8]);
export const gatkl = gclick(all(0xf), [0]);

// 0x7306d: a move order where FUN_000291d1 examines no object record (every record lies right of and below the point: patched
// here, the state is synthetic) leaves the caller's EDI in [0xf4134]
const farObjects = (g) => {
  for (let n = 0; n < 0xc8; n++) {
    const e = 0x1b188c + 0x1fe000 + n * 0x28;
    if (g.m.u16(e) === 0xffff) continue;
    g.m.w16(e, 0x7000);
    g.m.w16(e + 2, 0x7000);
  }
};
export const norec = new Scenario().withPatch(farObjects).clickUnit(60, 0).click(90, 260, 200);

// 0x1983d (level 9): the selected gun, the pointer over a box record on class 0x2b cells (the bridge boxes): in range of the gun or not
const lv9view = (x, y) => (g) => { g.setw(0xf3f60, x); g.setw(0xf3f64, y); g.setw(0xf3ce3, 0xffff); }; // and no radar target to glide to
const lv9gunAt = (x, y) => (g) => { // the gun u15 moved next to the box (a synthetic state)
  const e = 0x162e54 + 0x1fe000 + 15 * 0xb8;
  g.m.w16(e + 0x2c, x);
  g.m.w16(e + 0x2e, y);
};
// cursor moves to map points (resolved from the view at their pass; the view has settled on the selected gun by then)
const hoverMap = (sc, p0, pts, step = 2) => {
  pts.forEach(([mx, my], i) => sc.dyn(p0 + i * step, (s) => {
    const sub = new Scenario();
    sub.b = sc.b;
    sub.move(p0 + i * step, mx - s.g.w(0xf3f60), my - s.g.w(0xf3f64));
    return sub.ev;
  }));
  return sc;
};
const BOX4 = [];
for (let y = 1048; y <= 1130; y += 14) for (let x = 756; x <= 812; x += 14) BOX4.push([x, y]);
export const boxptr = hoverMap(new Scenario().withPatch(lv9view(600, 1010)).clickUnit(60, 15, { dx: 12, dy: 6 }), 120, BOX4);
export const boxptr2 = hoverMap(new Scenario().withPatch((g) => { lv9view(600, 1010)(g); lv9gunAt(780, 1140)(g); }).clickUnit(60, 15, { dx: 12, dy: 6 }), 120, BOX4);

// ---- a player's own vehicle on another level (the start units of levels 2..20): select it, sweep the pointer over the view around it
// (the pointer decision of its kind over ground, objects, markers, buildings, enemies), then order a move next to it and a second
// one further away
const near = (sc, p0, u, pts, step = 2) => { // cursor moves to offsets from unit u's position (map pixels), resolved at their pass
  pts.forEach(([dx, dy], i) => sc.dyn(p0 + i * step, (s) => {
    const e = 0x162e54 + 0x1fe000 + u * 0xb8;
    const sub = new Scenario();
    sub.b = sc.b;
    sub.move(p0 + i * step, s.g.m.u16(e + 0x2c) + dx - s.g.w(0xf3f60), s.g.m.u16(e + 0x2e) + dy - s.g.w(0xf3f64));
    return sub.ev;
  }));
  return sc;
};
const AROUND = [];
for (let dy = -120; dy <= 120; dy += 40) for (let dx = -160; dx <= 160; dx += 40) AROUND.push([dx, dy]);
export const vehicleSession = (u, { dx = 8, dy = 8, orders = [[70, 12], [-90, 40]], around = AROUND } = {}) => {
  const sc = new Scenario().clickUnit(60, u, { dx, dy });
  near(sc, 110, u, around, 2);
  const t = 110 + 2 * around.length + 10;
  const mv = (p, ox, oy) => sc.dyn(p, (s) => {
    const e = 0x162e54 + 0x1fe000 + u * 0xb8;
    const sub = new Scenario();
    sub.b = sc.b;
    sub.move(p, s.g.m.u16(e + 0x2c) + ox - s.g.w(0xf3f60), s.g.m.u16(e + 0x2e) + oy - s.g.w(0xf3f64)).down(p + 1).up(p + 2);
    return sub.ev;
  });
  orders.forEach(([ox, oy, abs], i) => (abs ? sc.clickMap(t + 40 * i, ox, oy) : mv(t + 40 * i, ox, oy)));
  return sc;
};
export const jeep9 = vehicleSession(0);     // level 9: kind 6
export const tank3 = vehicleSession(6);     // level 3: kind 0x1e
export const medium14 = vehicleSession(16); // level 14: kind 0x19
export const armour15 = vehicleSession(11); // level 15: kind 0x22

// ---- kinds 0x24 and 0x26 as the player's own (static translations; the units are synthetic: level 9's jeep u0 with its kind byte
// changed, so the pointer decision and the click orders of those kinds run in the port, and in the oracle as well)
const asKind = (u, k) => (g) => { g.m.w8(0x162e54 + 0x1fe000 + u * 0xb8 + 0x30, k); };
export const kind24 = (() => { const sc = vehicleSession(0); sc.withPatch(asKind(0, 0x24)); return sc; })();
export const kind26 = (() => { const sc = vehicleSession(0); sc.withPatch(asKind(0, 0x26)); return sc; })();
export const kind20 = (() => { const sc = vehicleSession(0); sc.withPatch(asKind(0, 0x20)); return sc; })();
// level 15: the jeep u13 as a kind 0x24 repairs: the wrecked own building b0 (hp 0 of 1500, type 8 at (576, 976)), then the bridge boxes
// (bit 1 of +0xf set: (704, 1056) 96x64 and (448, 832) 96x64), the pointer swept over the building and the box first
const wreck0 = (g) => { g.m.w16(0x17c0d8 + 0x1fe000 + 0 * 0x50 + 0x1c, 0); };
const HOV = [];
for (const [bx, by] of [[-320, 8], [-300, 20], [-336, -8], [-160, 96], [-190, 100], [-130, 110], [-100, 40]]) HOV.push([bx, by]);
export const repair24 = (() => {
  const sc = vehicleSession(13, { orders: [[-320, 10], [-160, 96], [-300, -150], [-90, 40]], around: HOV });
  sc.withPatch((g) => { asKind(13, 0x24)(g); wreck0(g); });
  return sc;
})();
// the box orders of the repair vehicle (absolute map points: the bridge box (704, 1056) 96x64, then the box (448, 832), then a plain point)
export const box24 = (() => {
  const sc = vehicleSession(13, { orders: [[752, 1088, true], [496, 864, true], [560, 1000, true]], around: HOV });
  sc.withPatch(asKind(13, 0x24));
  return sc;
})();

// 0x197af / 0x19e0b / 0x19d0c: a vehicle (level 15's jeep u13) over its own team's type 0 building door (b3 at (656, 1360) and b14 at
// (320, 752)): undamaged / damaged (the HP word +8 of its type record below +0xa: a synthetic patch) -> attack / repair pointer
const doorPts = [];
for (const [bx, by] of [[656, 1360], [320, 752]]) for (let dy = -8; dy <= 72; dy += 8) for (let dx = -8; dx <= 88; dx += 16) doorPts.push([bx + dx, by + dy]);
const hurt = (g) => { const rec = g.m.u32(0x162e54 + 0x1fe000 + 13 * 0xb8 + 8); g.m.w16(rec + 8, 5); };
// the repair bays are neutral at the start (owner byte 4): the patch gives b3 and b14 to the player
const ownBays = (g) => { for (const i of [3, 14]) g.m.w8(g.m.u32(0x17c0d8 + 0x1fe000 + i * 0x50 + 0x1e) + 8, 0); };
export const door15 = hoverMap(new Scenario().withPatch(ownBays).clickUnit(60, 13, { dx: 8, dy: 8 }), 120, doorPts, 3);
export const door15h = hoverMap(new Scenario().withPatch((g) => { ownBays(g); hurt(g); }).clickUnit(60, 13, { dx: 8, dy: 8 }), 120, doorPts, 3);
