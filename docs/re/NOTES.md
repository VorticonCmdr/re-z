# Reverse-engineering notes (ZED.EXE)

All addresses are **static LE addresses** in the flattened image (`tools/le_flatten.py`;
obj1 at 0x10000, obj2 at 0xC0000, obj3 at 0xD0000). The Ghidra program `ZED.flat` uses the
same addresses.

Evidence tags: **[obs]** observed in DOSBox, **[static]** inferred from code,
**[reg]** covered by a regression test, **[approx]** approximation, **[?]** unknown.

## Executable and runtime

- MZ stub plus a DOS/4GW LE image. The game code is 32-bit flat protected mode, built with
  the Watcom C/C++32 run-time. The C parts use the Watcom register convention (EAX, EDX, EBX,
  ECX) with cdecl-style pushes for variadic library calls. Most game code is hand-written
  assembly that returns status in CF (CLC/STC). [static]
- Runtime layout, validated by masked-signature scans (`tools/dosbox/zdos.py locate()`), the
  same on every launch so far [obs]:
  - live = static + 0x20F000 for obj1.
  - live = static + 0x1FE000 for obj3.
  - CS/DS base is 0.
- Embedded profiling names in the main loop: `MOV EDX,<name>` followed by
  `MOV EAX,<fn>; SUB EAX,0x1001f` before each call. They give 103 function names
  (`local/le/named_functions.json`, applied in Ghidra). [static]

## Files

- `*.PAC` = JMP2 archives: an LZSS stream per entry, then a directory of 24-byte entries
  (name[16], offset, size), then `count` and `"JMP2"`. LZSS uses a 4 KB ring with writes
  starting at 1, MSB-first flags where 1 = literal, and references `w>>4` (ring position,
  0 = end) and `(w&15)+2` (length). FUN_0006ce4d. [reg: all entries, no unwritten ring reads]
- Loader FUN_00043bea tries main.pac, then the language wardata.pac, then the loose file.
  [static] [obs: open trace]
- LEVELS.DAT holds 0xF0-byte records (filenames for map/robots/cpuplr/objects/mult/build/
  bridge). FUN_0004ec28. [reg]
- LEVELxx.MAP: the version byte is 0xF7 for all shipped levels, followed by fixed sections.
  FUN_0007257c. The map block lands at 0xf68f0 and holds the tileset names, width and height
  words, then two 128×128 planes. tile = plane0 | (plane1&0x80)<<1. [reg: pixel-exact
  terrain cells]
- <SET>.BLK has 512 tiles of 16×16 bytes. <SET>.PAL is a 6-bit VGA palette. [reg]
- OPTIONS.CFG is 202 bytes, read field by field (FUN_0001efea). The gamma level is the dword
  at offset 173 (→ 0x115eaa); the SVGA flag is at 196 (→ 0xff352). [static] [reg]

## Palette pipeline

- The gamma table (FUN_00024856, 0x1e509c) is `trunc(f32(pow(i/63, e)) * 63)`, with
  e ∈ {1.5, 1.25, 1.0, 0.75, 0.5}. [static; only e=1.0 is regression-validated]
- FUN_0008259c applies gamma and then starts a mode-1 fade with 15 steps: 9.7 fixed point,
  delta = trunc((t<<7 − cur)/15), 2 wait steps, DAC = cur>>7. The fade leaves most values
  one below target. That is an original quirk, preserved. [reg: DAC equal on 2 captures]
- DOSBox expands DAC values to RGB with round(v*255/63). [obs]

## Input

- Mouse: INT 33h. The range is set to 0..0x9f8 × 0..0x638 with a 2:2 mickey ratio
  (FUN_0006ec4c). Position = driver/8, doubled in SVGA mode, so in game it is driver/4.
  [static] [obs]

## Memory (selected globals)

| addr | meaning | tag |
|---|---|---|
| 0xf3f60 / 0xf3f64 | view scroll x/y (pixels, word) | [obs] |
| 0xf3d63 | current level number | [obs] |
| 0x162e54 | unit table, 0xB8-byte records, +0x2c x, +0x2e y | [static] |
| 0x1b37f0 | working palette (768 bytes) | [static] |
| 0x1fb7dc | fade state, 256 × 12 bytes | [static] |
| 0xd2394 | LEVELS.DAT copy | [obs] |
