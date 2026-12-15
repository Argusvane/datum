/**
 * What one change of the form moved — ids and where answers are stored — followed by
 * <datum-form-builder> into the PDF layouts and the journeys of its seed, for each side whose
 * mode is not registered, and into a mode for the Undo and Redo of steps it took that way.
 */
import {
  pdfLayoutsOf,
  renamePdfLayoutConditions,
  renameReferencesInConfiguration,
  type DatumBuilderChangeDetail,
  type FormDefinition,
  type JourneyBuilderMode,
  type PdfBuilderMode
} from "@argusvane/datum-engine";

import type { DatumFormBuilderElement } from "../builder-element.js";
import type {
  DatumFormBuilderChangeDetail,
  DatumJourneyChangeDetail,
  DatumPdfLayoutChangeDetail,
  MovedValuePath
} from "../builder-element-types.js";
import { emit, reportError } from "../support.js";
import { withJourney } from "./compose-definition.js";

/** Where one change's follow for a side goes (see {@link SeedFollow.sideToFollow}). */
type FollowTarget = "seed" | "mode" | undefined;

/** What {@link SeedFollow} reads of the element it serves. */
export interface SeedFollowHost {
  /** The element, by its public surface: the definition each side's change carries, and the builder whose words it reports in. */
  element: Pick<DatumFormBuilderElement, "definition" | "builder"> & HTMLElement;
  seed: () => FormDefinition;
  setSeed: (seed: FormDefinition) => void;
  pdfMode: () => PdfBuilderMode | undefined;
  journeyMode: () => JourneyBuilderMode | undefined;
}

/** The seed route: the form's moves followed into the sides that have no mode to follow them. */
export class SeedFollow {
  /**
   * Where answers moved with each rename the form made, by the ids as first made (`from>to`), `[]` when
   * the answer did not move: its Undo (turned round) and its Redo move the layouts' paths the same way.
   */
  private readonly seededDataPaths = new Map<string, MovedValuePath[]>();
  /**
   * The steps (a rename by its ids, an edit by its first moved path, as first made) the seed route
   * followed into a side's seed while that side had no mode. Such a step has no entry of its own in
   * the mode's history, so once the mode has registered its Undo and Redo are followed here.
   */
  private readonly seededSteps: Record<"pdf" | "journeys", Set<string>> = { pdf: new Set(), journeys: new Set() };

  private readonly host: SeedFollowHost;

  constructor(host: SeedFollowHost) {
    this.host = host;
  }

  /** The form was seeded anew: no step before it is to be followed. */
  public clear(): void {
    this.seededDataPaths.clear();
    this.seededSteps.pdf.clear();
    this.seededSteps.journeys.clear();
  }

  /**
   * What one change of the form moved — a component given a new id (`renamed`), a
   * rename an Undo or a Redo made again (`renameStepped`), and where answers are stored
   * (`dataMoved`, an Undo's reversed and a Redo's repeated moves among them) — followed into the
   * PDF layouts and the journeys of the seed, for each side whose mode is not registered: off,
   * hidden, its chunk still coming or failed. The seed is no part of the form's
   * history, so every change that moved something reaches it, as one map. A registered mode
   * follows the form itself (`formRenamed`, `formDataMoved`); a mode registering later reads the
   * seed as rewritten here, and has no entry in its history for those steps, so their Undo and
   * Redo are followed into the mode here (`seededSteps`). Each side rewritten is reported as its
   * own change after the form's, as its mode would.
   */
  public follow(detail: DatumBuilderChangeDetail): void {
    const { renamed, renameStepped, dataMoved, historyStep } = detail;
    const rename = renamed ?? renameStepped;
    const real = rename && rename.from !== "" && rename.from !== rename.to ? rename : undefined;
    const undone = historyStep === "undo";
    const own: MovedValuePath[] = [];
    const renameKeys: string[] = [];
    if (real) {
      // The step as it was first made: an Undo's ids run the other way.
      const first = undone ? `${real.to}>${real.from}` : `${real.from}>${real.to}`;
      renameKeys.push(`rename ${first}`);
      if (renamed) {
        if (renamed.dataPath !== undefined) {
          own.push(...("from" in renamed.dataPath ? [renamed.dataPath] : renamed.dataPath));
        }
        this.seededDataPaths.set(first, [...own]);
      } else {
        // The rename's own data path was told once, with the rename; its Undo's is that, turned round.
        const told = this.seededDataPaths.get(first) ?? [];
        own.push(...(undone ? told.map((move) => ({ from: move.to, to: move.from })) : told));
      }
    }
    // What the edit moved besides the rename is told in the places the rename left them: it is followed after the rename, and an Undo's reversed moves before the rename is put back.
    const rest = dataMoved ?? [];
    const moveKeys =
      rest.length > 0 ? [`move ${undone ? `${rest[0]!.to}>${rest[0]!.from}` : `${rest[0]!.from}>${rest[0]!.to}`}`] : [];
    const sides = {
      pdf: this.sideToFollow("pdf", [...renameKeys, ...moveKeys], historyStep),
      journeys: this.sideToFollow("journeys", renameKeys, historyStep)
    };
    const steps = undone
      ? [
          () => this.followInSeed("", "", rest, sides),
          () => this.followInSeed(real?.from ?? "", real?.to ?? "", own, sides)
        ]
      : [
          () => this.followInSeed(real?.from ?? "", real?.to ?? "", own, sides),
          () => this.followInSeed("", "", rest, sides)
        ];
    for (const step of steps) {
      step();
    }
  }

  /**
   * Where one change's follow for a side goes: its seed while the side has no mode (and the step is
   * remembered, as it has no entry in a mode's history); its mode for the Undo or Redo of such a
   * step once the mode has registered; nowhere for a step a registered mode follows with an entry of its own.
   */
  private sideToFollow(
    side: "pdf" | "journeys",
    keys: readonly string[],
    historyStep: "undo" | "redo" | undefined
  ): FollowTarget {
    const remembered = this.seededSteps[side];
    const mode = side === "pdf" ? this.host.pdfMode() : this.host.journeyMode();
    if (mode === undefined) {
      const seed = this.host.seed();
      if (side === "pdf" ? seed.pdf : seed.journey) {
        for (const key of keys) {
          remembered.add(key);
        }
      }
      return "seed";
    }
    if (historyStep === undefined) {
      // A step the mode follows now holds its rewrite in the history; the same ids made again are no step of the seed's.
      for (const key of keys) {
        remembered.delete(key);
      }
      return undefined;
    }
    return keys.some((key) => remembered.has(key)) ? "mode" : undefined;
  }

  /** {@link follow} for the ids `from` → `to` (none when `from` is empty) and where answers went, on the sides it says. */
  private followInSeed(
    from: string,
    to: string,
    dataPath: readonly MovedValuePath[],
    sides: { pdf: FollowTarget; journeys: FollowTarget }
  ): void {
    const renaming = from !== "" && from !== to;
    dataPath = dataPath.filter((move) => move.from !== "" && move.from !== move.to);
    if (!renaming && dataPath.length === 0) {
      return;
    }
    const { element, seed } = this.host;
    const pdfMode = sides.pdf === "mode" ? this.host.pdfMode() : undefined;
    const pdf = sides.pdf === "seed" ? seed().pdf : pdfMode?.pdfConfiguration;
    if (sides.pdf && pdf) {
      const followed = renamePdfLayoutConditions(pdf, from, to, dataPath.length > 0 ? dataPath : undefined);
      // Formulas that spell the old id but do not parse stay as written: say so, as a registered PDF mode does.
      for (const note of renaming ? followed.unparsed : []) {
        reportError(
          element,
          "pdf.rename-unparsed",
          element
            .builder!.shellText("pdf.rename.unparsed")
            .replace(
              /\{(\w+)\}/g,
              (_match, name: string) =>
                ({ layout: note.layoutId, where: note.where, from, to, formula: note.formula })[name] ?? ""
            )
        );
      }
      if (followed.configuration !== pdf) {
        if (pdfMode) {
          pdfMode.pdfConfiguration = followed.configuration;
        } else {
          this.host.setSeed({ ...seed(), pdf: followed.configuration });
        }
        const definition = element.definition;
        for (const id of followed.renamed) {
          const layout = pdfLayoutsOf(followed.configuration).find((entry) => entry.id === id);
          if (layout) {
            emit<DatumPdfLayoutChangeDetail>(element, "datum-pdf-layout-change", {
              layout,
              pdf: followed.configuration,
              definition,
              reason: "layouts"
            });
          }
        }
        emit<DatumFormBuilderChangeDetail>(element, "datum-builder-change", {
          definition,
          reason: "layouts",
          mode: "pdf",
          selectedComponentId: undefined
        });
      }
    }
    const journeyMode = sides.journeys === "mode" ? this.host.journeyMode() : undefined;
    const current = sides.journeys === "seed" ? seed().journey : journeyMode?.journeyConfiguration;
    if (renaming && sides.journeys && current) {
      const journey = renameReferencesInConfiguration(current, from, to);
      if (journey !== current) {
        if (journeyMode) {
          journeyMode.reseed(journey);
        } else {
          this.host.setSeed(withJourney(seed(), journey));
        }
        const definition = element.definition;
        emit<DatumJourneyChangeDetail>(element, "datum-journey-change", {
          configuration: journey,
          definition,
          reason: "form-rename"
        });
        emit<DatumFormBuilderChangeDetail>(element, "datum-builder-change", {
          definition,
          reason: "form-rename",
          mode: "journeys",
          selectedComponentId: undefined
        });
      }
    }
  }
}
