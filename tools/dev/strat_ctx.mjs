// Context for tools/dev/strat.mjs strategies: reads the simulation's state and delivers input as a
// player would (pointer moves and button events through the INT 33h contract, driver coordinates =
// screen pixels * 4 in the game's SVGA mode).
import fs from 'node:fs';
import zlib from 'node:zlib';
const UNIT = (i) => 0x162e54 + 0xb8 * i; // static addresses
export const MAPW = 0x400, MAPH = 0x560; // [0xf3d17], [0xf3d19]
export const VIEW_W = 544, VIEW_H = 368;

export class Contexts {
  constructor(s) {
    this.s = s;
    this.g = s.g;
    this.p = 0;
    this.events = []; // [k, kind, val]
  }

  // ---- state ----
  unit(i) {
    const g = this.g, u = UNIT(i);
    const f = g.b(u + 0x31);
    return { i, active: !!(f & 4), team: f & 3, type: g.b(u + 0x30), kind: g.b(u + 0x79), state: g.b(u + 0x35), order: g.b(u + 0x5a),
      group: g.b(u + 0x5d), member: g.b(u + 0x5c), w95: g.b(u + 0x95), hp: g.b(u + 0x3a), a5: g.b(u + 0xa5), x: g.w(u + 0x2c), y: g.w(u + 0x2e), flags: f };
  }
  units(team) {
    const out = [];
    for (let i = 0; i < 0xf0; i++) { const u = this.unit(i); if (u.active && (team === undefined || u.team === team)) out.push(u); }
    return out;
  }
  scroll() { return [this.g.w(0xf3f60), this.g.w(0xf3f64)]; }
  selected() { return this.g.w(0xf3ce1); }
  status() {
    const g = this.g;
    const t = [0, 0, 0, 0];
    for (const u of this.units()) t[u.team]++;
    const u0 = this.unit(+(process.env.WATCHU || 0));
    return `u${u0.i}@${u0.x},${u0.y}/st${u0.state.toString(16)} units ${t.join('/')} scroll ${this.scroll().join(',')} sel ${this.selected().toString(16)} fort ${g.b(0xfe933)} clock ${g.d(0xd6a5c)} regions ${this.regionsOwned()}`;
  }
  // owners of the 9 territories (0x17de88, 0x1e bytes each): 0 / 1 teams, 4 neutral
  // hit points of a vehicle / gun: the stat record (+8 pointer) words +8 (current) / +0xa (maximum)
  hp(u) { const r = this.g.m.u32(0x1fe000 + 0x162e54 + 0xb8 * u.i + 8); return r === 0xffffffff ? [-1, -1] : [this.g.m.u16(r + 8), this.g.m.u16(r + 0xa)]; }
  brief() {
    const mine = this.units(0).map((u) => `${u.i}:${u.type.toString(16)}@${u.x},${u.y}${u.kind === 1 || u.kind === 2 ? '/' + this.hp(u).join('of') : ''}`).join(' ');
    const veh = this.units(1).filter((u) => u.kind === 1 || u.kind === 2).map((u) => `${u.i}:${u.type.toString(16)}@${u.x},${u.y}/${this.hp(u).join('of')}`).join(' ');
    return `mine ${mine} | enemy veh/gun ${veh}`;
  }
  regionsOwned() { const o = []; for (let i = 0; i < 9; i++) o.push(this.g.b(0x17de88 + 0x1e * i + 8)); return o.join(''); }
  // territory flag positions in pixels
  flag(i) { return [this.g.b(0x17de88 + 0x1e * i + 0x12) * 16, this.g.b(0x17de88 + 0x1e * i + 0x13) * 16]; }

  // ---- input ----
  push(ax, bx, cx, dx) {
    this.s.mouse.push({ mouse: { ax, bx, cx, dx } });
    this.events.push([this.p + 1, 'mouse', `${ax},${bx},${cx},${dx}`]);
  }
  key(scan) { // press + release at the same loop head (as the oracle script: make then brk)
    this.s.keyEvent(scan);
    this.s.keyEvent(scan | 0x80);
    this.events.push([this.p + 1, 'make', '0x' + scan.toString(16)], [this.p + 1, 'brk', '0x' + (scan | 0x80).toString(16)]);
  }
  keyDown(scan) { this.s.keyEvent(scan); this.events.push([this.p + 1, 'make', '0x' + scan.toString(16)]); }
  keyUp(scan) { this.s.keyEvent(scan | 0x80); this.events.push([this.p + 1, 'brk', '0x' + (scan | 0x80).toString(16)]); }
  *wait(n) { for (let i = 0; i < n; i++) yield; }
  *move(sx, sy) { this.push(1, 0, sx * 4, sy * 4); yield; }
  // move the pointer, press two passes later, release one pass after (the cadence of the captured scenarios)
  *click(sx, sy, right = false) {
    if (process.env.JUMP) { // one driver event: the pointer moves and the button goes down (the pointer step never sees the
      // pointer over the ground with the selection: it would meet the untranslated pointer shapes)
      this.push(right ? 9 : 3, right ? 2 : 1, sx * 4, sy * 4); yield;
      this.push(right ? 16 : 4, 0, sx * 4, sy * 4); yield; yield;
      return;
    }
    this.push(1, 0, sx * 4, sy * 4); yield; yield;
    this.push(right ? 8 : 2, right ? 2 : 1, sx * 4, sy * 4); yield;
    this.push(right ? 16 : 4, 0, sx * 4, sy * 4); yield;
  }
  *rclick(sx, sy) { yield* this.click(sx, sy, true); }

  // radar click (FUN_0006735b): the view glides to the clicked map point
  *scrollTo(vx, vy, tol = 8) {
    vx = Math.max(0, Math.min(vx, MAPW - VIEW_W)); vy = Math.max(0, Math.min(vy, MAPH - VIEW_H));
    for (let tries = 0; tries < 6; tries++) {
      const [cx, cy] = this.scroll();
      if (Math.abs(cx - vx) <= tol && Math.abs(cy - vy) <= tol) return true;
      // radar image 64 x 86 at (548 + 11, 292 + 9): map = pixel * size / radar size; view = map - 0x70 + (0x20 y) - (0xa0, 0x5c)
      const mx = vx + 0x110, my = vy + 0x5c - 0x20 + 0x5c - 0x5c; // map point whose view is (vx, vy)
      const rx = Math.round(((vx + 0x70 + 0xa0) * 64) / MAPW), ry = Math.round(((vy - 0x20 + 0x5c) * 86) / MAPH);
      yield* this.click(548 + 11 + Math.max(0, Math.min(63, rx)), 292 + 9 + Math.max(0, Math.min(85, ry)));
      for (let i = 0; i < 40; i++) {
        yield;
        const [nx, ny] = this.scroll();
        if (nx === this.g.w(0xf3ce3) && ny === this.g.w(0xf3ce5)) break;
      }
      void mx; void my;
    }
    const [cx, cy] = this.scroll();
    return Math.abs(cx - vx) <= tol * 4 && Math.abs(cy - vy) <= tol * 4;
  }
  // screen position of a map point (null when outside the viewport)
  toScreen(mx, my) {
    const [sx, sy] = this.scroll();
    const x = mx - sx, y = my - sy;
    return x >= 0 && y >= 0 && x < VIEW_W && y < VIEW_H ? [x, y] : null;
  }
  // the map point whose pointer hit test (FUN_00078db3: box offsets table 0x13b65c via 0x1394e8) picks the unit
  unitHit(u) {
    const g = this.g, m = g.m;
    const base = 0x1fe000 + 0x13b65c + 4 * g.b(0x1394e8 + u.type);
    const s8 = (v) => (v << 24) >> 24;
    const b = [0, 1, 2, 3].map((k) => s8(m.u8(base + k)));
    // ax0 = P.x - 0xe + b0 <= ux <= P.x - 2 + b2 ; same for y with b1 / b3
    const xlo = u.x + 2 - b[2], xhi = u.x + 0xe - b[0], ylo = u.y + 2 - b[3], yhi = u.y + 0xe - b[1];
    return [Math.round((xlo + xhi) / 2), Math.round((ylo + yhi) / 2)];
  }
  // click on a unit (any team): the viewport is scrolled so that it is well inside
  *selectUnit(i) {
    const u = this.unit(i);
    const [px, py] = this.unitHit(u);
    let sc = this.toScreen(px, py);
    if (!sc || sc[0] < 40 || sc[1] < 40 || sc[0] > VIEW_W - 40 || sc[1] > VIEW_H - 40) { yield* this.scrollTo(px - 272, py - 184); sc = this.toScreen(px, py); }
    if (!sc) return false; // scrolled away / moved: the order is not given
    yield* this.click(sc[0], sc[1]);
    return true;
  }
  // left click on the ground at a map point (the viewport is scrolled so that it is in view)
  *moveTo(mx, my) {
    let sc = this.toScreen(mx, my);
    if (!sc || sc[0] < 24 || sc[1] < 24 || sc[0] > VIEW_W - 24 || sc[1] > VIEW_H - 24) {
      yield* this.scrollTo(mx - 272, my - 184);
      sc = this.toScreen(mx, my);
    }
    if (!sc) return false;
    yield* this.click(sc[0], sc[1]);
    return true;
  }
  // a PNG of the displayed frame (the loop-head renderer: not every pass's drawing is in it)
  shot(path) {
    const fb = this.s.render();
    const dac = this.g.env.video.dac || this.s.dac;
    const w = 640, h = 400;
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = fb.pixels[y * w + x];
        const o = y * (w * 3 + 1) + 1 + x * 3;
        for (let k = 0; k < 3; k++) raw[o + k] = Math.round(((dac[i * 3 + k] & 0x3f) * 255) / 63);
      }
    }
    const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
    const crc = (b) => { let c = -1; for (const v of b) c = crcT[(c ^ v) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
    const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    fs.writeFileSync(path, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  }
  // the production panel's buttons (src/game/subsys/building.js boxClick): box origin [0x1e50dc, 0x1e50e0], offsets
  panelPos(what) {
    const x = this.g.d(0x1e50dc) | 0, y = this.g.d(0x1e50e0) | 0;
    const off = { ok: [0x56, 0x45], cancel: [0x56, 0x36], up: [0x39, 0x18], down: [0x39, 0x44] }[what];
    return [x + off[0], y + off[1]];
  }
  script() { return this.events.map(([k, kind, val]) => `L${k}:${kind}:${val}`).join(';'); }
}
