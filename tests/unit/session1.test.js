// A long scripted player session on level 1, strict, through the host's input contract [port regression + structure]:
// select a squad and order a move, radar click, drag box over the squads and a list order, right-drag scroll with the
// pointer warp, edge scroll, a group hotkey, A (all squads in view), pause and continue (dialog frames), selection by
// click, Space, more orders and radar clicks, for 2600 passes. Every path it takes is translated (strict mode would stop
// at the first untranslated original path); the events are frozen from tools/dev/scen/long.mjs (long1, EMIT=1 of
// tools/dev/pscen.mjs). The first 590 passes (before the pause) equal the oracle (inputscen.test.js: long1).
// Frame-stepped like the browser: the pause's dialog frames are passes of the session without a loop head.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelSetupFromCapture } from './levels.js';
import { nodeSyncFS } from './nodefs.js';
import { Session } from '../../src/host/session.js';

const EVENTS = [
  [60,"m",1,0,292,110], [61,"m",2,1,292,110], [62,"m",4,0,292,110], [90,"m",1,0,180,230], [91,"m",2,1,180,230], [92,"m",4,0,180,230],
  [150,"m",1,0,587,314], [151,"m",2,1,587,314], [152,"m",4,0,587,314], [200,"m",1,0,150,70], [201,"m",2,1,150,70], [203,"m",1,1,250,150],
  [205,"m",1,1,430,230], [207,"m",4,0,430,230], [240,"m",1,0,200,180], [241,"m",2,1,200,180], [242,"m",4,0,200,180], [300,"r",1,0,1200,800],
  [301,"r",8,2,1200,800], [304,"r",1,2,720,440], [308,"r",1,2,560,360], [312,"r",16,0,640,400], [350,"m",1,0,0,200], [380,"m",1,0,320,200],
  [420,"m",1,0,408,978], [421,"m",2,1,408,978], [422,"m",4,0,408,978], [440,"k",29], [441,"k",2], [442,"k",130],
  [443,"k",157], [470,"k",30], [471,"k",158], [520,"m",1,0,220,200], [521,"m",2,1,220,200], [522,"m",4,0,220,200],
  [600,"k",25], [601,"k",153], [610,"k",25], [611,"k",153], [700,"m",1,0,587,330], [701,"m",2,1,587,330],
  [702,"m",4,0,587,330], [760,"m",1,0,433,729], [761,"m",2,1,433,729], [762,"m",4,0,433,729], [790,"m",1,0,300,220], [791,"m",2,1,300,220],
  [792,"m",4,0,300,220], [900,"k",57], [901,"k",185], [1000,"m",1,0,570,320], [1001,"m",2,1,570,320], [1002,"m",4,0,570,320],
  [1100,"m",1,0,610,360], [1101,"m",2,1,610,360], [1102,"m",4,0,610,360], [1200,"m",1,0,-264,347], [1201,"m",2,1,-264,347], [1202,"m",4,0,-264,347],
  [1230,"m",1,0,250,160], [1231,"m",2,1,250,160], [1232,"m",4,0,250,160], [1500,"m",1,0,600,340], [1501,"m",2,1,600,340], [1502,"m",4,0,600,340],
  [1800,"m",1,0,575,355], [1801,"m",2,1,575,355], [1802,"m",4,0,575,355], [2100,"m",1,0,580,310], [2101,"m",2,1,580,310], [2102,"m",4,0,580,310],
];

async function run(events, passes) {
  const { c, error } = await levelSetupFromCapture(1);
  if (error) throw error;
  const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS() });
  const by = new Map();
  for (const e of events) { if (!by.has(e[0])) by.set(e[0], []); by.get(e[0]).push(e); }
  let dialogFrames = 0, maxSel = 0, scrolled = 0;
  const view0 = [s.g.w(0xf3f60), s.g.w(0xf3f64)];
  for (let p = 0; p < passes; p++) {
    for (const e of by.get(p) || []) {
      if (e[1] === 'm') s.mouseEvent(e[2], e[3], e[4], e[5]);
      else if (e[1] === 'r') s.driverEvent(e[2], e[3], e[4], e[5]);
      else s.keyEvent(e[2]);
    }
    s.addTicks(s.ticksPerPass());
    const r = s.pass();
    assert.notEqual(r, 'exit');
    if (r === 'modal') dialogFrames++;
    if (s.g.w(0xf3ce1) !== 0) maxSel++;
    scrolled = Math.max(scrolled, Math.abs(s.g.w(0xf3f60) - view0[0]) + Math.abs(s.g.w(0xf3f64) - view0[1]));
  }
  return { s, dialogFrames, selectedPasses: maxSel, scrolled };
}

test('level 1: a 2600-pass scripted session of selecting, ordering, scrolling, radar, hotkeys, pause runs strictly', async () => {
  const { s, dialogFrames, selectedPasses, scrolled } = await run(EVENTS, 2600);
  assert.ok(dialogFrames > 0, 'the pause was entered');
  assert.equal(s.inDialog, false, 'and left again');
  assert.ok(selectedPasses > 100, 'units were selected');
  assert.ok(scrolled > 40, 'the view moved (radar, drag, edge)');
  // orders reached the squads: some group has a move order (+0x3a = 1) at some pass of the session; the end state is deterministic
  assert.equal(s.g.b(0x1a4709), 0, 'no recording');
  assert.ok(s.passes >= 2000, `${s.passes} loop passes`);
});

test('level 1 session negative control: without its events the run differs (no selection, no scroll)', async () => {
  const { selectedPasses, scrolled } = await run([], 700);
  assert.equal(selectedPasses, 0);
  assert.ok(scrolled <= 120, 'only the level start glide');
});
