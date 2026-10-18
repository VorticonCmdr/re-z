// Synchronous file access for the translated game code. The original opens files by name
// after selecting a directory by index (FUN_00011cb3: HD install dir, CD Z dir, CD level dir
// "\levelNN", ...). Every data file name the game uses exists in exactly one location of the
// supported edition (asserted by tests/unit/syncfs.test.js), so a fixed search order delivers
// the same bytes as the original's directory switching.
// sound drivers, launchers and the launcher's per-device driver configs are not game data
const SKIP = /\.(EXE|DIG|MDI|PIF|ICO|LST|INI|BAT)$|^(SB16|MT32|SC55)\//i;

// cutscenes the boot path opens (English edition: language letter E)
const BOOT_CUTSCENES = ['E_LOGO.JV', 'E_INTRO.JV'];
const CUTSCENE_PREFIX = 0x200000;

// a file of which only the first bytes are loaded: `length` is the real size; reading past the
// loaded part throws (dos.js)
function partialFile(data, length) {
  data.partialLength = length;
  return data;
}

export class SyncFS {
  constructor() {
    this.hd = new Map(); // upper-case relative path -> bytes
    this.cd = new Map();
  }
  static async preload(gamefs, provider) {
    const s = new SyncFS();
    const p = provider || gamefs.p;
    for (const path of p.roots.hd.keys()) {
      if (SKIP.test(path) && !/AFX\.LST$|DFX\.LST$|[A-Z]FX\.LST$/i.test(path)) continue;
      s.hd.set(path.toUpperCase(), await p.read('hd', path));
    }
    for (const path of p.roots.cd.keys()) {
      if (!path.toUpperCase().startsWith('Z/')) continue; // cutscenes (CUTS/*.JV) are streamed separately
      s.cd.set(path.toUpperCase(), await p.read('cd', path));
    }
    // the boot intro (E_LOGO.JV, E_INTRO.JV): only the start of each file is read before the
    // player sees the Esc key (header, frame index, first read ring), see jv.js
    const cd = p.roots.cd;
    if (cd.readPrefix) {
      for (const name of BOOT_CUTSCENES) {
        const key = 'CUTS/' + name;
        if (!cd.has(key)) continue;
        const data = await cd.readPrefix(key, CUTSCENE_PREFIX);
        s.cd.set(key, partialFile(data, cd.size(key)));
      }
    }
    return s;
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
