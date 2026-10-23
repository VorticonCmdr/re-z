// Full screen with the mouse locked to the game canvas (multi-monitor setups: the OS cursor
// cannot leave the game). Host-only; the simulation never sees it. attachInput turns the locked
// pointer's relative movement into the original's absolute driver position.
//
// Button or Alt+Enter toggles. Esc leaves pointer lock and full screen in browsers; where the
// Keyboard Lock API exists (Chromium) Esc is delivered to the game in full screen instead (it is the
// game's own quit key) and holding Esc leaves full screen.
export function attachFullscreen({ wrap, canvas, button }) {
  const doc = document;
  if (!doc.fullscreenEnabled) { button.hidden = true; return null; }
  const fullscreen = () => doc.fullscreenElement === wrap;
  const lockPointer = () => {
    try {
      const p = canvas.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => { const q = canvas.requestPointerLock(); if (q && q.catch) q.catch(() => {}); });
    } catch (_) { /* the click handler below retries from a user gesture */ }
  };
  const lockKeys = async () => {
    try { if (navigator.keyboard && navigator.keyboard.lock) await navigator.keyboard.lock(['Escape']); } catch (_) { /* optional */ }
  };
  const enter = async () => {
    try { await wrap.requestFullscreen({ navigationUI: 'hide' }); } catch (_) { return; }
    await lockKeys();
    lockPointer();
  };
  const leave = () => {
    if (doc.pointerLockElement) doc.exitPointerLock();
    if (fullscreen()) doc.exitFullscreen().catch(() => {});
  };
  const toggle = () => (fullscreen() ? leave() : enter());
  button.addEventListener('click', () => { toggle(); canvas.focus(); });
  doc.addEventListener('fullscreenchange', () => {
    const on = fullscreen();
    button.textContent = on ? 'Exit full screen' : 'Full screen';
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (!on) {
      if (doc.pointerLockElement) doc.exitPointerLock();
      try { if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock(); } catch (_) { /* optional */ }
    }
    canvas.focus();
  });
  // lock lost (Esc, alt-tab) while still full screen: the next click takes it back
  canvas.addEventListener('pointerdown', () => { if (fullscreen() && doc.pointerLockElement !== canvas) lockPointer(); });
  doc.addEventListener('keydown', (e) => {
    if (e.altKey && e.code === 'Enter') { e.preventDefault(); e.stopPropagation(); toggle(); }
  }, true);
  return { toggle, enter, leave, get active() { return fullscreen(); } };
}
