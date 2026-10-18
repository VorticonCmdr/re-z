// Write the obj1 instruction listing (with function headers) to a text file.
import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.*;
import ghidra.program.model.symbol.*;
import java.io.*;
public class DumpAsm2 extends GhidraScript {
  public void run() throws Exception {
    String out = askString("out", "output file (absolute path, e.g. .../local/le/zed.asm)");
    PrintWriter w = new PrintWriter(new FileWriter(out));
    Listing l = currentProgram.getListing();
    FunctionManager fm = currentProgram.getFunctionManager();
    InstructionIterator it = l.getInstructions(toAddr(0x10000), true);
    while (it.hasNext()) {
      Instruction ins = it.next();
      if (ins.getAddress().getOffset() >= 0xc0000) break;
      Function f = fm.getFunctionAt(ins.getAddress());
      if (f != null) w.println("\n;---- " + f.getName() + " ----");
      else {
        Symbol s = currentProgram.getSymbolTable().getPrimarySymbol(ins.getAddress());
        if (s != null) w.println(s.getName() + ":");
      }
      w.println(String.format("%08x  %s", ins.getAddress().getOffset(), ins.toString()));
    }
    w.close();
  }
}
