// Scripted player input for level scenarios: one description drives both the port's Session
// (events applied at the loop head of pass p, before its code) and the Unicorn oracle
// (tools/oracle/emu_m2.py --script '@14741#(p+1):mouse:AX,BX,CX,DX;...'). Coordinates are screen
// pixels of the 640x400 mode (driver units = pixels * 4).
//
// Event masks (INT 33h function 0Ch): 1 move, 2 left press, 4 left release, 8 right press,
// 0x10 right release, 0x20 middle press, 0x40 middle release.
export const SCAN = {
  esc: 0x01, '1': 0x02, '2': 0x03, '3': 0x04, '4': 0x05, '5': 0x06, '6': 0x07, '7': 0x08, '8': 0x09,
  '9': 0x0a, '0': 0x0b, tab: 0x0f, q: 0x10, w: 0x11, e: 0x12, r: 0x13, t: 0x14, y: 0x15, u: 0x16,
  i: 0x17, o: 0x18, p: 0x19, enter: 0x1c, ctrl: 0x1d, a: 0x1e, s: 0x1f, d: 0x20, f: 0x21, g: 0x22,
  h: 0x23, j: 0x24, k: 0x25, l: 0x26, shift: 0x2a, z: 0x2c, x: 0x2d, c: 0x2e, v: 0x2f, b: 0x30,
  n: 0x31, m: 0x32, space: 0x39, f1: 0x3b, f2: 0x3c, f3: 0x3d, f4: 0x3e, f5: 0x3f, f6: 0x40,
  f7: 0x41, f8: 0x42, f9: 0x43, f10: 0x44, up: 0x48, left: 0x4b, right: 0x4d, down: 0x50,
  pageup: 0x49, pagedown: 0x51, home: 0x47, end: 0x4f, del: 0x53, insert: 0x52,
};

export class Scenario {
  constructor() { this.ev = []; this.x = 0; this.y = 0; this.b = 0; this.patch = null; this.start = 0; this.shift = 0; }
  // a fresh copy (the events are resolved in place by feed)
  clone() { const c = new Scenario(); c.ev = this.ev.map((e) => ({ ...e })); c.patch = this.patch; c.start = this.start; return c; }
  // the scenario's events and the oracle start at pass K (the port runs K passes idle first, then dumps the state)
  startAt(k) { this.start = k; return this; }
  // start-state change applied to the port's level start (and, through the dump, to the oracle's)
  withPatch(fn) { this.patch = fn; return this; }
  // all builders take the pass p at whose loop head the event is delivered and return the
  // scenario (chainable)
  // positions are clamped to the driver's range 0..0x9f8 x 0..0x638 (pixel * 4), as Session.mouseEvent does: the oracle gets what the port gets
  _m(p, ax, b) { this.b = b; this.ev.push({ p, mouse: { ax, bx: b, x: Math.max(0, Math.min(0x27e, this.x)), y: Math.max(0, Math.min(0x18e, this.y)) } }); return this; }
  move(p, x, y) { this.x = x; this.y = y; return this._m(p, 1, this.b); }
  down(p, btn = 'L') { return this._m(p, btn === 'L' ? 2 : btn === 'R' ? 8 : 0x20, this.b | (btn === 'L' ? 1 : btn === 'R' ? 2 : 4)); }
  up(p, btn = 'L') { return this._m(p, btn === 'L' ? 4 : btn === 'R' ? 0x10 : 0x40, this.b & ~(btn === 'L' ? 1 : btn === 'R' ? 2 : 4)); }
  // a driver event as the INT 33h driver reports it (driver units: SVGA pixel * 4), for sequences that
  // follow a pointer warp (the right-button drag scroll)
  raw(p, ax, bx, cx, dy) { this.ev.push({ p, raw: [ax, bx, cx, dy] }); return this; }
  // a memory write at the loop head of pass p before its events (static data address, 1 / 2 / 4 bytes): authoring of exploratory
  // sessions that put the view on a unit (the oracle: `@14741#N:poke:ADDR=VALUE:SIZE`)
  poke(p, addr, value, size = 2) { this.ev.push({ p, poke: [addr, value, size] }); return this; }
  key(p, name) { this.ev.push({ p, key: SCAN[name] }); return this; }       // make
  keyUp(p, name) { this.ev.push({ p, key: SCAN[name] | 0x80 }); return this; } // break
  tap(p, name) { return this.key(p, name).keyUp(p + 1, name); }
  // press at p, release at p+1 (the original's captures: a press and its release in
  // consecutive passes)
  click(p, x, y, btn = 'L') { return this.move(p, x, y).down(p + 1, btn).up(p + 2, btn); }
  // Authoring helper: events resolved from the running game at pass p (fn(session) -> a Scenario
  // fragment's events); `resolved` lists the concrete events afterwards (--emit of
  // tools/dev/scen_run.mjs), which the committed tests carry as plain data.
  dyn(p, fn) { this.ev.push({ p, dyn: fn }); return this; }
  // click the unit u at pass p (cursor placed at p, press p+1, release p+2); dx/dy tune the
  // hit point inside the sprite (soldiers: +4, +10 below the map position)
  clickUnit(p, u, { btn = 'L', dx = 4, dy = 10, hold = [] } = {}) {
    return this.dyn(p, (s) => {
      const e = 0x162e54 + 0x1fe000 + u * 0xb8, m = s.g.m;
      const x = m.u16(e + 0x2c) - s.g.w(0xf3f60) + dx, y = m.u16(e + 0x2e) - s.g.w(0xf3f64) + dy;
      const sub = new Scenario();
      sub.b = this.b;
      for (const k of hold) sub.key(p, k);
      sub.move(p, x, y).down(p + 1, btn).up(p + 2, btn);
      for (const k of hold) sub.keyUp(p + 2, k);
      return sub.ev;
    });
  }
  // cursor moves over `pts` [[x, y], ...], one every `step` passes from pass p0
  sweep(p0, pts, step = 2) { pts.forEach(([x, y], i) => this.move(p0 + i * step, x, y)); return this; }
  // click the map point (mx, my) at pass p (cursor placed at p, press p+1, release p+2): the screen position from the view then
  clickMap(p, mx, my, { btn = 'L' } = {}) {
    return this.dyn(p, (s) => {
      const sub = new Scenario();
      sub.b = this.b;
      sub.move(p, mx - s.g.w(0xf3f60), my - s.g.w(0xf3f64)).down(p + 1, btn).up(p + 2, btn);
      return sub.ev;
    });
  }
  // [events delivered at pass p] for Session.mouse
  at(p) { return this.ev.filter((e) => e.p === p && !e.dyn); }
  last() { return Math.max(...this.ev.map((e) => e.p)); }
  concrete() { return this.ev.filter((e) => !e.dyn); }
  feed(session, p) {
    const q = p - this.shift; // the pass the events are labelled with (shift: negative controls)
    for (const e of this.ev.filter((x) => x.p === q && x.dyn)) {
      this.ev.splice(this.ev.indexOf(e), 1, ...e.dyn(session));
    }
    for (const e of this.at(q)) {
      if (e.poke) { const [a, v, n] = e.poke; if (n === 1) session.g.setb(a, v); else if (n === 2) session.g.setw(a, v); else session.g.setd(a, v); }
      else if (e.raw) session.driverEvent(...e.raw);
      else if (e.mouse) session.mouseEvent(e.mouse.ax, e.mouse.bx, e.mouse.x, e.mouse.y);
      else session.keyEvent(e.key);
    }
  }
  // the oracle's --script argument (same order as the events were added)
  oracleScript() {
    const K = this.start;
    return this.concrete().map((e, i) => [i, e]).sort((a, b) => a[1].p - b[1].p || a[0] - b[0]).map((x) => x[1]).map((e) => e.mouse
      ? `@14741#${e.p - K + 1}:mouse:${e.mouse.ax},${e.mouse.bx},${(e.mouse.x * 4) & 0xffff},${(e.mouse.y * 4) & 0xffff}`
      : e.poke ? `@14741#${e.p - K + 1}:poke:${e.poke[0].toString(16)}=${e.poke[1].toString(16)}:${e.poke[2]}`
      : e.raw ? `@14741#${e.p - K + 1}:mouse:${e.raw.join(',')}`
      : `@14741#${e.p - K + 1}:make:${e.key}`).join(';');
  }
}

