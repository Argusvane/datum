/**
 * What each attribute of <datum-form> does with its value: read it, and set the property it stands
 * for. A parser that refuses a value throws, and the element reports it. `null` is the attribute
 * absent.
 *
 * Three observed attributes are the element's own, in its `attributeChangedCallback`, since they
 * set what no property does: `allow-origins`, `debug` and `draft-store`. `confirmation` needs no
 * entry: its property reads the attribute. The element has judged
 * the origin of a URL before it comes here.
 */
import { SUBMISSION_SIGNING_PLACEMENTS, SUBMISSION_SIGNING_SCOPES } from "@argusvane/datum-engine";

import {
  WASM_LOG_LEVELS,
  PDF_UNKNOWN_COMPONENT_POLICIES,
  FORMULA_ERROR_POLICIES,
  RISKY_PATTERN_POLICIES,
  WASM_ABI_CHECKS,
  CHANGE_ON_VALUES,
  oneOf,
  toAgentAccess,
  toChangeDebounce,
  toDataSourceWait,
  toTimeoutMs,
  namedValue,
  parseSubmittingPlacement,
  parseErrorSummaryPlacement
} from "../form-attributes.js";
import type { DatumFormElement } from "../form-element.js";
import { DatumCodedError, parseJsonAttribute, toDefinitionByteLimit, toRowsCap, toFormDefinition } from "../support.js";
import { DEFAULT_CHANGE_DEBOUNCE_MS } from "./runtime-reports.js";

export const FORM_ATTRIBUTES: Readonly<Record<string, (form: DatumFormElement, value: string | null) => void>> = {
  definition: (form, value) => {
    form.definition = value === null ? undefined : toFormDefinition(parseJsonAttribute("definition", value));
  },
  src: (form, value) => {
    form.src = value ?? undefined;
  },
  "max-definition-bytes": (form, value) => {
    form.maxDefinitionBytes = value === null ? undefined : toDefinitionByteLimit(value);
  },
  "pdf-theme": (form, value) => {
    form.pdfTheme = value ?? undefined;
  },
  "pdf-unknown-components": (form, value) => {
    form.pdfUnknownComponents =
      value === null ? undefined : oneOf("pdf-unknown-components", PDF_UNKNOWN_COMPONENT_POLICIES, value);
  },
  "formula-errors": (form, value) => {
    form.formulaErrors = value === null ? undefined : oneOf("formula-errors", FORMULA_ERROR_POLICIES, value);
  },
  "agent-access": (form, value) => {
    // A word outside the three throws, and the element reports it; the property keeps its value.
    form.agentAccess = value === null ? undefined : toAgentAccess(value);
  },
  "risky-patterns": (form, value) => {
    form.riskyPatterns = value === null ? undefined : oneOf("risky-patterns", RISKY_PATTERN_POLICIES, value);
  },
  "rows-cap": (form, value) => {
    form.rowsCap = value === null ? undefined : toRowsCap(value);
  },
  "wasm-abi-check": (form, value) => {
    form.wasmAbiCheck = value === null ? undefined : oneOf("wasm-abi-check", WASM_ABI_CHECKS, value);
  },
  mode: (form, value) => {
    if (value !== null && value !== "interactive" && value !== "readonly") {
      throw new DatumCodedError("mode.invalid", `mode must be "interactive" or "readonly", not "${value}"`);
    }
    form.mode = value ?? "interactive";
  },
  locale: (form, value) => {
    form.locale = value ?? undefined;
  },
  "language-switcher": (form, value) => {
    form.languageSwitcher = value !== null;
  },
  chrome: (form, value) => {
    form.chrome = value === null ? undefined : parseJsonAttribute("chrome", value);
  },
  frame: (form, value) => {
    form.frame = value === null || value.trim() === "" ? undefined : value.trim();
  },
  "frame-fixed": (form, value) => {
    form.frameFixed = value !== null;
  },
  "heading-level": (form, value) => {
    const level = value === null ? NaN : Number(value);
    form.headingLevel = Number.isInteger(level) && level >= 1 && level <= 6 ? level : undefined;
  },
  messages: (form, value) => {
    form.messages = value === null ? undefined : parseJsonAttribute("messages", value);
  },
  texts: (form, value) => {
    form.texts = value === null ? undefined : parseJsonAttribute("texts", value);
  },
  "submitting-placement": (form, value) => {
    form.submittingPlacement = value === null ? undefined : parseSubmittingPlacement(value);
  },
  "error-summary": (form, value) => {
    form.errorSummaryPlacement = value === null ? undefined : parseErrorSummaryPlacement(value);
  },
  "data-sources": (form, value) => {
    form.dataSources = value === null ? undefined : parseJsonAttribute("data-sources", value);
  },
  "data-source-wait": (form, value) => {
    form.dataSourceWait = value === null ? "none" : toDataSourceWait(value);
  },
  "data-source-timeout": (form, value) => {
    form.dataSourceTimeout = value === null ? undefined : toTimeoutMs("data-source-timeout", value);
  },
  "wasm-integrity": (form, value) => {
    form.wasmIntegrity = value ?? undefined;
  },
  "wasm-timeout": (form, value) => {
    form.wasmTimeout = value === null ? undefined : toTimeoutMs("wasm-timeout", value);
  },
  translations: (form, value) => {
    form.translations = value === null ? undefined : parseJsonAttribute("translations", value);
  },
  values: (form, value) => {
    form.values = value === null ? undefined : parseJsonAttribute("values", value);
  },
  "host-context": (form, value) => {
    form.hostContext = value === null ? undefined : parseJsonAttribute("host-context", value);
  },
  draft: (form, value) => {
    form.draft = value ?? undefined;
  },
  features: (form, value) => {
    form.features = value === null ? undefined : value;
  },
  pdf: (form, value) => {
    form.pdf = value ?? undefined;
  },
  "pdf-integrity": (form, value) => {
    form.pdfIntegrity = value ?? undefined;
  },
  "pdf-manifest": (form, value) => {
    form.pdfManifest = value ?? undefined;
  },
  "pdf-manifest-integrity": (form, value) => {
    form.pdfManifestIntegrity = value ?? undefined;
  },
  wasm: (form, value) => {
    form.wasm = value ?? undefined;
  },
  "wasm-log-level": (form, value) => {
    form.wasmLogLevel = value === null ? undefined : oneOf("wasm-log-level", WASM_LOG_LEVELS, value);
  },
  "signing-scope": (form, value) => {
    const { scope: _scope, ...rest } = form.signing ?? {};
    if (value === null) {
      form.signing = Object.keys(rest).length > 0 ? rest : undefined;
    } else {
      form.signing = { ...rest, scope: oneOf("signing-scope", SUBMISSION_SIGNING_SCOPES, value) };
    }
  },
  "signing-placement": (form, value) => {
    const { placement: _placement, ...rest } = form.signing ?? {};
    if (value === null) {
      form.signing = Object.keys(rest).length > 0 ? rest : undefined;
    } else {
      form.signing = { ...rest, placement: oneOf("signing-placement", SUBMISSION_SIGNING_PLACEMENTS, value) };
    }
  },
  "sign-with": (form, value) => {
    form.signWith = value;
  },
  "change-on": (form, value) => {
    form.changeOn = value === null ? "input" : oneOf("change-on", CHANGE_ON_VALUES, value);
  },
  "change-debounce": (form, value) => {
    form.changeDebounce = value === null ? DEFAULT_CHANGE_DEBOUNCE_MS : toChangeDebounce(value);
  },
  journey: (form, value) => {
    form.journey = namedValue(value);
  },
  page: (form, value) => {
    form.page = namedValue(value);
  },
  "validate-url": (form, value) => {
    form.validateUrl = namedValue(value);
  },
  "validate-timeout": (form, value) => {
    form.validateTimeout = value === null ? undefined : toTimeoutMs("validate-timeout", value);
  }
};

/** Sets what the attribute `name` stands for; a name that is not in the table does nothing. */
export function setFormAttribute(form: DatumFormElement, name: string, value: string | null): void {
  FORM_ATTRIBUTES[name]?.(form, value);
}
