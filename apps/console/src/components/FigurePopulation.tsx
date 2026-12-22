import type { CSSProperties } from "react";

import REGISTER from "@/lib/figure-register.generated.json";

/**
 * **The population string that has to sit beside a published figure (#1871).**
 *
 * A label is shorthand, and the same shorthand named different numbers on different pages: "income 7d"
 * was $586,811 from the observatory's payout-address capture, $246,456 from the 7-day payee join and
 * $198,436 from the per-chain split. A reader who compares two of those has compared nothing, so every
 * figure in the register renders its own tuple beside the number: **population, unit, window, source**.
 *
 * The text comes from `apps/console/src/lib/figure-register.generated.json`, which
 * `scripts/gen-figure-register.mjs` derives from the pages' data files — never typed here. A figure id
 * that is not in the register throws instead of rendering a blank: an unregistered number is a number
 * with no definition, and a silent empty string would read as "no population to state".
 *
 * `scripts/check-figure-labels.mjs` fails when a `data-figure` placement renders no
 * `<FigurePopulation>` for its id, so a new figure cannot ship without its population.
 */
export interface RegisterFigure {
  id: string;
  label: string;
  population: string;
  unit: string;
  window: string;
  source: string;
  page: string;
}

const FIGURES = (REGISTER as { figures: RegisterFigure[] }).figures;
const BY_ID = new Map(FIGURES.map((entry) => [entry.id, entry]));

/** The register entry for one id, or a throw naming the id that is missing. */
export function figureDefinition(id: string): RegisterFigure {
  const entry = BY_ID.get(id);
  if (!entry) {
    throw new Error(
      `figure ${id} is not in the figures register — run scripts/gen-figure-register.mjs, or add it to scripts/lib/figure-definitions.mjs`,
    );
  }
  return entry;
}

/** `income · USD · 7 days · logicnodes observatory (read 2026-12-06)` — one line, in tuple order. */
export function populationLine(entry: RegisterFigure): string {
  return `${entry.population} · ${entry.unit} · ${entry.window} · ${entry.source}`;
}

const STYLE: CSSProperties = {
  display: "block",
  marginTop: 2,
  fontSize: 11.5,
  lineHeight: 1.45,
  opacity: 0.7,
  /* A source URL is one long token; without this it pushes the span past its grid cell at 1624px. */
  overflowWrap: "anywhere",
  wordBreak: "break-word",
  minWidth: 0,
};

/**
 * The tuple beside one figure. `id` must be the same id as the adjacent `data-figure`, which
 * `check-figure-labels.mjs` enforces; `compact` keeps the population and unit and drops the window and
 * source for a dense table header, where the column note already carries them.
 */
export function FigurePopulation({
  id,
  compact = false,
  style,
}: {
  id: string;
  compact?: boolean;
  style?: CSSProperties;
}) {
  const entry = figureDefinition(id);
  return (
    <span data-figure-population={id} style={{ ...STYLE, ...style }}>
      {compact ? `${entry.population} · ${entry.unit}` : populationLine(entry)}
    </span>
  );
}
