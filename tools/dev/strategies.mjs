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
  if (process.env.SHOT) c.shot(process.env.SHOT);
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

// defend: board the free tank, bring everything to the gun at our fort and wait for the computer's waves
export function* defend(c) {
  yield* c.wait(30);
  yield* c.selectUnit(0);
  yield* c.moveTo(212, 935);
  yield* c.wait(300);
  const G = [Number(process.env.GX || 470), Number(process.env.GY || 990)];
  yield* c.selectUnit(0);
  yield* c.wait(10);
  yield* c.moveTo(G[0], G[1]);
  for (const i of [3, 6]) { yield* c.selectUnit(i); yield* c.moveTo(G[0] + (i - 4) * 20, G[1] + 30); }
  console.log('set', c.status());
  for (;;) {
    yield* c.wait(200);
    // new squads: bring leaders at home to the gun
    for (const u of c.units(0)) {
      if (u.type !== 4 || u.member !== 0xff || u.state > 1) continue;
      if (Math.abs(u.x - G[0]) < 90 && Math.abs(u.y - G[1]) < 90) continue;
      yield* c.selectUnit(u.i);
      yield* c.moveTo(G[0] + (u.i % 7) * 12 - 36, G[1] + 30 + (u.i % 3) * 10);
    }
  }
}

function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
// flags near home for grenades, then defend the fort area with attack orders on what comes close
export function* grenadiers(c) {
  yield* c.wait(30);
  const RALLY = [Number(process.env.RX || 470), Number(process.env.RY || 1000)];
  const jobs = [[3, 6], [6, 8]];
  for (const [unit, terr] of jobs) {
    const [fx, fy] = c.flag(terr);
    yield* c.selectUnit(unit);
    yield* c.moveTo(fx + 4, fy + 8);
    yield* c.wait(10);
  }
  yield* c.wait(Number(process.env.WAIT1 || 900));
  for (const [unit] of jobs) { yield* c.selectUnit(unit); yield* c.moveTo(RALLY[0] + (unit - 4) * 14, RALLY[1] + 20); }
  console.log('rally', c.p, c.status());
  for (;;) {
    yield* c.wait(40);
    const enemies = c.units(1).filter((u) => dist([u.x, u.y], RALLY) < Number(process.env.RADIUS || 330));
    if (!enemies.length) continue;
    const squads = c.units(0).filter((u) => u.type === 4 && u.member === 0xff && u.state <= 1);
    if (!squads.length) continue;
    const t = enemies.sort((a, b) => dist([a.x, a.y], RALLY) - dist([b.x, b.y], RALLY))[0];
    const s = squads.sort((a, b) => dist([a.x, a.y], [t.x, t.y]) - dist([b.x, b.y], [t.x, t.y]))[0];
    yield* c.selectUnit(s.i);
    yield* c.selectUnit(t.i);
  }
}

// two squads take the near flags (and board the tanks next to them), then the tanks drive to the enemy fort
export function* tanks2(c) {
  yield* c.wait(30);
  const jobs = [[3, 6], [6, 8]];
  for (const [unit, terr] of jobs) {
    const [fx, fy] = c.flag(terr);
    yield* c.selectUnit(unit);
    yield* c.moveTo(fx + 4, fy + 8);
    yield* c.wait(10);
  }
  yield* c.wait(Number(process.env.WAIT1 || 900));
  const T = [Number(process.env.TX || 496), Number(process.env.TY || 200)];
  const tanks = c.units(0).filter((u) => u.type === 0x22);
  console.log('tanks', tanks.map((u) => `${u.i}@${u.x},${u.y}`).join(' '), c.status());
  for (const t of tanks) {
    yield* c.selectUnit(t.i);
    yield* c.wait(6);
    yield* c.moveTo(T[0] + (t.i % 3) * 10, T[1]);
    yield* c.wait(10);
  }
  for (;;) yield* c.wait(100);
}

// capture flag 8 (and its vehicle factory at (688, 912)), then open the factory's production panel and list the items
export function* factory2(c) {
  yield* c.wait(30);
  const [fx, fy] = c.flag(8);
  yield* c.selectUnit(6);
  yield* c.moveTo(fx + 4, fy + 8);
  yield* c.wait(Number(process.env.WAIT1 || 700));
  console.log('regions', c.regionsOwned(), c.status());
  const B = [Number(process.env.BX || 700), Number(process.env.BY || 930)];
  yield* c.moveTo(B[0], B[1]);
  yield* c.wait(30);
  console.log('panel', c.g.d(0x11eab4).toString(16), 'item', c.g.b(0x11ed7f), 'origin', c.g.d(0x1e50dc), c.g.d(0x1e50e0), c.status());
  const items = [];
  const pick = Number(process.env.ITEM || 9);
  for (let i = 0; i <= pick; i++) { yield* c.click(...c.panelPos('down')); yield* c.wait(8); items.push(c.g.b(0x11ed7f)); }
  console.log('items', items.join(' '));
  yield* c.click(...c.panelPos('ok'));
  yield* c.wait(30);
  console.log('producing', c.g.m.u8(0x1fe000 + 0x17c0d8 + 3 * 0x50 + 7), c.status());
  for (;;) yield* c.wait(100);
}

// combined push: flags near home (grenades, tanks), staging at S, then everything (tanks first) to the enemy fort gate
export function* push(c) {
  yield* c.wait(30);
  const S = [Number(process.env.SX || 480), Number(process.env.SY || 720)];
  const T = [Number(process.env.TX || 496), Number(process.env.TY || 200)];
  const jobs = [[3, 6], [6, 8]];
  for (const [unit, terr] of jobs) {
    const [fx, fy] = c.flag(terr);
    yield* c.selectUnit(unit);
    yield* c.moveTo(fx + 4, fy + 8);
    yield* c.wait(10);
  }
  // the squads of units 0 and 1.. at home go to the staging point
  const sentStage = new Set();
  const stageAll = function* () {
    for (const u of c.units(0)) {
      if (u.type !== 4 && u.type !== 0x22) continue;
      if (u.member !== 0xff && u.type === 4) continue;
      if (sentStage.has(u.i)) continue;
      if (u.state > 2 && u.type === 4) continue;
      sentStage.add(u.i);
      yield* c.selectUnit(u.i);
      yield* c.moveTo(S[0] + (u.i % 7) * 12 - 36, S[1] + (u.i % 3) * 12);
    }
  };
  const P1 = Number(process.env.P1 || 1800);
  let go = false;
  for (;;) {
    yield* c.wait(60);
    if (c.p < P1) { yield* stageAll(); continue; }
    if (!go) { go = true; console.log('GO', c.p, c.status()); sentStage.clear(); }
    for (const u of c.units(0)) {
      if (u.type !== 4 && u.type !== 0x22) continue;
      if (u.member !== 0xff && u.type === 4) continue;
      if (sentStage.has(u.i)) continue;
      sentStage.add(u.i);
      yield* c.selectUnit(u.i);
      yield* c.moveTo(T[0] + (u.i % 7) * 10 - 30, T[1] + 10 + (u.i % 3) * 8);
    }
  }
}

// the two captured tanks drive to a staging point south of the enemy fort, then attack its gun(s), then the fort gate
export function* tankgun(c) {
  yield* c.wait(30);
  const jobs = [[3, 6], [6, 8]];
  for (const [unit, terr] of jobs) {
    const [fx, fy] = c.flag(terr);
    yield* c.selectUnit(unit);
    yield* c.moveTo(fx + 4, fy + 8);
    yield* c.wait(10);
  }
  yield* c.wait(Number(process.env.WAIT1 || 800));
  const S = [Number(process.env.SX || 500), Number(process.env.SY || 420)];
  const tanks = c.units(0).filter((u) => u.type === 0x22);
  console.log('tanks', tanks.map((u) => `${u.i}@${u.x},${u.y}`).join(' '), c.status());
  for (const t of tanks) {
    yield* c.selectUnit(t.i);
    yield* c.wait(6);
    yield* c.moveTo(S[0] + (t.i % 3) * 24, S[1]);
    yield* c.wait(10);
  }
  yield* c.wait(Number(process.env.WAIT2 || 800));
  console.log('staged', c.brief());
  for (let round = 0; round < 6; round++) {
    for (const t of c.units(0).filter((u) => u.type === 0x22)) {
      const guns = c.units(1).filter((u) => u.kind === 2).sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y));
      if (!guns.length) continue;
      yield* c.selectUnit(t.i);
      yield* c.wait(6);
      yield* c.selectUnit(guns[0].i);
      yield* c.wait(40);
    }
    console.log('round', round, c.brief());
    yield* c.wait(200);
  }
  for (;;) yield* c.wait(100);
}

// reactive tank control: after the flags the tanks gather and each fights the nearest enemy (attack clicks) before moving on
export function* micro(c) {
  yield* c.wait(30);
  const jobs = [[3, 6], [6, 8]];
  for (const [unit, terr] of jobs) {
    const [fx, fy] = c.flag(terr);
    yield* c.selectUnit(unit);
    yield* c.moveTo(fx + 4, fy + 8);
    yield* c.wait(10);
  }
  yield* c.wait(Number(process.env.WAIT1 || 800));
  const G = [Number(process.env.GX || 480), Number(process.env.GY || 760)];   // gather point
  const R = Number(process.env.R || 240);
  const goal = [Number(process.env.TX || 496), Number(process.env.TY || 200)];
  let phase = 0;
  const target = new Map();
  for (;;) {
    const tanks = c.units(0).filter((u) => u.type === 0x22);
    if (!tanks.length) { yield* c.wait(100); continue; }
    if (phase === 0) {
      for (const t of tanks) { yield* c.selectUnit(t.i); yield* c.wait(4); yield* c.moveTo(G[0] + (t.i % 3) * 24, G[1]); }
      phase = 1;
      yield* c.wait(Number(process.env.WAIT2 || 500));
      console.log('gathered', c.p, c.brief());
      continue;
    }
    for (const t of tanks) {
      const foes = c.units(1).filter((u) => Math.hypot(u.x - t.x, u.y - t.y) < R && (u.kind === 1 || u.kind === 2 || u.type === 4));
      foes.sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y));
      if (foes.length) {
        const f = foes[0];
        if (target.get(t.i) !== f.i || c.p % 300 < 40) { target.set(t.i, f.i); yield* c.selectUnit(t.i); yield* c.wait(4); yield* c.selectUnit(f.i); }
      } else if (target.get(t.i) !== 'goal') {
        target.set(t.i, 'goal');
        yield* c.selectUnit(t.i); yield* c.wait(4); yield* c.moveTo(goal[0] + (t.i % 3) * 12, goal[1] + 60);
      }
    }
    yield* c.wait(30);
    if (c.p % 200 < 40) console.log('micro', c.p, c.brief());
  }
}

// stage everything south of the enemy fort (out of the gun's 128 px), then every unit attacks the gun at the same time, then the gate
export function* strike(c) {
  yield* c.wait(30);
  const S = [Number(process.env.SX || 500), Number(process.env.SY || 360)];
  const T = [Number(process.env.TX || 496), Number(process.env.TY || 205)];
  const jobs = [[3, 6], [6, 8]];
  for (const [unit, terr] of jobs) {
    const [fx, fy] = c.flag(terr);
    yield* c.selectUnit(unit);
    yield* c.moveTo(fx + 4, fy + 8);
    yield* c.wait(10);
  }
  const sent = new Set();
  const P1 = Number(process.env.P1 || 1900);
  const mine = () => c.units(0).filter((u) => (u.type === 4 && u.member === 0xff) || u.type === 0x22);
  while (c.p < P1) {
    yield* c.wait(60);
    for (const u of mine()) {
      if (sent.has(u.i)) continue;
      if (u.type === 4 && u.state > 2) continue;
      if (u.type === 4 && c.p < 700 && u.y > 1000 && Math.abs(u.x - 496) > 150) continue; // the flag squads first
      sent.add(u.i);
      yield* c.selectUnit(u.i);
      yield* c.moveTo(S[0] + (u.i % 7) * 14 - 40, S[1] + (u.i % 3) * 14);
    }
  }
  console.log('STRIKE', c.p, c.brief());
  const gunsAlive = () => c.units(1).filter((u) => u.kind === 2);
  let rounds = 0;
  while (rounds++ < 40) {
    const guns = gunsAlive();
    if (guns.length) {
      const near = guns.sort((a, b) => Math.hypot(a.x - S[0], a.y - S[1]) - Math.hypot(b.x - S[0], b.y - S[1]))[0];
      for (const u of mine().sort((a, b) => b.type - a.type)) {
        yield* c.selectUnit(u.i);
        yield* c.wait(3);
        yield* c.selectUnit(near.i);
        yield* c.wait(3);
      }
    } else {
      for (const u of mine()) { yield* c.selectUnit(u.i); yield* c.wait(3); yield* c.moveTo(T[0] + (u.i % 5) * 8, T[1] + (u.i % 3) * 8); }
    }
    yield* c.wait(120);
    if (rounds % 3 === 0) console.log('round', rounds, c.p, c.brief());
  }
}

// phased: flags + tanks, the tanks clear the way to a staging point, the soldiers follow, then everything attacks the fort gun and takes the gate
export function* phased(c) {
  yield* c.wait(30);
  const S = [Number(process.env.SX || 480), Number(process.env.SY || 440)];
  const T = [Number(process.env.TX || 496), Number(process.env.TY || 205)];
  const jobs = [[3, 6], [6, 8]];
  for (const [unit, terr] of jobs) {
    const [fx, fy] = c.flag(terr);
    yield* c.selectUnit(unit);
    yield* c.moveTo(fx + 4, fy + 8);
    yield* c.wait(10);
  }
  const PT = Number(process.env.PT || 700), PS = Number(process.env.PS || 900), PG = Number(process.env.PG || 2300);
  while (c.p < PT) yield* c.wait(20);
  const sentT = new Set();
  for (const t of c.units(0).filter((u) => u.type === 0x22)) {
    sentT.add(t.i);
    yield* c.selectUnit(t.i); yield* c.wait(4);
    yield* c.moveTo(S[0] + (t.i % 3) * 24 - 24, S[1] + 30);
  }
  while (c.p < PS) yield* c.wait(20);
  const sent = new Set();
  const soldiers = () => c.units(0).filter((u) => u.type === 4 && u.member === 0xff && u.state <= 2);
  for (const u of soldiers()) { sent.add(u.i); yield* c.selectUnit(u.i); yield* c.wait(3); yield* c.moveTo(S[0] + (u.i % 7) * 12 - 36, S[1] + 60 + (u.i % 3) * 12); }
  while (c.p < PG) {
    yield* c.wait(60);
    for (const u of c.units(0).filter((x) => x.type === 0x22 && !sentT.has(x.i))) { sentT.add(u.i); yield* c.selectUnit(u.i); yield* c.moveTo(S[0] + (u.i % 3) * 24 - 24, S[1] + 30); }
  }
  console.log('GO', c.p, c.brief());
  const mine = () => c.units(0).filter((u) => (u.type === 4 && u.member === 0xff) || u.type === 0x22);
  for (let round = 0; round < 60; round++) {
    const guns = c.units(1).filter((u) => u.kind === 2);
    if (guns.length) {
      const near = guns.sort((a, b) => Math.hypot(a.x - S[0], a.y - S[1]) - Math.hypot(b.x - S[0], b.y - S[1]))[0];
      for (const u of mine()) { yield* c.selectUnit(u.i); yield* c.wait(2); yield* c.selectUnit(near.i); yield* c.wait(2); }
    } else {
      for (const u of mine()) { yield* c.selectUnit(u.i); yield* c.wait(2); yield* c.moveTo(T[0] + (u.i % 5) * 8, T[1] + (u.i % 3) * 8); }
    }
    yield* c.wait(100);
    if (round % 3 === 0) console.log('round', round, c.p, c.brief());
  }
}

// the fort factory builds a Jeep (production panel), the rest as `grenadiers`
export function* jeepdef(c) {
  yield* c.wait(30);
  yield* c.moveTo(472, 1102);
  yield* c.wait(20);
  yield* c.click(310, 186); // Cancel
  yield* c.wait(10);
  for (let i = 0; i < 2; i++) { yield* c.click(281, 200); yield* c.wait(6); }
  yield* c.click(310, 201); // Ok
  yield* c.wait(30);
  console.log('producing item', c.g.m.u8(0x1fe000 + 0x17c0d8 + 7 * 0x50 + 7));
  yield* grenadiers(c);
}

// pointer shapes with a selected tank, then with the selected gun, over a list of targets (own fort, plain ground, a flag, a hulk,
// the nearest enemy unit, an enemy building); MARK lines give the loop heads
export function* hover2(c) {
  yield* c.wait(10);
  const tank = c.units(0).find((u) => u.type === 0x22);
  const gun = c.units(0).find((u) => u.kind === 2);
  const foe = (from) => c.units(1).filter((u) => u.kind !== 2).sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y))[0];
  const targetsFor = (u) => {
    const f = foe(u);
    const t = [[u.x + 60, u.y + 40], [432 + 30, 1072 + 30], [c.flag(6)[0] + 4, c.flag(6)[1] + 8], [208 + 4, 928 + 8], [500, 1000], [112 + 10, 912 + 10], [462, 174]];
    if (f) t.push(c.unitHit(f));
    return t;
  };
  for (const u of [tank, gun].filter(Boolean)) {
    yield* c.selectUnit(u.i);
    yield* c.wait(30);
    for (const [tx, ty] of targetsFor(u)) {
      yield* c.scrollTo(tx - 272, ty - 184);
      yield* c.wait(8);
      const sc = c.toScreen(tx, ty);
      if (!sc) { console.log('not visible', tx, ty); continue; }
      c.push(1, 0, sc[0] * 4, sc[1] * 4);
      yield; yield; yield;
      console.log('MARK', c.p, 'unit', u.i, u.type.toString(16), 'target', tx, ty, 'sel', c.selected(), 'shape', c.g.w(0xf3d5d), c.g.w(0xf3db7).toString(16));
      yield; yield;
    }
  }
  yield* c.wait(5);
}

// a tank (boarded at the west hulk) attacks the neutral robot factory at (112, 912) until it falls
export function* raze(c) {
  yield* c.wait(30);
  yield* c.selectUnit(3);
  yield* c.moveTo(192 + 4, 1040 + 8);
  yield* c.wait(Number(process.env.WAIT1 || 600));
  const tank = c.units(0).find((u) => u.type === 0x22);
  console.log('tank', tank && `${tank.i}@${tank.x},${tank.y}`, c.status());
  if (!tank) { for (;;) yield* c.wait(100); }
  const B = [Number(process.env.BX || 112), Number(process.env.BY || 912)];
  for (let r = 0; r < 12; r++) {
    yield* c.selectUnit(tank.i);
    yield* c.wait(4);
    yield* c.moveTo(B[0] + 24, B[1] + 24);
    yield* c.wait(150);
    const rec = 0x1fe000 + 0x17c0d8;
    console.log('round', r, c.p, 'building hp', c.g.m.u16(rec + 0 * 0x50 + 0x1c), 'type', c.g.m.u8(rec + 4), c.brief().slice(0, 120));
  }
  for (;;) yield* c.wait(100);
}

// any level: every `PERIOD` passes the player's idle soldier squads (and robot vehicles) in turn are selected and a click on the nearest enemy
// unit orders the attack (the attack click of the pointer; the squad walks, fights, grenades, vehicles take part). A generic player for the
// strict runs of levels 2..20 (strat.mjs STRATEGY N LEVEL): finds the combat gates the idle games do not reach
export function* raid(c) {
  yield* c.wait(30);
  const period = Number(process.env.PERIOD || 150);
  let turn = 0;
  for (;;) {
    const mine = c.units(0).filter((u) => (u.type === 4 && u.member === 0xff) || (u.kind === 1 && (u.type === 0x22 || u.type === 0x20 || u.type === 0x1e)));
    if (mine.length) {
      const u = mine[turn++ % mine.length];
      const foes = c.units(1).filter((e) => e.kind !== 2 || process.env.GUNS);
      if (foes.length) {
        foes.sort((a, b) => (a.x - u.x) ** 2 + (a.y - u.y) ** 2 - ((b.x - u.x) ** 2 + (b.y - u.y) ** 2));
        const ok = yield* c.selectUnit(u.i);
        if (ok) { yield* c.wait(4); yield* c.selectUnit(foes[0].i); }
      }
    }
    if (c.p % 600 < period) console.log('raid', c.p, c.status());
    yield* c.wait(period);
  }
}
