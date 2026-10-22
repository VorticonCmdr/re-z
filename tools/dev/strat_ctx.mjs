// Context for tools/dev/strat.mjs strategies: reads the simulation's state and delivers input as a
// player would (pointer moves and button events through the INT 33h contract, driver coordinates =
// screen pixels * 4 in the game's SVGA mode).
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
  brief() {
    const mine = this.units(0).map((u) => `${u.i}:${u.type.toString(16)}@${u.x},${u.y}`).join(' ');
    const veh = this.units(1).filter((u) => u.kind === 1 || u.kind === 2).map((u) => `${u.i}:${u.type.toString(16)}@${u.x},${u.y}`).join(' ');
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
  // click on a soldier (+4, +10 from its position: the select_move / combat captures' unit 0)
  *selectUnit(i) {
    const u = this.unit(i);
    if (!this.toScreen(u.x + 4, u.y + 10) || !this.toScreen(u.x - 40, u.y - 40) || !this.toScreen(u.x + 40, u.y + 40)) yield* this.scrollTo(u.x - 272, u.y - 184);
    const sc = this.toScreen(u.x + 4, u.y + 10);
    if (!sc) throw new Error(`unit ${i} not visible`);
    yield* this.click(sc[0], sc[1]);
  }
  // left click on the ground at a map point (the viewport is scrolled so that it is in view)
  *moveTo(mx, my) {
    let sc = this.toScreen(mx, my);
    if (!sc || sc[0] < 24 || sc[1] < 24 || sc[0] > VIEW_W - 24 || sc[1] > VIEW_H - 24) {
      yield* this.scrollTo(mx - 272, my - 184);
      sc = this.toScreen(mx, my);
    }
    if (!sc) throw new Error(`target (${mx}, ${my}) not visible`);
    yield* this.click(sc[0], sc[1]);
  }
  script() { return this.events.map(([k, kind, val]) => `L${k}:${kind}:${val}`).join(';'); }
}
