// OPTIONS.CFG (202 bytes, version byte '2'). Field layout = the read sequence in
// ZED.EXE FUN_0001efea (one read per global, in file order). Only fields the port uses
// are decoded; `raw` keeps the rest.
export function parseOptions(buf) {
  if (buf.length !== 202 || buf[0] !== 0x32) throw new Error('OPTIONS.CFG: unexpected size/version');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return {
    raw: buf,
    gamma: dv.getInt32(173, true), // -> 0x115eaa, argument of FUN_00024856 (clamped 0..4)
    svga: buf[196], // -> 0xff352 (menu "SVGA On/Off")
  };
}

export const DEFAULT_OPTIONS = { gamma: 2, svga: 1 };
