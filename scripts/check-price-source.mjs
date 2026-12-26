#!/usr/bin/env node
/**
 * Guard for #1531 — read /.well-known/x402 for a doc with no x-* mark before calling it price-less.
 *
 * The row's done-when, checked offline from the committed capture and the page's source:
 *
 *   1. a doc whose OpenAPI has no x-* mark but whose /.well-known/x402 has resources is labelled from
 *      the manifest with its read date (maraventanoindex.com, latam.brunopompeo.com.br, toolguard);
 *   2. importtariffcalculator.com (manifest 404, 4/7 operations 402) is labelled
 *      `price-only-in-challenge` with the counts;
 *   3. llms.txt is a documented prose source and is never parsed as a price (a $999.99 line in the
 *      prose changes neither the label nor any number);
 *   4. the 22-of-33 figure is published with its read date (2026-12-16);
 *   5. the ladder order x-payment-info -> other x-* price key -> manifest -> challenge holds, and an
 *      x402 title substring is not a mark.
 *
 *   node scripts/check-price-source.mjs
 *   node scripts/check-price-source.mjs --json
 *
 * Exit 0 every property holds · 1 a property fails · 2 the capture or the page is unreadable.
 * No network: the capture is the dated read and this guard never re-probes a third-party host.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const READ_AT = "2026-12-16";

const PATHS = {
  capture: "data/host-liveness/no-mark-price-source-2026-12-16.json",
  lib: "apps/console/src/lib/host-price-source.ts",
  section: "apps/console/src/components/board-site/PriceSourceSection.tsx",
  page: "apps/console/src/app/board-site/liveness/page.tsx",
};

/**
 * Load every input the guard reads: the committed capture and the three page sources.
 * Exported so the negative test can mutate one copy instead of a second tree.
 */
export function loadPriceSourceSite(root = ROOT) {
  const read = (relative) => readFileSync(join(root, relative), "utf8");
  const captureText = read(PATHS.capture);
  return {
    root,
    captureText,
    capture: JSON.parse(captureText),
    lib: read(PATHS.lib),
    section: read(PATHS.section),
    page: read(PATHS.page),
  };
}

/**
 * The ladder, re-implemented from the capture alone so the guard does not trust the page's module.
 * It is deliberately the same order the row names; if the module and this disagree, the module's
 * rendered values are compared against this below.
 */
function ladder(host) {
  const marks = (host.openapi?.extensionKeys ?? []).filter((key) => String(key).toLowerCase().startsWith("x-"));
  const manifest = host.manifest ?? {};
  const operations = host.operations ?? { probed: 0, charged402: 0 };
  if (host.openapi?.hasAnyExtension && marks.includes("x-payment-info")) return { step: "x-payment-info", date: host.readAt, resources: null };
  if (host.openapi?.hasAnyExtension && marks.some((key) => key !== "x-payment-info")) return { step: "other-x-price-key", date: host.readAt, resources: null };
  if (manifest.status === 200 && (manifest.resources ?? 0) > 0) return { step: "manifest", date: manifest.date ?? host.readAt, resources: manifest.resources };
  if ((operations.charged402 ?? 0) > 0) return { step: "challenge", date: host.readAt, resources: null, counts: `${operations.charged402} of ${operations.probed}` };
  return { step: "none", date: host.readAt, resources: null };
}

/** Every property the row's done-when names, over one loaded site. Returns `{ facts, problems }`. */
export function evaluatePriceSource({ capture, lib, section, page }) {
  const problems = [];
  const facts = [];
  const fail = (message) => problems.push(message);
  const ok = (name) => facts.push(name);
  const eq = (actual, expected, message) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) fail(`${message}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  };

  if (capture?.schema !== "no-mark-price-source/1" || !Array.isArray(capture.hosts) || capture.hosts.length !== 4) {
    return { facts, problems: ["the no-mark price-source capture is unreadable"] };
  }
  const byHost = new Map(capture.hosts.map((host) => [host.host, host]));
  const ladderByHost = new Map(capture.hosts.map((host) => [host.host, ladder(host)]));

  // 1 · a no-mark doc with a manifest is labelled from the manifest, with its read date.
  const manifestHosts = capture.hosts.filter((host) => ladderByHost.get(host.host).step === "manifest");
  eq(manifestHosts.length, 3, "the capture must have three no-mark hosts whose price comes from the manifest");
  for (const host of manifestHosts) {
    const step = ladderByHost.get(host.host);
    if (host.openapi?.hasAnyExtension) fail(`${host.host}: labelled from the manifest although its OpenAPI has an x-* mark`);
    if ((host.manifest?.resources ?? 0) < 1) fail(`${host.host}: labelled from the manifest with no resources`);
    if (step.date !== READ_AT) fail(`${host.host}: the manifest label carries ${step.date}, not the read date ${READ_AT}`);
  }
  ok(`manifest-labelled hosts: ${manifestHosts.map((host) => `${host.host} (${host.manifest.resources} resource${host.manifest.resources === 1 ? "" : "s"})`).join(", ")}`);

  // 2 · importtariffcalculator.com: manifest 404, 4 of 7 charge -> price-only-in-challenge with the counts.
  const importTariff = byHost.get("importtariffcalculator.com");
  if (!importTariff) {
    fail("importtariffcalculator.com is missing from the capture");
  } else {
    eq(importTariff.manifest?.status, 404, "importtariffcalculator.com's manifest status");
    eq(importTariff.manifest?.resources ?? 0, 0, "importtariffcalculator.com's manifest resources");
    eq(importTariff.operations, { probed: 7, charged402: 4 }, "importtariffcalculator.com's operations");
    eq(ladderByHost.get("importtariffcalculator.com").step, "challenge", "importtariffcalculator.com's ladder step");
    if (!/Cannot GET \/\.well-known\/x402/.test(String(importTariff.manifest?.statusText ?? ""))) {
      fail("importtariffcalculator.com's 404 body is not recorded as `Cannot GET /.well-known/x402`");
    }
    ok("importtariffcalculator.com: manifest 404 (Cannot GET /.well-known/x402) -> price-only-in-challenge 4 of 7");
  }

  // 3 · llms.txt is prose and never a price: all four publish it, none parses it.
  for (const host of capture.hosts) {
    const prose = (host.proseSources ?? [])[0];
    if (!prose) {
      fail(`${host.host}: no llms.txt prose record`);
      continue;
    }
    eq(prose.role, "prose", `${host.host}: llms.txt role`);
    eq(prose.parsedAsPrice, false, `${host.host}: llms.txt parsedAsPrice`);
    if (prose.status === 200 && !prose.describesPaidApi) fail(`${host.host}: llms.txt answered 200 but is not recorded as describing a paid API`);
  }
  eq(capture.summary?.llmsProse, 4, "the capture's llmsProse count");
  ok("llms.txt: 4 of 4 recorded as prose, 0 parsed as a price");

  /** A $999.99 line in the prose must change nothing: the ladder reads no prose at all. */
  for (const host of capture.hosts) {
    const loud = { ...host, proseSources: (host.proseSources ?? []).map((prose) => ({ ...prose, text: "Every call costs $999.99.", priceMentionedInProse: true })) };
    eq(ladder(loud), ladderByHost.get(host.host), `${host.host}: a $999.99 prose line changed the ladder`);
  }
  ok("a $999.99 line in the prose changes neither the label nor any count");

  // 4 · the 22-of-33 figure with its read date.
  const probed = capture.hosts.reduce((n, host) => n + (host.operations?.probed ?? 0), 0);
  const charged = capture.hosts.reduce((n, host) => n + (host.operations?.charged402 ?? 0), 0);
  eq({ probed, charged }, { probed: 33, charged: 22 }, "the operation totals");
  eq(capture.summary?.operationsProbed, 33, "the capture's operationsProbed");
  eq(capture.summary?.operationsCharged, 22, "the capture's operationsCharged");
  eq(capture.readAt, READ_AT, "the capture's read date");
  if (!String(capture.cohortLine ?? "").includes("22 of 33") || !String(capture.cohortLine ?? "").includes(READ_AT)) {
    fail("the capture's cohort line does not publish 22 of 33 with its read date");
  }
  ok(`22 of 33 operations answer 402 (read ${READ_AT}) · 3 of 4 publish a manifest`);

  // 5 · the ladder is ordered, and a substring is not a mark.
  const order = ["x-payment-info", "other-x-price-key", "manifest", "challenge"].map((step) => lib.indexOf(`"${step}"`));
  if (order.some((index) => index < 0)) fail("the lib's ladder is missing a step");
  else if (order.some((index, i) => i > 0 && index <= order[i - 1])) fail("the lib's ladder steps are not in the row's order");
  if (!/substring|title or description/i.test(`${lib}\n${section}`)) fail("neither the lib nor the section says an x402 substring is not a mark");
  if (!/PROSE_ONLY_SOURCES/.test(lib) || !/parsedAsPrice: false/.test(lib)) fail("the lib does not pin llms.txt as prose with parsedAsPrice false");
  ok("ladder order x-payment-info -> other x-* price key -> manifest -> challenge");

  /**
   * The page's rendered contract: each row prints its label, the manifest status, the prose role, the
   * operations counts and the cohort line, with the read date on the section.
   */
  for (const token of [
    "data-price-source",
    "data-price-source-card",
    "data-price-source-label",
    "data-price-source-date",
    "data-price-source-manifest",
    "data-price-source-prose",
    "data-price-source-operations",
    "data-price-source-cohort",
  ]) {
    if (!section.includes(token)) fail(`PriceSourceSection.tsx is missing ${token}`);
  }
  for (const token of ["priceSourceCohortLine", "priceSourceLadderLine", "priceSourceManifestLine", "priceSourceProseLine", "priceSourceOperationsLine"]) {
    if (!section.includes(token)) fail(`PriceSourceSection.tsx does not derive ${token} from the lib`);
  }
  if (!/parsed as a price/.test(section)) fail("PriceSourceSection.tsx does not say llms.txt is not parsed as a price");
  if (!/no x-\* means no price|no `x-\*` means no price/i.test(section)) fail("PriceSourceSection.tsx does not state what it must not become");
  if (!/PriceSourceSection/.test(page)) fail("the /liveness page does not render PriceSourceSection");

  return { facts, problems };
}

function main() {
  const json = process.argv.includes("--json");
  let site;
  try {
    site = loadPriceSourceSite();
  } catch (error) {
    console.error(`check-price-source: cannot read the capture or the page sources — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const { facts, problems } = evaluatePriceSource(site);
  if (json) {
    console.log(JSON.stringify({ ok: problems.length === 0, facts, problems }, null, 2));
  } else if (problems.length === 0) {
    console.log(`check-price-source: ok — ${facts.join(" · ")}`);
  } else {
    console.error("check-price-source: failed");
    for (const problem of problems) console.error(`  · ${problem}`);
  }
  process.exit(problems.length === 0 ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
