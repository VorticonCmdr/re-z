// Levels 9..12 of the long runs (tests/unit/frameslong.js): one file per planet group so that `node --test` runs them in parallel.
import { defineLevelTests } from './frameslong.js';
defineLevelTests([9, 10, 11, 12]);
