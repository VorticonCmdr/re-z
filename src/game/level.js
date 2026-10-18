// Level initialisation: ZED.EXE FUN_0005637a (start a level: load its files) and the code from
// 0x56018 to the main-loop head 0x14741 (set up the level state, spawn the starting forces).
// Static addresses in comments; see docs/evidence/level-init.md for the call classification.

// FUN_0005637a, single-player path. Returns at the point where the original jumps to 0x56018.
export function loadLevel(g) {
  g.unsupported(0x5637a, 'not yet translated');
}

// 0x56018 .. 0x14741
export function startLevel(g) {
  g.unsupported(0x56018, 'not yet translated');
}
