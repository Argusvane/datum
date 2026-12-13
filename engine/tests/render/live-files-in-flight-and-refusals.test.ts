// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { createFileStorageResolver, type FileStorage } from "../../form-engine/render/core/file-storage.js";
import { createFilesFeature } from "../../form-engine/render/live/files.js";
import { cleanUp, definitionOf, handed, mounted, settled, wrapper } from "./live-extras-kit.js";

/*
 * Two things a pick must not undo on its own (render/live/files.ts): `maxFiles` counts the files
 * an earlier pick is still storing, so two quick picks cannot hand the storage more than the field
 * takes; and a pick's refusal is not cleared by the change in the field's errors that the pick's
 * own stored file causes (its file clearing `required`).
 */

afterEach(cleanUp);

const file = (name: string): File => new File(["x"], name, { type: "text/plain" });

async function stored(form: Parameters<typeof settled>[0]): Promise<void> {
  for (let round = 0; round < 6; round += 1) await settled(form);
}

describe("live files: maxFiles counts the files still being stored", () => {
  it("refuses what a second pick would add past maxFiles while the first is in flight, and frees the room after", async () => {
    const uploaded: string[] = [];
    const pending: Array<() => void> = [];
    const storage: FileStorage = {
      kind: "bucket",
      store: (picked) =>
        new Promise((resolve) => {
          uploaded.push(picked.name);
          pending.push(() => resolve({ storage: "bucket", name: picked.name, type: picked.type, size: picked.size }));
        })
    };
    const { root, runtime, form } = await mounted(
      definitionOf([
        { id: "doc", type: "file", configuration: { label: "Docs", storage: "bucket", multiple: true, maxFiles: 3 } }
      ]),
      { features: [createFilesFeature({ storage: createFileStorageResolver([storage]) })] }
    );
    handed.get("doc")?.files?.([file("a1"), file("a2")]);
    await settled(form);
    handed.get("doc")?.files?.([file("b1"), file("b2")]);
    await settled(form);
    // Two in flight leave room for one.
    expect(uploaded).toEqual(["a1", "a2", "b1"]);
    expect(wrapper(root, "doc").querySelector(".error")?.textContent ?? "").not.toBe("");
    for (const go of pending.splice(0)) go();
    await stored(form);
    expect((runtime.state().values["doc"] as Array<{ name: string }>).map((a) => a.name)).toEqual(["a1", "a2", "b1"]);

    // Once written, the reservation is gone: the field is full by what it holds, no more and no less.
    handed.get("doc")?.files?.([file("c1")]);
    await stored(form);
    expect(uploaded).toEqual(["a1", "a2", "b1"]);
  });

  it("releases the room of a pick whose storage fails", async () => {
    let fail = true;
    const uploaded: string[] = [];
    const storage: FileStorage = {
      kind: "bucket",
      store: async (picked) => {
        uploaded.push(picked.name);
        if (fail) {
          throw new Error("offline");
        }
        return { storage: "bucket", name: picked.name, type: picked.type, size: picked.size };
      }
    };
    const { runtime, form } = await mounted(
      definitionOf([
        { id: "doc", type: "file", configuration: { label: "Docs", storage: "bucket", multiple: true, maxFiles: 2 } }
      ]),
      { features: [createFilesFeature({ storage: createFileStorageResolver([storage]) })] }
    );
    handed.get("doc")?.files?.([file("a1"), file("a2")]);
    await stored(form);
    fail = false;
    handed.get("doc")?.files?.([file("b1"), file("b2")]);
    await stored(form);
    expect((runtime.state().values["doc"] as Array<{ name: string }>).map((a) => a.name)).toEqual(["b1", "b2"]);
  });
});

describe("live files: a pick's refusal outlives the error change its own file causes", () => {
  const definition = () =>
    definitionOf([
      { id: "doc", type: "file", configuration: { label: "Docs", multiple: true, accept: ".pdf", required: true } }
    ]);

  it("keeps the refused file in the error slot after the stored file clears `required`", async () => {
    const { root, runtime, form } = await mounted(definition(), { features: [createFilesFeature()] });
    const error = (): string => wrapper(root, "doc").querySelector(".error")?.textContent ?? "";
    await runtime.validate();
    await stored(form);
    expect(error()).not.toBe("");

    handed.get("doc")?.files?.([file("ok.pdf"), file("bad.txt")]);
    await stored(form);
    expect((runtime.state().values["doc"] as Array<{ name: string }>).map((a) => a.name)).toEqual(["ok.pdf"]);
    expect(error()).toContain("bad.txt");
  });

  it("still clears the refusal on a later change in the field's errors", async () => {
    const { root, runtime, form } = await mounted(definition(), { features: [createFilesFeature()] });
    const error = (): string => wrapper(root, "doc").querySelector(".error")?.textContent ?? "";
    handed.get("doc")?.files?.([file("ok.pdf"), file("bad.txt")]);
    await stored(form);
    expect(error()).toContain("bad.txt");
    // Emptying the field from outside brings `required` back on the next check: a new state of errors.
    runtime.setValue("doc", []);
    await runtime.validate();
    await stored(form);
    expect(error()).not.toContain("bad.txt");
  });
});
