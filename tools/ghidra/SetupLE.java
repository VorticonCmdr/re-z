// Run on ZED.flat (raw import, x86:LE:32:default) before analysis.
import ghidra.app.script.GhidraScript;
import ghidra.program.model.mem.*;
public class SetupLE extends GhidraScript {
  public void run() throws Exception {
    Memory mem = currentProgram.getMemory();
    currentProgram.setImageBase(toAddr(0x10000), true);
    MemoryBlock b = mem.getBlocks()[0];
    mem.split(b, toAddr(0xc0000));
    mem.split(mem.getBlock(toAddr(0xc0000)), toAddr(0xd0000));
    MemoryBlock o1 = mem.getBlock(toAddr(0x10000)); o1.setName("obj1_code32"); o1.setWrite(false); o1.setExecute(true);
    MemoryBlock o2 = mem.getBlock(toAddr(0xc0000)); o2.setName("obj2_code16"); o2.setWrite(false); o2.setExecute(true);
    MemoryBlock o3 = mem.getBlock(toAddr(0xd0000)); o3.setName("obj3_data"); o3.setWrite(true); o3.setExecute(false);
    currentProgram.getSymbolTable().addExternalEntryPoint(toAddr(0x9ebb0));
    createLabel(toAddr(0x9ebb0), "le_entry", true);
  }
}
