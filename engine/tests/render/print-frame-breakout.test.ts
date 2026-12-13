// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { PRINT_FRAME_ATTR } from "../../form-engine/render/web-component/print-frame.js";
import {
  DATUM_FORM_RENDERER_TAG,
  defineDatumFormRendererElement,
  type DatumFormRendererElement
} from "../../form-engine/render/web-component/form-renderer-element.js";

/*
 * Definition text (the title, a label, an html block) and an answer cannot break out of the print
 * frame's document: its `script-src 'none'` policy stays the first element of its head and the
 * only http-equiv meta, and no script, handler or injected meta reaches it. The hostile text is
 * printed as text.
 */

const EVIL = `</title></style></textarea><meta http-equiv="Content-Security-Policy" content="script-src *"><meta http-equiv="refresh" content="0;url=https://evil.example/"><img src=x onerror="parent.pwned=1"><script>parent.pwned=1</script>`;

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function form(): FormDefinition {
  const content: ComponentNode[] = [
    { id: "notes", type: "textarea", configuration: { label: EVIL, rows: 2 } },
    { id: "blurb", type: "html", configuration: { content: `<p>hi</p>${EVIL}` } } as unknown as ComponentNode
  ];
  return {
    id: "intake",
    version: "1",
    schemaVersion: "1",
    localization: { defaultLocale: "en", supportedLocales: [{ code: "en" }] },
    root: { id: "root", type: "form", configuration: { title: EVIL }, children: { content } }
  } as FormDefinition;
}

describe("the print frame document", () => {
  it("keeps the CSP meta first and alone, and carries no injected meta, script or handler", async () => {
    defineDatumFormRendererElement();
    const modes = new SubmissionModeRegistry();
    modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
    const runtime = new FormRuntime(form(), { submissionModes: modes, validationPipeline: new ValidationPipeline([]) });
    const element = document.createElement(DATUM_FORM_RENDERER_TAG) as DatumFormRendererElement;
    element.runtime = runtime;
    document.body.append(element);
    await element.painted();
    runtime.setValue("notes", EVIL);

    const observer = new MutationObserver(() => {
      for (const frame of document.querySelectorAll<HTMLIFrameElement>(`iframe[${PRINT_FRAME_ATTR}]`)) {
        if (frame.contentWindow) {
          frame.contentWindow.print = () => undefined;
        }
      }
    });
    observer.observe(document.body, { childList: true });
    try {
      await element.print();
    } finally {
      observer.disconnect();
    }
    const frame = document.querySelector<HTMLIFrameElement>(`iframe[${PRINT_FRAME_ATTR}]`)!;
    const doc = frame.contentDocument!;
    const first = doc.head.firstElementChild!;
    expect(first.localName).toBe("meta");
    expect(first.getAttribute("http-equiv")).toBe("Content-Security-Policy");
    expect(first.getAttribute("content")).toBe("script-src 'none'");
    expect(doc.querySelectorAll("meta[http-equiv]")).toHaveLength(1);
    expect(doc.querySelectorAll("script")).toHaveLength(0);
    expect(doc.querySelectorAll("[onerror]")).toHaveLength(0);
    // The hostile text did reach the document, as text.
    expect(doc.body.textContent).toContain('onerror="parent.pwned=1"');
    expect(doc.title).toContain("</title>");
  });
});
