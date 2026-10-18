// Disassemble at every obj1 fixup target that is still undefined (absolute code references).
import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.*;
import ghidra.program.model.address.*;
import java.io.*;
public class SeedAll extends GhidraScript {
  public void run() throws Exception {
    String dir = askString("dir", "local/le directory (absolute)");
    Listing l = currentProgram.getListing();
    BufferedReader br = new BufferedReader(new FileReader(dir + "/fix7.txt"));
    java.util.TreeSet<Long> targets = new java.util.TreeSet<>();
    String line;
    while ((line = br.readLine()) != null) {
      long t = Long.parseLong(line.split(" ")[1], 16);
      if (t >= 0x10000 && t < 0xbecc4) targets.add(t);
    }
    br.close();
    for (long t : targets) {
      Address a = toAddr(t);
      if (l.getInstructionContaining(a) == null && l.getDefinedDataAt(a) == null) disassemble(a);
    }
  }
}
