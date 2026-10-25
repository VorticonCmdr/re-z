// The original's crash path as an outcome: what the real game does when it dies, as far as the evidence allows.
//
// The game installs handlers for the CPU exceptions #UD (6), #DE (0), #PF (0xe) and #GP (0xd) through INT 31h/0203h (FUN_000651ee, 0x651fa) and has its own
// fatal-error entry (JMP 0x646f2, used for the programmer's checks such as "Gunner trying to wander off !"). Every one of them stores the registers at
// 0x671a0.. (EAX EBX ECX EDX ESI EDI EBP ESP) and a code byte [0xff330], resets the stack to [0xf4034] and runs FUN_00064a94: free the sound block, switch to
// text mode 3 with the 8x8 font (80 x 50 cells, text page 0xb8000), draw the fatal-error screen (FUN_00064fe7 the frame, FUN_00064ae4 the boxes and texts, with the register dump
// FUN_00064c6c), and wait for a key or a mouse button (FUN_0006eac6, 0x64c5f). A key then continues at 0x5130d: the front end's main menu is entered again (the game is NOT left,
// the level is lost). [static: tools/asmfn.py 0x646f2 0x64a94 0x64ae4 0x64fe7; oracle: tools/oracle/emu_m2.py --exc runs the handlers on the original code, tests/unit/crash.test.js]
//
// This module is the DOM-free outcome: GameCrash carries the code, the registers, the faulting EIP and the 80 x 50 text screen (char | attribute << 8 per cell); the Session
// reports it (`pass()` returns 'crash', session.crash) and the UI shows it. The simulation stops; the continuation at the menu after a key press is not modelled (the whole
// front end would run on the broken state: [static] 0x64ad8 -> JMP 0x5130d).
import { S } from './memory.js';

// the game's own fatal-error entries (static addresses) -> the code byte [0xff330] they store before JMP 0x64a94; the screen's message is the entry (code - 1) of the table at 0x14107c.
// 0x64675 also sets [0x658cb] = 1.
export const ENTRY_CODE = new Map([[0x64597, 0x14], [0x645e1, 0x15], [0x6462b, 0x12], [0x64675, 0xd], [0x646b7, 0xe], [0x646f2, 0xf]]);
// DPMI vector -> [0xff330] (0x6473d: 8, 0x647a0: 9, 0x64803: 0xa, 0x64866: 0xb)
const VECTOR_CODE = new Map([[6, 8], [0, 9], [0xe, 0xa], [0xd, 0xb]]);
export const SCREEN_COLS = 80;
export const SCREEN_ROWS = 50;

// the stack pointer DOS/4GW's exception frame leaves in the handlers' ESP dump (they save ESP at the handler's entry, on the extender's stack, not the faulting one).
// Environment: [obs] DOSBox 0.84 + DOS/4GW, a #GP delivered to the game's handler 0x64866: the register dump shows ESP = 0x3DC (docs/re/NOTES.md "Crashes of the original"); DPMI hosts
// deliver exceptions on one fixed locked stack [static: the DPMI 0.9 contract], so the value is used for every exception (0 = unknown, shown as '?')
export const EXCEPTION_ESP = { value: 0x3dc };

export class GameCrash extends Error {
  constructor(info) {
    super(`the original game crashes: ${info.message}`);
    this.name = 'GameCrash';
    Object.assign(this, info);
  }
}

// the text screen model: cells of the 80 x 50 page at the text buffer [0x67197] (0xb8000); writes beyond it go to the game memory as the original's would
class TextScreen {
  constructor(g) {
    this.g = g;
    this.cells = new Uint16Array(SCREEN_COLS * SCREEN_ROWS);
    this.base = g.d(0x67197);
    this.cols = SCREEN_COLS; // [0xd6864] = BDA word 0x44a after INT 10h AX = 3
    this.page = 0; // [0xd6868] = BDA word 0x44e
  }
  put(addr, word) {
    const i = (addr - this.base) >> 1;
    if (addr >= this.base && i < this.cells.length) this.cells[i] = word;
    else this.g.m.w16(addr, word);
  }
  // FUN_00064d9a: BL = column, BH = row -> the byte offset 2 * column + 2 * row * columns (CBW of the signed bytes)
  offset(bl, bh) {
    const row = (bh << 24) >> 24;
    const col = (bl << 24) >> 24;
    return ((((row * 2) & 0xffff) * this.cols) + col * 2) & 0xffff;
  }
  // FUN_00064fe7: the background and the frames (0x720 = space, attribute 7; 0x1720 white on blue; 0x4720 white on red)
  frame() {
    const c = this.cells, cols = SCREEN_COLS;
    c.fill(0x0720, 0, 0xfa0);
    c.fill(0x1720, 0, 0x50); // row 0
    c.fill(0x1720, 0x1540 / 2, 0x1540 / 2 + 0x50); // row 34
    for (let i = 0; i < 0x23; i++) c[i * cols] = 0x1720; // column 0, rows 0..34
    for (let i = 0; i < 0x23; i++) c[0x9e / 2 + i * cols] = 0x1720; // column 79
    for (let i = 0; i < 0x22; i++) { c[0x4e / 2 + i * cols] = 0x1720; c[0x4e / 2 + 1 + i * cols] = 0x1720; } // columns 39 / 40, rows 0..33
    c.fill(0x4720, 0x1680 / 2, 0x1680 / 2 + 0x50); // row 36
    c.fill(0x4720, 0x1ea0 / 2, 0x1ea0 / 2 + 0x50); // row 49
    for (let i = 0; i < 0xd; i++) c[0x17be / 2 + i * cols] = 0x4720; // column 79, rows 37..49
    for (let i = 0; i < 0xd; i++) { c[0x176e / 2 + i * cols] = 0x4720; c[0x176e / 2 + 1 + i * cols] = 0x4720; } // columns 39 / 40
    for (let i = 0; i < 0xd; i++) c[0x1720 / 2 + i * cols] = 0x4720; // column 0
  }
  // FUN_00064f90: a box of CX x DX cells at column BL, row BH; the border cells get the attribute AL, the inside is black (attribute 0)
  box(bl, bh, cx, dx, attr) {
    let p = (this.base + this.offset(bl, bh)) >>> 0;
    const ax = (attr << 8) | 0x20;
    const rowBytes = (this.cols * 2) & 0xffff;
    for (let i = 0; i < cx; i++) this.put(p + 2 * i, ax);
    p += rowBytes;
    for (let r = 0; r < ((dx - 2) & 0xff); r++) {
      this.put(p, ax);
      for (let i = 1; i < cx - 1; i++) this.put(p + 2 * i, 0x0020);
      this.put(p + 2 * (cx - 1), ax);
      p += rowBytes;
    }
    for (let i = 0; i < cx; i++) this.put(p + 2 * i, ax);
  }
  // FUN_00064e0f (via FUN_00064dbc): the text at ESI (a live address) at column BL, row BH with the attribute AH. Control bytes: 0x80..0x8f foreground, 0x90..0xa0 background,
  // 0x0d new line, 0x0a skipped, 0x10 skips two cells (only once more than two cells were written), 0x11 is a space; 0, 0xff and '$' end it.
  text(esi, bl, bh, ah) {
    const m = this.g.m;
    let edi = (this.base + this.page + this.offset(bl, bh)) >>> 0;
    let cx = 0;
    const org = this.base + this.page;
    for (;;) {
      let al = m.u8(esi++);
      if (al === 0 || al === 0xff) break;
      if (al === 0x0d) {
        const off = (edi - org) & 0xffff;
        const dividend = (((off & 0x8000) ? 0xffff : 0) << 16 | off) >>> 0;
        const bx = (this.cols << 1) & 0xffff;
        edi = ((((Math.floor(dividend / bx) + 1) & 0xffff) * bx) + org) >>> 0;
        continue;
      }
      if (al === 0x0a) continue;
      if (al === 0x24) break;
      if (al >= 0x80 && al <= 0xa0) {
        if (al >= 0x90) ah = (ah & 0x0f) | (((al - 0x90) & 0xf) << 4);
        else ah = (ah & 0xf0) | ((al - 0x80) & 0xf);
        continue;
      }
      if (al === 0x10) {
        if (cx <= 2) break;
        cx = (cx - 2) & 0xffff;
        edi += 4;
        esi++;
        continue;
      }
      if (al === 0x11) al = 0x20;
      this.put(edi, (ah << 8) | al);
      edi += 2;
      cx = (cx - 1) & 0xffff;
      if (cx === 0) break;
    }
  }
}

const REGS = ['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp', 'esp'];

// FUN_00064d76: eight upper-case hex digits of EAX into the template at EDI + 7 (backwards): the original writes them into its own code object
// (value null = a register the port does not track: eight '?')
function hex8(g, edi, value) {
  let v = (value ?? 0) >>> 0;
  let p = edi + 7;
  for (let i = 0; i < 8; i++) {
    const d = v % 16;
    v = Math.floor(v / 16);
    g.m.w8(p--, value === null ? 0x3f : d > 9 ? d + 0x37 : d + 0x30);
  }
}

// FUN_00064a94 .. 0x64c5f: the fatal-error screen for the registers saved at 0x671a0.. and the code byte. Returns the screen.
export function fatalScreen(g, code, regs = {}, eipUnknown = false) {
  const m = g.m;
  const sc = new TextScreen(g);
  sc.frame(); // FUN_00064fe7
  // FUN_00064ae4
  sc.box(5, 0x28, 0x46, 7, 0xb0);
  sc.text(S(0x11d650), 7, 0x2a, 0xa);
  sc.text(S(0x11d685), 7, 0x2b, 0xa);
  sc.text(S(0x67157), 0x14, 0x2a, 0xe); // the last called routine's name (a string in the code object)
  sc.text(g.d(0x67193), 0x14, 0x2b, 0xe); // the computer player's last step (a pointer; 0 reads the real-mode vector table)
  sc.box(0xa, 0xf, 0x3c, 0x14, 0xc0);
  sc.text(g.d(0x14107c + 4 * (((code & 0xff) - 1) & 0xff)), 0x18, 0x11, 0xc0);
  const eip = g.d(0x6592c);
  hex8(g, S(0x652a9) + 7, eipUnknown ? null : eip); // 0x64b7e: EDI = ESI + 7 (the first number)
  hex8(g, S(0x652a9) + 0x15, eipUnknown ? null : (eip - m.u32(S(0x64b94))) >>> 0); // 0x64b8b: ESI + 0x15; SUB EAX, 0x1001f (relocated: the code object's entry)
  sc.text(S(0x652a9), 0x1a, 0x13, 0xc0);
  // FUN_00064c6c: the register dump into the templates
  const dump = [[0x65701, 0x671a0], [0x6570e, 0x671a4], [0x6571b, 0x671a8], [0x65728, 0x671ac], [0x65735, 0x671b0], [0x65742, 0x671b4], [0x6574f, 0x671b8], [0x6575c, 0x671bc]];
  dump.forEach(([t, r], i) => hex8(g, S(t), regs[REGS[i]] === null ? null : g.d(r)));
  hex8(g, S(0x6576a), m.u32(S(0x64cea))); // MOV EAX, 0x1001f (relocated)
  hex8(g, S(0x65778), g.d(0xf3f98));
  for (const [t, row] of [[0x656fd, 0x15], [0x65731, 0x16], [0x65765, 0x17], [0x65782, 0x18], [0x657b1, 0x19], [0x657e0, 0x1a], [0x6580f, 0x1b], [0x6583e, 0x1b], [0x6586d, 0x1b], [0x6589c, 0x1b]]) sc.text(S(t), 0xe, row, 0xe);
  return sc;
}

// the screen as text (one string per row, trailing blanks cut)
export function screenLines(cells) {
  const lines = [];
  for (let r = 0; r < SCREEN_ROWS; r++) {
    let s = '';
    for (let i = 0; i < SCREEN_COLS; i++) { const c = cells[r * SCREEN_COLS + i] & 0xff; s += c >= 32 && c < 127 ? String.fromCharCode(c) : ' '; }
    lines.push(s.replace(/ +$/, ''));
  }
  return lines;
}


// Enter the original's fatal-error path. spec:
//   entry            = the game's own fatal-error entry (0x646f2 "Gunner trying to wander off !", 0x646b7, 0x64675, ...: ENTRY_CODE); regs = the registers at the jump (ESP is the
//                      live one; a register the port does not track is null: the leftover of earlier code, shown as '?' on the screen)
//                      eipWord: null = the entry's caller stored the EIP word [0x6592c] from its own stack (e.g. 0x7b88a: [ESP + 4]) and the port does not know it: shown as '?'
//   vector           = 6 / 0 / 0xe / 0xd: the CPU exception; eip = the faulting EIP (live address), regs = the registers at the fault (not displayed except through the
//                      handler's own: the dump holds the registers as the handler is entered, ESP is the extender's exception stack: EXCEPTION_ESP)
// The memory effects of the handler before the screen are written as the original does: the register dump 0x671a0.., [0x6592c] = EIP (exceptions), [0xff330] = the code
// (cleared at 0x64c64 after the screen), the hex digits into the templates. Throws GameCrash (never returns).
export function crash(g, spec) {
  if (g.onCrashFault) g.onCrashFault(); // tests: the memory as the fault left it, before the handler writes
  if (spec.wild) return wildJump(g, spec);
  if (spec.undefined) return undefinedBehaviour(g, spec);
  const regs = { ...spec.regs };
  const faultRegs = { ...spec.regs };
  // [0x6592c] holds the value FUN_00065254 stored at the program start (the last exception handler set, 0x64866) until a routine of the game writes its own marker [obs: tick0.mem of the
  // DOSBox run]; the port's boot does not write it (its start states are compared byte for byte with older oracle fixtures), so it is supplied here
  if (g.d(0x6592c) === 0) g.setd(0x6592c, S(0x64866));
  let code;
  if (spec.entry !== undefined) {
    code = ENTRY_CODE.get(spec.entry);
    if (code === undefined) throw new Error(`no fatal error entry at 0x${spec.entry.toString(16)}`);
    if (spec.entry === 0x64675) g.setb(0x658cb, 1);
    if (typeof spec.eipWord === 'number') g.setd(0x6592c, spec.eipWord); // the caller stored its own marker first (e.g. 0x7a539: [0x6592c] = 0x7a510)
  } else {
    code = VECTOR_CODE.get(spec.vector);
    if (code === undefined) throw new Error(`no handler for exception ${spec.vector}`);
    g.setd(0x6592c, spec.eip >>> 0);
    regs.esp = EXCEPTION_ESP.value === 0 ? null : EXCEPTION_ESP.value;
  }
  REGS.forEach((r, i) => g.setd(0x671a0 + 4 * i, regs[r] ?? 0));
  g.setb(0xff330, code);
  const sc = fatalScreen(g, code, regs, spec.eipWord === null);
  g.setb(0xff330, 0); // 0x64c64
  const lines = screenLines(sc.cells);
  throw new GameCrash({
    kind: spec.entry !== undefined ? 'fatal' : 'exception',
    vector: spec.vector ?? null,
    code,
    where: spec.where ?? null,
    eip: spec.entry !== undefined ? g.d(0x6592c) : spec.eip >>> 0,
    regs,
    faultRegs,
    cells: sc.cells,
    lines,
    text: lines.join('\n').replace(/\n+$/, ''),
    message: `${lines[17].trim() || 'fatal error'} (${spec.entry !== undefined ? 'JMP 0x' + spec.entry.toString(16) : 'exception ' + spec.vector}${spec.where ? ', ' + spec.where : ''})`,
  });
}

// A jump into code that is not code: spec.wild = { landing } is the linear address the CPU continues at (a RET that pops a counter or a state byte, a CALL through a table
// entry 0xffffffff), spec.regs the registers there (null = not tracked). What the original does from there is not determined by the evidence: a landing in the real-mode vector
// table / BIOS data (< 0x1000) runs whatever bytes DOSBox keeps there as instructions, and the oracle (Unicorn) differs from the CPU of DOSBox on exactly such bytes (a LOCK
// prefix on an instruction that cannot take it is #UD in Unicorn and ignored by DOSBox; unmapped addresses and invalid selectors give #PF / #GP differently), so the outcome is
// reported as the wild jump itself: no fatal error screen, the simulation stops. (A landing that provably raises one exception has its own spec, see `vector`.)
function wildJump(g, spec) {
  const landing = spec.wild.landing === null ? null : spec.wild.landing >>> 0;
  const at = landing === null ? 'an unknown address' : `the linear address 0x${landing.toString(16)}`;
  const lines = [`The original game crashes: ${spec.where ?? 'a wild jump'} to ${at}`,
    spec.wild.why ?? '', 'Its code there is not game code; the real outcome (a CPU exception and the fatal error screen, or a derailed run) is not determined.'].filter(Boolean);
  throw new GameCrash({
    kind: 'wild',
    vector: null,
    code: null,
    where: spec.where ?? null,
    eip: landing,
    landing,
    regs: { ...spec.regs },
    cells: null,
    lines,
    text: lines.join('\n'),
    message: `wild jump to ${landing === null ? 'an unknown address' : '0x' + landing.toString(16)} (${spec.where ?? ''})`,
  });
}

const NO_REGS = { eax: null, ebx: null, ecx: null, edx: null, esi: null, edi: null, ebp: null, esp: null };
// The x86 divide error (#DE, DOS/4GW exception 0, handler 0x647a0, "Error - divide overflow", code 9) at the DIV / IDIV instruction at static address `addr`: raised by a zero
// divisor or a quotient that does not fit the destination register. The faulting EIP is the instruction itself [oracle: poke crash-gund, the DIV AL at 0x7b714]. The registers
// are not tracked (null) unless the caller passes them.
export function divideError(g, addr, where, regs = NO_REGS) {
  return crash(g, { vector: 0, eip: S(addr), where: `${where}: #DE at 0x${addr.toString(16)}`, regs });
}

// A DIV / IDIV that cannot raise #DE: the proof is in the message (value ranges from the writers of the operands, docs/re/NOTES.md "Crashes of the original", the DIV table).
// If the impossible happens anyway the port's own model is wrong: an internal error, not a game outcome.
export class ImpossibleDivide extends Error {
  constructor(addr, proof) {
    super(`internal error: the DIV at 0x${addr.toString(16)} cannot raise #DE (${proof})`);
    this.where = addr;
  }
}
export function unreachableDivide(addr, proof) {
  throw new ImpossibleDivide(addr, proof);
}

// Code the original runs with a register the port does not (and in a game that works cannot) have: spec.undefined = { why }. The original does not fault at once, it continues
// with whatever the register held, so there is no exception to report: the typed outcome says that the real behaviour is undefined (a corrupted saved game is the only way here).
function undefinedBehaviour(g, spec) {
  const lines = [`The original game derails here: ${spec.where ?? ''}`, spec.undefined.why, 'Its behaviour from here depends on a register left over from earlier code: not determined.'].filter(Boolean);
  throw new GameCrash({ kind: 'undefined', vector: null, code: null, where: spec.where ?? null, eip: null, regs: {}, faultRegs: {}, cells: null, lines, text: lines.join('\n'),
    message: `undefined behaviour (${spec.where ?? ''})` });
}

// LOOP with ECX = 0 (the loop counter wrapped: 2^32 iterations) in a loop that scans or writes memory: the original spins for minutes and then reads or writes past its data
// until the extender's segment limit or an unmapped page ends it with a #GP / #PF whose address depends on the extender's limits [oracle: the spin shows at the loop's LOOP
// instruction; the end is not determined: DOSBox was only allowed for the building-type-3 experiment]. Typed as undefined behaviour.
export function loopWrap(g, addr, where) {
  return crash(g, { undefined: { why: `A LOOP at 0x${addr.toString(16)} with ECX = 0 runs 2^32 times over memory (${where}).` }, where: `LOOP with ECX = 0 at 0x${addr.toString(16)}` });
}
