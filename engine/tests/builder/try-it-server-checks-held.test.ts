// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { BuilderPreviewRuntime } from "../../form-engine/builder/preview/builder-preview-runtime.js";
import { createTryIt } from "../../form-engine/builder/web-component/try-it.js";
import type { TryItServerChecks } from "../../form-engine/builder/web-component/try-it-types.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * Turning Try it's server checks on loads the validator the host lent. A host that lends another,
 * or none, while it loads has turned the switch off: the first load's arrival turns nothing on
 * and loads nothing the person did not ask for.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const tree: ComponentNode = {
  id: "root",
  type: "form",
  configuration: {},
  children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
};
const checks: TryItServerChecks = { label: "Kernel", run: async () => ({ errors: [] }) };

function made(source: () => unknown) {
  const canvas = document.createElement("div");
  const root = canvas.attachShadow({ mode: "open" });
  root.innerHTML = `<div data-try-panel></div>`;
  document.body.append(canvas);
  const controller = new BuilderController({ initialRoot: tree });
  const preview = new BuilderPreviewRuntime(tree, { locale: "en" });
  const renderer = {
    notice: undefined,
    focusFirstError: () => undefined,
    revealComponent: () => undefined,
    setNotice: () => undefined
  };
  return createTryIt({
    canvas,
    root: () => root,
    controller: () => controller,
    preview: () => preview,
    renderer: () => renderer as never,
    trySettings: () => controller,
    serverChecks: source as never,
    pdf: () => undefined,
    mode: () => "interactive",
    setMode: () => undefined
  });
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

describe("server checks turned on while the host swaps the validator", () => {
  it("stay off, and the new loader is not called, when the first load arrives", async () => {
    let arrive!: () => void;
    const first = (): Promise<TryItServerChecks> => new Promise((resolve) => (arrive = () => resolve(checks)));
    let secondCalls = 0;
    const second = async (): Promise<TryItServerChecks> => {
      secondCalls += 1;
      return checks;
    };
    let lent: unknown = first;
    const tryIt = made(() => lent);
    tryIt.click([{ dataset: { tryServer: "" }, type: "checkbox", checked: true } as unknown as HTMLElement]);
    await settle();
    lent = second;
    tryIt.serverChecksChanged();
    arrive();
    await settle();
    expect(tryIt.serverChecksOn()).toBe(false);
    expect(secondCalls).toBe(0);
  });

  it("stay off once the host takes the validator away", async () => {
    let arrive!: () => void;
    const first = (): Promise<TryItServerChecks> => new Promise((resolve) => (arrive = () => resolve(checks)));
    let lent: unknown = first;
    const tryIt = made(() => lent);
    tryIt.click([{ dataset: { tryServer: "" }, type: "checkbox", checked: true } as unknown as HTMLElement]);
    await settle();
    lent = undefined;
    tryIt.serverChecksChanged();
    arrive();
    await settle();
    expect(tryIt.serverChecksOn()).toBe(false);
  });
});
