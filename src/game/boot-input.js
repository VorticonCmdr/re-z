// Environment driver for the boot path: time and the user's input as the original receives
// them asynchronously (70 Hz timer callback, keyboard IRQ, mouse driver events), delivered
// synchronously at the frame waits of the translated code (retrace waits, timer waits).
//
// Contract: g.env.frame(g) is called once per frame wait. Each frame advances
// `ticksPerFrame` 70 Hz ticks (timerTick, once the game has started its Miles timer) and
// then delivers the next scripted input:
//   { key: scan }        key press (make code), released at the next frame; it is delivered
//                        only when the game has read the previous key (the key word in the
//                        obj2 copy is 0), i.e. at the game's next key check
//   { mouse: {ax,bx,cx,dx} }  one mouse driver event (input.js mouseEvent)
//   { frames: n }        let n frames pass
// The reference script of the boot capture is BOOT_CAPTURE_SCRIPT (docs/evidence/boot.md).
import { S } from './memory.js';
import { timerTick } from './timer.js';
import { keyEvent, mouseEvent } from './input.js';
import { referenceAil } from './sound.js';

// The boot capture's input (tools/dosbox/capture_boot.py): Esc presses until the menu, then the
// menu clicks Scenes Off (267,118) and New Game (68,62) in menu coordinates (driver units / 8).
// Three Esc presses reach the menu (logo wait, E_logo.jv, E_intro.jv); the capture sent six at
// fixed frame spacing. When the film key arrives decides how much of the film was read: [obs]
// the JV frame counter 0x1e0f98 = 0x55 in call0.out (E_intro read up to frame 85, the key read
// in that frame), and the sound region (JV buffers) then equals the capture byte for byte. The
// E_logo key is taken after 16 frames, after the palette fade-in (palettes 0x1e0303/0x1e066b).
// [obs] DOSBox's driver reported x = 0x224 for the requested 68 * 8 (last event 0xf3ef9 and
// release position 0x1d5a22 in call0.out; y exact): the host-to-driver mapping adds 4 in x. The
// same offset is assumed for the first click (none of its event state survives).
const click = (x, y, when) => [
  { mouse: { ax: 1, bx: 0, cx: x * 8 + 4, dx: y * 8 }, when }, { frames: 2 },
  { mouse: { ax: 2, bx: 1, cx: x * 8 + 4, dx: y * 8 } }, { frames: 2 },
  { mouse: { ax: 4, bx: 0, cx: x * 8 + 4, dx: y * 8 } }, { frames: 2 },
];
// cutscene `scene` ([0x10cc39]) has shown `n` frames (JV frame counter 0x1e0f98, file open)
const jvPlayed = (scene, n) => (g) => g.d(0x10cc39) === scene && g.d(0x11de40) !== 0 && (g.d(0x1e0f98) | 0) >= n;
// the main menu runs: its hot spot table (0x13825c, first left handler 0x54307) is active, the
// pointer is on (0xfe974 = 1, set after the menu screen FUN_00055edf) and the fade-in has
// finished (fader steps 0x1fc3dc = 0; the capture's clicks came after it: 0xff30a = 0 there)
const menuReady = (g) => g.b(0xfe974) === 1 && g.m.u32(S(0x1b10b8) + 0xc) === 0x54307 + 0x20f000 &&
  g.w(0x1fc3dc) === 0;
export function captureScript({ logoKey = 16, introKey = 84, scenesOff = [267, 118], newGame = [68, 62] } = {}) {
  return [
    { key: 0x01 }, { key: 0x01, when: jvPlayed(2, logoKey) }, { key: 0x01, when: jvPlayed(3, introKey) },
    ...click(scenesOff[0], scenesOff[1], menuReady), { frames: 30 }, ...click(newGame[0], newGame[1]),
  ];
}
export const BOOT_CAPTURE_SCRIPT = captureScript();

// `idleLimit`: frames allowed without delivering anything (an event whose condition never comes
// true, or the end of the script: the menus wait for input forever)
export function scriptedInput(script, { ticksPerFrame = 1, idleLimit = 2000 } = {}) {
  const queue = script.map((e) => ({ ...e }));
  let release = null;
  let idle = 0;
  const st = { timer: false, frames: 0, ticks: 0, log: [] };
  return {
    state: st,
    startTimer() { st.timer = true; },
    stopTimer() { st.timer = false; },
    frame(g) {
      st.frames++;
      if (st.timer) for (let i = 0; i < ticksPerFrame; i++) { timerTick(g); st.ticks++; }
      if (release !== null) { keyEvent(g, release | 0x80); release = null; return; }
      if (++idle > idleLimit) {
        throw new Error(`scripted input: ${idleLimit} frames without delivering an event (${queue.length} pending)`);
      }
      const e = queue[0];
      if (!e) return;
      if (e.frames !== undefined) { idle = 0; if (--e.frames <= 0) queue.shift(); return; }
      if (e.when && !e.when(g)) return;
      if (e.key !== undefined) {
        if (g.d(0xf4158) === 0) return; // keyboard handler not installed yet
        const slot = (g.d(0xf4158) + S(0xc00f0)) >>> 0;
        if (g.m.u16(slot) !== 0) return; // previous key not read yet
        keyEvent(g, e.key);
        idle = 0;
        release = e.key;
        st.log.push(['key', e.key, st.frames]);
        queue.shift();
        return;
      }
      if (e.mouse) {
        mouseEvent(g, e.mouse);
        idle = 0;
        st.log.push(['mouse', e.mouse, st.frames]);
        queue.shift();
      }
    },
    pending: () => queue.length,
  };
}

// Miles AIL as seen by the boot path: the reference answers (sound.js) with the streamed
// sample's play position following the environment's frames (rate / 70 bytes per frame from
// the last buffer load).
export function bootAil(input) {
  const a = referenceAil();
  let start = 0;
  let rate = 22050;
  a.AIL_set_sample_playback_rate = (s, r) => { rate = r; return 0; };
  a.AIL_load_sample_buffer = () => { start = input.state.frames; return 0; };
  a.AIL_sample_position = () => Math.trunc(((input.state.frames - start) * rate) / 70);
  return a;
}

// The same driver for the sample layer (subsys/sound.js, g.env.audio): the menu click sounds.
// [obs] the handle is the one AIL_allocate_sample_handle returns (AIL_REFERENCE.sampleHandle);
// a started sample reports SMP_PLAYING (4) until released, so a second click sound takes the
// next channel. Every channel is released again by the sound shutdown of the New Game path
// (the channel table 0x1e47ac is zero at the start-level call in the capture).
export function bootAudio(a) {
  const playing = new Set();
  const zero = () => 0;
  return {
    allocateSampleHandle: (dig) => a.AIL_allocate_sample_handle(dig),
    releaseSampleHandle: (h) => { playing.delete(h); return 0; },
    endSample: (h) => { playing.delete(h); return 0; },
    startSample: (h) => { playing.add(h); return 0; },
    sampleStatus: (h) => (playing.has(h) ? 4 : 2),
    initSample: zero, setSampleAddress: zero, setSampleLoopCount: zero, setSamplePan: zero,
    setSamplePlaybackRate: zero, setSampleType: zero, setSampleVolume: zero,
  };
}
