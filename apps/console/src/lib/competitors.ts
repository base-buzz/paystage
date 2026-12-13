/**
 * The watchtower's pure half (#1182): the registry contract, the surface arithmetic the Competitors tab
 * prints, and the change-feed rule that keeps a C-grade row from reading as fact.
 *
 * The registry is **hand-seeded**, capped at 30, and carries three tiers. Read it with
 * `loadRegistry()`; a registry over the cap or with an unknown cadence/property is a build failure,
 * not a quietly truncated list. The scanner and the tab import the same JSON so they cannot describe
 * different sets.
 *
 * Nothing here reads the clock or a socket. `buildFeed` takes `now`, and every row it returns carries
 * `asserted: false` when `classification === "C"`. That flag is the honesty requirement in code: the
 * UI may print a third party's statement, but it must label it unverified and never render it in the
 * grammar of a measured fact.
 */

import registryJson from "./competitors-registry.json";

export const COMPETITOR_CAP = 30;

export const CADENCES = ["daily", "weekly", "monthly"] as const;
export type Cadence = (typeof CADENCES)[number];

/**
 * The seven surfaces a competitor can press on. `safety` is kept separate everywhere: the tab shows
 * rail pressure and safety coverage as two columns because a rail-heavy company can offer no safety
 * layer at all (Coinbase is the named case).
 */
export const SURFACES = ["facilitator", "spec", "bazaar", "cdp", "wallet", "directory", "safety"] as const;
export type Surface = (typeof SURFACES)[number];

export const CLASSIFICATIONS = ["A", "B", "C"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export type EvidenceSource = "own" | "third-party";

export interface Competitor {
  readonly id: string;
  readonly host: string;
  readonly name: string;
  readonly tier: 1 | 2 | 3;
  readonly cadences: readonly Cadence[];
  readonly owned_by: string;
  readonly properties: readonly Surface[];
  readonly url: string;
  readonly evidence_source: EvidenceSource;
  readonly evidence_grade: Classification;
  /** Present on tier-3 rows: the Foundation member name the scanner looks for. */
  readonly member?: string;
  readonly active: boolean;
}

export interface CompetitorRegistry {
  readonly schema: string;
  readonly cap: number;
  readonly cadences: readonly string[];
  readonly properties: readonly string[];
  readonly tiers?: Readonly<Record<string, string>>;
  readonly competitors: readonly Competitor[];
}

const TIERS = [1, 2, 3] as const;

function isCadence(value: string): value is Cadence {
  return (CADENCES as readonly string[]).includes(value);
}

function isSurface(value: string): value is Surface {
  return (SURFACES as readonly string[]).includes(value);
}

/**
 * Every reason a registry cannot be used, in one list. Empty means valid.
 *
 * The cap is checked first because it is the load-bearing one: `cap 30` is the row's promise, and a
 * registry that silently keeps the first 30 would hide the 31st instead of failing. Active rows only
 * count — an `active: false` row is parked, not watched — but the cap is applied to the file's total
 * as well so a seed cannot grow past it unseen.
 */
export function validateRegistry(input: unknown): string[] {
  const errors: string[] = [];
  if (typeof input !== "object" || input === null) return ["registry is not an object"];
  const registry = input as Partial<CompetitorRegistry>;
  if (!Array.isArray(registry.competitors)) return ["registry.competitors is not an array"];

  const competitors = registry.competitors as Competitor[];
  const cap = typeof registry.cap === "number" ? registry.cap : COMPETITOR_CAP;
  if (cap > COMPETITOR_CAP) errors.push(`registry cap ${cap} exceeds the row's cap of ${COMPETITOR_CAP}`);
  if (competitors.length > Math.min(cap, COMPETITOR_CAP)) {
    errors.push(`registry holds ${competitors.length} competitors, cap is ${Math.min(cap, COMPETITOR_CAP)}`);
  }

  const ids = new Set<string>();
  const seenTiers = new Set<number>();
  for (const competitor of competitors) {
    const at = `competitor ${competitor?.id ?? "(no id)"}`;
    if (typeof competitor?.id !== "string" || competitor.id.length === 0) errors.push(`${at}: id is missing`);
    else if (ids.has(competitor.id)) errors.push(`${at}: id is duplicated`);
    else ids.add(competitor.id);

    if (typeof competitor?.host !== "string" || competitor.host.length === 0) errors.push(`${at}: host is missing`);
    if (typeof competitor?.name !== "string" || competitor.name.length === 0) errors.push(`${at}: name is missing`);
    if (competitor?.tier !== 1 && competitor?.tier !== 2 && competitor?.tier !== 3) {
      errors.push(`${at}: tier must be 1, 2 or 3`);
    } else {
      seenTiers.add(competitor.tier);
    }

    if (!Array.isArray(competitor?.cadences) || competitor.cadences.length === 0) {
      errors.push(`${at}: cadences must name at least one of ${CADENCES.join(", ")}`);
    } else {
      for (const cadence of competitor.cadences) {
        if (!isCadence(cadence)) errors.push(`${at}: unknown cadence "${cadence}"`);
      }
    }

    if (!Array.isArray(competitor?.properties) || competitor.properties.length === 0) {
      errors.push(`${at}: properties must name at least one overlap`);
    } else {
      for (const property of competitor.properties) {
        if (!isSurface(property)) errors.push(`${at}: unknown property "${property}"`);
      }
    }

    if (typeof competitor?.url !== "string" || !/^https:\/\//.test(competitor.url)) {
      errors.push(`${at}: url must be an https URL`);
    }
    if (competitor?.evidence_source !== "own" && competitor?.evidence_source !== "third-party") {
      errors.push(`${at}: evidence_source must be own or third-party`);
    }
    if (competitor?.evidence_grade !== "A" && competitor?.evidence_grade !== "B" && competitor?.evidence_grade !== "C") {
      errors.push(`${at}: evidence_grade must be A, B or C`);
    }
    if (competitor?.tier === 3 && (typeof competitor.member !== "string" || competitor.member.length === 0)) {
      errors.push(`${at}: a tier-3 Foundation row needs member`);
    }
  }

  for (const tier of TIERS) {
    if (!seenTiers.has(tier)) errors.push(`registry has no tier ${tier} competitor`);
  }
  return errors;
}

/** The seed, validated. Throws with every reason rather than returning a partial registry. */
export function loadRegistry(): CompetitorRegistry {
  const errors = validateRegistry(registryJson);
  if (errors.length > 0) throw new Error(`competitors-registry.json is invalid:\n- ${errors.join("\n- ")}`);
  return registryJson as unknown as CompetitorRegistry;
}

/** Tier counts as the tab and the report state them. */
export function tierCounts(competitors: readonly Competitor[]): Record<1 | 2 | 3, number> {
  return {
    1: competitors.filter((competitor) => competitor.tier === 1).length,
    2: competitors.filter((competitor) => competitor.tier === 2).length,
    3: competitors.filter((competitor) => competitor.tier === 3).length,
  };
}

/** Rail pressure is every overlapping surface except safety — a rail can be pressed without offering safety. */
export function railPressure(competitor: Pick<Competitor, "properties">): number {
  return competitor.properties.filter((property) => property !== "safety").length;
}

/** Safety coverage is its own column so a zero can never be mistaken for "no rail pressure". */
export function safetyCoverage(competitor: Pick<Competitor, "properties">): "safety layer" | "none" {
  return competitor.properties.includes("safety") ? "safety layer" : "none";
}

export interface CoverageRow {
  readonly id: string;
  readonly name: string;
  readonly tier: 1 | 2 | 3;
  readonly railPressure: number;
  readonly railSurfaces: readonly Surface[];
  readonly safetyCoverage: "safety layer" | "none";
}

export function buildCoverage(competitors: readonly Competitor[]): CoverageRow[] {
  return competitors
    .filter((competitor) => competitor.active)
    .map((competitor) => ({
      id: competitor.id,
      name: competitor.name,
      tier: competitor.tier,
      railPressure: railPressure(competitor),
      railSurfaces: competitor.properties.filter((property) => property !== "safety"),
      safetyCoverage: safetyCoverage(competitor),
    }))
    .sort((a, b) => a.tier - b.tier || b.railPressure - a.railPressure || a.name.localeCompare(b.name));
}

/** A `competitor_changes` row as the read layer returns it. */
export interface ChangeRow {
  readonly id: number | string;
  readonly competitor_id: string;
  readonly field: string;
  readonly before: string | null;
  readonly after: string | null;
  readonly classification: Classification;
  readonly evidence_url: string;
  readonly snapshot_sha: string;
  readonly seen_at: string;
}

export interface FeedRow extends ChangeRow {
  /** The competitor's display name from the registry, or the id when the registry no longer holds it. */
  readonly competitorName: string;
  readonly tier: 1 | 2 | 3 | null;
  /** False for C: the UI may print the claim but not in the grammar of a measurement. */
  readonly asserted: boolean;
  /** One sentence the row prints. A C row's sentence starts with "third party reports". */
  readonly statement: string;
  readonly gradeLabel: string;
  readonly shortSha: string;
}

const GRADE_LABEL: Record<Classification, string> = {
  A: "A — fetched dependency, tag or changelog",
  B: "B — their own notes",
  C: "C — third party, unverified",
};

/**
 * Importance order, not just recency. "Integration ranks above a price change": a fetched dependency
 * (A) sorts above a changelog, which sorts above pricing/endpoints (B), and a third-party row (C) is
 * last because it is the only one we cannot assert. Recency breaks ties.
 */
function changeRank(row: ChangeRow): number {
  if (row.classification === "A") return row.field === "dependency" ? 0 : 1;
  if (row.classification === "B") return row.field === "pricing" ? 3 : 2;
  return 4;
}

function changeStatement(row: ChangeRow): string {
  const before = row.before === null || row.before === "" ? "absent" : row.before;
  const after = row.after === null || row.after === "" ? "absent" : row.after;
  return `${row.field}: ${before} → ${after}`;
}

function unverifiedStatement(row: ChangeRow): string {
  const before = row.before === null || row.before === "" ? "absent" : row.before;
  const after = row.after === null || row.after === "" ? "absent" : row.after;
  return `third party reports ${row.field}: ${before} → ${after} — unverified, not asserted`;
}

/**
 * The lead panel: the last `days` of events, most important first, each row carrying the evidence URL,
 * its as-of and the snapshot sha. `now` is passed, never read, so the seven-day boundary is testable.
 */
export function buildFeed(
  changes: readonly ChangeRow[],
  competitors: readonly Competitor[],
  now: string | number | Date,
  days = 7,
): FeedRow[] {
  const end = new Date(now).getTime();
  const start = end - days * 24 * 60 * 60 * 1_000;
  const byId = new Map(competitors.map((competitor) => [competitor.id, competitor]));

  return changes
    .filter((row) => {
      const at = new Date(row.seen_at).getTime();
      return Number.isFinite(at) && at >= start && at <= end;
    })
    .map((row) => {
      const competitor = byId.get(row.competitor_id);
      return {
        ...row,
        competitorName: competitor?.name ?? row.competitor_id,
        tier: competitor?.tier ?? null,
        asserted: row.classification !== "C",
        statement: row.classification === "C" ? unverifiedStatement(row) : changeStatement(row),
        gradeLabel: GRADE_LABEL[row.classification],
        shortSha: row.snapshot_sha.slice(0, 12),
      };
    })
    .sort((a, b) => changeRank(a) - changeRank(b) || Date.parse(b.seen_at) - Date.parse(a.seen_at));
}

/** Every row the tab is allowed to print; C rows carry `asserted: false` for the renderer. */
export function isAsserted(row: Pick<FeedRow, "asserted">): boolean {
  return row.asserted;
}
