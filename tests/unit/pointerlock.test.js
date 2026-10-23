// Pointer lock (full screen): the locked pointer's relative movement becomes the original's
// absolute driver position, clamped to the canvas; without the lock positions come from the client
// coordinates as before.
import test from 'node:test';
import assert from 'node:assert/strict';

function setup() {
  const listeners = {};
  const docL = {};
  globalThis.document = {
    pointerLockElement: null,
    hidden: false,
    addEventListener: (t, f) => { (docL[t] ||= []).push(f); },
  };
  const canvas = {
    addEventListener: (t, f) => { listeners[t] = f; },
    getBoundingClientRect: () => ({ left: 100, top: 50, width: 1280, height: 800 }), // 2x
    setPointerCapture() {}, focus() {},
  };
  const events = [];
  return { listeners, docL, canvas, events, target: () => ({ mouseEvent: (...a) => events.push(a), keyEvent() {} }) };
}

test('unlocked: client coordinates map to canvas pixels', async () => {
  const { attachInput } = await import('../../src/ui/input.js');
  const s = setup();
  attachInput(s.canvas, s.target);
  s.listeners.pointermove({ clientX: 100 + 640, clientY: 50 + 400 });
  assert.deepEqual(s.events.at(-1), [1, 0, 320, 200]);
});

test('locked: movement moves a virtual cursor, clamped to the canvas', async () => {
  const { attachInput } = await import('../../src/ui/input.js');
  const s = setup();
  const inp = attachInput(s.canvas, s.target);
  s.listeners.pointermove({ clientX: 100 + 640, clientY: 50 + 400 }); // (320,200)
  document.pointerLockElement = s.canvas;
  s.docL.pointerlockchange.forEach((f) => f());
  assert.equal(inp.locked, true);
  s.listeners.pointermove({ movementX: 20, movementY: -10, clientX: 5, clientY: 5 }); // 2x canvas: 10 / -5
  assert.deepEqual(s.events.at(-1), [1, 0, 330, 195]);
  s.listeners.pointermove({ movementX: 100000, movementY: 100000 });
  assert.deepEqual(s.events.at(-1), [1, 0, 639, 399]);
  s.listeners.pointermove({ movementX: -100000, movementY: -100000 });
  assert.deepEqual(s.events.at(-1), [1, 0, 0, 0]);
  // a click uses the virtual position
  s.listeners.pointerdown({ preventDefault() {}, pointerId: 1, button: 0, buttons: 1, clientX: 999, clientY: 999 });
  assert.deepEqual(s.events.at(-1), [2, 1, 0, 0]);
  // lock released: client coordinates again
  document.pointerLockElement = null;
  s.docL.pointerlockchange.forEach((f) => f());
  s.listeners.pointermove({ clientX: 100 + 128, clientY: 50 + 80 });
  assert.deepEqual(s.events.at(-1), [1, 1, 64, 40]);
});

test('negative control: ignoring the lock would give the client position', async () => {
  const { attachInput } = await import('../../src/ui/input.js');
  const s = setup();
  attachInput(s.canvas, s.target);
  document.pointerLockElement = s.canvas;
  s.docL.pointerlockchange.forEach((f) => f());
  s.listeners.pointermove({ movementX: 20, movementY: 0, clientX: 100 + 640, clientY: 50 + 400 });
  assert.notDeepEqual(s.events.at(-1), [1, 0, 320, 200]);
});
