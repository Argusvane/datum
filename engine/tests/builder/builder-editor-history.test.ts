// @vitest-environment jsdom
/**
 * The builder editors' shared undo history on a bare CodeMirror view in jsdom: which edits make
 * a step, what undo and redo restore, and what the history forgets. The clock is `Date.now`,
 * stubbed so a burst and a pause are exact.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Annotation, EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { snapshotHistory } from "../../form-engine/builder/web-component/shared/editor-history.js";
import { skipString } from "../../form-engine/builder/web-component/shared/editor-stream.js";
import { mountJsonViewer, type JsonViewer } from "../../form-engine/builder/web-component/shared/json-viewer.js";

const key = (target: HTMLElement, name: string, init: KeyboardEventInit = {}): boolean =>
  !target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }));

describe("the editors' snapshot history", () => {
  const restore: Array<() => void> = [];
  const views: EditorView[] = [];
  let now = 0;

  beforeAll(() => {
    const range = Range.prototype as unknown as Record<string, unknown>;
    for (const name of ["getClientRects", "getBoundingClientRect"]) {
      if (typeof range[name] !== "function") {
        range[name] =
          name === "getClientRects"
            ? () => []
            : () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
        restore.push(() => delete range[name]);
      }
    }
    return () => {
      for (const undo of restore.splice(0)) {
        undo();
      }
    };
  });

  beforeEach(() => {
    now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const view of views.splice(0)) {
      view.destroy();
      view.dom.parentElement?.remove();
    }
  });

  const mark = Annotation.define<"undo" | "set">();

  const mount = (doc = "") => {
    const history = snapshotHistory<Extension>(mark, {
      kinds: ["input.type", "delete", "input.paste", "input.complete", "input"],
      alone: ["input.paste", "input.complete"]
    });
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const view = new EditorView({ parent, state: EditorState.create({ doc, extensions: [history.extension] }) });
    views.push(view);
    const type = (insert: string, userEvent = "input.type"): void => {
      const at = view.state.selection.main.head;
      view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, userEvent });
    };
    const undo = (): boolean => key(view.contentDOM, "z", { ctrlKey: true });
    const redo = (): boolean => key(view.contentDOM, "Z", { ctrlKey: true, shiftKey: true, keyCode: 90 });
    const text = (): string => view.state.doc.toString();
    return { view, history, type, undo, redo, text };
  };

  it("takes back typing within half a second as one step, and after a pause as two", () => {
    const box = mount();
    box.type("a");
    now += 400;
    box.type("b");
    now += 499;
    box.type("c");
    now += 501;
    box.type("d");
    expect(box.text()).toBe("abcd");
    box.undo();
    expect(box.text()).toBe("abc");
    box.undo();
    expect(box.text()).toBe("");
  });

  it("starts a step for a kind told to stand alone, however close the edit before", () => {
    const box = mount();
    box.type("abs(", "input.complete");
    box.type("score", "input.complete");
    box.type("x", "input.paste");
    box.type("y", "input.paste");
    box.undo();
    expect(box.text()).toBe("abs(scorex");
    box.undo();
    expect(box.text()).toBe("abs(score");
    box.undo();
    expect(box.text()).toBe("abs(");
    box.undo();
    expect(box.text()).toBe("");
  });

  it("starts a step when the kind changes, and for every edit of no listed kind", () => {
    const box = mount();
    box.type("ab");
    box.type("c", "input");
    box.type("d", "select.pointer");
    box.type("e", "select.pointer");
    box.undo();
    expect(box.text()).toBe("abcd");
    box.undo();
    expect(box.text()).toBe("abc");
    box.undo();
    expect(box.text()).toBe("ab");
    box.undo();
    expect(box.text()).toBe("");
  });

  it("restores the text and the selection on undo, and puts them back on redo", () => {
    const box = mount("hello");
    box.view.dispatch({ selection: { anchor: 1, head: 3 } });
    box.view.dispatch({ changes: { from: 1, to: 3, insert: "E" }, selection: { anchor: 2 }, userEvent: "input.type" });
    expect(box.text()).toBe("hElo");
    expect(box.undo()).toBe(true);
    expect(box.text()).toBe("hello");
    expect([box.view.state.selection.main.anchor, box.view.state.selection.main.head]).toEqual([1, 3]);
    expect(box.redo()).toBe(true);
    expect(box.text()).toBe("hElo");
    expect(box.view.state.selection.main.head).toBe(2);
    box.undo();
    expect(key(box.view.contentDOM, "y", { ctrlKey: true })).toBe(true);
    expect(box.text()).toBe("hElo");
  });

  it("empties redo on a new edit, and still handles the keys with nothing to undo or redo", () => {
    const box = mount();
    box.type("a");
    box.undo();
    box.type("b");
    expect(box.redo()).toBe(true);
    expect(box.text()).toBe("b");
    box.undo();
    expect(box.text()).toBe("");
    expect(box.undo()).toBe(true);
    expect(box.text()).toBe("");
  });

  it("records nothing for an edit carrying its own annotation, and forgets everything on reset", () => {
    const box = mount();
    box.type("a");
    box.view.dispatch({ changes: { from: 1, insert: "SET" }, annotations: mark.of("set") });
    box.undo();
    expect(box.text()).toBe("");
    box.redo();
    expect(box.text()).toBe("aSET");
    now += 1000;
    box.type("b");
    box.history.reset();
    box.undo();
    expect(box.text()).toBe("abSET");
  });

  it("keeps the last two hundred steps", () => {
    const box = mount();
    for (let index = 0; index < 205; index++) {
      box.type("x", "input.paste");
    }
    for (let index = 0; index < 205; index++) {
      box.undo();
    }
    expect(box.text()).toBe("x".repeat(5));
  });

  it("skips a quoted string with its escapes, to the end of the line when left open", () => {
    const streamOf = (text: string) => {
      let at = 0;
      return { next: () => (at < text.length ? text[at++] : undefined), eol: () => at >= text.length, at: () => at };
    };
    const closed = streamOf(String.raw`"a\"b" rest`);
    skipString(closed, '"');
    expect(closed.at()).toBe(6);
    const open = streamOf("'abc");
    skipString(open, "'");
    expect(open.eol()).toBe(true);
  });

  describe("in the editable JSON box", () => {
    let viewer: JsonViewer | undefined;

    afterEach(() => {
      viewer?.destroy();
      viewer = undefined;
    });

    it("indents a new line on Enter, tells a drag apart from typing, and starts over on setText", () => {
      const parent = document.createElement("div");
      document.body.appendChild(parent);
      viewer = mountJsonViewer(parent, "{}", { editable: true });
      const view = EditorView.findFromDOM(viewer.dom) as EditorView;
      view.dispatch({ selection: { anchor: 1 } });
      expect(key(viewer.contentDom, "Enter")).toBe(true);
      expect(viewer.getText()).toBe("{\n  \n}");
      view.dispatch({ changes: { from: 4, insert: '"a"' }, userEvent: "input.type" });
      view.dispatch({
        changes: [
          { from: 4, to: 7 },
          { from: 0, insert: '"a"' }
        ],
        userEvent: "move.drop"
      });
      key(viewer.contentDom, "z", { ctrlKey: true });
      expect(viewer.getText()).toBe('{\n  "a"\n}');
      viewer.setText("[]");
      key(viewer.contentDom, "z", { ctrlKey: true });
      expect(viewer.getText()).toBe("[]");
      parent.remove();
    });
  });
});
