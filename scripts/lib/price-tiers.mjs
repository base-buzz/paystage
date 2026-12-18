/**
 * The price-tier histogram behind `/price-index` (#1120 / R327).
 *
 * Joins the priced host-listing record (`provider-resources.generated.json`) to one dated observatory
 * capture and reports, per price tier:
 *
 *   - **host listings** — every priced host listing in the provider record, counted once;
 *   - **payee groups** — matched host listings de-duplicated by their identical 7-day figures
 *     `(payers7d, income7dUsd, transfers7d)` (R323's identical-figure proxy, a lower bound on sharing, not a
 *     seller count), with each unmatched listing kept as its own group and no recorded transfer;
 *   - **active share** — the share of those payee groups with at least one transfer in the 7-day window
 *     (`transfers7d > 0`). This is breadth, not depth.
 *
 * The group's price is its cheapest priced host listing, the same per-listing rule the host distribution uses.
 * Nothing here reads the network or `/work/ops`: the generator passes in the committed provider record and a
 * snapshot it read from the ops volume; a clean CI checkout validates the committed transcription instead.
 */

export const PRICE_TIERS_SCHEMA = "paystage-price-tiers/v1";

/** The exact sentence the page and the guard must share — a row without this definition is not publishable. */
export const ACTIVE_DEFINITION = "active = ≥1 transfer in 7 days";

/** The five R327 tiers, in ascending price order. Each boundary is stated once and tested in `inTier`. */
export const TIER_DEFINITIONS = [
  { id: "le-0.001", label: "≤ $0.001", range: "price ≤ $0.001", test: (price) => price <= 0.001 },
  { id: "0.001-0.005", label: "$0.001–$0.005", range: "price > $0.001 and ≤ $0.005", test: (price) => price > 0.001 && price <= 0.005 },
  { id: "0.005-0.01", label: "$0.005–$0.01", range: "price > $0.005 and < $0.01", test: (price) => price > 0.005 && price < 0.01 },
  { id: "0.01-0.05", label: "$0.01–$0.05", range: "price ≥ $0.01 and ≤ $0.05", test: (price) => price >= 0.01 && price <= 0.05 },
  { id: "gt-0.05", label: "> $0.05", range: "price > $0.05", test: (price) => price > 0.05 },
];

const ratio = (part, whole) => (whole > 0 ? part / whole : null);

/** The stable grouping key: the three 7-day figures, not a payout address (the capture carries none). */
export function figureKey(row) {
  return `${row?.payers7d}|${row?.income7dUsd}|${row?.transfers7d}`;
}

/**
 * Derive the complete tier record from the provider record and one snapshot's rows.
 *
 * Returns the exact record the generator writes and the page renders.
 */
export function derivePriceTiers(providerResources, snapshotRows) {
  if (!providerResources || !Array.isArray(providerResources.providers)) {
    throw new Error("price-tiers: the provider record has no provider rows");
  }
  if (!Array.isArray(snapshotRows)) throw new Error("price-tiers: the snapshot is not an array of rows");

  const snapshotByHost = new Map();
  for (const row of snapshotRows) {
    if (!row || typeof row.host !== "string") continue;
    const host = row.host.trim().toLowerCase();
    if (!snapshotByHost.has(host)) snapshotByHost.set(host, row);
  }

  const hosted = providerResources.providers.map((provider) => {
    const snapshot = snapshotByHost.get(String(provider.host).trim().toLowerCase()) ?? null;
    return { provider, snapshot };
  });
  const matched = hosted.filter((entry) => entry.snapshot !== null);
  const unmatched = hosted.filter((entry) => entry.snapshot === null);

  /** Matched listings collapse by identical 7-day figures; the group's price is its cheapest listing. */
  const groups = new Map();
  for (const { provider, snapshot } of matched) {
    const key = figureKey(snapshot);
    const existing = groups.get(key);
    const price = provider.priceUsd;
    if (existing) {
      existing.priceUsd = Math.min(existing.priceUsd, price);
      existing.hostListings += 1;
    } else {
      groups.set(key, {
        priceUsd: price,
        transfers7d: Number(snapshot.transfers7d) || 0,
        hostListings: 1,
        unmatched: false,
      });
    }
  }
  const matchedGroups = [...groups.values()];

  /** A listing with no record in the capture cannot be grouped: keep it as its own group, not active. */
  const unmatchedGroups = unmatched.map(({ provider }) => ({
    priceUsd: provider.priceUsd,
    transfers7d: 0,
    hostListings: 1,
    unmatched: true,
  }));
  const allGroups = [...matchedGroups, ...unmatchedGroups];

  const totalHostListings = providerResources.providers.length;
  const totalGroups = allGroups.length;

  const tiers = TIER_DEFINITIONS.map((definition) => {
    const hostListings = providerResources.providers.filter((provider) => definition.test(provider.priceUsd)).length;
    const tierGroups = allGroups.filter((group) => definition.test(group.priceUsd));
    const activePayeeGroups = tierGroups.filter((group) => group.transfers7d > 0).length;
    return {
      id: definition.id,
      label: definition.label,
      range: definition.range,
      hostListings,
      hostListingShare: ratio(hostListings, totalHostListings),
      payeeGroups: tierGroups.length,
      payeeGroupShare: ratio(tierGroups.length, totalGroups),
      activePayeeGroups,
      activeShare: ratio(activePayeeGroups, tierGroups.length),
    };
  });

  return {
    schema: PRICE_TIERS_SCHEMA,
    source: {
      providerRecord: "apps/console/src/lib/provider-resources.generated.json",
      priceField: "priceUsd — the cheapest priced endpoint per host listing",
      providerCaptureDate: providerResources.source?.capturedOn ?? null,
      priceDetailReadOn: providerResources.source?.detailReadOn ?? null,
      snapshot: null,
      snapshotDate: null,
      snapshotSha256: null,
      snapshotRows: snapshotRows.length,
    },
    activity: {
      definition: ACTIVE_DEFINITION,
      windowDays: 7,
      field: "transfers7d",
      note: "Active means at least one transfer in the 7-day window; it measures breadth, not depth.",
    },
    method: {
      join: "Provider-resource host listings joined by host to the dated observatory capture.",
      grouping:
        "Matched host listings are de-duplicated into payee groups by identical (payers7d, income7dUsd, transfers7d) 7-day figures — an identical-figure proxy for a shared payee, a lower bound on sharing and not a seller count. A group's price is its cheapest priced listing.",
      unmatched:
        "A host listing with no record in the capture is kept as its own payee group with no recorded transfer, so it is counted in the tier and not counted active.",
      tiers: TIER_DEFINITIONS.map(({ id, label, range }) => ({ id, label, range })),
    },
    population: {
      pricedHostListings: totalHostListings,
      matchedHostListings: matched.length,
      unmatchedHostListings: unmatched.length,
      payeeGroups: totalGroups,
      matchedPayeeGroups: matchedGroups.length,
      unmatchedPayeeGroups: unmatchedGroups.length,
    },
    tiers,
  };
}

/**
 * Audit a tier record. Returns a list of problems; an empty list means the artefact can be published.
 *
 * The two populations and the activity definition are required on every tier — a row missing either
 * population, or an artefact missing the definition, is the defect the row's check exists to catch.
 */
export function auditPriceTiers(record) {
  const problems = [];
  if (!record || typeof record !== "object") return ["price-tiers: the artefact is not an object"];
  if (record.schema !== PRICE_TIERS_SCHEMA) problems.push(`price-tiers: schema is ${String(record.schema)}, expected ${PRICE_TIERS_SCHEMA}`);
  const definition = record.activity?.definition;
  if (definition !== ACTIVE_DEFINITION || !/active = ≥1 transfer in 7 days/.test(String(definition ?? ""))) {
    problems.push(`price-tiers: the activity definition is missing or wrong — expected "${ACTIVE_DEFINITION}", got "${String(definition ?? "")}"`);
  }
  if (!Array.isArray(record.tiers) || record.tiers.length === 0) {
    problems.push("price-tiers: the artefact has no tier rows");
    return problems;
  }
  const population = record.population ?? {};
  let hostSum = 0;
  let groupSum = 0;
  const ids = new Set();
  for (const [index, tier] of record.tiers.entries()) {
    const where = `price-tiers: tier ${index + 1} (${tier?.id ?? "no id"})`;
    if (typeof tier?.id !== "string" || tier.id.trim() === "") problems.push(`${where}: no id`);
    else if (ids.has(tier.id)) problems.push(`${where}: duplicate id`);
    else ids.add(tier.id);
    if (typeof tier?.label !== "string" || tier.label.trim() === "") problems.push(`${where}: no label`);
    if (!Number.isInteger(tier?.hostListings) || tier.hostListings < 0) {
      problems.push(`${where}: renders without a host-listing count`);
    } else hostSum += tier.hostListings;
    if (!Number.isInteger(tier?.payeeGroups) || tier.payeeGroups <= 0) {
      problems.push(`${where}: renders without a payee-group population`);
    } else groupSum += tier.payeeGroups;
    if (Number.isInteger(tier?.hostListings) && tier.hostListings > 0 && !(tier.hostListingShare > 0 && tier.hostListingShare <= 1)) {
      problems.push(`${where}: host-listing share does not re-derive`);
    }
    if (Number.isInteger(tier?.payeeGroups) && tier.payeeGroups > 0) {
      if (!Number.isInteger(tier.activePayeeGroups) || tier.activePayeeGroups < 0 || tier.activePayeeGroups > tier.payeeGroups) {
        problems.push(`${where}: active payee-group count is missing or exceeds the population`);
      } else {
        const expected = tier.activePayeeGroups / tier.payeeGroups;
        if (tier.activeShare === null || tier.activeShare === undefined || Math.abs(tier.activeShare - expected) > 1e-9) {
          problems.push(`${where}: active share does not re-derive from active / payee groups`);
        }
      }
    }
  }
  if (hostSum !== population.pricedHostListings) {
    problems.push(`price-tiers: tier host listings sum to ${hostSum}, population says ${String(population.pricedHostListings)}`);
  }
  if (groupSum !== population.payeeGroups) {
    problems.push(`price-tiers: tier payee groups sum to ${groupSum}, population says ${String(population.payeeGroups)}`);
  }
  if (population.matchedHostListings + population.unmatchedHostListings !== population.pricedHostListings) {
    problems.push("price-tiers: matched + unmatched host listings do not close to the priced population");
  }
  return problems;
}
