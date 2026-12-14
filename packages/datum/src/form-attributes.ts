/**
 * How <datum-form> reads its attributes: the words each one accepts, the numbers and timeouts, the
 * chrome shorthand, and the URLs an attribute names, bound to the page's origins.
 */
import { type FormNoticePlacement, type WasmAbiCheck, type WasmLogLevel } from "@argusvane/datum-engine";
import { moduleAttributeUrl, parseList } from "./support.js";
import { parseDraftStoreSpec } from "./draft-store-url.js";
import { AGENT_ACCESS_VALUES, type AgentAccess } from "@argusvane/datum-engine";
import type { FormChromeConfiguration, FormulaErrorPolicy, PdfUnknownComponentPolicy } from "@argusvane/datum-engine";
import type { DatumFormChangeOn } from "./form-element-types.js";

export const WASM_LOG_LEVELS: readonly WasmLogLevel[] = ["off", "error", "warn", "info", "debug"];

/** A word from a fixed list, or the attribute's "must be one of" error naming the list. */
export function oneOf<T extends string>(name: string, allowed: readonly T[], value: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`${name} must be one of ${allowed.join(", ")}, not "${value}"`);
  }
  return value as T;
}

export const PDF_UNKNOWN_COMPONENT_POLICIES: readonly PdfUnknownComponentPolicy[] = ["ignore", "warn", "fail"];

export const FORMULA_ERROR_POLICIES: readonly FormulaErrorPolicy[] = ["fail", "warn"];

/** The `agent-access` sentence for a word outside the three. */
export function agentAccessError(value: unknown): string {
  return `agent-access must be "always", "definition" or "never"; got "${String(value)}"`;
}

export function toAgentAccess(value: string): AgentAccess {
  if (!(AGENT_ACCESS_VALUES as readonly string[]).includes(value)) {
    throw new Error(agentAccessError(value));
  }
  return value as AgentAccess;
}

export const RISKY_PATTERN_POLICIES: readonly ("refuse" | "allow")[] = ["refuse", "allow"];

export const WASM_ABI_CHECKS: readonly WasmAbiCheck[] = ["strict", "allow-unstated"];

export const CHANGE_ON_VALUES: readonly DatumFormChangeOn[] = ["input", "commit"];

export function toChangeDebounce(value: string): number {
  const parsed = Number(value.trim());
  if (value.trim() === "" || !Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`change-debounce must be a whole number of milliseconds, not "${value}"`);
  }
  return parsed;
}

/** `data-source-wait`: `none` (paint at once) or `all` (paint when every source has answered or timed out). */
export function toDataSourceWait(value: string): "none" | "all" {
  const wait = value.trim().toLowerCase();
  if (wait !== "none" && wait !== "all") {
    throw new Error(`data-source-wait must be "none" or "all", not "${value}"`);
  }
  return wait;
}

/** A whole number of milliseconds, `0` for no limit: `data-source-timeout`, `wasm-timeout` and `validate-timeout`. */
export function toTimeoutMs(name: string, value: string): number {
  const parsed = Number(value.trim());
  if (value.trim() === "" || !Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${name} must be a whole number of milliseconds (0 for no limit), not "${value}"`);
  }
  return parsed;
}

/** Whether a list of chrome parts holds a language switcher, at the top or inside a group. */
export function hasLanguageSwitcherPart(parts: FormChromeConfiguration["header"]): boolean {
  return (parts ?? []).some(
    (part) => part.type === "language-switcher" || (part.type === "group" && hasLanguageSwitcherPart(part.parts))
  );
}

/**
 * The page's `chrome` with the attribute shorthand (`language-switcher`, `frame`,
 * `frame-fixed`) merged in. Where both name the same setting the `chrome` wins whole: a `frame`
 * in it is used as it stands (`fixed` or not), and a language-switcher part in its header or
 * footer, wherever the page placed it, means the attribute adds none. Otherwise the shorthand
 * fills in: a frame, or a switcher at the end of the header. Nothing in either: `undefined`.
 */
export function mergeChromeShorthand(
  chrome: FormChromeConfiguration | undefined,
  shorthand: FormChromeConfiguration
): FormChromeConfiguration | undefined {
  if (Object.keys(shorthand).length === 0) {
    return chrome;
  }
  if (chrome === undefined) {
    return shorthand;
  }
  const switcher = shorthand.header;
  const addSwitcher =
    switcher !== undefined && !hasLanguageSwitcherPart(chrome.header) && !hasLanguageSwitcherPart(chrome.footer);
  return {
    ...chrome,
    ...(addSwitcher ? { header: [...(chrome.header ?? []), ...switcher] } : {}),
    ...(shorthand.frame !== undefined &&
    (chrome.frame === undefined || (chrome.frame as FormChromeConfiguration["frame"] | null) === null)
      ? { frame: shorthand.frame }
      : {})
  };
}

/** An attribute that names something, trimmed; empty is the same as absent. */
export function namedValue(value: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** The attributes that name code to import or an endpoint that receives answers, with the property each sets. */
export const ORIGIN_BOUND_ATTRIBUTES: Readonly<Record<string, string>> = {
  wasm: "wasm",
  pdf: "pdf",
  "draft-store": "draftStore",
  "validate-url": "validateUrl"
};

/** The absolute URL an origin-bound attribute's value names; `undefined` for one that names none (`auto`, `local`, blank). */
export function originBoundUrl(name: string, value: string): string | undefined {
  switch (name) {
    case "wasm":
    case "pdf":
      return moduleAttributeUrl(value);
    case "validate-url": {
      const named = namedValue(value);
      return named === undefined ? undefined : new URL(named, document.baseURI).href;
    }
    case "draft-store": {
      if (value.trim() === "") {
        return undefined;
      }
      const spec = parseDraftStoreSpec(value);
      return spec.kind === "server" ? spec.url : undefined;
    }
    default:
      return undefined;
  }
}

/** The `submitting-placement` attribute: the ends named, separated by spaces or commas. */
export function parseSubmittingPlacement(raw: string): FormNoticePlacement[] {
  return parseList(raw).map((token) => {
    if (token !== "top" && token !== "bottom") {
      throw new Error(`submitting-placement lists "top" and/or "bottom", not "${token}"`);
    }
    return token;
  });
}

/** The `error-summary` attribute: the ends named, separated by spaces or commas, or "none". */
export function parseErrorSummaryPlacement(raw: string): FormNoticePlacement[] {
  const tokens = parseList(raw);
  if (tokens.length === 0 || (tokens.length === 1 && tokens[0] === "none")) {
    return [];
  }
  return tokens.map((token) => {
    if (token !== "top" && token !== "bottom") {
      throw new Error(`error-summary lists "top" and/or "bottom", or "none", not "${token}"`);
    }
    return token;
  });
}
