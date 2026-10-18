# Ghidra setup for ZED.EXE (reproducible)

1. `python3 tools/le_flatten.py game/Z/ZED.EXE local/le` writes `ZED.flat`,
   `ZED.fixups.json` and `ZED.le.json`. Then run `python3 tools/ghidra/prep.py`, which
   writes `fix7.txt`, `codeptr_from_data.txt` and the embedded-name tables.
2. In the Ghidra project `ghidra/Z`, import `local/le/ZED.flat` as a raw binary with
   language `x86:LE:32:default`. Do not auto-analyse yet.
3. Run the scripts in this directory in this order. They ask for the absolute path of
   `local/le`.
   - `SetupLE.java`
   - `SeedFix.java`
   - Auto-analysis
   - `ApplyNames.java` (`local/le/named_functions.json`)
   - `SeedAll.java`
   - Auto-analysis again
   - `DumpAsm2.java` (`local/le/zed.asm`)
4. Optional manual additions recorded in `docs/re/NOTES.md`: the `timer_isr_70hz` function
   at 0x6e980 and `create_robot` at 0x50582. Both are only reachable through pointers or
   relative calls from undecoded bytes.

`SeedAll` raises obj1 instruction coverage from 82% to 87%. Some fixup targets are
embedded strings, so expect a few bogus instructions there.
