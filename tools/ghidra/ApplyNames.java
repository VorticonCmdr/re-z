// Apply names from local/le/named_functions.json ({"name": address, ...}).
import ghidra.app.script.GhidraScript;
import ghidra.program.model.symbol.*;
import ghidra.program.model.listing.*;
import java.nio.file.*;
import java.util.regex.*;
public class ApplyNames extends GhidraScript {
  public void run() throws Exception {
    String file = askString("file", "named_functions.json (absolute path)");
    Matcher m = Pattern.compile("\"([A-Za-z0-9_]+)\":\\s*(\\d+)").matcher(new String(Files.readAllBytes(Paths.get(file))));
    while (m.find()) {
      ghidra.program.model.address.Address ad = toAddr(Long.parseLong(m.group(2)));
      Function f = getFunctionAt(ad);
      if (f == null && currentProgram.getMemory().getBlock(ad).isExecute()) { disassemble(ad); f = createFunction(ad, m.group(1)); }
      if (f != null) f.setName(m.group(1), SourceType.USER_DEFINED); else createLabel(ad, m.group(1), true);
    }
  }
}
