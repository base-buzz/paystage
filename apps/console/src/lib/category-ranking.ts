/**
 * Read-side model for the R63 category ranking (#702).
 *
 * The numbers are **not derived here**: `scripts/gen-category-ranking.mjs` writes
 * `category-ranking.generated.json` from the committed R63 transcription, and `scripts/check-category-ranking.mjs`
 * re-derives every ratio. This module only types the committed bytes and formats them, so `/categories` cannot
 * invent a guarded ratio, a sample size or a buyer.
 *
 * Two presentation rules are enforced here, because they are the ones a page can quietly break:
 *
 *  - a ratio renders from its numerator and denominator, never from a typed string;
 *  - a category whose buyer is `null` renders **`no identified buyer`**, never blank and never omitted. `federal /
 *    other` is the case: R63 records "already served by vendors", which is a statement that no buyer was identified,
 *    not a buyer persona.
 */

import GENERATED from "@/lib/category-ranking.generated.json";

export const NO_IDENTIFIED_BUYER = "no identified buyer";
export const NO_ROUTE = "no route stated";

export interface CategoryRankingSource {
  kind: string;
  path: string;
  tableLines: string;
  tableHeaderLine: string;
  transcriptionNote: string;
}

export interface CategoryRankingDefinition {
  sourcesCounted: string;
  reachable: string;
  guardedShare: string;
  ratioDerivation: string;
}

export interface CategoryRow {
  rank: number;
  id: string;
  label: string;
  sourcesCounted: number;
  reachable: number;
  guardedCount: number;
  guardedRatio: number;
  guardedPercent: number;
  guardedShareStated: number;
  guardedShareStatedPercent: number;
  buyerPersona: string | null;
  buyerStated: string;
  route: string | null;
  routeStated: string;
  effort: string | null;
  measuredBusiness: boolean;
  measuredNote: string | null;
}

export interface CategoryRankingTotals {
  categories: number;
  sourcesCounted: number;
  guardedCount: number;
  guardedRatio: number;
  guardedPercent: number;
  statedSources: number;
  statedCategories: number;
  discrepancy: string;
}

export interface NextCategory {
  id: string;
  label: string;
  question: string;
  decidedBy: string;
  sourceLine: string;
}

export interface CategoryRanking {
  schema: string;
  researchId: string;
  title: string;
  readAt: string;
  generatedAt: string;
  source: CategoryRankingSource;
  definition: CategoryRankingDefinition;
  totals: CategoryRankingTotals;
  categories: CategoryRow[];
  nextCategory: NextCategory;
}

export const CATEGORY_RANKING = GENERATED as CategoryRanking;

/** The guarded share, from the two published counts. Whole percent, matching R63's own precision. */
export function formatGuardedRatio(row: Pick<CategoryRow, "guardedRatio">): string {
  return `${Math.round(row.guardedRatio * 100)}%`;
}

/** The numerator and denominator the ratio re-derives from, rendered as `8 of 11`. */
export function formatRatioParts(row: Pick<CategoryRow, "guardedCount" | "sourcesCounted">): string {
  return `${row.guardedCount} of ${row.sourcesCounted}`;
}

/** Sample size, spelled so a reader cannot mistake a count for a percentage. */
export function formatSampleSize(count: number): string {
  return `${count.toLocaleString("en-US")} source${count === 1 ? "" : "s"}`;
}

/** A null persona is a finding, not a gap: render the label the row requires. */
export function buyerLabel(row: Pick<CategoryRow, "buyerPersona">): string {
  return row.buyerPersona ?? NO_IDENTIFIED_BUYER;
}

/** A null route is likewise stated, never left blank. */
export function routeLabel(row: Pick<CategoryRow, "route">): string {
  return row.route ?? NO_ROUTE;
}

/** The rows in R63's rank order (highest guarded share first). */
export const RANKED = CATEGORY_RANKING.categories;
