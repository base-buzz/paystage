/**
 * The data path behind `sift402.com/prospects` (#668).
 *
 * Two committed snapshots, joined on the lower-cased host:
 *
 *  - `directory.generated.json` — the checked-seller catalogue behind `/directory` and the
 *    `intel402` API. It supplies the host, category, price, payee and verification date.
 *  - `listings.generated.json` — the market snapshot. It supplies the observatory's 7-day
 *    settlements, payers and income where it has the host.
 *
 * The join is the product: the catalogue says a host answered an x402 challenge and what it sells;
 * the listing says whether anyone paid it. A field the listing does not have is `null` and renders
 * as `unknown`, never as zero.
 *
 * The only write in the dashboard is a prospect's score. It goes to Supabase through the existing
 * server-side helpers, keyed by host. A score that has never been set is `null`/`unscored`, which is
 * deliberately different from a score of `0` (a judgement the operator made).
 */
import directory from "@/lib/directory.generated.json";
import listings from "@/lib/listings.generated.json";
import { selectRowsStrict, upsertRow } from "@/lib/supabase";

interface DirectoryDemand {
  recipient: string;
  url: string;
  payments: number;
  valueUsd: number;
  source: string;
  capturedOn: string;
}

interface DirectoryRow {
  host: string;
  resource: string;
  category: string;
  priceUsd: number;
  method: string;
  lastVerifiedOn: string;
  verifiedSource: string;
  payTo: string;
  x402scan: DirectoryDemand | null;
}

interface DirectorySnapshot {
  generatedAt: string;
  verifiedOn: string;
  counts: { resources: number; hosts: number; withDemand: number };
  rows: DirectoryRow[];
}

interface ListingRow {
  host: string;
  name: string | null;
  settled: boolean;
  transfers7d: number | null;
  payers7d: number | null;
  income7dUsd: number | null;
  networks: string[];
  checkedAt: string | null;
  provenance: string[];
}

interface ListingsSnapshot {
  generatedAt: string;
  listings: ListingRow[];
}

const DIRECTORY = directory as unknown as DirectorySnapshot;
const LISTINGS = listings as unknown as ListingsSnapshot;

export const PROSPECT_SOURCES = {
  directory: {
    file: "apps/console/src/lib/directory.generated.json",
    generatedAt: DIRECTORY.generatedAt,
    verifiedOn: DIRECTORY.verifiedOn,
    definition: "the checked-seller catalogue: a listing means the host answered an x402 challenge when the probe asked",
  },
  listings: {
    file: "apps/console/src/lib/listings.generated.json",
    generatedAt: LISTINGS.generatedAt,
    definition: "the observatory's 7-day USDC transfers to payout addresses — its count, not our index",
  },
} as const;

export type Prospect = {
  host: string;
  name: string;
  /** Every category the host's catalogue rows carry, sorted. */
  categories: string[];
  /** The first category, for the one-line list. */
  category: string;
  /** Distinct catalogue resources for this host. */
  routes: number;
  /** Lowest advertised price across the host's resources. */
  minPriceUsd: number;
  payTo: string;
  lastVerifiedOn: string;
  verifiedSource: string;
  /** x402scan's recipient-level demand, when it attributed one. */
  demand: DirectoryDemand | null;
  /** The observatory's 7-day figures, when the host is in the market snapshot. */
  listing: {
    name: string | null;
    settled: boolean;
    transfers7d: number | null;
    payers7d: number | null;
    income7dUsd: number | null;
    networks: string[];
    checkedAt: string | null;
    provenance: string[];
  } | null;
};

export type ProspectRow = Prospect & {
  /** `null` is unscored. `0` is a score the operator set. */
  score: number | null;
  scoreUpdatedAt: string | null;
  scoreUpdatedBy: string | null;
};

export type ScoreRow = {
  host: string;
  score: number;
  updated_at: string;
  updated_by: string;
};

export type ScoreRead =
  | { ok: true; rows: ScoreRow[] }
  | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable"; status?: number };

export type ScoreWrite =
  | { ok: true; row: ScoreRow }
  | { ok: false; reason: "invalid_host" | "invalid_score" | "not_configured" | "no_service_key" | "forbidden" | "unwritable" };

export const SCORE_MIN = 0;
export const SCORE_MAX = 5;
export const SCORE_TABLE = "sift_prospect_scores";

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const LISTING_BY_HOST = new Map<string, ListingRow>();
for (const listing of LISTINGS.listings) {
  const host = listing.host.trim().toLowerCase();
  if (!LISTING_BY_HOST.has(host)) LISTING_BY_HOST.set(host, listing);
}

function buildProspects(): Prospect[] {
  const byHost = new Map<string, DirectoryRow[]>();
  for (const row of DIRECTORY.rows) {
    const host = row.host.trim().toLowerCase();
    const rows = byHost.get(host);
    if (rows) rows.push(row);
    else byHost.set(host, [row]);
  }

  const prospects: Prospect[] = [];
  for (const [host, rows] of byHost) {
    const categories = [...new Set(rows.map((row) => row.category))].sort();
    const demand = rows.find((row) => row.x402scan !== null)?.x402scan ?? null;
    const listing = LISTING_BY_HOST.get(host) ?? null;
    const latestVerified = rows
      .map((row) => row.lastVerifiedOn)
      .filter((date) => typeof date === "string" && date !== "")
      .sort()
      .at(-1);
    const first = rows[0]!;

    prospects.push({
      host,
      name: listing?.name ?? host,
      categories,
      category: categories[0] ?? "other",
      routes: rows.length,
      minPriceUsd: Math.min(...rows.map((row) => row.priceUsd)),
      payTo: first.payTo,
      lastVerifiedOn: latestVerified ?? DIRECTORY.verifiedOn,
      verifiedSource: first.verifiedSource,
      demand,
      listing: listing
        ? {
            name: listing.name,
            settled: Boolean(listing.settled),
            transfers7d: numberOrNull(listing.transfers7d),
            payers7d: numberOrNull(listing.payers7d),
            income7dUsd: numberOrNull(listing.income7dUsd),
            networks: Array.isArray(listing.networks) ? listing.networks : [],
            checkedAt: listing.checkedAt,
            provenance: Array.isArray(listing.provenance) ? listing.provenance : [],
          }
        : null,
    });
  }

  // Highest measured demand first; a host with no demand is not ranked as if it had zero.
  prospects.sort((a, b) => {
    const demandA = a.demand?.payments ?? -1;
    const demandB = b.demand?.payments ?? -1;
    if (demandB !== demandA) return demandB - demandA;
    const paidA = a.listing?.transfers7d ?? -1;
    const paidB = b.listing?.transfers7d ?? -1;
    if (paidB !== paidA) return paidB - paidA;
    return a.host.localeCompare(b.host);
  });
  return prospects;
}

/** Every catalogue host, once. The page prints `PROSPECTS.length` beside the source dates. */
export const PROSPECTS: Prospect[] = buildProspects();

export function findProspect(host: string): Prospect | null {
  const wanted = host.trim().toLowerCase();
  return PROSPECTS.find((prospect) => prospect.host === wanted) ?? null;
}

/** Read the operator's scores. A failed read is named, so the page can keep the real rows and say the score column is unavailable. */
export async function readScores(): Promise<ScoreRead> {
  return selectRowsStrict<ScoreRow>(
    SCORE_TABLE,
    "select=host,score,updated_at,updated_by&order=host.asc",
  );
}

/** The only write in the dashboard. Keyed on `host`, so a second save replaces that prospect's score rather than adding a row. */
export async function writeScore(host: string, score: unknown, address: string): Promise<ScoreWrite> {
  if (!findProspect(host)) return { ok: false, reason: "invalid_host" };

  const parsed = parseScore(score);
  if (parsed === null) return { ok: false, reason: "invalid_score" };

  const saved = await upsertRow<ScoreRow>(
    SCORE_TABLE,
    {
      host: host.trim().toLowerCase(),
      score: parsed,
      updated_at: new Date().toISOString(),
      updated_by: address.trim().toLowerCase(),
    },
    "host",
  );
  if (!saved) return { ok: false, reason: "unwritable" };
  return { ok: true, row: saved };
}

/** An integer 0..5, or null. `""` is not a score and not zero; it is a refusal. */
export function parseScore(input: unknown): number | null {
  if (typeof input === "number") {
    return Number.isInteger(input) && input >= SCORE_MIN && input <= SCORE_MAX ? input : null;
  }
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (!/^[0-5]$/.test(text)) return null;
  return Number(text);
}

/** Join the scores onto the committed rows without letting a score create a prospect. */
export function mergeScores(
  scores: readonly ScoreRow[],
  prospects: readonly Prospect[] = PROSPECTS,
): ProspectRow[] {
  const byHost = new Map<string, ScoreRow>();
  for (const row of scores) {
    const score = parseScore(row.score);
    if (score === null) continue; // a malformed value is ignored rather than rendered as a judgement
    byHost.set(row.host.trim().toLowerCase(), { ...row, score });
  }

  return prospects.map((prospect) => {
    const row = byHost.get(prospect.host);
    return {
      ...prospect,
      score: row?.score ?? null,
      scoreUpdatedAt: row?.updated_at ?? null,
      scoreUpdatedBy: row?.updated_by ?? null,
    };
  });
}
