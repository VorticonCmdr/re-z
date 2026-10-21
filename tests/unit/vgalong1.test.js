// Levels 1..4 of the long runs (tests/unit/vgalong.js): one file per planet group so that `node --test` runs them in parallel.
import { defineLevelTests } from './vgalong.js';
defineLevelTests([1, 2, 3, 4]);
