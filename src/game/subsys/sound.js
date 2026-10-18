// Sample playback layer of ZED.EXE (Watcom C, 0x22780..0x22c1b) and the Miles (AIL) boundary.
//
// Environment contract (g.env.audio): every call the game makes into the Miles Sound System
// API is forwarded as `g.env.audio.<name>(...args)` with the original arguments. The values
// that the game reads back are environment inputs:
//   - allocateSampleHandle(dig) -> HSAMPLE (u32). The game stores it in its channel table
//     0x1e47ac, so it must be the value the original driver returned (in the reference setup
//     a pointer into the sound block 0x84c000.., e.g. 0x84c038) for state to stay exact.
//   - sampleStatus(h) -> SMP_* status (2 = SMP_DONE).
// The other calls return nothing the game uses. What Miles does with the call internally
// (its HSAMPLE structures in the sound block) is driver state and is not modelled here.
// Each AIL_* wrapper (0xa0e8d..) increments and decrements the API nesting counter 0x1fc5e4
// (net zero) and, only with the debug log flag 0x1fc5d4 set, writes a trace line to a file.

const N_CHANNELS = 0x11de82; // dword: number of sample channels
const SOUND_ON = 0x11de54; // dword: digital sound enabled
const CH_HANDLE = 0x1e47ac; // channel table, 12-byte entries: +0 HSAMPLE, +4 priority
const CH_PRIO = 0x1e47b0;
const SAMPLES = 0x1e1028; // sample table, 0x30-byte entries (250)
const DIG = 0x1e4888; // HDIGDRIVER

const RETURNS = new Set(['allocateSampleHandle', 'sampleStatus']);

// One AIL_* API call through its wrapper.
export function ail(g, name, ...args) {
  if (g.d(0x1fc5d4) !== 0) g.unsupported(0x1fc5d4, `AIL debug trace log (${name})`);
  const a = g.env.audio;
  if (!a || typeof a[name] !== 'function') {
    g.unsupported('env.audio', `Miles call ${name} has no environment provider`);
    return 0;
  }
  g.setd(0x1fc5e4, g.d(0x1fc5e4) + 1);
  const r = a[name](...args);
  g.setd(0x1fc5e4, g.d(0x1fc5e4) - 1);
  if (RETURNS.has(name)) {
    if (typeof r !== 'number') g.unsupported('env.audio', `${name} returned no value`);
    return r >>> 0;
  }
  return 0;
}

const handle = (g, ch) => g.d(CH_HANDLE + ch * 12);

// FUN_00022b1e: is channel `ch` free (no sample, or SMP_DONE)? -> 1/0
export function channelFree(g, ch) {
  if (g.d(SOUND_ON) === 0) return 1;
  const h = handle(g, ch);
  if (h === 0) return 1;
  return ail(g, 'sampleStatus', h) === 2 ? 1 : 0;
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
  ail(g, 'endSample', h);
  ail(g, 'releaseSampleHandle', handle(g, ch));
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
  const h = ail(g, 'allocateSampleHandle', g.d(DIG));
  if (h === 0) g.unsupported(0x2282d, 'fatal sound error -8 (FUN_0002364c: no sample handle)');
  ail(g, 'initSample', h);
  g.setd(CH_HANDLE + ch * 12, h);
  g.setd(CH_PRIO + ch * 12, g.d(rec + 0xc));
  ail(g, 'setSampleAddress', h, g.d(rec), g.d(rec + 8));
  ail(g, 'setSamplePan', h, 0x40);
  ail(g, 'setSampleVolume', h, g.d(rec + 0x1c));
  ail(g, 'setSamplePlaybackRate', h, g.d(rec + 0x18));
  if (g.d(rec + 0x10) === 0) ail(g, 'setSampleType', h, 0, 0);
  else ail(g, 'setSampleType', h, 2, 0);
  if (g.d(rec + 0x14) !== 0) ail(g, 'setSampleLoopCount', h, (g.d(rec + 0x14) + 1) >>> 0);
  ail(g, 'startSample', h);
  return ch;
}

// FUN_00022bd0: set the pan of channel `ch` from a 0..255 screen position
export function setChannelPan(g, ch, x) {
  if (g.d(SOUND_ON) === 0) return;
  const h = handle(g, ch);
  if (h === 0) return;
  ail(g, 'setSamplePan', h, (x | 0) >> 1);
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

