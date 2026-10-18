// Data references for fixups located in obj3, functions at obj1 targets referenced from data.
import ghidra.app.script.GhidraScript;
import ghidra.program.model.symbol.*;
import ghidra.program.model.address.Address;
import java.io.*;
public class SeedFix extends GhidraScript {
  public void run() throws Exception {
    String dir = askString("dir", "local/le directory (absolute)");
    ReferenceManager rm = currentProgram.getReferenceManager();
    BufferedReader br = new BufferedReader(new FileReader(dir + "/fix7.txt"));
    String line;
    while ((line = br.readLine()) != null) {
      String[] p = line.split(" ");
      Address s = toAddr(Long.parseLong(p[0], 16)); Address t = toAddr(Long.parseLong(p[1], 16));
      if (s.getOffset() >= 0xd0000) rm.addMemoryReference(s, t, RefType.DATA, SourceType.IMPORTED, 0);
    }
    br.close();
    br = new BufferedReader(new FileReader(dir + "/codeptr_from_data.txt"));
    while ((line = br.readLine()) != null) {
      Address a = toAddr(Long.parseLong(line.trim(), 16));
      disassemble(a);
      if (getFunctionAt(a) == null) createFunction(a, null);
    }
    disassemble(toAddr(0x9ebb0)); createFunction(toAddr(0x9ebb0), "le_entry");
  }
}
