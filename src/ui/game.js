// In-game browser loop: drives a Session (src/host/session.js) at the original's pace and
// presents the playfield. Strict: an untranslated original path stops the loop with a
// diagnostic (nothing is approximated silently).
import { buildMemory } from '../game/image.js';
import { Session, TICK_MS } from '../host/session.js';
import { Presenter } from '../render/present.js';

// Dev only until the boot path is ported: the memory at the first main-loop head of level 1,
// captured in DOSBox (served by the Vite dev server from local/, never bundled).
export async function devStartState(fs) {
  const r = await fetch('/__dev/level_start.bin');
  if (!r.ok) return null;
  const { mem } = buildMemory(await fs.hd('ZED.EXE'));
  mem.set(0x2ce000, new Uint8Array(await r.arrayBuffer()));
  return mem;
}

// INT 33h button state for a DOM button mask (left = 1, right = 2)
const driverButtons = (b) => (b & 1) | ((b & 2) ? 2 : 0);

export function runGame(canvas, mem, { onError, onStatus, strict = true } = {}) {
  const session = new Session(mem, { strict });
  session.dacFromFadeState();
  const presenter = new Presenter(canvas, session.render());
  presenter.present();

  // pointer -> INT 33h driver events (screen pixel * 4 in game); press/release keep order
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return [Math.max(0, Math.min(639, Math.floor((e.clientX - r.left) * 640 / r.width))),
      Math.max(0, Math.min(399, Math.floor((e.clientY - r.top) * 400 / r.height)))];
  };
  let buttons = 0;
  canvas.addEventListener('pointermove', (e) => { const [x, y] = pos(e); session.mouseEvent(1, buttons, x, y); });
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = pos(e);
    buttons = driverButtons(e.buttons);
    session.mouseEvent(e.button === 2 ? 8 : 2, buttons, x, y);
  });
  canvas.addEventListener('pointerup', (e) => {
    const [x, y] = pos(e);
    buttons = driverButtons(e.buttons);
    session.mouseEvent(e.button === 2 ? 16 : 4, buttons, x, y);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // 70 Hz clock: a pass runs once the ticks it waits for have elapsed (swap_wait)
  let last = performance.now();
  let ticks = 0;
  let stopped = false;
  const frame = (now) => {
    if (stopped) return;
    ticks += (now - last) / TICK_MS;
    last = now;
    try {
      const need = session.ticksPerPass();
      if (ticks >= need) {
        const n = Math.floor(ticks);
        ticks -= n;
        session.addTicks(n);
        session.pass();
        session.render();
        presenter.present();
        if (onStatus) onStatus(session);
      }
    } catch (err) {
      stopped = true;
      if (onError) onError(err, session);
      return;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return { session, stop: () => { stopped = true; } };
}
