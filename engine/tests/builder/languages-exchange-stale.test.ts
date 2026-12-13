import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  applyImport,
  exportCsv,
  exportJson,
  exportXliff,
  previewImport,
  type ExchangeText
} from "../../form-engine/builder/languages/exchange.js";
import { exchangeTexts } from "../../form-engine/builder/languages/languages-exchange-dialog.js";
import { languagesRows } from "../../form-engine/builder/languages/languages-model.js";
import { addressOf, sourceHash, STALE_SOURCE } from "../../form-engine/core/localization/translations.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * A translation of wording the default has since moved away from is exported flagged stale, and
 * comes back flagged: the file's `status` (CSV and JSON) or `subState` (XLIFF) says so, which the
 * fingerprint of the current default the file carries cannot.
 */

const root = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: {},
  children: {
    content: [
      { id: "name", type: "text", configuration: { label: "Name" } },
      { id: "email", type: "text", configuration: { label: "Email" } }
    ]
  }
});
const localization = {
  defaultLocale: "en",
  supportedLocales: [
    { code: "en", label: "English" },
    { code: "fr", label: "Français" }
  ]
};
const LABEL = addressOf.component("name", "label");
const EMAIL = addressOf.component("email", "label");

function controller(translations?: Record<string, unknown>): BuilderController {
  return new BuilderController({
    initialRoot: root(),
    componentDefinitions: AGENT_BUILDER_DEFINITIONS,
    localization: structuredClone(localization),
    ...(translations ? { translations: translations as never } : {})
  });
}

/** `name.label` translated against older wording ("OLD"), `email.label` against the current one. */
const original = (): BuilderController =>
  controller({
    fr: {
      components: {
        name: { label: { text: "Nom", source: sourceHash("OLD") } },
        email: { label: { text: "Courriel", source: sourceHash("Email") } }
      }
    }
  });

function textsOf(ctrl: BuilderController): ExchangeText[] {
  const rows = languagesRows({
    texts: ctrl.translatableTexts(),
    translations: ctrl.translations(),
    localization: ctrl.localization()
  });
  const host = { rowLabel: () => "", whereLabel: () => "", groupLabel: () => "" };
  return exchangeTexts(host, rows, ["fr"]);
}

const files = (texts: ExchangeText[]): { csv: string; json: string; xliff: string } => ({
  csv: exportCsv(texts, ["fr"], "all"),
  json: exportJson(texts, ["fr"], "all", { defaultLocale: "en" }),
  xliff: exportXliff(texts, "fr", "all", { defaultLocale: "en" })
});

function entry(ctrl: BuilderController, address: typeof LABEL): { text?: string; source?: string } | undefined {
  const fr = (
    ctrl.translations() as
      Record<string, Record<string, Record<string, Record<string, { text?: string; source?: string }>>>> | undefined
  )?.fr;
  return fr?.components?.[address.owner as string]?.[address.path[0] as string];
}

describe("a stale translation through export and import", () => {
  for (const format of ["csv", "json", "xliff"] as const) {
    it(`stays flagged in a form that has no translation there (${format})`, () => {
      const file = files(textsOf(original()))[format];
      const target = controller();
      const preview = previewImport({ name: `f.${format}`, text: file }, textsOf(target), ["fr"], {
        mode: "replace",
        defaultLocale: "en"
      });
      const name = preview.rows.find((row) => row.address.owner === "name");
      const email = preview.rows.find((row) => row.address.owner === "email");
      expect(name).toMatchObject({ status: "new", stale: true });
      expect(email).toMatchObject({ status: "new", stale: false });
      expect(preview.counts.stale).toBe(1);

      target.setTranslations(applyImport(preview, { addLocales: [], mode: "replace" }).edits);
      expect(entry(target, LABEL)).toEqual({ text: "Nom", source: STALE_SOURCE });
      expect(entry(target, LABEL)?.source).not.toBe(sourceHash("Name"));
      expect(entry(target, EMAIL)).toEqual({ text: "Courriel", source: sourceHash("Email") });
      // The workspace shows it as "Source changed", and a second export writes it stale again.
      const rows = languagesRows({
        texts: target.translatableTexts(),
        translations: target.translations(),
        localization: target.localization()
      });
      expect(rows.find((row) => row.address.owner === "name")?.cells.fr).toMatchObject({ text: "Nom", stale: true });
      expect(files(textsOf(target)).csv).toContain(",Nom,stale");
    });

    it(`reports an unchanged file as unchanged in the form it came from (${format})`, () => {
      const ctrl = original();
      const file = files(textsOf(ctrl))[format];
      const preview = previewImport({ name: `f.${format}`, text: file }, textsOf(ctrl), ["fr"], {
        mode: "replace",
        defaultLocale: "en"
      });
      expect(preview.rows.map((row) => row.status)).toEqual(["unchanged", "unchanged"]);
      expect(applyImport(preview, { addLocales: [], mode: "replace" }).edits).toEqual([]);
    });
  }

  it("takes a translation whose status the translator set to fresh as current", () => {
    const file = files(textsOf(original())).csv.replace(",Nom,stale", ",Nom complet,fresh");
    const target = controller();
    const preview = previewImport({ name: "f.csv", text: file }, textsOf(target), ["fr"], {
      mode: "replace",
      defaultLocale: "en"
    });
    expect(preview.rows.find((row) => row.address.owner === "name")).toMatchObject({
      text: "Nom complet",
      stale: false
    });
    target.setTranslations(applyImport(preview, { addLocales: [], mode: "replace" }).edits);
    expect(entry(target, LABEL)).toEqual({ text: "Nom complet", source: sourceHash("Name") });
  });
});
