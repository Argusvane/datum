/**
 * The design system's scripts, loaded once per page and set through Datum's own Trusted Types
 * policy where the browser has one (`assets.ts` re-exports `loadScript`).
 */
import { ASSETS_TRUSTED_TYPES_POLICY } from "./assets-policy.js";
import { absolute, AssetLoadError, checkedIntegrity, documentBase } from "./assets-errors.js";
import type { ScriptSource } from "./contract.js";
import { messageOf } from "../core/thrown.js";

// ── Scripts ────────────────────────────────────────────────────────────────────────────────

interface ScriptLoad {
  integrity: string | undefined;
  loaded: Promise<void>;
}

/** Scripts asked for, by document and absolute address: a second form waits on the same load. */
let scriptsByDocument = new WeakMap<Document, Map<string, ScriptLoad>>();

interface ScriptUrlPolicy {
  createScriptURL(input: string): unknown;
}

interface ScriptUrlPolicyFactory {
  createPolicy(name: string, rules: { createScriptURL(input: string): string }): ScriptUrlPolicy;
}

/**
 * The `datum-assets` policy of a window, made on its first script (a second `createPolicy` of a
 * name throws), with the addresses it passes: only those `loadScript` was asked for, which are
 * the host's `assets.scripts`. `policy` is null where the page refused the name.
 */
let scriptPoliciesByWindow = new WeakMap<object, { policy: ScriptUrlPolicy | null; listed: Set<string> }>();

/**
 * What a script's `src` is set to: a `TrustedScriptURL` from the `datum-assets` policy where the
 * browser has Trusted Types, else the address itself. A page that enforces Trusted Types and does
 * not allow the policy refuses the plain address when it is set (the caller names the policy).
 */
function scriptSourceOf(address: string, doc: Document): unknown {
  const win = doc.defaultView;
  const factory = win ? (win as { trustedTypes?: ScriptUrlPolicyFactory }).trustedTypes : undefined;
  if (!win || !factory || typeof factory.createPolicy !== "function") {
    // No Trusted Types in this browser: nothing enforces them either.
    return address;
  }
  let made = scriptPoliciesByWindow.get(win);
  if (!made) {
    const listed = new Set<string>();
    let policy: ScriptUrlPolicy | null;
    try {
      policy = factory.createPolicy(ASSETS_TRUSTED_TYPES_POLICY, {
        createScriptURL: (input) => {
          if (!listed.has(input)) {
            throw new TypeError(
              `The "${ASSETS_TRUSTED_TYPES_POLICY}" policy passes only the scripts a binding's assets list; ${input} is not one.`
            );
          }
          return input;
        }
      });
    } catch {
      // The page's trusted-types directive does not name it: a page that enforces them refuses the address below.
      policy = null;
    }
    made = { policy, listed };
    scriptPoliciesByWindow.set(win, made);
  }
  if (!made.policy) {
    return address;
  }
  made.listed.add(address);
  return made.policy.createScriptURL(address);
}

function refusedScript(address: string, thrown: unknown): AssetLoadError {
  if (thrown instanceof TypeError && /trusted/i.test(thrown.message)) {
    return new AssetLoadError(
      `Script ${address} could not be loaded: this page enforces Trusted Types and does not allow the "${ASSETS_TRUSTED_TYPES_POLICY}" policy a design system's scripts are loaded through. Add it to the page's trusted-types directive (trusted-types lit-html datum-print ${ASSETS_TRUSTED_TYPES_POLICY}).`,
      address
    );
  }
  return new AssetLoadError(`Script ${address} could not be loaded: ${messageOf(thrown)}`, address);
}

/**
 * Loads one of the design system's scripts and resolves when it has run; rejects, naming the
 * address, when it cannot be loaded. A module unless `classic`; classic scripts run in the order
 * they are asked for. `integrity` is checked by the browser (and the script fetched with CORS so
 * it can be). A script runs once per page: it defines custom elements, which nothing undoes, so
 * no unmount takes it away. A script the page already carries is the page's own and counts as run;
 * when the host names an `integrity`, the page's tag must carry the same one (else the load is
 * refused), and what is remembered is the tag's own.
 */
export function loadScript(entry: ScriptSource, doc: Document = document): Promise<void> {
  let address: string;
  try {
    address = absolute(entry.url, documentBase(doc));
    checkedIntegrity(entry.integrity, "Script", address);
  } catch (thrown) {
    return Promise.reject(thrown);
  }
  let loads = scriptsByDocument.get(doc);
  if (!loads) {
    loads = new Map();
    scriptsByDocument.set(doc, loads);
  }
  const all = loads;
  const known = all.get(address);
  if (known) {
    if (entry.integrity !== undefined && known.integrity !== entry.integrity) {
      return Promise.reject(
        new AssetLoadError(
          `Script ${address} is already loaded on this page with another integrity, so it cannot be checked against ${entry.integrity}.`,
          address
        )
      );
    }
    return known.loaded;
  }
  const onPage = Array.from(doc.scripts).find(
    (script) => script.src === address && !script.hasAttribute("data-datum-binding-script")
  );
  // What the page's own tag says is what was checked, whatever the host asked for.
  const pageIntegrity = onPage?.getAttribute("integrity")?.trim() || undefined;
  if (onPage && entry.integrity !== undefined && pageIntegrity !== entry.integrity) {
    return Promise.reject(
      new AssetLoadError(
        `Script ${address} is already on this page ${pageIntegrity === undefined ? "without an integrity" : "with another integrity"}, so it cannot be checked against ${entry.integrity}.`,
        address
      )
    );
  }
  let script: HTMLScriptElement | undefined;
  if (!onPage) {
    script = doc.createElement("script");
    try {
      for (const [name, value] of Object.entries(entry.attributes ?? {})) {
        script.setAttribute(name, value);
      }
      if (entry.classic === true) {
        script.async = false;
      } else {
        script.type = "module";
      }
      if (entry.integrity !== undefined) {
        script.setAttribute("integrity", entry.integrity);
        if (!script.hasAttribute("crossorigin")) {
          script.setAttribute("crossorigin", "anonymous");
        }
      }
      script.setAttribute("data-datum-binding-script", "");
      // A page that enforces Trusted Types without allowing the policy refuses the address here,
      // before anything is added or remembered.
      script.src = scriptSourceOf(address, doc) as string;
    } catch (thrown) {
      return Promise.reject(refusedScript(address, thrown));
    }
  }
  const added = script;
  const loaded = !added
    ? Promise.resolve()
    : new Promise<void>((resolve, reject) => {
        added.addEventListener("load", () => resolve(), { once: true });
        added.addEventListener(
          "error",
          () => {
            // Forgotten, so a corrected address or a retry is not answered from this failure.
            if (all.get(address)?.loaded === loaded) {
              all.delete(address);
            }
            added.remove();
            const integrityNote = entry.integrity !== undefined ? " (or its integrity does not match)" : "";
            reject(new AssetLoadError(`Script ${address} could not be loaded${integrityNote}.`, address));
          },
          { once: true }
        );
        ((doc.head as HTMLHeadElement | null) ?? doc.documentElement).append(added);
      });
  all.set(address, { integrity: onPage ? pageIntegrity : entry.integrity, loaded });
  return loaded;
}

/** Forgets every script load and script policy (what has run stays). For tests (`resetAssetCaches`). */
export function resetScriptCaches(): void {
  scriptsByDocument = new WeakMap();
  scriptPoliciesByWindow = new WeakMap();
}
