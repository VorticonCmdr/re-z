// Loop-head snapshot -> draw-time state, for verifying the playfield renderer against
// captures taken at the main-loop head (static 0x14741).
//
// The frame displayed at loop head k was drawn during pass k-1. Several draw routines
// update their own counters AFTER drawing (simulation state kept next to the drawing
// code), so a snapshot taken at loop head k holds the updated values. This module undoes
// exactly those updates, on a copy, where the original code makes the drawn value
// derivable; everything else is reported in `ambiguous` (nothing is guessed).
// The renderer itself (playfield.js) reads the state as it is when each routine runs,
// which is the contract for a future in-pass simulation port.
//
// Facts used (static addresses):
// - 0xfe91b is toggled only by `animation` (0x1a900), which runs before every draw of
//   the pass, so the loop-head value is the one the draws saw.
// - The markers' counter, the type-8 building part counters, the production counter of
//   the fort factory and the track lives are the only draw-time updates of the
//   translated draw routines (see docs/evidence/playfield.md for each).
import { Memory, S } from '../game/memory.js';
import { Playfield } from './playfield.js';

const sx16 = (v) => (v << 16) >> 16;

// opts.prev: facts from the previous loop head (k-1) that the snapshot cannot hold, used only
// where the doc says so: { fe928 } = target_aquired's counter there, press = a mouse button
// press was delivered at the start of pass k-1.
export function drawStateFromLoopHead(mem, sprites, opts = {}) {
  const copy = new Memory(mem.u8a.length);
  copy.u8a.set(mem.u8a);
  const pf = new Playfield(copy, sprites, { strict: true });
  pf.initState();
  const g = pf.g;
  const m = copy;
  const ambiguous = [];
  const amb = (where, a, detail) => ambiguous.push(`0x${where.toString(16)} @${(a >>> 0).toString(16)}: ${detail}`);
  const fe91b = g.b(0xfe91b) !== 0;

  // draw_markers (0x2b525): visible animated markers advance 1..15 (0 -> 1) after the
  // draw. post 2..15 <- pre post-1. post 1 <- pre 15, or pre 16 for a marker initialised
  // with 16 (0x2b3e0 draws 1..16) that was never on screen before: ambiguous.
  for (const [a] of pf.visibleMarkers()) {
    const v = m.u8(a + 5);
    if (v === 0) continue;
    if (v >= 2 && v <= 15) m.w8(a + 5, v - 1);
    else amb(0x2b525, a, `visible marker counter ${v}`);
  }

  // do_tracks (0x7d914/0x7da82/0x7db0f): with 0xfe91b clear, every live track's life is
  // decremented after the draw (freed when it runs out: such a track drawn in the last
  // pass has x = 0xffff now and cannot be recovered - structural limit, see the doc).
  // Tracks are created by the simulation after do_tracks with life 0x32 (0x7d5bb/0x7d651,
  // flag 0x40) or 0x7c (0x7d6e6, flag 0x80); with 0xfe91b clear such a value means
  // "created after the draw" (not drawn). With 0xfe91b set nothing was decremented and a
  // visible track at its initial life may or may not have existed at draw time.
  {
    const initial = (a) => (m.u8(a + 5) & 0x80 ? 0x7c : 0x32);
    const isNew = new Set();
    for (let i = 0; i < 500; i++) {
      const a = S(0x17b520) + i * 6;
      if (m.u16(a) === 0xffff || (m.u16(a + 2) & 0x8000)) continue;
      if (m.u8(a + 4) === initial(a)) isNew.add(a);
    }
    if (!fe91b) {
      for (const a of isNew) m.w16(a, 0xffff);
      for (let i = 0; i < 500; i++) {
        const a = S(0x17b520) + i * 6;
        if (m.u16(a) === 0xffff || (m.u16(a + 2) & 0x8000)) continue;
        m.w8(a + 4, m.u8(a + 4) + 1);
      }
    } else {
      for (const t of pf.visibleTracks()) if (isNew.has(t.a)) amb(0x7d914, t.a, 'visible track at its initial life');
    }
  }

  // draw_buildings, handler 0x40c02: part counters updated after each part's draw, only
  // when that part is in view (0x40d54/0x40dd0/0x40e28).
  for (let i = 0; i < 0x23; i++) {
    const a = S(0x17c0d8) + i * 0x50;
    if (m.u8(a + 4) === 0xff || pf.buildingHandler(a) !== 0x40c02) continue;
    if (m.u16(a + 0x1c) === 0) continue;
    const p = pf.buildingPos(a, -0x30);
    if (!p) continue;
    const [x, y] = p;
    const inView = (dx, dy) => {
      const ax = sx16((x + dx) & 0xffff);
      const bx = sx16((y + dy) & 0xffff);
      return !(ax > sx16(pf.st.xmax & 0xffff) || bx > sx16(pf.st.ymax & 0xffff) || ax <= -0x10 || bx <= -0x20);
    };
    const team = m.u8(m.u32(a + 0x1e) + 8);
    const powered = team <= 3; // 0x4258d
    const max = m.u16(a + 0x1a);
    const hp = m.u16(a + 0x1c);
    const d5 = Math.floor(max / 5);
    // +0x11 := cond after the draw: the drawn value was stored by the pass before; it is
    // derivable only if the condition still gives the stored value.
    if (inView(0x29, 0)) {
      const cond = powered && hp > ((max - d5 * 4) & 0xffff) ? 1 : 0;
      if (m.u8(a + 0x11) !== cond) amb(0x40d9a, a, `+0x11 = ${m.u8(a + 0x11)}, condition ${cond}`);
    }
    if (fe91b && inView(0x10, 0x16)) {
      const v = m.u8(a + 0x13);
      if (v <= 1) m.w8(a + 0x13, v ^ 1);
      else amb(0x40e1f, a, `+0x13 = ${v}`);
    }
    if (fe91b && inView(0x12, 0xe) && powered && hp > ((max - d5 * 3) & 0xffff)) {
      const v = m.u8(a + 0x12);
      if (v <= 11) m.w8(a + 0x12, v === 0 ? 11 : v - 1);
      else amb(0x40ea7, a, `+0x12 = ${v}`);
    }
  }

  // draw_buildings, handler 0x413ca (fort factory): the production counter +0x22 is
  // decremented by the rate after the clock is drawn (0x41594), unless 0x2776f refused
  // the step. When it runs out the unit is produced in the same call: +0x22 = 0,
  // +0x34 = 0x44 (the building loop decrements +0x34 before the handler, 0x3f35b).
  const clockRecs = [];
  for (let i = 0; i < 0x23; i++) {
    const a = S(0x17c0d8) + i * 0x50;
    if (m.u8(a + 4) === 0xff || pf.buildingHandler(a) !== 0x413ca) continue;
    if (m.u16(a + 0x34) === 0x44) {
      // completed after the draw: drawn by the countdown path with a remaining count
      // below one rate step (0 seconds, "0:00"). +0x34 was 0 (DEC from 0 clamps to 0).
      m.w16(a + 0x34, 0);
      m.w32(a + 0x22, 0); // any value in [0, rate) shows 0:00
      if (m.u8(a + 7) === 0xff && pf.fortClock(a) === null) {
        // +7 may have been reset after the production (0x4167b); its drawn value is lost
        // (only "!= 0xff" matters for the clock): not derivable
        amb(0x4167b, a, 'production completed and +7 reset');
      }
    }
    const c = pf.fortClock(a);
    if (!c) continue;
    clockRecs.push(a);
    if (c.kind !== 'time' || m.u16(a + 0x34) !== 0) continue;
    // a session that ran the pass recorded the counter the clock showed (src/game/subsys/draw.js)
    const rec = opts.drawn && opts.drawn.clock22;
    if (rec && rec[a] !== undefined) { m.w32(a + 0x22, rec[a]); continue; }
    const rate = pf.productionRate(a);
    const post = m.s32(a + 0x22);
    const show = (v) => Math.floor(Math.floor(v / rate) / 17);
    if (show(post) === show(post + rate)) m.w32(a + 0x22, post + rate);
    else clockRecs.ambiguous = (clockRecs.ambiguous || []).concat([[a, post, rate]]);
  }
  // tie-break: 0x421ae stores the drawn minutes/seconds in 0x13d78f/0x13d793 (0x27083
  // overwrites the seconds with 59 for 10+ minutes); they belong to the last clock drawn.
  for (const [a, post, rate] of clockRecs.ambiguous || []) {
    const last = clockRecs[clockRecs.length - 1];
    const disp = (secs) => {
      const mm = Math.floor(secs / 60);
      return mm >= 10 ? [mm, 59] : [mm, secs % 60];
    };
    const want = [g.d(0x13d78f), g.d(0x13d793)];
    const fits = [post, post + rate].filter((v) => {
      const [mm, ss] = disp(Math.floor(Math.floor(v / rate) / 17));
      return mm === want[0] && ss === want[1];
    });
    if (a === last && fits.length === 1) m.w32(a + 0x22, fits[0]);
    else amb(0x41594, a, 'production clock: decrement after the draw not determinable');
  }

  // Draw state inherited by the first draws of a pass (markers use the team-colour remap
  // without selecting a colour): set_team_colours (0x438d0, called at 0x17038 and 0x17326
  // after all playfield draws) selects colour slot [0xfe948]; the pointer draw in swap_wait
  // saves and restores the 16 remap bytes (0x5f385/0x5f39e). So the remap and 0xff324 seen
  // by pass k-1's first draws are those left by pass k-2's set_team_colours, which the
  // loop-head values reproduce while [0xfe948] is unchanged. Checked, not assumed:
  {
    const slot = g.b(0xfe948);
    const want = slot < 4 ? [0x10, 0x20, 0x30, 0x40][slot] : slot === 8 ? 0x50 : -1;
    const remap = m.get(S(0xd0008) + 0x10, 16);
    if (want < 0 || remap.some((v, i) => v !== want + i)) amb(0x438d0, S(0xd0018), `remap 0x10..0x1f does not match colour slot ${slot}`);
    if (slot < 4 && g.b(0xff324) !== 0) amb(0x438d0, S(0xff324), '0xff324 set at the loop head');
  }

  // background_animation (0x1a96b) runs AFTER do_scr: map cells it changed in pass k-1
  // are in the loop-head map but were drawn only in pass k. Entries (16 bytes at
  // 0x15eed4, [0xf3f4c] of them, a null definition pointer ends the table): +0 live pointer
  // to the definition (+1 delay byte, +2.. up to 16 tile words, -1 terminated), +4 frame
  // counter, +5 delay, +6 frame, +7 frame period, +8 map index, +0xa/+0xb neighbour flags
  // (0x20: also write the cell to the right / below), +0xc start countdown. Entries whose
  // row is within the scrolled window run 0x1a9e8, which writes a cell exactly when it
  // leaves the counters at (+4 = +7, +5 = 0) (0x1aa04/0x1aa1c/0x1aa5f paths); the previous
  // cell is the previous frame (frame 0 -> the last frame of the definition). The one pass
  // in which +0xc reaches 0 cannot be told apart and is treated as running (see the doc).
  {
    const sy = g.w(0xf3f64);
    let lo = sy - 0x20;
    if (lo & 0x8000 || lo < 0) lo = 0;
    lo = ((lo & 0xfff0) << 3) & 0xffff;
    let hi = (sy + (g.d(0xf4108) & 0xffff) + 0x20) & 0xffff;
    if (sx16(hi) > sx16(g.w(0xf3d19))) hi = g.w(0xf3d19);
    hi = ((hi & 0xfff0) << 3) & 0xffff;
    const n = g.d(0xf3f4c);
    for (let i = 0; i < n; i++) {
      const e = S(0x15eed4) + i * 16;
      const def = m.u32(e);
      if (def === 0) break;
      const idx = m.u16(e + 8);
      if (sx16(lo) > sx16(idx) || sx16(hi) < sx16(idx)) continue;
      if (m.u8(e + 0xc) !== 0) continue;
      if (!(m.u8(e + 4) === m.u8(e + 7) && m.u8(e + 5) === 0)) continue;
      const frames = [];
      for (let f = 0; f < 16; f++) {
        const t = m.u16(def + 2 + 2 * f);
        if (t === 0xffff) break;
        frames.push(t);
      }
      const f = m.u8(e + 6);
      if (frames.length === 0 || f >= frames.length) { amb(0x1aa70, e, `animation frame ${f}/${frames.length}`); continue; }
      const prev = frames[f === 0 ? frames.length - 1 : f - 1];
      const cur = frames[f];
      const cell = S(0xf6910) + idx;
      if (m.u8(cell) !== (cur & 0xff) || (m.u8(cell + 0x4000) & 0x80) !== ((cur >> 8) & 0x80) || ((cur >> 8) & 0x7f) || ((prev >> 8) & 0x7f)) {
        amb(0x1aa70, e, 'animated cell does not hold the frame just written');
        continue;
      }
      const put = (off, t) => {
        m.w8(cell + off, t & 0xff);
        m.w8(cell + off + 0x4000, (m.u8(cell + off + 0x4000) & 0x7f) | ((t >> 8) & 0x80));
      };
      put(0, prev);
      const b = m.u8(e + 0xb) === 0x20;
      const a = m.u8(e + 0xa) === 0x20;
      // neighbours (0x1ab17..): AL+0x14 below; AL+1 right; both: right AL+1, below AL+0x14,
      // diagonal AL+0x15 (AL = low byte, AH unchanged)
      const lo8 = (t, d) => (t & 0xff00) | ((t + d) & 0xff);
      if (b && !a) put(0x80, lo8(prev, 0x14));
      else if (!b && a) put(1, lo8(prev, 1));
      else if (b && a) { put(1, lo8(prev, 1)); put(0x80, lo8(prev, 0x14)); put(0x81, lo8(prev, 0x15)); }
    }
  }

  // target_aquired (0x729c1): the counter 0xfe928 is decremented after its test and before the
  // draw; the renderer reads the value before the routine. Every other writer of 0xfe928 runs
  // before it in a pass (the order clicks of the playfield handler 0x67d9a under check_hotspots:
  // 0x17 at 0x7274d, 0x7289e, 0x72e44, 0x72f5f, 0x731ba, 0x73274, 0 at 0x72d71/0x72df2; the
  // level init 0x4edaa) [static: tools/xref.py 0xfe928]. Hence a loop-head v >= 1 was drawn
  // with v + 1 before the DEC. v = 0: either the last draw (1 before the DEC) or nothing. Every
  // 0x17 writer calls 0x732a5, which sets 0xfe963 = -1 (its only other writers store a unit
  // pointer), so 0xfe963 = 0 means the marker was never armed in this run: nothing drawn.
  // Otherwise the previous loop head decides (opts.prev.fe928): 0 or >= 2 -> nothing (a pass
  // that drew from 1 leaves 0 only from 1; a 0x17 writer leaves 0x16); 1 -> drawn, provided no
  // press reached the click handler in that pass (a 0 writer) and the reset path (selected
  // unit = [0x1156a1], written only by 0x4d424 before this step) is excluded.
  {
    const v = g.b(0xfe928);
    if (v !== 0) m.w8(S(0xfe928), v + 1);
    else if (g.d(0xfe963) !== 0) {
      const prev = opts.prev && opts.prev.fe928;
      const sel = g.w(0xf3ce1);
      const reset = sel !== 0 && (S(0x162e54) + ((((sel - 1) & 0xffff) * 0xb8) & 0xffff)) === g.d(0x1156a1);
      if (prev === undefined) amb(0x729f3, S(0xfe928), 'target marker counter 0: last draw or none (previous loop head unknown)');
      else if (prev === 1) {
        if (opts.prev.press || reset) amb(0x729f3, S(0xfe928), 'target marker counter 1 -> 0: click or reset path in the last pass');
        else m.w8(S(0xfe928), 1);
      }
    }
  }

  // The pointer drawer 0x80f5c (swap_wait, after every other drawer) advances the animation
  // counter 0x1d59ea ((+1) & 7, 0x80f78; its only writer) before drawing, whenever it draws
  // ([0x10d361] = 0 and [0xfe974] != 0, read at the loop head like the pointer itself).
  // target_aquired and 0x4d424 read it earlier in the pass, unadvanced; the renderer applies
  // the advance in the pointer drawer, so the pre-pass value is restored here.
  if (g.b(0x10d361) === 0 && g.b(0xfe974) !== 0) m.w8(S(0x1d59ea), (g.b(0x1d59ea) - 1) & 7);

  // Inputs of the selection drawers (selection 0xf3ce1, followed unit 0xf3de9, pointed unit
  // 0x1dfc8d, pointer shape 0xf3db7/0xf3d5f/0xf3d61, 0xfe974/0x10d361, 0x135281) are written
  // after swap_wait only by input-driven paths: the right-click deselect 0x69a31
  // (right_button_deselects 0x1b12a), the right-button drag of check_rbut (0x695e8, 0x69740,
  // 0x69836) and the keyboard commands from 0x17a01 (e.g. the follow toggle 0x67a4c, the menu
  // 0x17ee0). They are translated in the simulation now (src/game/subsys/tail.js, leave.js), which
  // draws into the video models itself; this loop-head renderer serves the input-free DOSBox
  // captures only, where none of them runs after the draw, and would have to handle their post-draw
  // writes if it were ever used for a session with input. [static]

  // Not derivable, deliberately not flagged (it would be flagged in every quiet pass): the
  // message box of 0x4366e (0x1c5177) counts down to 0 after its test, so a loop-head 0 hides
  // a last draw in the previous pass. The pointer
  // position (0xf3cdb/0xf3cdd) is also written after swap_wait (check_rbut 0x69614, mouse
  // polls 0x6edff): the pointer is exact only while the mouse did not move in between.

  // The building panel (draw_building_box 0x25974, active while [0x11eab4] != 0) previews
  // a unit through 0x270e6, which resets and reuses the sprite list after do_sprite_list:
  // the loop-head list is then not the one drawn.
  // A session that ran the pass keeps the list as do_sprite_list drew it (opts.drawn.spriteList,
  // src/game/subsys/building.js keepSpriteList): restored here.
  const kept = opts.drawn && opts.drawn.spriteList;
  if (kept) {
    m.set(S(0xf4978), kept.list);
    m.set(S(0xf55fa), kept.chain);
    m.w32(S(0xf4010), kept.f4010);
    m.w32(S(0xf401c), kept.f401c);
    m.w8(S(0x10cc16), kept.b10cc16);
  } else if (g.d(0x11eab4) !== 0) amb(0x270e6, S(0xf4978), 'sprite list reused by the building panel');

  // Panels (src/render/panel.js): the displayed panel area equals the loop-head buffers only if
  // nothing wrote them after the panel copy 0x2e5df of the last pass. Detectable violations:
  // - the copy shifts the full-copy flag 0x12e9ee and (single player) the lower-panel flag
  //   0x12e9e6 on every call, on both of its paths, and both are only ever set to 3, so 3
  //   at the loop head was set after the copy: the panel init
  //   0x2d70e (keyboard commands after swap_wait), which also reloads the buffers. The strip
  //   flags 0x12e9e7..ed stay 3 legitimately after a full-copy pass (not shifted on that path);
  // - with the building panel open and the second speech block busy, FUN_00036b19 calls the
  //   face drawer again after the copy (0x36c28..0x36c47), with face state block 0 selected
  //   (0x2cc10) and [0xff352] = 0: speech states 1/2 write low-res scope rows into the main
  //   panel at +0x3f1, which no copy of that pass transfers. Its state dword is 0x129d94 of
  //   block 0, i.e. 0x129dd5 while block 1 is selected (as at every loop head, 0x2cbf7).
  for (const a of [0x12e9e6, 0x12e9ee]) {
    if (g.b(a) > 1) amb(0x2e5df, S(a), `panel copy flag ${g.b(a)} at the loop head (set after the copy)`);
  }
  {
    const st0 = g.d(0x129d8c) === 1 ? 0x129dd5 : 0x129d94;
    if (g.d(0x11eab4) !== 0 && g.d(st0) !== 0) amb(0x36c31, S(st0), 'face drawn into the main panel after the copy');
  }

  // draw_drag_box 0x68a38 (drawn iff [0xff37c] != 0 at the loop head: only check_drag_box and
  // the click handler change it, both before the draw) ends its polyline with DEC/AND 3 of
  // the dash phase 0x13c6fe (0x80508); show_current_order's path drawing, the other polyline,
  // is gated. [static]
  if (g.b(0xff37c) !== 0) m.w8(S(0x13c6fe), (m.u8(S(0x13c6fe)) + 1) & 3);

  return { mem: copy, ambiguous };
}
