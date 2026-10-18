// Cheat-code detection on typed keys, and trivial / multiplayer-only steps (static addresses).
import { register } from '../pass.js';

// FUN_0001bf63 / FUN_0001c07c: compare the last typed key [0x11d76e] (0xff = none) with the
// next entry of an encoded code (words at `code`, minus a 4-word key at `key`); the code ends
// with 0x223d, which sets `flag`. A mismatch, or keyboard checks being off ([0x1cd2f6] = 0
// and [0xfe968] bit 0 clear), resets the position `pos`.
function cheatCheck(g, pos, code, key, flag) {
  if (g.b(0x1cd2f6) === 0 && !(g.b(0xfe968) & 1)) { g.setd(pos, 0); return; }
  if (g.b(0x11d76e) === 0xff) return;
  let ecx = g.d(pos);
  const ax = (g.w(code + ecx * 2) - g.w(key + (ecx & 3) * 2)) & 0xffff;
  if (g.b(0x11d76e) !== (ax & 0xff)) { g.setd(pos, 0); return; }
  ecx = (ecx + 1) >>> 0;
  g.setd(pos, ecx);
  if (g.w(code + ecx * 2) !== 0x223d) return;
  g.setd(flag, 1);
  g.setd(pos, 0);
}

register(0x1bf63, (g) => cheatCheck(g, 0x11d76f, 0x11d78f, 0x11d777, 0x11d751));
register(0x1c07c, (g) => cheatCheck(g, 0x11d773, 0x11d7ad, 0x11d787, 0x11d755));
// FUN_0001bfd4 / FUN_0001c0ed: show the cheat message once the code was typed
register(0x1bfd4, (g) => { if (g.d(0x11d751) !== 0) g.unsupported(0x1bfde, 'cheat message A'); });
register(0x1c0ed, (g) => { if (g.d(0x11d755) !== 0) g.unsupported(0x1c0f7, 'cheat message B'); });
// FUN_00043280: multiplayer message lines
register(0x43280, (g) => { if (g.b(0xfe91e) !== 0) g.unsupported(0x4328a, 'multiplayer messages'); });
// bare RETs
for (const a of [0x69bf4, 0x85928, 0x4c5a4]) register(a, () => {});
