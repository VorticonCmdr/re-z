// Branch coverage marks for the rare simulation paths that oracle scenarios are meant to reach: cover('name') counts a visit,
// a test asserts the scenario reached the branch (a scenario that never runs a path proves nothing about it). Dev / test aid:
// the counters live outside the game state, the simulation never reads them.
export const coverage = new Map();
export const cover = (key) => { coverage.set(key, (coverage.get(key) || 0) + 1); };
export const coverageReset = () => coverage.clear();
