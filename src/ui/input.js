// Browser pointer and keyboard -> the original's input contract (INT 33h driver events in canvas
// pixels, INT 9 scan codes), shared by the level loop and the whole-game flow. The simulation
// stays DOM-free: this only calls target().mouseEvent / keyEvent in the order things happened.
//
//  - positions are NOT clamped here: while a button is down the pointer is captured and moves
//    outside the canvas keep arriving; the Session / HostInput clamp to the driver range and the
//    Session re-bases the pointer after the game's INT 33h/4 warp (right-button drag scroll);
//  - the context menu is suppressed (right button), the pointer capture is dropped with the
//    last button;
//  - pointer lock (full screen on a multi-monitor setup): the OS cursor is captured, so the position
//    is a virtual cursor in canvas pixels moved by the events' movementX/Y and clamped to the canvas;
//  - when the page loses focus or is hidden, held keys get their break codes and held buttons
//    their release events (no stuck Ctrl/Shift, no stuck drag).
import { scanCodes } from '../host/keyboard.js';

const driverButtons = (b) => (b & 1) | ((b & 2) ? 2 : 0);

export function attachInput(canvas, target) {
  let locked = false;
  let virt = [0, 0]; // the virtual cursor while the pointer is locked (canvas pixels, fractional)
  const pos = (e) => {
    if (locked) return [Math.floor(virt[0]), Math.floor(virt[1])];
    const r = canvas.getBoundingClientRect();
    return [Math.floor((e.clientX - r.left) * 640 / r.width), Math.floor((e.clientY - r.top) * 400 / r.height)];
  };
  let buttons = 0;
  let last = [0, 0];
  const held = new Set(); // KeyboardEvent.code of the keys the game saw pressed
  const move = (e) => {
    // coalesced events carry the intermediate positions; the game sees all of them in order
    const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const c of evs.length ? evs : [e]) {
      if (locked) {
        const r = canvas.getBoundingClientRect();
        virt = [Math.min(639, Math.max(0, virt[0] + c.movementX * 640 / r.width)),
          Math.min(399, Math.max(0, virt[1] + c.movementY * 400 / r.height))];
      }
      last = pos(c);
      target().mouseEvent(1, buttons, last[0], last[1]);
    }
  };
  document.addEventListener('pointerlockchange', () => {
    const now = document.pointerLockElement === canvas;
    if (now && !locked) virt = [last[0] + 0.5, last[1] + 0.5];
    locked = now;
  });
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    canvas.focus();
    if (!locked) canvas.setPointerCapture(e.pointerId);
    last = pos(e);
    buttons = driverButtons(e.buttons);
    target().mouseEvent(e.button === 2 ? 8 : 2, buttons, last[0], last[1]);
  });
  canvas.addEventListener('pointerup', (e) => {
    last = pos(e);
    buttons = driverButtons(e.buttons);
    target().mouseEvent(e.button === 2 ? 16 : 4, buttons, last[0], last[1]);
  });
  canvas.addEventListener('pointercancel', () => releaseAll());
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  const key = (down) => (e) => {
    const codes = scanCodes(e.code, down);
    if (codes.length === 0) return;
    e.preventDefault();
    if (down) held.add(e.code); else held.delete(e.code);
    for (const c of codes) target().keyEvent(c);
  };
  canvas.addEventListener('keydown', key(true));
  canvas.addEventListener('keyup', key(false));
  function releaseAll() {
    for (const code of held) for (const c of scanCodes(code, false)) target().keyEvent(c);
    held.clear();
    if (buttons & 1) { buttons &= ~1; target().mouseEvent(4, buttons, last[0], last[1]); }
    if (buttons & 2) { buttons &= ~2; target().mouseEvent(16, buttons, last[0], last[1]); }
  }
  canvas.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
  return { releaseAll, held, get buttons() { return buttons; }, get locked() { return locked; } };
}
