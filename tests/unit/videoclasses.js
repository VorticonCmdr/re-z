// The environment classes of the long video runs: INGAME_CLASSES plus the stubbed-Miles / blitter bytes that long runs reach (as
// tests/unit/economy.test.js): the looped samples' channel bytes 0x11d730..0x11d73b, the speech countdown 0x11d630, the atmosphere counters
// 0x13c96e, and [0x136354] (ESI at FUN_0004fb02: what the sprite blitter left in ESI). Adding them to INGAME_CLASSES leaves the counts of the
// base classes unchanged; BASE_NAMES are the classes whose counts the fixtures store.
import { INGAME_CLASSES } from './levels.js';

const D3 = 0x1fe000;
export const BASE_NAMES = Object.keys(INGAME_CLASSES).filter((k) => k !== 'speechStub' && k !== 'scratchEsi');
INGAME_CLASSES.speechStub = [[0x11d630 + D3, 0x11d631 + D3], [0x11d730 + D3, 0x11d73c + D3], [0x13c96e + D3, 0x13c970 + D3]];
INGAME_CLASSES.scratchEsi = [[0x136354 + D3, 0x136358 + D3]];
export const ALL_NAMES = Object.keys(INGAME_CLASSES);
