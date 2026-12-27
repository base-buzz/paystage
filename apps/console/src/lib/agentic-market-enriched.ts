/**
 * The Agentic Market `enriched` flag on `/directory` (#1914, R825).
 *
 * `enriched` is the Agentic Market API's own per-service boolean — not the Bazaar curated list. The two sets overlap
 * on 8 of the 14 Bazaar curated hosts and disagree in both directions: 6 curated hosts are not enriched, and hosts
 * outside the curated list are enriched too. The data is a dated snapshot read on 2026-12-23 in R825, not a live walk.
 *
 * Every row carries `curated` and `enriched` separately. The disclosure sentence is a committed copy string so the
 * guard (`scripts/check-agentic-market-enriched.mjs`) can compare it with the data and fail when a count, a host or
 * the "not the Bazaar curated list" wording drifts.
 */
import generated from "@/lib/agentic-market-enriched.generated.json";

export interface AgenticMarketEnrichedRow {
  host: string;
  curated: boolean;
  enriched: boolean;
  /** The Agentic Market's hostname where it differs from the Bazaar curated host (e.g. zerion, coinmarketcap). */
  agenticMarketHost?: string;
  note?: string;
}

export interface AgenticMarketRequesterRow {
  name: string;
  host: string;
  curated: boolean;
  enriched: boolean;
}

export interface AgenticMarketEnrichedSnapshot {
  schema: string;
  capturedOn: string;
  source: {
    name: string;
    url: string;
    field: string;
    kind: string;
    readOn: string;
    study: string;
    method: string;
    note: string;
  };
  counts: {
    servicesAtRead: number;
    enrichedAtRead: number;
    curatedHosts: number;
    curatedEnriched: number;
    curatedNotEnriched: number;
    marketOnlyEnriched: number;
    requestersPresent: number;
    requestersNotFound: number;
  };
  curatedHosts: AgenticMarketEnrichedRow[];
  marketOnlyEnriched: AgenticMarketEnrichedRow[];
  requesters: AgenticMarketRequesterRow[];
  requestersNotFound: Array<{ name: string; host: string }>;
  notes: string[];
}

/** The committed 2026-12-23 snapshot. Never read as a live Agentic Market walk. */
export const AGENTIC_MARKET_ENRICHED: AgenticMarketEnrichedSnapshot = generated as AgenticMarketEnrichedSnapshot;

/**
 * The one sentence that must accompany the flag wherever it is shown. A guarded literal, not JSX: the check reads it
 * and compares it with the snapshot's counts, the four enriched-only hosts and the source date.
 */
export const ENRICHED_DISCLOSURE =
  "enriched — Agentic Market's own flag, not the Bazaar curated list: 8 of 14 curated hosts enriched, 6 not; non-curated hosts enriched too (paysponge.com, developers.rentcast.io, products.wolframalpha.com, coinmarketcap.com). Source: Agentic Market API, per-service bool, read 2026-12-23.";

/** `curated: yes/no` and `enriched: yes/no`, kept as two labels so a reader never has to infer one from the other. */
export function enrichedFlags(row: Pick<AgenticMarketEnrichedRow, "curated" | "enriched">): {
  curated: string;
  enriched: string;
} {
  return {
    curated: `curated: ${row.curated ? "yes" : "no"}`,
    enriched: `enriched: ${row.enriched ? "yes" : "no"}`,
  };
}
