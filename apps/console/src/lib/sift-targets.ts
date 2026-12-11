/**
 * The researched prospects: businesses that hold valuable public data and publish no API (#662).
 *
 * This is a **different population from the Sellers page**: those are the 2,361 payees in the market snapshot, measured demand and all. These
 * are 106 *targets* — public sources worth reaching, most with no seller at all — ranked by documented agent demand.
 *
 * The demand column is a **domain-level proxy** (`hitsAreProxy: true` on every row, enforced by `bin/check-missing-api.mjs` in the ops tree),
 * not a request log: the ranking cannot be ordered by real hits until #696 deploys intel402 and fills `events.demand_host`. That sentence is
 * on the page, because the label is the credibility of the whole list.
 *
 * The list is generated from `/work/ops/docs/state/missing-api.json` (row #662) and committed here because the console reads only files that
 * are in the tree; `generatedOn` is in the file so a reader can see how old the snapshot is.
 */
import raw from "./missing-api.generated.json";

export interface TargetDemand {
  proxy: string;
  domainPayers7d: number;
  upperBoundUsd7d: number;
  domainEndpoints: number;
  sellers: string[];
  fit: number;
  hits: number;
  hitsUnit: string;
  hitsAreProxy: boolean;
}

export interface TargetReview {
  reviewedAt: string;
  verdict: string;
  reason: string;
  freshCheck?: { httpStatus: number; htmlForm: boolean; htmlTable: boolean };
}

export interface TargetDetection {
  source: string;
  observedAt: string;
  httpStatus: number;
  htmlForm: boolean;
  bulkHint: boolean;
  apiProbe: string;
  note: string;
}

export interface Target {
  rank: number;
  host: string;
  name: string;
  category: string;
  dataset: string;
  landing: string;
  ease: string;
  demand: TargetDemand;
  detection: TargetDetection;
  why: string;
  review: TargetReview;
}

export const TARGETS: readonly Target[] = (raw as { candidates: Target[] }).candidates;
export const TARGET_SNAPSHOT = {
  source: (raw as { source: string }).source,
  sourceRow: (raw as { sourceRow: string }).sourceRow,
  generatedOn: (raw as { generatedOn: string }).generatedOn,
};

/** Every row's demand is a proxy, and a page that shows one without saying so is the failure this product exists to avoid. */
export const ALL_DEMAND_IS_PROXY = TARGETS.every((t) => t.demand.hitsAreProxy);

export interface CategoryGroup {
  category: string;
  targets: readonly Target[];
}

export function groupByCategory(targets: readonly Target[] = TARGETS): readonly CategoryGroup[] {
  const map = new Map<string, Target[]>();
  for (const t of targets) {
    const list = map.get(t.category);
    if (list) list.push(t);
    else map.set(t.category, [t]);
  }
  return [...map.entries()]
    .map(([category, list]) => ({ category, targets: list.sort((a, b) => a.rank - b.rank) }))
    .sort((a, b) => b.targets.length - a.targets.length || a.category.localeCompare(b.category));
}

/** The ten rows the research actually read and judged; the rest carry a scan, a proxy and no verdict, which the table says. */
export function reviewedTargets(targets: readonly Target[] = TARGETS): readonly Target[] {
  return targets.filter((t) => Boolean(t.review?.verdict)).sort((a, b) => a.rank - b.rank);
}

export function categoryCounts(targets: readonly Target[] = TARGETS): readonly { category: string; count: number }[] {
  return groupByCategory(targets).map((g) => ({ category: g.category, count: g.targets.length }));
}
