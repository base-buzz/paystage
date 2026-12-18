/**
 * Derive the paid-endpoint price table from the committed sources, not from a hand-kept list.
 *
 * `apps/hosted/src/routes/openapi.ts` is the one place a paid operation declares its price: each
 * `paidOperation(...)` call carries `x-payment-info.price.amount`, and the helper's default is the
 * `PRICE` constant. This module reads that source text, finds every top-level `"/path": {` block
 * that calls `paidOperation`, and returns the path, method, summary and price. A route whose price
 * is edited in the source but not re-emitted therefore shows up as drift in the generated artefact.
 *
 * It is source parsing rather than importing the hosted app because the console build and the
 * console test suite must not depend on `apps/hosted` being compiled, and because the thing that
 * drifts is the literal in the source, which an import would evaluate past.
 *
 *   derivePricing()  → { pricedEndpoints, cheapest, pricedEndpointCount, cheapestTarget, ... }
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { REPO_ROOT, readDemoPassCap } from "./pass-cap.mjs";

export const OPENAPI_SOURCE_PATH = "apps/hosted/src/routes/openapi.ts";

/** How many rows the page names. Shared with the test so the page and its guard agree. */
export const CHEAPEST_TARGET = 3;

/** A path block starts at four spaces and a quoted path — the object literal's only top level. */
const PATH_BLOCK = /^ {4}"(\/[^"]+)":\s*(?:\{|paidOperation\()/gm;

const DEFAULT_PRICE = /const PRICE = "([0-9][0-9.]*)"/;

/** `$` + the amount exactly as the source wrote it. */
const priceText = (amount) => `$${amount}`;

/**
 * Read the OpenAPI source and return every path block that calls `paidOperation`, sorted by price
 * (ties by path, so the order is deterministic). The sort is the derivation of "cheapest".
 */
export function derivePricedEndpoints({ root = REPO_ROOT } = {}) {
  const source = readFileSync(resolve(root, OPENAPI_SOURCE_PATH), "utf8");

  const defaultMatch = DEFAULT_PRICE.exec(source);
  if (!defaultMatch) throw new Error("pricing: openapi.ts has no PRICE default");
  const defaultPrice = defaultMatch[1];

  const starts = [...source.matchAll(PATH_BLOCK)];
  if (starts.length === 0) throw new Error("pricing: openapi.ts has no top-level path blocks");

  const endpoints = [];
  for (let index = 0; index < starts.length; index += 1) {
    const match = starts[index];
    const start = match.index;
    const end = index + 1 < starts.length ? starts[index + 1].index : source.length;
    const block = source.slice(start, end);

    // A free route has no paidOperation; it is not in the price table at all.
    if (!block.includes("paidOperation(")) continue;

    const amountMatch = /\bprice:\s*"([0-9][0-9.]*)"/.exec(block);
    const amount = amountMatch ? amountMatch[1] : defaultPrice;
    const method = /\bmethod:\s*"get"/.test(block) ? "get" : "post";

    const summaryMatch = /paidOperation\(\s*"((?:[^"\\]|\\.)*)"/.exec(block);
    if (!summaryMatch) throw new Error(`pricing: paid path ${match[1]} has no summary`);
    const summary = summaryMatch[1].replace(/\\"/g, '"');

    endpoints.push({
      path: match[1],
      method,
      summary,
      priceUsd: Number(amount),
      priceText: priceText(amount),
    });
  }

  if (endpoints.length === 0) throw new Error("pricing: no paid operations found in openapi.ts");

  endpoints.sort((a, b) => a.priceUsd - b.priceUsd || a.path.localeCompare(b.path));

  return {
    pricedEndpointCount: endpoints.length,
    pricedEndpoints: endpoints,
    cheapestTarget: CHEAPEST_TARGET,
    cheapest: endpoints.slice(0, Math.min(CHEAPEST_TARGET, endpoints.length)),
  };
}

/** Everything the generated artefact carries, derived in one call. */
export function derivePricing({ root = REPO_ROOT } = {}) {
  const priced = derivePricedEndpoints({ root });
  const passCap = readDemoPassCap({ root });

  return {
    generatedFrom: {
      prices: OPENAPI_SOURCE_PATH,
      passCap: passCap.sourcePath,
      passCapProvenance: passCap.provenancePath,
    },
    ...priced,
    passCap,
  };
}
