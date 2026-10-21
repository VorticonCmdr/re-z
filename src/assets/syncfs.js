// Synchronous file access for the translated game code. The original opens files by name
// after selecting a directory by index (FUN_00011cb3: HD install dir, CD Z dir, CD level dir
// "\levelNN", ...). Every data file name the game uses exists in exactly one location of the
// supported edition (asserted by tests/unit/syncfs.test.js), so a fixed search order delivers
// the same bytes as the original's directory switching.
// sound drivers, launchers and the launcher's per-device driver configs are not game data
const SKIP = /\.(EXE|DIG|MDI|PIF|ICO|LST|INI|BAT)$|^(SB16|MT32|SC55)\//i;

// the films the front end plays (English edition: language letter E): the intro (E_LOGO.JV,
// E_INTRO.JV) and level 1's briefing (E_INTRO2.JV, with Scenes on), loaded whole: the player
// reads them during play (about 36 MB)
const FRONT_END_CUTSCENES = ['E_LOGO.JV', 'E_INTRO.JV', 'E_INTRO2.JV'];

export class SyncFS {
  constructor() {
    this.hd = new Map(); // upper-case relative path -> bytes
    this.cd = new Map();
  }
  static async preload(gamefs, provider) {
    const s = new SyncFS();
    const p = provider || gamefs.p;
    s.provider = p;
    for (const path of p.roots.hd.keys()) {
      if (SKIP.test(path) && !/AFX\.LST$|DFX\.LST$|[A-Z]FX\.LST$/i.test(path)) continue;
      s.hd.set(path.toUpperCase(), await p.read('hd', path));
    }
    for (const path of p.roots.cd.keys()) {
      if (!path.toUpperCase().startsWith('Z/')) continue; // cutscenes (CUTS/*.JV) are streamed separately
      s.cd.set(path.toUpperCase(), await p.read('cd', path));
    }
    const cd = p.roots.cd;
    for (const name of FRONT_END_CUTSCENES) {
      const key = 'CUTS/' + name;
      if (cd.has(key)) s.cd.set(key, await p.read('cd', key));
    }
    return s;
  }
  // CUTS/<name> films not preloaded (the level end's films, which depend on the level): fetched
  // before the code that plays them runs (names: upper-case base names such as 'E_INTRO3.JV')
  async loadCutscenes(names) {
    const cd = this.provider.roots.cd;
    for (const name of names) {
      const key = 'CUTS/' + name.toUpperCase();
      if (this.cd.has(key)) continue;
      const real = [...cd.keys()].find((k) => k.toUpperCase() === key);
      if (real) this.cd.set(key, await this.provider.read('cd', real));
    }
  }
  // name: as the game passes it (case-insensitive, may contain a leading path); level: 1..40
  find(name, level = 0) {
    const n = name.replace(/\\/g, '/').replace(/^.*\//, '').toUpperCase();
    const lv = 'Z/LEVEL' + String(level).padStart(2, '0') + '/' + n;
    if (level && this.cd.has(lv)) return this.cd.get(lv);
    if (this.cd.has('Z/' + n)) return this.cd.get('Z/' + n);
    if (this.hd.has(n)) return this.hd.get(n);
    if (this.hd.has('AUDIO/' + n)) return this.hd.get('AUDIO/' + n);
    return null;
  }
  // all locations of a bare file name (for the uniqueness check)
  locations(n) {
    const out = [];
    for (const [k, v] of this.cd) if (k.split('/').pop() === n) out.push(['cd', k, v]);
    for (const [k, v] of this.hd) if (k.split('/').pop() === n) out.push(['hd', k, v]);
    return out;
  }
}
