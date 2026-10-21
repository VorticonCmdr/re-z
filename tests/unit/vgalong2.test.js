// Levels 5..8 of the long runs (tests/unit/vgalong.js): one file per planet group so that `node --test` runs them in parallel.
import { defineLevelTests } from './vgalong.js';
defineLevelTests([5, 6, 7, 8]);
