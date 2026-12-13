import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  readTranslation,
  sourceHash,
  type FormTranslations
} from "../../form-engine/core/localization/translations.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/** A print header or footer reads answers by value path, so its placeholders follow a field's data when it moves. */

const HEADER_START = { kind: "form" as const, path: ["print", "header", "start"] };
const FOOTER_END = { kind: "form" as const, path: ["print", "footer", "end"] };

function form(): ComponentNode {
  return {
    id: "root",
    type: "form",
    configuration: {
      title: "Claim",
      print: {
        header: { start: "Ref {{ ref }} for {{applicant.name}}" },
        footer: { end: "{{$date}} · {{$title}} · {{$page}}/{{$pages}} · {{$host.ref}} · {{$receipt.ref}}" }
      }
    },
    children: {
      content: [
        { id: "ref", type: "text", configuration: { label: "Reference" } },
        { id: "date", type: "text", configuration: { label: "Date of loss" } },
        {
          id: "applicant",
          type: "container",
          configuration: { label: "Applicant" },
          children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
        }
      ]
    }
  };
}

function print(controller: BuilderController): Record<string, Record<string, string>> {
  return (controller.snapshot().configuration as { print: Record<string, Record<string, string>> }).print;
}

describe("a print header or footer after a rename", () => {
  it("follows a renamed field into its placeholders, translations included, and Undo takes it back", () => {
    const translations: FormTranslations = {
      fr: {
        form: {
          print: {
            header: {
              start: {
                text: "Réf. {{ref}} pour {{applicant.name}}",
                source: sourceHash("Ref {{ ref }} for {{applicant.name}}")
              }
            },
            footer: { end: { text: "{{ref}} (ancien)", source: sourceHash("an older wording") } }
          }
        }
      }
    } as unknown as FormTranslations;
    const controller = new BuilderController({ initialRoot: form(), translations });
    controller.renameId("ref", "reference");
    expect(print(controller).header!.start).toBe("Ref {{ reference }} for {{applicant.name}}");
    const fr = readTranslation(controller.translations(), "fr", HEADER_START)!;
    expect(fr.text).toBe("Réf. {{reference}} pour {{applicant.name}}");
    // Fresh before, fresh after: the rename is no change of the wording a translator must look at.
    expect(fr.source).toBe(sourceHash("Ref {{ reference }} for {{applicant.name}}"));
    // A stale translation is followed and stays stale.
    expect(readTranslation(controller.translations(), "fr", FOOTER_END)).toEqual({
      text: "{{reference}} (ancien)",
      source: sourceHash("an older wording")
    });

    controller.undo();
    expect(print(controller).header!.start).toBe("Ref {{ ref }} for {{applicant.name}}");
    expect(readTranslation(controller.translations(), "fr", HEADER_START)!.text).toBe(
      "Réf. {{ref}} pour {{applicant.name}}"
    );
  });

  it("follows a field inside a data scope by its value path", () => {
    const controller = new BuilderController({ initialRoot: form() });
    controller.renameId("name", "fullName");
    expect(print(controller).header!.start).toBe("Ref {{ ref }} for {{applicant.fullName}}");
    controller.renameId("applicant", "claimant");
    expect(print(controller).header!.start).toBe("Ref {{ ref }} for {{claimant.fullName}}");
  });

  it("follows a data key changed without a rename", () => {
    const controller = new BuilderController({ initialRoot: form() });
    controller.setProperty("ref", "dataKey", "claimRef");
    expect(print(controller).header!.start).toBe("Ref {{ claimRef }} for {{applicant.name}}");
    controller.undo();
    expect(print(controller).header!.start).toBe("Ref {{ ref }} for {{applicant.name}}");
  });

  it("leaves the names the slot reads for itself as they are", () => {
    const controller = new BuilderController({ initialRoot: form() });
    controller.renameId("date", "lossDate");
    expect(print(controller).footer!.end).toBe(
      "{{$date}} · {{$title}} · {{$page}}/{{$pages}} · {{$host.ref}} · {{$receipt.ref}}"
    );
  });
});
