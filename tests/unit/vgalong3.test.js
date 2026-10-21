// Levels 9..12 of the long runs (tests/unit/vgalong.js): one file per planet group so that `node --test` runs them in parallel.
import { defineLevelTests } from './vgalong.js';
defineLevelTests([9, 10, 11, 12]);
