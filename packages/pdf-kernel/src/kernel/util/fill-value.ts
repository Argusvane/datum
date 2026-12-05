/** How a resolved fill value reads as "on" and as text — shared by field filling and area drawing. */
import type { PdfFillValue } from "@argusvane/datum-engine/render";

export function truthy(value: PdfFillValue): boolean {
  return (
    value === true ||
    value === "true" ||
    value === "on" ||
    value === "yes" ||
    (typeof value === "string" && value.trim() !== "" && value !== "false" && value !== "off" && value !== "no") ||
    (Array.isArray(value) && value.length > 0)
  );
}

export function asText(value: PdfFillValue): string {
  if (value === null) {
    return "";
  }
  if (typeof value === "boolean") {
    return value ? "Yes" : "";
  }
  return Array.isArray(value) ? value.join(", ") : value;
}

/** The marks the engine wraps each answer of a `template` source in: FSI before, PDI after. */
const FSI = "⁨";
const PDI = "⁩";
const ISOLATE_MARKS = /[⁨⁩]/g;

/** A fill text without the isolate marks around its answers: what an appearance draws, and what a /MaxLen counts. */
export function withoutIsolateMarks(text: string): string {
  return text.includes(FSI) || text.includes(PDI) ? text.replace(ISOLATE_MARKS, "") : text;
}

/**
 * A fill text as runs: each FSI…PDI span an answer, laid out as an isolate run, the text
 * between the author's. A mark without its partner is dropped.
 */
export function isolateRuns(text: string): Array<{ text: string; isolate?: true }> {
  if (!text.includes(FSI) && !text.includes(PDI)) {
    return [{ text }];
  }
  const runs: Array<{ text: string; isolate?: true }> = [];
  let rest = text;
  while (rest !== "") {
    const open = rest.indexOf(FSI);
    const close = open === -1 ? -1 : rest.indexOf(PDI, open + 1);
    if (open === -1 || close === -1) {
      runs.push({ text: withoutIsolateMarks(rest) });
      break;
    }
    if (open > 0) {
      runs.push({ text: withoutIsolateMarks(rest.slice(0, open)) });
    }
    const answer = rest.slice(open + 1, close);
    if (answer !== "") {
      runs.push({ text: answer, isolate: true });
    }
    rest = rest.slice(close + 1);
  }
  return runs.filter((run) => run.text !== "");
}
