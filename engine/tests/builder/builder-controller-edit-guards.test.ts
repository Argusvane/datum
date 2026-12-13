import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { BuilderControllerOptions } from "../../form-engine/builder/controller/controller-types.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import {
  AGENT_BUILDER_DEFINITIONS,
  AGENT_BUILDER_PALETTE,
  contactRequestController,
  contactRequestRoot
} from "../fixtures/agent-builder.js";

/**
 * The checks the builder controller makes before an edit lands, each where an explicit edit
 * could otherwise put the form somewhere the server, the renderer or a later load refuses:
 * the definition budget (#61), the kernel's language and component caps (#62), the caller's
 * objects kept by reference (#63), undeclared slots (#64), reserved page ids on `add` (#65),
 * reserved ids on explicit ids (#66), a silent tests write under Undo (#67) and the root's id (#68).
 */

function controllerWith(options: Partial<BuilderControllerOptions> = {}): BuilderController {
  return new BuilderController({
    initialRoot: contactRequestRoot(),
    componentDefinitions: AGENT_BUILDER_DEFINITIONS,
    componentTypes: AGENT_BUILDER_PALETTE,
    ...options
  });
}

const ids = (ctrl: BuilderController): string[] => (ctrl.snapshot().children?.content ?? []).map((node) => node.id);

describe("the definition budget holds paste and duplicate (#61)", () => {
  const LIMIT = 2 * 1024 * 1024;
  const big = "A".repeat(1_200_000);
  function weighed(): BuilderController {
    const root = contactRequestRoot();
    root.children!.content!.unshift({ id: "logo", type: "text", configuration: { label: "Logo", file: big } });
    const ctrl = controllerWith({ initialRoot: root });
    ctrl.definitionBudget = (extra) => ({
      size: new TextEncoder().encode(JSON.stringify(ctrl.snapshot())).length + extra,
      limit: LIMIT
    });
    return ctrl;
  }

  it("a duplicate that would take the form past the budget is refused with the numbers, the tree untouched", () => {
    const ctrl = weighed();
    const before = JSON.stringify(ctrl.snapshot());
    expect(ctrl.duplicate("logo")).toBeUndefined();
    expect(ctrl.dropError).toMatch(/past the 2 MB a form may weigh to be opened again/);
    expect(JSON.stringify(ctrl.snapshot())).toBe(before);
    expect(ctrl.canUndo()).toBe(false);
  });

  it("a paste past the budget is refused; a small one still lands", () => {
    const ctrl = weighed();
    const paste = ctrl.insertComponents([
      { node: { id: "logo2", type: "text", configuration: { file: big } }, parentId: "root", slotId: "content" }
    ]);
    expect(paste.ok).toBe(false);
    expect(paste.error).toMatch(/a form may weigh to be opened again/);
    expect(ctrl.duplicate("email")).toBe("email_2");
  });

  it("replacing a component or the content past the budget is refused", () => {
    const ctrl = weighed();
    const replaced = ctrl.replaceComponent("email", { id: "email", type: "text", configuration: { file: big } });
    expect(replaced.ok).toBe(false);
    const content = ctrl.replaceContent(
      [
        { id: "a", type: "text", configuration: { file: big } },
        { id: "b", type: "text", configuration: { file: big } }
      ],
      { keep: ["logo"] }
    );
    expect(content.ok).toBe(false);
  });
});

describe("the kernel's language and component caps (#62)", () => {
  const codes = Array.from(
    { length: 80 },
    (_, n) => `x${String.fromCharCode(97 + Math.floor(n / 26))}${String.fromCharCode(97 + (n % 26))}`
  );

  it("a 65th language is refused, by addLocale and by setTranslations({ addLocales })", () => {
    const ctrl = contactRequestController();
    // en and fr-CA, then 62 more: 64.
    for (const code of codes.slice(0, 62)) {
      expect(ctrl.localizationActions.addLocale(code)).toBe(true);
    }
    expect(ctrl.localization()?.supportedLocales).toHaveLength(64);
    expect(ctrl.localizationActions.addLocale(codes[62]!)).toBe(false);
    ctrl.setTranslations([], { addLocales: codes.slice(62).map((code) => ({ code })) });
    expect(ctrl.localization()?.supportedLocales).toHaveLength(64);
  });

  it("an insert past the 10,000-component cap is refused in words; one that fits lands", () => {
    const fields: ComponentNode[] = Array.from({ length: 9_998 }, (_, n) => ({
      id: `f${n}`,
      type: "text",
      configuration: {}
    }));
    const ctrl = controllerWith({
      initialRoot: { id: "root", type: "form", configuration: {}, children: { content: fields } }
    });
    const two = ctrl.insertComponents([
      { node: { id: "a", type: "text", configuration: {} }, parentId: "root", slotId: "content" },
      { node: { id: "b", type: "text", configuration: {} }, parentId: "root", slotId: "content" },
      { node: { id: "c", type: "text", configuration: {} }, parentId: "root", slotId: "content" }
    ]);
    expect(two.ok).toBe(false);
    expect(two.error).toBe("The definition may have at most 10000 components.");
    expect(ctrl.insertComponents([{ node: { id: "a", type: "text", configuration: {} } }]).ok).toBe(true);
    expect(ctrl.insertComponents([{ node: { id: "b", type: "text", configuration: {} } }]).ok).toBe(true);
    // 10,000 now: an add or a duplicate is refused too.
    ctrl.add("text", "root", "content");
    expect(ctrl.dropError).toBe("The definition may have at most 10000 components.");
    expect(ctrl.duplicate("a")).toBeUndefined();
  });
});

describe("the draft-free write paths copy what they store (#63)", () => {
  it("setProperties: the caller editing its object after the call never changes what Save commits", () => {
    const ctrl = contactRequestController();
    ctrl.select("email");
    ctrl.setDraftProperty("email", "label", "E-mail");
    const value = { a: 1 };
    const rule = { formula: 'topic = "sales"' };
    ctrl.setProperties([
      { componentId: "email", propertyPath: "meta", value },
      { componentId: "email", propertyPath: "visibleWhen", value: rule, target: "rules" }
    ]);
    value.a = 999;
    rule.formula = "true";
    expect(ctrl.commitDraft("email")).toBe(true);
    expect(ctrl.getProperty("email", "meta")).toEqual({ a: 1 });
    const email = ctrl.snapshot().children?.content?.[1];
    expect(email?.rules).toEqual({ visibleWhen: { formula: 'topic = "sales"' } });
  });

  it("setPropertyUnrecorded: the same", () => {
    const ctrl = contactRequestController();
    ctrl.select("email");
    ctrl.setDraftProperty("email", "label", "E-mail");
    const value = { a: 1 };
    ctrl.setPropertyUnrecorded("email", "meta", value);
    value.a = 999;
    expect(ctrl.commitDraft("email")).toBe(true);
    expect(ctrl.getProperty("email", "meta")).toEqual({ a: 1 });
  });
});

describe("a slot the parent type does not declare (#64)", () => {
  function withPanel(): BuilderController {
    const root = contactRequestRoot();
    root.children!.content!.push(
      { id: "box", type: "panel", configuration: {}, children: { content: [] } },
      { id: "cols", type: "grid", configuration: { columns: 3 }, children: { column_1: [], column_2: [] } }
    );
    return controllerWith({ initialRoot: root });
  }

  it("an insert into a panel's undeclared slot is refused", () => {
    const ctrl = withPanel();
    const result = ctrl.insertComponents([
      { node: { id: "x", type: "text", configuration: {} }, parentId: "box", slotId: "nowhere" }
    ]);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/has no slot nowhere/);
  });

  it("a move into a panel's undeclared slot is refused", () => {
    const ctrl = withPanel();
    expect(ctrl.move("email", { parentId: "box", slotId: "nowhere2", index: 0 })).toBe(false);
    expect(ctrl.dropError).toMatch(/has no slot nowhere2/);
    expect(ctrl.move("email", { parentId: "box", slotId: "content", index: 0 })).toBe(true);
  });

  it("a grid's columns stay open, the one its configuration adds included", () => {
    const ctrl = withPanel();
    expect(ctrl.move("email", { parentId: "cols", slotId: "column_3", index: 0 })).toBe(true);
    const result = ctrl.insertComponents([
      { node: { id: "x", type: "text", configuration: {} }, parentId: "cols", slotId: "column_2" }
    ]);
    expect(result.ok).toBe(true);
  });
});

describe("add refuses what insertComponents refuses (#65)", () => {
  it("a reserved page id is refused by add, the tree untouched", () => {
    const ctrl = contactRequestController();
    const before = JSON.stringify(ctrl.snapshot());
    ctrl.add("panel", "root", "content", { configuration: { pageId: "constructor" } });
    expect(ctrl.dropError).toMatch(/constructor/);
    expect(JSON.stringify(ctrl.snapshot())).toBe(before);
    expect(
      ctrl.insertComponents([
        { node: { id: "p", type: "panel", configuration: { pageId: "constructor" }, children: { content: [] } } }
      ]).ok
    ).toBe(false);
  });
});

describe("reserved ids are kept off explicit ids too (#66)", () => {
  const reserved = () => controllerWith({ reservedIds: () => ["oldpage", "oldpage2", "oldpage3"] });

  it("a rename onto a reserved id is refused, typed and saved", () => {
    const ctrl = reserved();
    ctrl.renameId("email", "oldpage");
    expect(ctrl.idError).toMatch(/"oldpage" is reserved/);
    expect(ids(ctrl)).toContain("email");
    ctrl.select("email");
    ctrl.setDraftId("email", "oldpage");
    expect(ctrl.problemsOf("email")).toEqual([{ target: "id", message: expect.stringMatching(/is reserved/) }]);
    expect(ctrl.commitDraft("email")).toBe(false);
    expect(ids(ctrl)).toContain("email");
  });

  it("an insert onto a reserved id is refused; an add asked for one is numbered instead", () => {
    const ctrl = reserved();
    const result = ctrl.insertComponents([{ node: { id: "oldpage2", type: "text", configuration: {} } }]);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/"oldpage2" is reserved/);
    ctrl.add("text", "root", "content", { id: "oldpage3" });
    expect(ids(ctrl)).not.toContain("oldpage3");
    expect(ctrl.duplicate("email")).toBe("email_2");
  });
});

describe("a silent setTests under Undo (#67)", () => {
  const block = (name: string) => ({
    scenarios: [{ id: "test-1", source: `test "${name}"\n  set topic = "other"\n` }]
  });

  it("an Undo of an earlier tests step never drops the newer silent block", () => {
    const ctrl = contactRequestController({ tests: null });
    ctrl.setTests(block("A"));
    ctrl.setTests(block("B"), { silent: true });
    ctrl.undo();
    expect(ctrl.tests()?.scenarios[0]?.source).toContain('"B"');
    ctrl.redo();
    expect(ctrl.tests()?.scenarios[0]?.source).toContain('"B"');
  });

  it("with no silent write between, Undo and Redo still swap the block", () => {
    const ctrl = contactRequestController({ tests: null });
    ctrl.setTests(block("A"));
    ctrl.undo();
    expect(ctrl.tests()).toBeUndefined();
    ctrl.redo();
    expect(ctrl.tests()?.scenarios[0]?.source).toContain('"A"');
  });
});

describe("the root's id (#68)", () => {
  it("a new root id is refused as it is typed, and a refused Save keeps the draft", () => {
    const ctrl = contactRequestController();
    ctrl.select("root");
    ctrl.setDraftId("root", "newroot");
    expect(ctrl.problemsOf("root")).toEqual([{ target: "id", message: "Unable to rename this component." }]);
    expect(ctrl.commitDraft("root")).toBe(false);
    expect(ctrl.hasPendingChanges("root")).toBe(true);
    expect(ctrl.snapshot().id).toBe("root");
  });
});
