// Levels 1..4 of the long runs (tests/unit/frameslong.js): one file per planet group so that `node --test` runs them in parallel.
import { defineLevelTests } from './frameslong.js';
defineLevelTests([1, 2, 3, 4]);
