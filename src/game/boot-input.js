// Environment driver for the boot path: time and the user's input as the original receives
// them asynchronously (70 Hz timer callback, keyboard IRQ, mouse driver events), delivered
// synchronously at the frame waits of the translated code (retrace waits, timer waits).
//
// Contract: g.env.frame(g) is called once per frame wait. Each frame advances
// `ticksPerFrame` 70 Hz ticks once the game's callback runs as a Miles timer (miles.gameTick:
// the PIT interrupts up to the next game tick, with the Miles services in between: the sample
// mixer and the XMIDI sequencer) and then delivers the next scripted input:
//   { key: scan }        key press (make code), released at the next frame; it is delivered
//                        only when the game has read the previous key (the key word in the
//                        obj2 copy is 0), i.e. at the game's next key check
//   { mouse: {ax,bx,cx,dx} }  one mouse driver event (input.js mouseEvent)
//   { frames: n }        let n frames pass
// The reference script of the boot capture is BOOT_CAPTURE_SCRIPT (docs/evidence/boot.md).
import { S } from './memory.js';
import { gameTick } from './miles.js';
import { keyEvent, mouseEvent } from './input.js';
import { referenceAudio, AIL_REFERENCE } from './ail.js';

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

// Back in the menu after leaving a level: New Game as soon as the menu is ready (Scenes is still
// off: the option persists)
export function newGameScript({ newGame = [68, 62] } = {}) {
  return click(newGame[0], newGame[1], menuReady);
}

// `idleLimit`: frames allowed without delivering anything (an event whose condition never comes
// true, or the end of the script: the menus wait for input forever)
export function scriptedInput(script, { ticksPerFrame = 1, idleLimit = 2000 } = {}) {
  const queue = script.map((e) => ({ ...e }));
  let release = null;
  let idle = 0;
  const st = { frames: 0, ticks: 0, log: [] };
  return {
    state: st,
    frame(g) {
      st.frames++;
      if (tickRunning(g)) for (let i = 0; i < ticksPerFrame; i++) { gameTick(g); st.ticks++; }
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

// the game's 70 Hz callback 0x6e84c is a running Miles timer (timer table 0x1440cc/0x14410c)
function tickRunning(g) {
  for (let o = 0; o < 0x3c; o += 4) {
    if (g.d(0x1440cc + o) === S(0x6e84c) && g.d(0x14410c + o) === 2) return true;
  }
  return false;
}

// The Miles environment of the boot path: referenceAudio (XMIDI answers, the sound card's DMA
// clock, driver call sinks) plus the driver loaders and the INT 8 hooks.
//   installDriver(kind): what AIL_install_DIG_INI / AIL_install_MDI_INI's loaders built in the
//     reference run [obs: boot call0.out]: status 0, HDIGDRIVER 0x19f1b8 ([0x1e4888]) with
//     descriptor 0x19f188, HMDIDRIVER 0x19f430 ([0x1e4890]) with descriptor 0x19f248 (the
//     driver list 0x1fe158); the structures' facts are ail.js REFERENCE_DIG / REFERENCE_MDI.
//   heldDosFile: the installed drivers keep one DOS file open (handle 6 from the first start-up
//     on [obs: the loaders after it get 7]).
export const BOOT_DRIVERS = { dig: { driver: 0x19f1b8, descriptor: 0x19f188 }, mdi: { driver: 0x19f430, descriptor: 0x19f248 } };
// The MIDI driver's loader reads the file the DRIVER line of MDI.INI names (SBPRO2.MDI in the
// reference install) into the C heap at 0x404040 [obs: quit120 at 0x55e16 after the front end's
// re-install: 16485 of the file's bytes from +8 there, the others are the sequence records'
// +0/+4 the library writes; in the level dumps the bytes no sequence field overwrites are still
// the file's]. The driver files are not part of the preloaded game files (src/assets/syncfs.js),
// so the host passes the bytes: bootAudio(p, withMdiImage(bytes)).
// The same heap block holds the MIDI sequence records; the uninstall frees it and the Watcom
// run-time's free writes its free-list links (the list head 0x402028, twice) over the first
// record's +0 / +4 [obs: quit120 stop 642, AIL_end_sequence after AIL_shutdown: the record
// reads 0x402028 0x402028, so the end takes its stop path (two AIL_stop_sequence calls follow,
// return addresses 0xb251c and 0xb1f5f)].
export const MDI_IMAGE_ADDR = 0x404040;
export function withMdiImage(data, drivers = BOOT_DRIVERS) {
  return { ...drivers, mdi: { ...drivers.mdi, image: { addr: MDI_IMAGE_ADDR, data },
    freed: [[MDI_IMAGE_ADDR, 0x402028], [MDI_IMAGE_ADDR + 4, 0x402028]] } };
}
export function bootAudio(p = AIL_REFERENCE, drivers = BOOT_DRIVERS) {
  const zero = () => 0;
  return {
    ...referenceAudio(p),
    installDriver: (kind) => ({ status: 0, ...drivers[kind] }),
    uninstallDriver: zero,
    uninstallWrites: (desc) => {
      for (const k of ['dig', 'mdi']) if (drivers[k].descriptor === desc && drivers[k].freed) return drivers[k].freed;
      return [];
    },
    setTimerVector: zero,
    restoreTimerVector: zero,
    heldDosFile: true,
  };
}
