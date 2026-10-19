// Frame-stepped code paths. The front end (publisher picture, films, menus) waits for frames in
// loops the player watches; those functions are generators that yield once per frame, just
// before the frame wait (retrace wait, swap or film clock), so a host can present the picture and
// return to its event loop. The frame wait itself still runs inside the translated code and calls
// g.env.frame (time and input, src/game/boot-input.js), exactly as in the synchronous run.
// Yielded values name the wait: 'retrace', 'swap', 'film', 'tick'.
//
// drive(it): run a generator to its end without stopping (the headless boot, the tests, the
// replays); the code runs exactly as before the conversion.
export function drive(it) {
  for (;;) {
    const s = it.next();
    if (s.done) return s.value;
  }
}
