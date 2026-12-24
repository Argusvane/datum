import { describe, expect, it } from "vitest";

import { EventBus } from "../../form-engine/core/events/event-bus.js";
import type { FormPlugin } from "../../form-engine/core/schema/contracts.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { platformOf } from "../helpers/plugin-platform.js";

/** Starts a form over these plugins; the plugins the start-up event reported. */
function start(...plugins: FormPlugin[]): unknown[] {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "normal", validate: false, sign: false, serverValidation: false });
  const eventBus = new EventBus();
  const reported: unknown[] = [];
  eventBus.subscribe("PLUGINS_INITIALIZED", (event) => reported.push(event.data));
  new FormRuntime(
    {
      id: "form",
      version: "1",
      schemaVersion: "1",
      root: { id: "root", type: "container", configuration: {} }
    },
    {
      eventBus,
      pluginPlatform: platformOf(...plugins),
      submissionModes: modes,
      validationPipeline: new ValidationPipeline([])
    }
  );
  return reported;
}

describe("plugin lifecycle runtime integration", () => {
  it("initializes the platform's plugins in order and emits one summary event", () => {
    const initialized: string[] = [];
    const reported = start(
      { id: "a", version: "1.0.0", initialize: () => void initialized.push("a") },
      { id: "b", version: "1.0.0", initialize: () => void initialized.push("b") }
    );

    expect(initialized).toEqual(["a", "b"]);
    expect(reported).toMatchObject([{ installedPluginIds: ["a", "b"] }]);
  });

  it("isolates plugin initialization failures", () => {
    const initialized: string[] = [];
    const reported = start(
      {
        id: "fail",
        version: "1.0.0",
        initialize: () => {
          throw new Error("boom");
        }
      },
      { id: "ok", version: "1.0.0", initialize: () => void initialized.push("ok") }
    );

    expect(initialized).toEqual(["ok"]);
    expect(reported).toHaveLength(1);
  });
});
