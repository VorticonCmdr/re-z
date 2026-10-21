// Levels 5..8 of the long runs (tests/unit/frameslong.js): one file per planet group so that `node --test` runs them in parallel.
import { defineLevelTests } from './frameslong.js';
defineLevelTests([5, 6, 7, 8]);
