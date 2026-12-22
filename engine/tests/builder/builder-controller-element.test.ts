// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { BuilderWords } from "../../form-engine/builder/logic/builder-texts.js";
import { BuilderControllerElement } from "../../form-engine/builder/web-component/controller-element.js";

/*
 * The ancestor of the builder's panels and workspace surfaces: it keeps the listening, the Undo and
 * Redo keys and the words, and leaves when to listen to the subclass.
 */

class Probe extends BuilderControllerElement {
  public wordsChanges = 0;
  public paints = 0;

  public setController(controller: BuilderController | undefined): void {
    this.ctrl = controller;
  }

  public start(): void {
    this.listen();
  }

  public stop(): void {
    this.unlisten();
  }

  public isListening(): boolean {
    return this.listening;
  }

  public step(direction: "undo" | "redo"): void {
    this.stepHistory(direction);
  }

  public change(): void {
    this.paintWhenShown();
  }

  public shownAgain(): void {
    this.makeUpPaint();
  }

  protected paint(): void {
    this.paints += 1;
  }

  public wordsInUse(): BuilderWords {
    return this.words;
  }

  protected listeners(controller: BuilderController): Array<() => void> {
    return [controller.on("change", () => {})];
  }

  protected onWordsChange(): void {
    this.wordsChanges += 1;
  }
}

customElements.define("probe-controller-element", Probe);

afterEach(() => {
  document.body.innerHTML = "";
});

/** A controller that counts its live listeners and its Undo and Redo calls. */
function fakeController(): { controller: BuilderController; live: () => number } {
  let live = 0;
  const controller = {
    on: vi.fn(() => {
      live += 1;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          live -= 1;
        }
      };
    }),
    undo: vi.fn(),
    redo: vi.fn()
  };
  return { controller: controller as unknown as BuilderController, live: () => live };
}

describe("BuilderControllerElement", () => {
  it("attaches an open shadow root", () => {
    const probe = new Probe();
    expect(probe.shadowRoot).not.toBeNull();
    expect(probe.shadowRoot?.mode).toBe("open");
  });

  it("listens once however often it is asked, and not at all without a controller", () => {
    const probe = new Probe();
    probe.start();
    expect(probe.isListening()).toBe(false);
    const { controller, live } = fakeController();
    probe.setController(controller);
    probe.start();
    probe.start();
    expect(live()).toBe(1);
    expect(probe.isListening()).toBe(true);
  });

  it("lets go of every subscription on unlisten", () => {
    const probe = new Probe();
    const { controller, live } = fakeController();
    probe.setController(controller);
    probe.start();
    probe.stop();
    expect(live()).toBe(0);
    expect(probe.isListening()).toBe(false);
    probe.stop();
    expect(live()).toBe(0);
  });

  it("draws a change at once while its host is shown, and once for all of them after being hidden", () => {
    const host = document.createElement("div");
    const probe = new Probe();
    host.append(probe);
    probe.change();
    expect(probe.paints).toBe(1);
    probe.shownAgain();
    expect(probe.paints).toBe(1);
    host.hidden = true;
    probe.change();
    probe.change();
    expect(probe.paints).toBe(1);
    host.hidden = false;
    probe.shownAgain();
    probe.shownAgain();
    expect(probe.paints).toBe(2);
  });

  it("steps through historyStep when the shell set one, else on the controller", () => {
    const probe = new Probe();
    const { controller } = fakeController();
    probe.step("undo");
    expect(controller.undo).not.toHaveBeenCalled();
    probe.setController(controller);
    probe.step("undo");
    probe.step("redo");
    expect(controller.undo).toHaveBeenCalledTimes(1);
    expect(controller.redo).toHaveBeenCalledTimes(1);
    const historyStep = vi.fn();
    probe.historyStep = historyStep;
    probe.step("redo");
    expect(historyStep).toHaveBeenCalledWith(controller, "redo");
    expect(controller.redo).toHaveBeenCalledTimes(1);
  });

  it("tells a change of locale or catalog once, and not an assignment of the same value", () => {
    const probe = new Probe();
    probe.textLocale = "fr";
    probe.textLocale = "fr";
    expect(probe.wordsChanges).toBe(1);
    expect(probe.textLocale).toBe("fr");
    const catalog = { fr: { "shell.noController": "Aucun" } };
    probe.textCatalog = catalog;
    probe.textCatalog = catalog;
    expect(probe.wordsChanges).toBe(2);
    expect(probe.textCatalog).toBe(catalog);
    probe.textLocale = undefined;
    expect(probe.wordsChanges).toBe(3);
  });

  it("reads the words it was given", () => {
    const words = new BuilderWords();
    class GivenWords extends Probe {
      constructor() {
        super(words);
      }
    }
    customElements.define("probe-given-words", GivenWords);
    const probe = new GivenWords();
    probe.textLocale = "de";
    expect(probe.wordsInUse()).toBe(words);
    expect(words.locale).toBe("de");
  });
});
