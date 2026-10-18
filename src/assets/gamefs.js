// Logical file system over the user's original Z files.
// Two roots, mirroring the original install:
//   hd: the installed game directory (game/Z: SPRITES.RSC, DOOR.PAC, AUDIO/...)
//   cd: the CD image (Z/MAIN.PAC, Z/LEVELS.DAT, Z/LEVELnn/*, CUTS/*)
// A provider implements: has(root, path) -> bool, read(root, path) -> Promise<Uint8Array>.
import { Jmp2 } from '../formats/jmp2.js';

export class GameFS {
  constructor(provider) {
    this.p = provider;
    this.pacs = new Map();
  }
  async init() {
    for (const name of ['MAIN.PAC', 'WARDATA.PAC']) {
      if (this.p.has('cd', 'Z/' + name)) this.pacs.set(name, new Jmp2(await this.p.read('cd', 'Z/' + name)));
    }
    if (!this.pacs.has('MAIN.PAC')) throw new Error('MAIN.PAC not found on the CD image');
    return this;
  }
  async hd(path) {
    return this.p.read('hd', path);
  }
  async cd(path) {
    return this.p.read('cd', path);
  }
  hasHd(path) {
    return this.p.has('hd', path);
  }
  hasCd(path) {
    return this.p.has('cd', path);
  }
  // Resolution order of ZED.EXE FUN_00043bea: JMP2 main.pac, then (language) wardata.pac,
  // then the loose file in the current data directory.
  async load(name, dirs = []) {
    for (const pac of this.pacs.values()) if (pac.has(name)) return pac.get(name);
    for (const [root, dir] of dirs) {
      const p = dir ? dir + '/' + name : name;
      if (this.p.has(root, p)) return this.p.read(root, p);
    }
    throw new Error(`file not found: ${name} (searched PACs and ${dirs.map((d) => d.join(':')).join(', ')})`);
  }
  levelDirs(level) {
    const n = String(level).padStart(2, '0');
    return [['cd', `Z/LEVEL${n}`], ['cd', 'Z'], ['hd', '']];
  }
}
