// What a form's first load leaves out: datum-form.js (with its core chunk) must not carry code no
// form page needs to draw and submit a form. Each part has a home of its own:
//
// - the authoring side of the component catalogue: datum-builder.js and datum-engine.js. A form reads
//   types and versions, which src/runtime-components.ts lists.
// - Datum's print themes: the print chunk, which `printTheme = "datum"` names one of.
// - the client of the local PDF signing agent: datum-pdf.js.
//
// One static import or re-export from form.ts brings a module back, so the source maps are read.
const ABSENT = {
  "packages/datum/src/standard-components.ts": "export it from builder.ts, and read runtime-components.ts instead",
  "engine/form-engine/registry/capabilities/field-capabilities.ts": "export it from builder.ts",
  "engine/form-engine/render/print/basic.ts": "reach it through the print pipeline chunk (resolvePrintTheme)",
  "engine/form-engine/render/print/datum.ts": "reach it through the print pipeline chunk (resolvePrintTheme)",
  "engine/form-engine/render/pdf/pdf-agent-signer.ts": "export it from pdf.ts"
};

export default function guard({ expect, sourcesOf }) {
  const initial = sourcesOf("datum-form.js");
  for (const [module, home] of Object.entries(ABSENT)) {
    expect(
      !initial.includes(module),
      `datum-form.js (with its core chunk) names ${module} in its source maps; ${home}`
    );
  }
}
