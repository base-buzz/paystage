#!/usr/bin/env node
/**
 * Backlog #1117 / #1119 — the four market counts side by side with their units, the 28%
 * over-grouping beside the identical-figure groups, and no seller count derived from the grouping.
 *
 * The four counts are different populations and must be printed with their own unit and window:
 *
 *   4,723 host listings · ~1,310 identical-figure groups (price artefact, 28% over-grouped,
 *   lower bound on sharing) · 2,361 payee addresses · 308 shipping payees
 *
 * This check:
 *   1. reads `apps/console/src/lib/market-counts.record.json`, requires exactly those four units,
 *      and checks the host-listing count against the committed provider record;
 *   2. checks R326's 28% over-grouping is recorded beside the identical-figure groups (115 of 407
 *      multi-host groups hold more than one payee: 272 + 115 + 20 = 407, 115/407 = 28%), and that
 *      the record says it is a price artefact and never a seller count;
 *   3. checks the seller count is the payee join's (2,361 payee records · 308 shipping payees) and
 *      that payee-figures.ts / MarketCountsPanel.tsx print both the 28% over-grouping and the
 *      payee-join seller count;
 *   4. closes the proxy arithmetic (matched − shared hosts + multi-host groups + unmatched);
 *   5. when the ops volume is mounted, re-derives the ~1,310 proxy groups and the 2,361/308 payee
 *      counts from the raw snapshots (a GitHub checkout reports them unverifiable, never failed);
 *   6. scans the market-count surfaces for a count-shaped "sellers" phrase without one of the four
 *      units, a group count carrying a seller label, and a percentile without a population;
 *   7. keeps the board's existing "hosts, not sellers" sentences in place.
 *
 *   node scripts/check-market-count-units.mjs   # exit 0 clean · 1 violation · 2 unreadable
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { MARKET_COUNT_UNITS, scanText } from "./lib/market-count-units.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = join(ROOT, "apps/console/src/lib/market-counts.record.json");
const PROVIDERS = join(ROOT, "apps/console/src/lib/provider-resources.generated.json");
const OBSERVATORY_PROVIDERS = join(ROOT, "apps/console/src/lib/market-observatory.providers.json");

/** The surfaces that print or define a market count. */
export const SURFACES = [
  "apps/console/src/app/price-index/page.tsx",
  "apps/console/src/app/board-site/method/page.tsx",
  "apps/console/src/app/board-site/page.tsx",
  "apps/console/src/app/board-site/sellers/page.tsx",
  "apps/console/src/components/MarketCountsPanel.tsx",
  "apps/console/src/components/board-site/MarketSections.tsx",
  "apps/console/src/components/board-site/MarketRankings.tsx",
  "apps/console/src/components/board-site/SellerCountCatalogue.tsx",
  "apps/console/src/lib/payee-figures.ts",
  "apps/console/src/lib/payee-map.ts",
  "apps/console/src/lib/listings.ts",
  "apps/console/src/lib/market-payees.ts",
  "apps/console/src/lib/provider-resources.ts",
];

const REQUIRED_KEPT_SENTENCES = [
  {
    file: "apps/console/src/components/board-site/MarketSections.tsx",
    phrase: "These are host listings, not distinct payees",
    why: "the board's market-coverage sentence must stay hosts-not-sellers in its current wording (#906/#939)",
  },
  {
    file: "apps/console/src/lib/listings.ts",
    phrase: "not a seller count",
    why: "MARKET_NOTE must keep saying a host listing total is not a seller count (#906)",
  },
  {
    file: "apps/console/src/components/board-site/MarketRankings.tsx",
    phrase: "A listing count is not a seller count",
    why: "the three-way ranking scope sentence must stay (#907)",
  },
];

const failures = [];
const notes = [];
const fail = (message) => failures.push(message);
const readText = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};
const readJson = (path, label) => {
  const text = readText(path, label);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${label} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
};
const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

const record = readJson(RECORD, "market-counts record");
const providers = readJson(PROVIDERS, "provider-resources record");

if (record) {
  if (record.schema !== "paystage-market-counts/v1") fail(`record schema is ${String(record.schema)}, expected paystage-market-counts/v1`);
  if (!isDate(record.recordedOn)) fail("record has no recordedOn date");
  const counts = Array.isArray(record.counts) ? record.counts : [];
  if (counts.length !== MARKET_COUNT_UNITS.length) fail(`record has ${counts.length} counts, expected ${MARKET_COUNT_UNITS.length}`);
  const units = counts.map((count) => count?.unit);
  for (const unit of MARKET_COUNT_UNITS) {
    if (!units.includes(unit)) fail(`record is missing the unit "${unit}"`);
  }
  const byId = new Map(counts.map((count) => [count?.id, count]));
  const host = byId.get("host-listings");
  const proxy = byId.get("identical-figure-groups");
  const payees = byId.get("payee-addresses");
  const shipping = byId.get("shipping-payees");

  if (!host) fail("record has no host-listings count");
  if (!proxy) fail("record has no identical-figure-groups count");
  if (!payees) fail("record has no payee-addresses count");
  if (!shipping) fail("record has no shipping-payees count");

  for (const count of counts) {
    if (!Number.isInteger(count?.value) || count.value <= 0) fail(`${count?.id}: value is not a positive integer`);
    if (typeof count?.display !== "string" || count.display.trim() === "") fail(`${count?.id}: no display string`);
    if (!isDate(count?.captureDate)) fail(`${count?.id}: no captureDate`);
    if (typeof count?.window !== "string" || count.window.trim() === "") fail(`${count?.id}: no window`);
    if (typeof count?.source !== "string" || count.source.trim() === "") fail(`${count?.id}: no source`);
    if (typeof count?.derivation !== "string" || count.derivation.trim() === "") fail(`${count?.id}: no derivation`);
    if (typeof count?.proxy !== "boolean") fail(`${count?.id}: proxy must be a boolean`);
  }

  if (host && providers) {
    const live = providers?.population?.withPricedPath;
    if (host.value !== live) fail(`host-listings is ${host.value}, the committed provider record has ${live}`);
    if (host.unit !== "host listings") fail(`host-listings unit is "${host.unit}", expected "host listings"`);
    if (host.proxy !== false) fail("host-listings must not be marked as a proxy");
  }

  if (proxy) {
    if (proxy.unit !== "identical-figure groups") fail(`proxy unit is "${proxy.unit}", expected "identical-figure groups"`);
    if (!/proxy/i.test(`${proxy.note ?? ""} ${proxy.derivation ?? ""}`) || !/lower bound/i.test(`${proxy.note ?? ""} ${proxy.derivation ?? ""}`)) {
      fail("the identical-figure group row must say it is a proxy and a lower bound on sharing");
    }
    if (!/price artefact/i.test(`${proxy.note ?? ""} ${proxy.derivation ?? ""}`)) {
      fail("the identical-figure group row must label the grouping a price artefact");
    }
    if (proxy.priceArtefact !== true) fail("identical-figure-groups must be marked priceArtefact: true");
    if (proxy.proxy !== true) fail("identical-figure-groups must be marked proxy: true");
    const a = proxy.arithmetic ?? {};
    const closed = Number(a.matched) - Number(a.sharedHosts) + Number(a.multiHostGroups) + Number(a.unmatched);
    if (![a.matched, a.sharedHosts, a.multiHostGroups, a.unmatched].every(Number.isFinite)) {
      fail("identical-figure-groups arithmetic fields are missing");
    } else if (closed !== proxy.value) {
      fail(`identical-figure-groups arithmetic gives ${closed}, record says ${proxy.value}`);
    }

    const over = proxy.overGrouping;
    if (!over) {
      fail("identical-figure-groups has no overGrouping block — R326's 28% over-grouping must sit beside the group count");
    } else {
      const fields = [
        "overGroupedPct",
        "overGroupedGroups",
        "singlePayeeGroups",
        "noPayeeGroups",
        "multiHostGroups",
        "hostsInMultiHostGroups",
        "hostsInSinglePayeeGroups",
        "singlePayeeHostPct",
      ];
      for (const field of fields) {
        if (!Number.isFinite(over[field])) fail(`identical-figure-groups overGrouping.${field} is not a number`);
      }
      if (over.overGroupedPct !== 28) fail(`overGrouping.overGroupedPct is ${String(over.overGroupedPct)}, expected 28`);
      if (over.singlePayeeGroups + over.overGroupedGroups + over.noPayeeGroups !== over.multiHostGroups) {
        fail(
          `overGrouping groups do not close: ${over.singlePayeeGroups} + ${over.overGroupedGroups} + ${over.noPayeeGroups} !== ${over.multiHostGroups}`,
        );
      }
      const derivedPct = Math.round((over.overGroupedGroups / over.multiHostGroups) * 100);
      if (derivedPct !== over.overGroupedPct) {
        fail(`overGrouping over-grouped groups ${over.overGroupedGroups}/${over.multiHostGroups} derive to ${derivedPct}%, record says ${over.overGroupedPct}%`);
      }
      if (!/R326|407|payee/i.test(over.method ?? "") || !/115|28/i.test(over.method ?? "")) {
        fail("overGrouping.method must name the R326 join and the 115/407 over-grouped groups");
      }
    }
  }

  const sellerCount = record.sellerCount;
  if (!sellerCount) {
    fail("record has no sellerCount block — the seller count must be the payee join's");
  } else {
    if (payees && sellerCount.payeeRecords !== payees.value) {
      fail(`sellerCount.payeeRecords is ${String(sellerCount.payeeRecords)}, payee-addresses says ${payees.value}`);
    }
    if (shipping && sellerCount.shippingPayees !== shipping.value) {
      fail(`sellerCount.shippingPayees is ${String(sellerCount.shippingPayees)}, shipping-payees says ${shipping.value}`);
    }
    if (sellerCount.payeeRecords !== 2361 || sellerCount.shippingPayees !== 308) {
      fail(`sellerCount is ${String(sellerCount.payeeRecords)}/${String(sellerCount.shippingPayees)}, expected 2,361 payee records / 308 shipping payees`);
    }
    if (!/payee join/i.test(sellerCount.basis ?? "") || !/never/i.test(sellerCount.basis ?? "")) {
      fail("sellerCount.basis must say it is the payee join and never derived from the identical-figure grouping");
    }
  }

  if (payees) {
    if (payees.unit !== "payee addresses") fail(`payee unit is "${payees.unit}", expected "payee addresses"`);
  }
  if (shipping) {
    if (shipping.unit !== "shipping payees") fail(`shipping unit is "${shipping.unit}", expected "shipping payees"`);
    if (payees && shipping.value >= payees.value) fail("shipping payees must be a subset of payee addresses");
    if (!/at least two|2|two or more/i.test(shipping.derivation ?? "")) fail("shipping payees derivation must say at least two paying hosts");
  }

  // Independent re-derivation when the ops volume is mounted. No ops volume in CI: say unverifiable, never pass silently.
  const proxySnapshot = "/work/ops/docs/state/market-snapshots/2026-12-13-3cea1eb790a4337e.json.gz";
  if (existsSync(proxySnapshot) && providers) {
    try {
      const rows = JSON.parse(gunzipSync(readFileSync(proxySnapshot)).toString("utf8"));
      const byHost = new Map(rows.map((row) => [String(row.host ?? "").toLowerCase(), row]));
      const groups = new Set();
      let matched = 0;
      for (const provider of providers.providers ?? []) {
        const row = byHost.get(String(provider.host).toLowerCase());
        if (!row) continue;
        matched += 1;
        groups.add(`${row.transfers7d}|${row.income7dUsd}|${row.payers7d}`);
      }
      const derived = groups.size + (providers.providers.length - matched);
      if (proxy && derived !== proxy.value) fail(`proxy groups re-derive to ${derived} from ${proxySnapshot}, record says ${proxy.value}`);
      else notes.push(`proxy groups verified against 2026-12-13 snapshot: ${derived}`);
    } catch (error) {
      fail(`could not re-derive proxy groups: ${error instanceof Error ? error.message : String(error)}`);
    }
  } else {
    notes.push("proxy groups unverifiable here (2026-12-13 snapshot not mounted) — checked against the committed record");
  }

  const sweepPath = "/work/ops/docs/state/host-sweep-2026-12-06.json";
  if (existsSync(sweepPath)) {
    try {
      const rows = JSON.parse(readFileSync(sweepPath, "utf8")).rows ?? [];
      const rawPayees = new Set(rows.map((row) => row.payTo).filter((value) => typeof value === "string" && value.trim() !== ""));
      if (payees && rawPayees.size !== payees.value) fail(`payee addresses re-derive to ${rawPayees.size} from ${sweepPath}, record says ${payees.value}`);

      const observatory = readJson(OBSERVATORY_PROVIDERS, "observatory provider rows");
      if (observatory) {
        const volumeByHost = new Map(observatory.rows.map((row) => [String(row.host).toLowerCase(), row]));
        const payingByPayee = new Map();
        for (const row of rows) {
          const address = String(row.payTo ?? "").trim().toLowerCase();
          if (address === "" || /^0x0{40}$/.test(address)) continue;
          const volume = volumeByHost.get(String(row.host).toLowerCase());
          if (!volume || !(volume.transfers7d > 0)) continue;
          if (!payingByPayee.has(address)) payingByPayee.set(address, new Set());
          payingByPayee.get(address).add(String(row.host).toLowerCase());
        }
        const shippingDerived = [...payingByPayee.values()].filter((hosts) => hosts.size >= 2).length;
        if (shipping && shippingDerived !== shipping.value) {
          fail(`shipping payees re-derive to ${shippingDerived} from ${sweepPath}, record says ${shipping.value}`);
        } else {
          notes.push(`shipping payees verified against 2026-12-06 sweep + 7-day volume: ${shippingDerived}`);
        }
      }
      if (payees && rawPayees.size === payees.value) notes.push(`payee addresses verified against 2026-12-06 sweep: ${rawPayees.size}`);
    } catch (error) {
      fail(`could not re-derive payee counts: ${error instanceof Error ? error.message : String(error)}`);
    }
  } else {
    notes.push("payee addresses and shipping payees unverifiable here (2026-12-06 sweep not mounted) — checked against the committed record");
  }
}

// Copy rules over the market-count surfaces.
const violations = [];
for (const relative of SURFACES) {
  const path = join(ROOT, relative);
  if (!existsSync(path)) continue;
  violations.push(...scanText(readFileSync(path, "utf8"), relative));
}

for (const violation of violations.slice(0, 20)) {
  const message =
    violation.rule === "seller-count-without-unit"
      ? `"${violation.phrase}" has no market unit (host listings · identical-figure groups · payee addresses · shipping payees)`
      : violation.rule === "group-count-with-seller-label"
        ? `"${violation.phrase}" puts a seller label on the identical-figure group count (a price artefact, never a seller count)`
        : `percentile "${violation.phrase}" has no stated population`;
  fail(`${violation.file}:${violation.line}: ${message} — ${violation.sentence.slice(0, 160)}`);
}
if (violations.length > 20) fail(`... and ${violations.length - 20} more copy violation(s)`);

for (const { file, phrase, why } of REQUIRED_KEPT_SENTENCES) {
  const text = readText(join(ROOT, file), file);
  if (text && !text.includes(phrase)) fail(`${file}: lost the sentence "${phrase}" — ${why}`);
}

const panelPath = join(ROOT, "apps/console/src/components/MarketCountsPanel.tsx");
const panel = readText(panelPath, "MarketCountsPanel");
if (panel) {
  if (!/from\s+["']@\/lib\/payee-figures["']/.test(panel)) fail("MarketCountsPanel does not read the market counts from payee-figures");
  if (!/marketCountLine\(/.test(panel) || !/MARKET_COUNTS/.test(panel)) fail("MarketCountsPanel does not render MARKET_COUNTS / marketCountLine()");
  if (!/overGrouping|IDENTICAL_FIGURE_OVER_GROUPING/.test(panel) || !/over-grouped/i.test(panel)) {
    fail("MarketCountsPanel does not print R326's 28% over-grouping beside the identical-figure group count");
  }
  if (!/sellerCountLine\(/.test(panel)) fail("MarketCountsPanel does not print the payee join's seller count beside the grouping");
}

const payeeFiguresPath = join(ROOT, "apps/console/src/lib/payee-figures.ts");
const payeeFigures = readText(payeeFiguresPath, "payee-figures.ts");
if (payeeFigures) {
  if (!/overGroupedPct/.test(payeeFigures) || !/over-grouped/i.test(payeeFigures)) {
    fail("payee-figures.ts does not print the 28% over-grouping beside the identical-figure group count");
  }
  if (!/price artefact/i.test(payeeFigures)) fail("payee-figures.ts does not label the identical-figure grouping a price artefact");
  if (!/sellerCountLine/.test(payeeFigures) || !/payee join/i.test(payeeFigures)) {
    fail("payee-figures.ts does not state that the seller count is the payee join's");
  }
}
for (const relative of ["apps/console/src/app/price-index/page.tsx", "apps/console/src/app/board-site/method/page.tsx"]) {
  const text = readText(join(ROOT, relative), relative);
  if (text && !/MarketCountsPanel/.test(text)) fail(`${relative} does not render the four market counts side by side`);
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`market-count-units: ${failure}`);
  console.error(`market-count-units: ${failures.length} problem(s) — a market count is missing its unit/window or a percentile its population`);
  process.exit(1);
}

console.log(
  `market-count-units: ok — four counts with units and windows; ${SURFACES.length} surfaces scanned; board's "hosts, not sellers" sentences intact`,
);
for (const note of notes) console.log(`  ${note}`);
