// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { syncRulesToPainted } from "../../form-engine/builder/web-component/panels/inspector-rules.js";
import type { InspectorInternals } from "../../form-engine/builder/web-component/panels/inspector-shared.js";

/** A panel's root holding one painted formula box, an editor over it, and nothing else of a panel. */
function panelWith(painted: string, boxValue: string, editorText: string) {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  const box = document.createElement("textarea");
  box.dataset.ruleFormula = "";
  box.dataset.rule = "enabledWhen";
  box.defaultValue = painted;
  box.value = boxValue;
  root.append(box);
  let text = editorText;
  const editor = { getText: () => text, setText: (next: string) => (text = next) };
  const panel = {
    root,
    ctrl: undefined,
    subjectId: () => "name",
    formulaEditors: new Map([
      ["enabledWhen", { editor, host: document.createElement("div"), nodeId: "name", key: "enabledWhen" }]
    ])
  } as unknown as InspectorInternals;
  return { panel, box, editorText: () => text };
}

describe("a formula box after a discard", () => {
  it("puts the editor back to the painted rule when only the editor still shows the discarded text", () => {
    // Cleared in the editor; a paint between left the hidden box at the painted text.
    const { panel, box, editorText } = panelWith('contactMethod = "email"', 'contactMethod = "email"', "");
    syncRulesToPainted(panel);
    expect(editorText()).toBe('contactMethod = "email"');
    expect(box.value).toBe('contactMethod = "email"');
  });

  it("puts the box and the editor back when both show the discarded text", () => {
    const { panel, box, editorText } = panelWith("agree", "agree or not", "agree or not");
    syncRulesToPainted(panel);
    expect(box.value).toBe("agree");
    expect(editorText()).toBe("agree");
  });

  it("leaves a box and editor that show the painted rule alone", () => {
    const { panel, box, editorText } = panelWith("agree", "agree", "agree");
    syncRulesToPainted(panel);
    expect(box.value).toBe("agree");
    expect(editorText()).toBe("agree");
  });
});
