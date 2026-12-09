import data from "./business-ideas.json";

/**
 * Per-idea pages (#927), and the sources table the design asks for.
 *
 * The design is `/work/ops/docs/plan/per-idea-pages.md` (2026-12-06). Its rule is the one this module
 * enforces: **a TAM gets a basis and a date or it is not written**, and **the data fields are only as
 * good as the source that states them** — so an unknown is `null` with a reason, never a placeholder.
 * The page therefore derives every rendered field from this file, and the tests read the same objects.
 *
 * Nothing here is a second spec. `competitors[].source` is the URL at which the competitor's claim is
 * stated (its pricing page or terms); `statedSource` is the upstream data source the competitor names,
 * and it is `null` when the competitor does not name one. A competitor with no `source` URL is not
 * rendered: `splitCompetitors` drops it and reports the omission, so the page can never show a claim
 * whose provenance is missing.
 */

export type Tam = {
  value: number | null;
  unit: string;
  basis: string;
  date: string;
};

export type Competitor = {
  name: string;
  note: string;
  statedSource: string | null;
  source: string | null;
  sourceId: string;
  checkedAt: string;
};

export type IdeaData = {
  size: string | null;
  sizeReason: string | null;
  licence: string | null;
  licenceReason: string | null;
  provenance: string;
  provenanceSourceIds: string[];
  format: string;
  updateCadence: string | null;
  updateCadenceReason: string | null;
};

export type BusinessIdea = {
  slug: string;
  title: string;
  summary: string;
  progress: { status: string; basis: string; asOf: string };
  tam: Tam;
  competitors: Competitor[];
  competitorsNote: string | null;
  data: IdeaData;
};

export type Reach = "direct" | "portal" | "guarded" | "unknown";

export type IdeaSource = {
  id: string;
  name: string;
  jurisdiction: string;
  category: string;
  url: string | null;
  origin: string;
  licence: string | null;
  useRestriction: string;
  format: string;
  approxRows: number | null;
  approxBytes: number | null;
  updateCadence: string | null;
  provenanceNote: string;
  reach: Reach;
  checkedAt: string;
};

type BusinessIdeasFile = {
  design: { path: string; dated: string; bytes: number };
  readOn: string;
  ideas: BusinessIdea[];
  sources: IdeaSource[];
};

const file = data as unknown as BusinessIdeasFile;

export const DESIGN = file.design;
export const READ_ON = file.readOn;
export const IDEAS: BusinessIdea[] = file.ideas;
export const SOURCES: IdeaSource[] = file.sources;

const SOURCE_BY_ID = new Map(SOURCES.map((source) => [source.id, source]));

export function getIdea(slug: string): BusinessIdea | undefined {
  return IDEAS.find((idea) => idea.slug === slug);
}

export function getSource(id: string): IdeaSource | undefined {
  return SOURCE_BY_ID.get(id);
}

/** A TAM is measured only when it carries a finite, positive number; a null is an absent measurement. */
export function isTamMeasured(tam: Tam): tam is Tam & { value: number } {
  return typeof tam.value === "number" && Number.isFinite(tam.value) && tam.value > 0;
}

/**
 * Keep only competitors whose claim has a source URL. The omitted names are returned so the page can
 * say that something was left out, rather than silently shrinking the list.
 */
export function splitCompetitors(competitors: Competitor[]): { shown: Competitor[]; omitted: string[] } {
  const shown = competitors.filter((c) => typeof c.source === "string" && /^https:\/\//.test(c.source));
  const omitted = competitors.filter((c) => !shown.includes(c)).map((c) => c.name);
  return { shown, omitted };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The guard, shared by the page's data test and the generated report. A problem is a field that would
 * render as an unsupported claim: a number with no basis, a source with no date, an idea pointing at
 * a source id that does not exist, or a competitor with no source.
 */
export function ideaProblems(idea: BusinessIdea): string[] {
  const problems: string[] = [];
  const where = `idea ${idea.slug || "(no slug)"}`;

  if (!idea.slug) problems.push(`${where}: no slug`);
  if (!idea.title) problems.push(`${where}: no title`);
  if (!idea.progress?.status?.trim()) problems.push(`${where}: no progress status`);
  if (!idea.progress?.basis?.trim()) problems.push(`${where}: progress has no basis`);
  if (!ISO_DATE.test(idea.progress?.asOf ?? "")) problems.push(`${where}: progress asOf is not an ISO date`);

  if (!idea.tam?.basis?.trim()) problems.push(`${where}: TAM has no basis`);
  if (!ISO_DATE.test(idea.tam?.date ?? "")) problems.push(`${where}: TAM date is not an ISO date`);
  if (idea.tam?.value !== null && !isTamMeasured(idea.tam)) {
    problems.push(`${where}: TAM value is neither null nor a positive finite number`);
  }

  for (const competitor of idea.competitors ?? []) {
    if (!competitor.name?.trim()) problems.push(`${where}: a competitor has no name`);
    if (!competitor.source || !/^https:\/\//.test(competitor.source)) {
      problems.push(`${where}: competitor ${competitor.name || "(unnamed)"} has no https source`);
    }
    if (!SOURCE_BY_ID.has(competitor.sourceId)) {
      problems.push(`${where}: competitor ${competitor.name || "(unnamed)"} points at unknown source ${competitor.sourceId}`);
    }
    if (!ISO_DATE.test(competitor.checkedAt ?? "")) {
      problems.push(`${where}: competitor ${competitor.name || "(unnamed)"} has no read date`);
    }
  }

  if (idea.data?.size === null && !idea.data.sizeReason?.trim()) problems.push(`${where}: null size has no reason`);
  if (idea.data?.licence === null && !idea.data.licenceReason?.trim()) problems.push(`${where}: null licence has no reason`);
  if (!idea.data?.provenance?.trim()) problems.push(`${where}: no data provenance`);
  if (!idea.data?.format?.trim()) problems.push(`${where}: no data format`);
  if (idea.data?.updateCadence === null && !idea.data.updateCadenceReason?.trim()) {
    problems.push(`${where}: null update cadence has no reason`);
  }
  for (const id of idea.data?.provenanceSourceIds ?? []) {
    if (!SOURCE_BY_ID.has(id)) problems.push(`${where}: data provenance points at unknown source ${id}`);
  }

  return problems;
}

export function sourceProblems(source: IdeaSource): string[] {
  const problems: string[] = [];
  const where = `source ${source.id || "(no id)"}`;
  for (const field of ["id", "name", "jurisdiction", "category", "origin", "useRestriction", "format", "provenanceNote"] as const) {
    if (!source[field]?.trim()) problems.push(`${where}: no ${field}`);
  }
  if (!ISO_DATE.test(source.checkedAt ?? "")) problems.push(`${where}: checkedAt is not an ISO date`);
  if (!["direct", "portal", "guarded", "unknown"].includes(source.reach)) problems.push(`${where}: unknown reach ${source.reach}`);
  if (source.url !== null && !/^https:\/\//.test(source.url)) problems.push(`${where}: url is neither null nor https`);
  return problems;
}

/** Every problem in the committed file. Empty means the data layer can be rendered without a caveat. */
export function dataProblems(): string[] {
  const problems: string[] = [];
  const slugs = new Set<string>();
  const ids = new Set<string>();
  for (const idea of IDEAS) {
    if (slugs.has(idea.slug)) problems.push(`duplicate idea slug ${idea.slug}`);
    slugs.add(idea.slug);
    problems.push(...ideaProblems(idea));
  }
  for (const source of SOURCES) {
    if (ids.has(source.id)) problems.push(`duplicate source id ${source.id}`);
    ids.add(source.id);
    problems.push(...sourceProblems(source));
  }
  return problems;
}
