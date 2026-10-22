// Scripted player strategies for tools/dev/strat.mjs (generators over the context of strat_ctx.mjs).

// no input at all
export function* idle() {}

// select squad of unit 0 and order it to the enemy fort 2's entrance area
export function* rush(c) {
  yield* c.wait(30);
  yield* c.selectUnit(0);
  yield* c.wait(10);
  console.log('after select', c.status());
  yield* c.moveTo(496, 400);
  console.log('after order', c.status());
}

// all squads of the player (leaders: member 0xff, soldier type 4) to a target, again every `period` passes for
// squads that are idle at home
function* sendIdleSquads(c, tx, ty, homeY) {
  for (const u of c.units(0)) {
    if (u.type !== 4 || u.member !== 0xff) continue;
    if (u.y < homeY) continue;
    if (u.state !== 0 && u.state !== 1) continue;
    yield* c.selectUnit(u.i);
    yield* c.moveTo(tx + (u.i % 5) * 12, ty + (u.i % 3) * 12);
  }
}
export function* allin(c) {
  yield* c.wait(30);
  const tx = Number(process.env.TX || 496), ty = Number(process.env.TY || 330);
  for (;;) {
    yield* sendIdleSquads(c, tx, ty, 800);
    yield* c.wait(100);
  }
}

// capture the near neutral flags with the three start squads, then watch
export function* flags(c) {
  yield* c.wait(30);
  const jobs = [[0, 8], [3, 6], [6, 4]];
  for (const [unit, terr] of jobs) {
    const [fx, fy] = c.flag(terr);
    yield* c.selectUnit(unit);
    yield* c.moveTo(fx + Number(process.env.FOX || 20), fy + Number(process.env.FOY || 20));
    yield* c.wait(10);
  }
  console.log('orders given', c.status());
  for (;;) yield* c.wait(100);
}

// gather the player's soldier squads at a staging point, then attack the enemy fort entrance, reinforcements follow
export function* assault(c) {
  yield* c.wait(30);
  const G = [Number(process.env.GX || 480), Number(process.env.GY || 640)];
  const T = [Number(process.env.TX || 496), Number(process.env.TY || 224)];
  const sent = new Set();
  let phase = 0;
  for (;;) {
    for (const u of c.units(0)) {
      if (u.type !== 4 || u.member !== 0xff) continue;
      const key = u.i + ':' + phase;
      if (sent.has(key)) continue;
      if (u.state !== 0 && u.state !== 1) continue;
      if (phase === 0 && u.y < 900) continue;
      sent.add(key);
      yield* c.selectUnit(u.i);
      const [x, y] = phase === 0 ? G : T;
      yield* c.moveTo(x + (u.i % 5) * 14 - 28, y + (u.i % 3) * 14);
    }
    yield* c.wait(60);
    const soldiers = c.units(0).filter((u) => u.type === 4);
    const near = soldiers.filter((u) => Math.abs(u.x - G[0]) < 120 && Math.abs(u.y - G[1]) < 120);
    if (phase === 0 && c.p > Number(process.env.GO || 1500)) { phase = 1; console.log('phase 1 at', c.p, c.status()); }
  }
}

export function* watch95(c) {
  for (let i = 0; i < 4000; i++) {
    if (i % 100 === 0) console.log(i, c.units(0).map((u) => `${u.i}:${u.w95}`).join(' '));
    yield;
  }
}

// production panel of the player's fort factory (building record 7): open it, Cancel the running item, press the down
// arrow n times, Ok
export function* build(c) {
  yield* c.wait(30);
  const rec = (i) => 0x17c0d8 + i * 0x50;
  console.log('fort factory record', [...Array(8).keys()].map((k) => c.g.m.u8(0x1fe000 + rec(7) + k)).join(' '), 'x,y', c.g.w(rec(7)), c.g.w(rec(7) + 2));
  yield* c.moveTo(Number(process.env.FX || 472), Number(process.env.FY || 1102));
  yield* c.wait(20);
  console.log('panel', c.g.d(0x11eab4).toString(16), 'item', c.g.b(0x11ed7f), c.status());
  yield* c.click(310, 186); // Cancel
  yield* c.wait(10);
  for (let i = 0; i < Number(process.env.DOWN || 2); i++) { yield* c.click(281, 200); yield* c.wait(6); console.log('item', c.g.b(0x11ed7f)); }
  yield* c.click(310, 201); // Ok
  yield* c.wait(30);
  console.log('after Ok: item', c.g.m.u8(0x1fe000 + rec(7) + 7), c.status());
  for (;;) yield* c.wait(100);
}

export function* dbgsel(c) {
  yield* c.wait(30);
  yield* c.selectUnit(Number(process.env.U || 3));
  for (let i = 0; i < 6; i++) { console.log('p', c.p, 'ptr', c.g.w(0xf3cdb), c.g.w(0xf3cdd), 'under', c.g.d(0x1dfc89).toString(16), 'sel', c.selected(), 'type', c.g.w(0xf3d5d), c.status()); yield; }
}

export function* fortwatch(c) {
  for (let i = 0; i < 6000; i++) {
    if (i % 250 === 0) {
      const e = c.units(1).filter((u) => Math.abs(u.x - 496) < 220 && Math.abs(u.y - 220) < 220);
      const all = c.units(1);
      const byType = {};
      for (const u of all) byType[u.type + '/' + u.kind] = (byType[u.type + '/' + u.kind] || 0) + 1;
      console.log(i, 'near fort', e.length, e.map((u) => u.type.toString(16)).join(','), 'all', JSON.stringify(byType), 'ours', c.units(0).length);
    }
    yield;
  }
}

// board the free light tank at (212, 935) with squad 0, then drive it (TX, TY)
export function* tank(c) {
  yield* c.wait(30);
  yield* c.selectUnit(0);
  yield* c.moveTo(212, 935);
  for (let i = 0; i < 400; i++) { yield; }
  console.log('after boarding', c.status(), c.brief());
  const u = c.unit(0);
  console.log('unit 0', JSON.stringify(u));
  yield* c.selectUnit(0);
  yield* c.wait(20);
  console.log('selected tank', c.status());
  yield* c.moveTo(Number(process.env.TX || 480), Number(process.env.TY || 700));
  console.log('ordered', c.status());
  for (;;) yield* c.wait(100);
}

// pointer shapes with a selected group that carries +0x95 (the start dump poked by hover.dump): select unit 3, then
// hover over a list of map points; MARK lines give the loop heads to compare
export function* hover(c) {
  yield* c.wait(30);
  yield* c.selectUnit(3);
  yield* c.wait(60);
  const targets = (process.env.TARGETS || '462,1102;462,174;496,192;116,916;196,312;212,936;484,884;500,1000;447,1049;610,1130').split(';').map((t) => t.split(',').map(Number));
  for (const [tx, ty] of targets) {
    yield* c.scrollTo(tx - 272, ty - 184);
    yield* c.wait(8);
    const sc = c.toScreen(tx, ty);
    if (!sc) { console.log('target not visible', tx, ty, c.scroll()); continue; }
    c.push(1, 0, sc[0] * 4, sc[1] * 4);
    yield; yield; yield;
    console.log('MARK', c.p, 'target', tx, ty, 'sel', c.selected(), 'shape', c.g.w(0xf3d5d), c.g.w(0xf3db7).toString(16), 'scroll', c.scroll().join(','));
    yield; yield;
  }
  yield* c.wait(5);
}
