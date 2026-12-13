// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { BuilderPreviewRuntime } from "../../form-engine/builder/preview/builder-preview-runtime.js";
import { createTryIt } from "../../form-engine/builder/web-component/try-it.js";
import type { TryItServerChecks } from "../../form-engine/builder/web-component/try-it-types.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * A Try it Submit or check still pending when the host loads another form is dropped silently:
 * no receipt, no errors and no `builder-try-submit` for the last form's answers, and no notice.
 * The next Submit runs as usual.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const form = (title: string): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title },
  children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
});

function made(serverChecks?: () => unknown) {
  const canvas = document.createElement("div");
  const root = canvas.attachShadow({ mode: "open" });
  root.innerHTML = `<div data-try-panel></div>`;
  document.body.append(canvas);
  const controller = new BuilderController({ initialRoot: form("A") });
  controller.setTrySubmission({ delayMs: 30 });
  const preview = new BuilderPreviewRuntime(form("A"), { locale: "en" });
  const renderer: Record<string, unknown> = {
    notice: undefined,
    submitting: false,
    focusFirstError: () => undefined,
    focusNotice: () => undefined,
    revealComponent: () => undefined,
    setNotice: () => undefined
  };
  const submitted: unknown[] = [];
  canvas.addEventListener("builder-try-submit", (event) => submitted.push((event as CustomEvent).detail));
  const tryIt = createTryIt({
    canvas,
    root: () => root,
    controller: () => controller,
    preview: () => preview,
    renderer: () => renderer as never,
    trySettings: () => controller,
    serverChecks: (serverChecks ?? (() => undefined)) as never,
    pdf: () => undefined,
    mode: () => "interactive",
    setMode: () => undefined
  });
  return { tryIt, controller, renderer, submitted, root };
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe("a Try it Submit pending when another form loads", () => {
  it("lands no receipt and sends no builder-try-submit, and the next Submit runs", async () => {
    const { tryIt, controller, renderer, submitted } = made();
    const pending = tryIt.submit();
    controller.setOptions({ initialRoot: form("B") });
    await pending;
    await pause(60);
    expect(submitted).toEqual([]);
    expect(renderer.notice).toBeUndefined();
    expect(renderer.submitting).toBe(false);
    await tryIt.submit();
    expect(submitted).toHaveLength(1);
  });
});

describe("Try it's checks pending when another form loads", () => {
  it("put none of the last form's server problems on the panel", async () => {
    let finish!: () => void;
    const checks: TryItServerChecks = {
      label: "Kernel",
      run: () =>
        new Promise(
          (resolve) =>
            (finish = () =>
              resolve({
                errors: [{ componentId: "name", code: "custom", message: "Old form's problem", stage: "host" }] as never
              }))
        )
    };
    const { tryIt, controller, root } = made(() => checks);
    tryIt.click([{ dataset: { tryServer: "" }, type: "checkbox", checked: true } as unknown as HTMLElement]);
    await pause(20);
    controller.setOptions({ initialRoot: form("B") });
    finish();
    await pause(20);
    expect(root.querySelector("[data-try-panel]")!.textContent).not.toContain("Old form's problem");
  });
});
