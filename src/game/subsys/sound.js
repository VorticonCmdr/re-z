// Sample playback layer of ZED.EXE (Watcom C, 0x22780..0x22c1b) and the Miles (AIL) boundary.
//
// Every Miles call goes through ../ail.js (one contract for the whole port: the ported sample
// library, the HDIGDRIVER facts and the environment provider g.env.audio; see that file).
import { ail } from '../ail.js';

const N_CHANNELS = 0x11de82; // dword: number of sample channels
const SOUND_ON = 0x11de54; // dword: digital sound enabled
const CH_HANDLE = 0x1e47ac; // channel table, 12-byte entries: +0 HSAMPLE, +4 priority
const CH_PRIO = 0x1e47b0;
const SAMPLES = 0x1e1028; // sample table, 0x30-byte entries (250)
const DIG = 0x1e4888; // HDIGDRIVER

const handle = (g, ch) => g.d(CH_HANDLE + ch * 12);

// FUN_00022b1e: is channel `ch` free (no sample, or SMP_DONE)? -> 1/0
export function channelFree(g, ch) {
  if (g.d(SOUND_ON) === 0) return 1;
  const h = handle(g, ch);
  if (h === 0) return 1;
  return ail(g, 'AIL_sample_status', h) === 2 ? 1 : 0;
}

// FUN_000226e9: pick a channel for a sample of priority `prio` (signed dwords) or -1
export function findChannel(g, prio) {
  const n = g.d(N_CHANNELS) | 0;
  for (let i = 0; i < n; i++) if (channelFree(g, i)) return i;
  for (let i = 0; i < n; i++) {
    if (channelFree(g, i)) return i;
    if (!((g.d(CH_PRIO + i * 12) | 0) > (prio | 0))) return i;
  }
  return -1;
}

// FUN_00022930: stop and release the sample of channel `ch`
export function stopChannel(g, ch) {
  if (g.d(SOUND_ON) === 0) return;
  if ((ch | 0) < 0 || (ch | 0) >= (g.d(N_CHANNELS) | 0)) return;
  const h = handle(g, ch);
  if (h === 0) return;
  ail(g, 'AIL_end_sample', h);
  ail(g, 'AIL_release_sample_handle', handle(g, ch));
  g.setd(CH_HANDLE + ch * 12, 0);
  g.setd(CH_PRIO + ch * 12, 0);
}

// FUN_00022780: start sample `id`; returns the channel (EAX) or -1 (0xffffffff)
export function playSample(g, id) {
  id |= 0;
  if (g.d(SOUND_ON) === 0) return -1;
  if (id < 0 || id >= 0xfa) return -1;
  const rec = SAMPLES + id * 0x30;
  if (g.d(rec) === 0) return -1;
  const ch = findChannel(g, g.d(rec + 0xc));
  if (ch === -1) return -1;
  g.setd(0x10cc06, ch === 0 ? 0x10 : 0x1000);
  stopChannel(g, ch);
  const h = ail(g, 'AIL_allocate_sample_handle', g.d(DIG));
  if (h === 0) g.unsupported(0x2282d, 'fatal sound error -8 (FUN_0002364c: no sample handle)');
  ail(g, 'AIL_init_sample', h);
  g.setd(CH_HANDLE + ch * 12, h);
  g.setd(CH_PRIO + ch * 12, g.d(rec + 0xc));
  ail(g, 'AIL_set_sample_address', h, g.d(rec), g.d(rec + 8));
  ail(g, 'AIL_set_sample_pan', h, 0x40);
  ail(g, 'AIL_set_sample_volume', h, g.d(rec + 0x1c));
  ail(g, 'AIL_set_sample_playback_rate', h, g.d(rec + 0x18));
  if (g.d(rec + 0x10) === 0) ail(g, 'AIL_set_sample_type', h, 0, 0);
  else ail(g, 'AIL_set_sample_type', h, 2, 0);
  if (g.d(rec + 0x14) !== 0) ail(g, 'AIL_set_sample_loop_count', h, (g.d(rec + 0x14) + 1) >>> 0);
  ail(g, 'AIL_start_sample', h);
  return ch;
}

// FUN_00022b87: set the volume of channel `ch` (its HSAMPLE, when sound is on)
export function setChannelVolume(g, ch, v) {
  if (g.d(SOUND_ON) === 0) return;
  const h = handle(g, ch | 0);
  if (h === 0) return;
  ail(g, 'AIL_set_sample_volume', h, v >>> 0);
}

// FUN_00022bd0: set the pan of channel `ch` from a 0..255 screen position
export function setChannelPan(g, ch, x) {
  if (g.d(SOUND_ON) === 0) return;
  const h = handle(g, ch);
  if (h === 0) return;
  ail(g, 'AIL_set_sample_pan', h, (x | 0) >> 1);
}

// FUN_000456fe: AL = channel from playSample (0xff = none); pan from the screen x 0x13c96e
export function panToScreenX(g, al) {
  al &= 0xff;
  if (al === 0xff) return;
  let dx = g.sw(0x13c96e);
  if (dx < 0) dx = 0;
  if (dx >= 0x100) dx = 0xff;
  setChannelPan(g, al & 3, dx);
}

// FUN_00082d00 for the registers of the particle loop (src/game/subsys/particles.js g.pAx / g.pBx: null = not known): the x
// test needs AX, the y test BX; an unknown register that decides stops (site)
export function nearViewRegs(g, ax, bx, site) {
  if (ax === null || ax === undefined) { g.unsupported(site, 'FUN_00082d00 with the AX of the particle loop unknown'); return false; }
  const x = ((ax - g.w(0xf3f60)) << 16) >> 16;
  if (x < -0x30) return false;
  if (x > (((g.w(0xf4104) + 0x20) << 16) >> 16)) return false;
  g.setw(0x13c96e, x & 0xffff);
  if (bx === null || bx === undefined) { g.unsupported(site, 'FUN_00082d00 with AX in the view and the BX of the particle loop unknown (a draw call left it)'); return false; }
  // BX may be a list of candidates (the sprite blitter's two possible results): the answer must be the same for all
  const answers = new Set((Array.isArray(bx) ? bx : [bx]).map((b) => {
    const y = ((b - g.w(0xf3f64)) << 16) >> 16;
    return y >= -0x30 && y <= (((g.w(0xf4108) + 0x20) << 16) >> 16);
  }));
  if (answers.size > 1) { g.unsupported(site, 'FUN_00082d00: the candidates of BX after a sprite call give different answers'); return false; }
  return answers.has(true);
}

// FUN_00082d00: is the map pixel (ax, bx) near the view? CF clear = yes. Writes the screen x
// to 0x13c96e as soon as x passes (also when y then fails).
export function nearView(g, ax, bx) {
  const x = ((ax - g.w(0xf3f60)) << 16) >> 16;
  const y = ((bx - g.w(0xf3f64)) << 16) >> 16;
  if (x < -0x30) return false;
  if (x > (((g.w(0xf4104) + 0x20) << 16) >> 16)) return false;
  g.setw(0x13c96e, x & 0xffff);
  if (y < -0x30) return false;
  if (y > (((g.w(0xf4108) + 0x20) << 16) >> 16)) return false;
  return true;
}

