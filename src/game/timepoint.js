// Time points: static addresses the translated code passes where a recorded environment can
// place what the original took asynchronously before that point (70 Hz ticks, PIT interrupts,
// keyboard and mouse interrupts). The DOSBox replays (tests/unit/quitreplay.js) record a stop
// at each of these addresses and deliver everything logged up to it; other environments do
// not define `timing.at` and nothing happens.
export function timePoint(g, site, arg) {
  const t = g.env && g.env.timing;
  if (t && t.at) t.at(g, site, arg);
}

// The game's 70 Hz callback is released as a Miles timer (AIL_release_timer_handle): no tick
// reaches the game after this until it is started again.
export function timerStop(g) {
  const t = g.env && g.env.timing;
  if (t && t.timerStop) t.timerStop(g);
}

// AIL_delay(n) (0x9ffa7 -> 0xacad5): n vertical retraces polled on port 0x3da. A recorded
// environment places the ticks of the whole delay at its RET (0xacb11); otherwise each
// retrace is one frame of the environment (src/game/boot-input.js).
export function ailDelay(g, n) {
  const t = g.env && g.env.timing;
  if (t && t.at) { t.at(g, 0xacb11); return; }
  for (let i = 0; i < (n >>> 0); i++) if (g.env.frame) g.env.frame(g);
}
