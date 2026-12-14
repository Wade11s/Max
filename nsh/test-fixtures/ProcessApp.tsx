import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { spawnTransportFactory } from "../src/agent/spawn-transport";

const result = signal("pending");
try {
  const transport = spawnTransportFactory({ command: "/usr/bin/env", args: [] });
  let path = "";
  transport.onLine((line) => {
    if (line.startsWith("PATH=")) path = line;
  });
  transport.onExit(() => {
    result.set(path || "ERROR: PATH missing");
    transport.close();
  });
} catch (error) {
  result.set(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
}

mount(() => (
  <Window id="main" title="Agent process transport probe">
    <View class="flex-1 p-4">
      <Text testID="process-result">{result()}</Text>
    </View>
  </Window>
));
