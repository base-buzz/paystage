#!/usr/bin/env node
/**
 * Build the intel402 seller snapshot from the current census and the tools atlas (#1292).
 *
 * The old snapshot behind `/v1/intel402/seller` was the checked-sellers probe's 30-host
 * directory (dated 2026-11-27), so a host in the 5,705-host census such as `x402helper.xyz`
 * answered `404 not_in_snapshot`. The site separately quoted the older 1,239-origin sweep.
 *
 * This writer combines, and keeps the dates of, the three populations:
 *
 *   - the current census: `apps/console/src/lib/listings.generated.json` (5,705 host listings,
 *     captured 2026-12-01; provenance observatory/atlas) — membership only;
 *   - the tools atlas: `/work/ops/docs/state/tools-atlas.jsonl` (2,350 origins, 399,638 routes,
 *     dated 2026-11-29) — per-host route count, price band and a top-routes sample;
 *   - the checked-sellers probe: `apps/console/src/lib/directory.generated.json` (30 hosts, 96
 *     resources, verified 2026-11-27) — the only source allowed to say a host answered our probe.
 *
 * **No liveness is inferred.** A host absent from the probe is recorded with no probe block and
 * the API says `in the census, not probed`; the observatory's own `live`/`uptime` fields are not
 * copied into the certificate.
 *
 *   node scripts/gen-intel402-snapshot.mjs            # write
 *   node scripts/gen-intel402-snapshot.mjs --check    # exit 1 when the committed copy is stale
 *
 * When the ops atlas is not mounted (CI), `--check` still validates the committed snapshot's own
 * invariants — the counts it states against the rows it carries — instead of silently passing an
 * empty or malformed file.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/hosted/src/intel402-snapshot.generated.json");
const LISTINGS = join(ROOT, "apps/console/src/lib/listings.generated.json");
const LISTINGS_META = join(ROOT, "apps/console/src/lib/listings.source.json");
const DIRECTORY = join(ROOT, "apps/console/src/lib/directory.generated.json");
const CHECKED_SELLERS = join(ROOT, "apps/console/src/lib/checked-sellers.generated.json");
const ORIGINS_OPS = "/work/ops/docs/state/origins-classified-2026-11-28.json";
const ORIGINS_FIXTURE = join(ROOT, "scripts/fixtures/origins-classified-2026-11-28.json.gz");
const ATLAS = process.env.PAYSTAGE_TOOLS_ATLAS ?? "/work/ops/docs/state/tools-atlas.jsonl";

const CHECK = process.argv.includes("--check");

/** The classifier's ten slugs folded onto the six the intel402 taxonomy exposes. */
const CATEGORY_MAP = {
  "crypto-defi-market": "data",
  "business-risk-intel": "data",
  "infrastructure-utility": "infra",
  "search-web-retrieval": "search",
  "ai-inference-tools": "inference",
  communications: "other",
  "commerce-consumer": "other",
  "platform-marketplace": "other",
  "agent-spend-control": "payments",
  "other-unclear": "other",
};

const MAX_TOP_ROUTES = 5;
const FLAG_MULTIPLE = 100;
const TOP_ROUTE_DESC_CHARS = 160;

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const readMaybeGz = (path) => JSON.parse(
  (path.endsWith(".gz") ? gunzipSync(readFileSync(path)).toString("utf8") : readFileSync(path, "utf8")),
);

/** Same host normalisation the route applies: lowercase, no scheme, path or port. */
function normaliseHost(raw) {
  let value = String(raw ?? "").trim().toLowerCase();
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.split("/")[0] ?? "";
  value = value.split(":")[0] ?? "";
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(value) ? value : null;
}

function hostnameOfOrigin(origin) {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return normaliseHost(origin);
  }
}

function percentile(sorted, fraction) {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil(fraction * sorted.length));
  return sorted[Math.min(rank - 1, sorted.length - 1)] ?? null;
}

function roundUsd(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** The host-level atlas fold: union of (method, path) so http/https duplicates do not double a route count. */
function foldAtlas(entries) {
  const byHost = new Map();
  let totalRoutes = 0;
  let rawPricedRoutes = 0;
  for (const entry of entries) {
    const host = hostnameOfOrigin(entry.origin);
    if (!host) continue;
    let agg = byHost.get(host);
    if (!agg) {
      agg = { origins: 0, latestAt: "", routes: new Map(), sources: {} };
      byHost.set(host, agg);
    }
    agg.origins += 1;
    if (typeof entry.at === "string" && entry.at > agg.latestAt) agg.latestAt = entry.at;
    for (const [surface, count] of Object.entries(entry.sources ?? {})) {
      if (typeof count !== "number" || !Number.isFinite(count)) continue;
      agg.sources[surface] = Math.max(agg.sources[surface] ?? 0, count);
    }
    const tools = Array.isArray(entry.tools) ? entry.tools : [];
    totalRoutes += tools.length;
    for (const tool of tools) {
      const method = String(tool.method ?? "").toUpperCase();
      const path = String(tool.path ?? "");
      const key = `${method} ${path}`;
      if (!agg.routes.has(key)) agg.routes.set(key, { method, path, price: tool.price ?? null, desc: tool.desc ?? "" });
      if (tool.price === null || tool.price === undefined || tool.price === "") continue;
      const rawPrice = Number(tool.price);
      if (Number.isFinite(rawPrice) && rawPrice > 0) rawPricedRoutes += 1;
    }
  }

  const hosts = new Map();
  let totalPricedRoutes = 0;
  let totalFlaggedRoutes = 0;
  let totalRouteKeys = 0;
  for (const [host, agg] of byHost) {
    const tools = [...agg.routes.values()];
    totalRouteKeys += tools.length;

    /** Positive finite advertised prices are the band; null/zero is unpriced and a non-numeric price is malformed. */
    const positive = [];
    let malformed = 0;
    for (const tool of tools) {
      if (tool.price === null || tool.price === undefined || tool.price === "") continue;
      const value = Number(tool.price);
      if (!Number.isFinite(value)) {
        malformed += 1;
        continue;
      }
      if (value > 0) positive.push({ ...tool, priceUsd: value });
    }
    positive.sort((a, b) => a.priceUsd - b.priceUsd || a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
    totalPricedRoutes += positive.length;

    const prices = positive.map((tool) => tool.priceUsd);
    const p50 = percentile(prices, 0.5);
    const p90 = percentile(prices, 0.9);
    let band = null;
    let flaggedHigh = 0;
    let topRoutes = [];
    if (prices.length > 0 && p50 !== null) {
      const ceiling = p50 * FLAG_MULTIPLE;
      const unflagged = positive.filter((tool) => tool.priceUsd <= ceiling);
      flaggedHigh = positive.length - unflagged.length;
      totalFlaggedRoutes += flaggedHigh + malformed;
      const max = unflagged.length > 0 ? unflagged[unflagged.length - 1].priceUsd : prices[0];
      band = {
        min: roundUsd(prices[0]),
        p50: roundUsd(p50),
        p90: roundUsd(p90),
        max: roundUsd(max),
        unit: "per call",
        currency: "USD",
        priced_routes: positive.length,
        flagged_routes: flaggedHigh + malformed,
      };
      /** Top routes: highest advertised prices first, excluding malformed and >100x-median parse artifacts. */
      const ranked = [...unflagged].sort((a, b) => b.priceUsd - a.priceUsd || a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
      topRoutes = ranked.slice(0, MAX_TOP_ROUTES).map((tool) => ({
        method: tool.method,
        path: tool.path,
        price: roundUsd(tool.priceUsd),
        ...(tool.desc ? { description: String(tool.desc).slice(0, TOP_ROUTE_DESC_CHARS) } : {}),
      }));
    } else {
      totalFlaggedRoutes += malformed;
      topRoutes = tools.slice(0, MAX_TOP_ROUTES).map((tool) => ({
        method: tool.method,
        path: tool.path,
        ...(tool.desc ? { description: String(tool.desc).slice(0, TOP_ROUTE_DESC_CHARS) } : {}),
      }));
    }

    hosts.set(host, {
      as_of: agg.latestAt.slice(0, 10) || null,
      origins: agg.origins,
      route_count: tools.length,
      ...(band ? { price_band: band } : {}),
      ...(topRoutes.length > 0 ? { top_routes: topRoutes } : {}),
      sources: agg.sources,
      priced_routes: positive.length,
      flagged_routes: flaggedHigh + malformed,
    });
  }

  return {
    hosts,
    totalRoutes,
    rawPricedRoutes,
    totalRouteKeys,
    totalUniquePricedRoutes: totalPricedRoutes,
    totalFlaggedRoutes,
    originCount: entries.length,
  };
}

function build() {
  const listings = readJson(LISTINGS);
  const meta = readJson(LISTINGS_META);
  const directory = readJson(DIRECTORY);
  const checked = existsSync(CHECKED_SELLERS) ? readJson(CHECKED_SELLERS) : { rows: [] };

  const originsPath = existsSync(ORIGINS_OPS) ? ORIGINS_OPS : ORIGINS_FIXTURE;
  if (!existsSync(originsPath)) {
    throw new Error(`intel402-snapshot: no origin classifier run at ${ORIGINS_OPS} and no fixture at ${ORIGINS_FIXTURE}`);
  }
  const classified = readMaybeGz(originsPath);

  /** host -> { slug counts } from the classifier rows, majority wins, ties by slug. */
  const categoryCounts = new Map();
  for (const row of classified.rows ?? []) {
    const host = hostnameOfOrigin(row.url);
    if (!host) continue;
    const slug = CATEGORY_MAP[row.category];
    if (!slug) continue;
    let counts = categoryCounts.get(host);
    if (!counts) {
      counts = new Map();
      categoryCounts.set(host, counts);
    }
    counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  const classifiedCategory = (host) => {
    const counts = categoryCounts.get(host);
    if (!counts) return null;
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  };

  /** Probe rows folded per host; only these hosts may ever say `probed`. */
  const probeByHost = new Map();
  for (const row of directory.rows ?? []) {
    const host = normaliseHost(row.host);
    if (!host) continue;
    let probe = probeByHost.get(host);
    if (!probe) {
      probe = { rows: [], categories: new Set() };
      probeByHost.set(host, probe);
    }
    probe.rows.push(row);
    if (typeof row.category === "string" && row.category) probe.categories.add(row.category);
  }
  /**
   * `checked-sellers.generated.json` is the host-level challenge result; the directory is the
   * resource-level probe record. Only attach the challenge fields when both measured the same
   * date, or a later host-level run would sit under an earlier `last_verified_on`.
   */
  const checkedByHost = new Map();
  if (checked.verifiedOn && checked.verifiedOn === directory.verifiedOn) {
    for (const row of checked.rows ?? []) {
      const host = normaliseHost(row.host);
      if (host) checkedByHost.set(host, row);
    }
  }
  const probeRecord = (host) => {
    const probe = probeByHost.get(host);
    if (!probe) return null;
    const rows = probe.rows;
    const withDemand = rows.find((row) => row.x402scan !== null);
    const checkedRow = checkedByHost.get(host);
    const lastVerifiedOn = rows.map((row) => row.lastVerifiedOn).filter(Boolean).sort().at(-1) ?? directory.verifiedOn;
    const probePrices = rows.map((row) => row.priceUsd).filter((value) => Number.isFinite(value));
    return {
      verified_source: rows[0]?.verifiedSource ?? "checked-sellers-probe",
      last_verified_on: lastVerifiedOn,
      resources: rows.length,
      ...(probePrices.length > 0 ? { min_price_usd: Math.min(...probePrices) } : {}),
      pay_to: (withDemand ?? rows[0])?.payTo ?? "",
      ...(withDemand?.x402scan
        ? {
            demand: {
              recipient: withDemand.x402scan.recipient,
              url: withDemand.x402scan.url,
              payments: withDemand.x402scan.payments,
              value_usd: withDemand.x402scan.valueUsd,
              source: withDemand.x402scan.source,
              captured_on: withDemand.x402scan.capturedOn,
            },
          }
        : {}),
      ...(typeof checkedRow?.challengeCorrect === "boolean" ? { challenge_correct: checkedRow.challengeCorrect } : {}),
      ...(typeof checkedRow?.endpointsChecked === "number" ? { endpoints_checked: checkedRow.endpointsChecked } : {}),
      ...(typeof checkedRow?.endpointsCorrect === "number" ? { endpoints_correct: checkedRow.endpointsCorrect } : {}),
    };
  };

  const census = new Map();
  for (const listing of listings.listings ?? []) {
    const host = normaliseHost(listing.host);
    if (!host) continue;
    const block = {
      name: listing.name ?? listing.host,
      listed: listing.listed,
      settled: listing.settled,
      provenance: listing.provenance,
      networks: listing.networks,
      shared_payout: listing.sharedPayout,
      transfers_7d: listing.transfers7d,
      payers_7d: listing.payers7d,
      income_7d_usd: listing.income7dUsd,
      captured_on: meta.capturedOn,
      ...(typeof listing.routes === "number" ? { routes: listing.routes } : {}),
      ...(typeof listing.minPriceUsd === "number" ? { min_price_usd: listing.minPriceUsd } : {}),
      ...(typeof listing.cheapestUsd === "number" ? { cheapest_usd: listing.cheapestUsd } : {}),
      ...(listing.host !== host ? { census_host: listing.host } : {}),
    };
    census.set(host, block);
  }

  if (!existsSync(ATLAS)) {
    throw new Error(`intel402-snapshot: no tools atlas at ${ATLAS}`);
  }
  const atlasEntries = readFileSync(ATLAS, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
  const atlas = foldAtlas(atlasEntries);

  const allHosts = new Set([...census.keys(), ...atlas.hosts.keys(), ...probeByHost.keys()]);
  const hosts = {};
  for (const host of [...allHosts].sort()) {
    const censusBlock = census.get(host);
    const atlasBlock = atlas.hosts.get(host);
    const probe = probeRecord(host);
    const probeCategories = [...(probeByHost.get(host)?.categories ?? [])].sort();
    const category = probeCategories.length > 0 ? probeCategories : classifiedCategory(host) ? [classifiedCategory(host)] : [];
    const minPriceUsd =
      atlasBlock?.price_band?.min ??
      censusBlock?.min_price_usd ??
      censusBlock?.cheapest_usd ??
      probe?.min_price_usd;
    hosts[host] = {
      host,
      in_census: census.has(host),
      categories: category,
      ...(Number.isFinite(minPriceUsd) ? { min_price_usd: minPriceUsd } : {}),
      ...(censusBlock ? { census: censusBlock } : {}),
      ...(atlasBlock ? { atlas: atlasBlock } : {}),
      ...(probe ? { probe } : {}),
    };
  }

  const atlasDates = [...atlas.hosts.values()].map((entry) => entry.as_of).filter(Boolean).sort();
  const atlasDate = atlasDates.at(-1) ?? "2026-11-29";
  const snapshot = {
    note: "Generated by scripts/gen-intel402-snapshot.mjs from the committed census listings, the tools atlas and the checked-sellers probe — do not edit.",
    schema: "intel402-seller-snapshot/v2",
    generatedAt: meta.generatedAt,
    verifiedOn: meta.capturedOn,
    snapshot: {
      date: meta.capturedOn,
      census: {
        date: meta.capturedOn,
        generated_at: meta.generatedAt,
        source: meta.source,
        hosts: census.size,
        listed: Number(listings.counts?.total) || census.size,
        settled: Number(listings.counts?.settled) || 0,
        priced: Number(listings.counts?.priced) || 0,
        with_tool_list: Number(listings.counts?.withToolList) || 0,
      },
      atlas: {
        date: atlasDate,
        source: "ops/docs/state/tools-atlas.jsonl",
        origins: atlas.originCount,
        hosts: atlas.hosts.size,
        routes: atlas.totalRoutes,
        unique_routes: atlas.totalRouteKeys,
        priced_routes: atlas.rawPricedRoutes,
        unique_priced_routes: atlas.totalUniquePricedRoutes,
        flagged_routes: atlas.totalFlaggedRoutes,
      },
      probe: {
        date: directory.verifiedOn,
        source: "checked-sellers-probe (apps/console/src/lib/directory.generated.json)",
        hosts: probeByHost.size,
        resources: Array.isArray(directory.rows) ? directory.rows.length : 0,
      },
    },
    counts: {
      hosts: Object.keys(hosts).length,
      in_census: Object.values(hosts).filter((row) => row.in_census).length,
      in_atlas: Object.values(hosts).filter((row) => row.atlas).length,
      probed: Object.values(hosts).filter((row) => row.probe).length,
    },
    hosts,
    rows: directory.rows ?? [],
  };
  return snapshot;
}

/** Invariants that must hold even when the atlas is not mounted (CI). */
function validate(snapshot) {
  const problems = [];
  if (snapshot.schema !== "intel402-seller-snapshot/v2") problems.push(`schema is ${snapshot.schema}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(snapshot.verifiedOn ?? "")) problems.push("verifiedOn is not a date");
  if (snapshot.snapshot?.atlas?.origins !== 2350) problems.push(`atlas origins ${snapshot.snapshot?.atlas?.origins} != 2350`);
  if (snapshot.snapshot?.atlas?.routes !== 399638) problems.push(`atlas routes ${snapshot.snapshot?.atlas?.routes} != 399638`);
  if (snapshot.snapshot?.census?.hosts !== 5705) problems.push(`census hosts ${snapshot.snapshot?.census?.hosts} != 5705`);
  if (snapshot.snapshot?.probe?.hosts !== 30) problems.push(`probe hosts ${snapshot.snapshot?.probe?.hosts} != 30`);
  const keys = Object.keys(snapshot.hosts ?? {});
  if (snapshot.counts?.hosts !== keys.length) problems.push(`counts.hosts ${snapshot.counts?.hosts} != ${keys.length}`);
  if (snapshot.counts?.in_census !== keys.filter((key) => snapshot.hosts[key].in_census).length) {
    problems.push("counts.in_census does not match the host rows");
  }
  if (snapshot.counts?.probed !== keys.filter((key) => snapshot.hosts[key].probe).length) {
    problems.push("counts.probed does not match the host rows");
  }
  const helper = snapshot.hosts?.["x402helper.xyz"];
  if (!helper) problems.push("x402helper.xyz is missing from the snapshot");
  else {
    if (helper.atlas?.route_count !== 36105) problems.push(`x402helper route_count ${helper.atlas?.route_count} != 36105`);
    if (helper.atlas?.as_of !== "2026-11-29") problems.push(`x402helper route date ${helper.atlas?.as_of} != 2026-11-29`);
    if (!helper.atlas?.price_band) problems.push("x402helper has no price_band");
    if (!Array.isArray(helper.atlas?.top_routes) || helper.atlas.top_routes.length === 0) problems.push("x402helper has no top_routes");
    if (helper.probe) problems.push("x402helper must not carry a probe block (we did not probe it)");
  }
  for (const [host, record] of Object.entries(snapshot.hosts ?? {})) {
    if (record.probe) {
      if (!record.probe.last_verified_on) problems.push(`${host}: probed host has no last_verified_on`);
    }
  }
  return problems;
}

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error("intel402-snapshot: no committed snapshot — run node scripts/gen-intel402-snapshot.mjs");
    process.exit(1);
  }
  const committed = readJson(OUT);
  const problems = validate(committed);
  if (problems.length > 0) {
    console.error("intel402-snapshot: FAIL");
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  if (!existsSync(ATLAS)) {
    console.log(
      `intel402-snapshot: atlas not mounted — validated the committed snapshot (${committed.counts.hosts} hosts, x402helper ${committed.hosts["x402helper.xyz"].atlas.route_count} routes at ${committed.hosts["x402helper.xyz"].atlas.as_of})`,
    );
    process.exit(0);
  }
  const rebuilt = build();
  const rebuiltProblems = validate(rebuilt);
  if (rebuiltProblems.length > 0) {
    console.error("intel402-snapshot: derived snapshot failed validation");
    for (const problem of rebuiltProblems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  const same = JSON.stringify(rebuilt) === JSON.stringify(committed);
  if (!same) {
    console.error("intel402-snapshot: the committed snapshot is out of date — run node scripts/gen-intel402-snapshot.mjs");
    process.exit(1);
  }
  console.log(
    `intel402-snapshot: current — ${rebuilt.counts.hosts} hosts (${rebuilt.snapshot.census.hosts} in census, ${rebuilt.snapshot.atlas.hosts} in atlas, ${rebuilt.snapshot.probe.hosts} probed), atlas ${rebuilt.snapshot.atlas.routes.toLocaleString("en-US")} routes at ${rebuilt.snapshot.atlas.date}`,
  );
  process.exit(0);
}

const snapshot = build();
const problems = validate(snapshot);
if (problems.length > 0) {
  console.error("intel402-snapshot: derived snapshot failed validation");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
writeFileSync(OUT, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(
  `intel402-snapshot: wrote ${OUT.replace(ROOT, "")} — ${snapshot.counts.hosts} hosts (${snapshot.counts.in_census} in census, ${snapshot.snapshot.atlas.hosts} in atlas, ${snapshot.snapshot.probe.hosts} probed), atlas ${snapshot.snapshot.atlas.routes.toLocaleString("en-US")} routes at ${snapshot.snapshot.atlas.date}`,
);
