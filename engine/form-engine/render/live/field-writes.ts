/**
 * What a mounted form writes to the runtime for its fields: the events a field's adapter reports
 * (`eventsFor`), the guard that refuses them while the form or the field takes no answer
 * (`guarded`), and what the writes have to remember between draws: which answers are still being
 * typed, and the parts typed in a date's boxes. One per mount (mount.ts), which owns the drawing.
 */
import { ownValue } from "../../core/state/form-state.js";
import type { ComponentPath } from "../../core/schema/types.js";
import { stringifyComponentPath } from "../../core/tree/component-path.js";
import { parseIsoDateParts } from "../../core/util/calendar-date.js";
import { messageOf } from "../core/thrown.js";
import type {
  BindingErrorDetail,
  DateFieldState,
  DateParts,
  FieldEvents,
  FieldState,
  FormBusy,
  LiveMode
} from "./contract.js";
import type { LiveMountOptions } from "./mount-types.js";

/** What the writes need of the form they belong to. */
export interface FieldWritesHost {
  readonly runtime: LiveMountOptions["runtime"];
  readonly mode: LiveMode;
  mounted(): boolean;
  /** Mounted, and drawing: not given up after a failed first draw. */
  live(): boolean;
  busy(): FormBusy | undefined;
  /** A field's state as last drawn. */
  stateOf(key: string): FieldState | undefined;
  redraw(): void;
  error(detail: BindingErrorDetail): void;
}

export interface FieldWrites {
  eventsFor(state: FieldState): FieldEvents;
  guarded(on: FieldEvents, key: string): FieldEvents;
  settleInput(): void;
  /** The parts typed in a date's boxes, while they still compose to the stored answer. */
  typedParts(key: string, stored: string): DateParts | undefined;
  /** Something wrote `path`: unless it was a date's own boxes, what was typed in them is forgotten. */
  written(path: ComponentPath): void;
  clear(): void;
}

export function createFieldWrites(host: FieldWritesHost): FieldWrites {
  const typed = new Map<string, { parts: DateParts; composed: string; path: string }>();
  /** True while the renderer writes a date's typed parts itself: that write is not the host's. */
  let writingParts = false;
  /** The value paths written interim (typed in, not yet left): only these are reported as committed. */
  const interim = new Set<string>();

  /** The leave-field check for `path`; the runtime's `validateOn` decides whether it checks at all. */
  function checkLeft(path: string, key: string): void {
    const check = host.runtime.validatePath?.(path);
    if (check) {
      check.catch((thrown: unknown) => host.error({ hook: "validatePath", id: key, message: messageOf(thrown) }));
    }
  }

  /** Reports `path` as committed when it was being typed in, once; nothing for a path never written interim. */
  function commitInterim(path: string): boolean {
    if (!interim.delete(path)) {
      return false;
    }
    host.runtime.commitValue?.(path);
    return true;
  }

  /** Commits every answer still being typed (`LiveForm.settleInput`). */
  function settleInput(): void {
    if (!host.live()) {
      return;
    }
    for (const path of [...interim]) {
      commitInterim(path);
    }
  }

  /**
   * The parts a date's boxes report, with each box the person left alone read from the answer
   * when something other than the person wrote it since the boxes were drawn. A draw held while an
   * input method composes in one box leaves its siblings showing what was there before a runtime
   * write (`setValue` on the same date); reported as they stand, they would undo the write. A box
   * still holding what the last draw put in it is untouched, so its part comes from the stored
   * answer; one that differs was typed, and stands. While the only writes since the draw are the
   * person's own (the typed parts compose to what is stored), the boxes are reported as they are.
   */
  function freshDateParts(key: string, path: string, reported: DateParts): DateParts {
    const drawn = host.stateOf(key);
    if (!drawn) {
      return reported;
    }
    const value = ownValue(host.runtime.state().values, path);
    const stored = typeof value === "string" ? value : "";
    const own = typed.get(key);
    if (own !== undefined ? own.composed === stored : stored === drawn.value) {
      return reported;
    }
    const drawnParts = (drawn as Partial<DateFieldState>).parts ?? parseIsoDateParts(drawn.value);
    const current = parseIsoDateParts(stored);
    const pick = (part: keyof DateParts): string =>
      reported[part] !== drawnParts[part] ? reported[part] : current[part];
    return { year: pick("year"), month: pick("month"), day: pick("day") };
  }

  /**
   * The renderer's own writes for a field, before the features wrap them. A write made while
   * typing is interim and enters the path in `interim`; a final one (a pick) takes it out, since
   * what it wrote is what the person meant. `commit` reports a typed answer as committed and
   * runs the leave-field check either way.
   */
  function eventsFor(state: FieldState): FieldEvents {
    const path = state.valuePath;
    const key = state.key;
    const note = (isInterim: boolean): void => {
      if (isInterim) {
        interim.add(path);
      } else {
        interim.delete(path);
      }
    };
    return {
      input: (value, inputOptions) => {
        const isInterim = inputOptions?.interim === true;
        note(isInterim);
        host.runtime.setValue(path, value, isInterim ? { interim: true } : undefined);
        // After the write, which forgets what the control said.
        if (inputOptions?.badInput === true) {
          host.runtime.setInputState?.(path, { badInput: true });
        }
      },
      parts: (reported, partsOptions) => {
        const isInterim = partsOptions?.interim === true;
        note(isInterim);
        const parts = freshDateParts(key, path, reported);
        writingParts = true;
        let composed: string;
        try {
          composed = host.runtime.setDateParts
            ? host.runtime.setDateParts(path, parts, isInterim ? { interim: true } : undefined)
            : (() => {
                // A year typed in fewer than four digits is no year yet, as the runtime's own reading has it.
                const whole = parts.year.trim().length >= 4 && parts.month.trim() !== "" && parts.day.trim() !== "";
                const answer = whole
                  ? `${parts.year.trim()}-${parts.month.trim().padStart(2, "0")}-${parts.day.trim().padStart(2, "0")}`
                  : "";
                host.runtime.setValue(path, answer, isInterim ? { interim: true } : undefined);
                return answer;
              })();
        } finally {
          writingParts = false;
        }
        if (parts.year.trim() !== "" || parts.month.trim() !== "" || parts.day.trim() !== "") {
          typed.set(key, {
            parts: { year: parts.year.trim(), month: parts.month.trim(), day: parts.day.trim() },
            composed,
            path
          });
        } else {
          typed.delete(key);
        }
      },
      commit: () => {
        commitInterim(path);
        checkLeft(path, key);
      }
    };
  }

  /**
   * The write guard around a field's events: nothing reaches the runtime after unmount, while the
   * form is not live, or while the field (as last drawn) is read-only or disabled; a refused
   * write draws the stored answer back.
   */
  function guarded(on: FieldEvents, key: string): FieldEvents {
    const takes = (): boolean => {
      if (!host.live()) {
        return false;
      }
      const current = host.stateOf(key);
      // A submission in flight takes no answer: the fields are inert, and a browser without `inert` is refused here.
      return (
        host.mode === "interactive" &&
        host.busy() !== "submitting" &&
        current !== undefined &&
        !current.readOnly &&
        !current.disabled
      );
    };
    const refuse = (drawBack: boolean): boolean => {
      if (takes()) {
        return false;
      }
      if (drawBack) {
        host.redraw();
      }
      return true;
    };
    const out: FieldEvents = {
      input: (value, inputOptions) => {
        if (!refuse(true)) {
          on.input(value, inputOptions);
        }
      },
      parts: (parts, partsOptions) => {
        if (!refuse(true)) {
          on.parts(parts, partsOptions);
        }
      },
      commit: () => {
        if (!refuse(false)) {
          on.commit();
        }
      }
    };
    if (on.files) {
      const files = on.files.bind(on);
      out.files = (list) => {
        if (!refuse(true)) {
          files(list);
        }
      };
    }
    if (on.remove) {
      const remove = on.remove.bind(on);
      out.remove = (id) => {
        if (!refuse(true)) {
          remove(id);
        }
      };
    }
    if (on.download) {
      const download = on.download.bind(on);
      // Asking for an attachment writes nothing: allowed on a read-only field.
      out.download = (id) => {
        if (host.mounted()) {
          download(id);
        }
      };
    }
    return out;
  }

  return {
    eventsFor,
    guarded,
    settleInput,
    typedParts: (key, stored) => {
      const entry = typed.get(key);
      return entry !== undefined && entry.composed === stored ? entry.parts : undefined;
    },
    written: (path) => {
      if (writingParts || typed.size === 0) {
        return;
      }
      const written = stringifyComponentPath(path);
      for (const [key, entry] of typed) {
        if (entry.path === written) {
          typed.delete(key);
        }
      }
    },
    clear: () => {
      typed.clear();
      interim.clear();
    }
  };
}
