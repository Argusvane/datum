import { defineConfig } from "vitest/config";

import { machineTimeScale } from "./tests/helpers/machine-load.js";

// Stretched on a busy machine the way the suite's own time bounds are (tests/helpers/machine-load.ts); 1 on an idle one.
const timeScale = machineTimeScale();

export default defineConfig({
  test: {
    // Registers the eager journey engine as the runtimes' default; see the file.
    setupFiles: ["./tests/setup/journey-engine.ts"],
    // A suite run starts several QuickJS sandboxes; the default 5 s is tight on a loaded machine.
    testTimeout: 60_000 * timeScale,
    hookTimeout: 120_000 * timeScale,
    // On a CI runner three workers, one fewer than its cores: the tests start QuickJS sandboxes and spawn the
    // bundled command, and a runner with every core busy starves vitest's own heartbeat.
    ...(process.env["CI"] ? { minWorkers: 1, maxWorkers: 3 } : {})
  }
});
