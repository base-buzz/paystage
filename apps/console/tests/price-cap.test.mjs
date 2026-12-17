/**
 * #958 — the cheapest-call and pass-cap section is derived, not typed.
 *
 * The page prints three figures a reader could otherwise not check: the per-call price of the three
 * cheapest paid endpoints, the demo pass's per-payment cap and its window. This test re-runs the
 * derivation against the two committed sources — `apps/hosted/src/routes/openapi.ts` and the demo
 * `.pkpass` — and fails when the committed artefact, the page, or the sources drift apart.
 *
 * A figure added to the page in JSX is caught by the "no price literal" assertion below; a source
 * price edited without re-emitting the artefact is caught by the deep equality on the whole table.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { DEMO_PASS_PROVENANCE_PATH } from "../../../scripts/lib/pass-cap.mjs";
import { CHEAPEST_TARGET, derivePricing } from "../../../scripts/lib/pricing-sources.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CONSOLE_ROOT = resolve(HERE, "..");
const REPO_ROOT = resolve(HERE, "../../..");

const generated = JSON.parse(readFileSync(resolve(CONSOLE_ROOT, "src/lib/pricing.generated.json"), "utf8"));
const page = readFileSync(resolve(CONSOLE_ROOT, "src/app/price-index/page.tsx"), "utf8");
const derived = derivePricing({ root: REPO_ROOT });

describe("the price page's figures are derived from the committed sources", () => {
  it("re-derives the whole artefact, so a source edit without a re-emit fails here", () => {
    expect(generated).toEqual(derived);
  });

  it("lists every priced endpoint sorted by price, with the cheapest first", () => {
    const prices = generated.pricedEndpoints.map((endpoint) => endpoint.priceUsd);
    expect(prices.length).toBe(generated.pricedEndpointCount);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    for (let index = 1; index < generated.pricedEndpoints.length; index += 1) {
      if (prices[index] === prices[index - 1]) {
        expect(generated.pricedEndpoints[index - 1].path.localeCompare(generated.pricedEndpoints[index].path)).toBeLessThanOrEqual(0);
      }
    }
  });

  it("names the cheapest rows the page renders, and no row is more expensive than one it leaves out", () => {
    expect(generated.cheapest).toHaveLength(Math.min(CHEAPEST_TARGET, generated.pricedEndpointCount));
    expect(generated.cheapest).toEqual(generated.pricedEndpoints.slice(0, generated.cheapest.length));
    expect(generated.cheapestTarget).toBe(CHEAPEST_TARGET);

    const dearestNamed = Math.max(...generated.cheapest.map((endpoint) => endpoint.priceUsd));
    for (const endpoint of generated.pricedEndpoints.slice(generated.cheapest.length)) {
      expect(endpoint.priceUsd).toBeGreaterThanOrEqual(dearestNamed);
    }
  });

  it("derives the pass cap from the demo pass, and labels it as a demo value", () => {
    expect(generated.passCap.perPaymentUsd).toBe(2);
    expect(generated.passCap.windowAmountUsd).toBe(20);
    expect(generated.passCap.windowSeconds).toBe(24 * 60 * 60);
    expect(generated.passCap.windowLabel).toBe("24h");
    expect(generated.passCap.sourcePath).toBe("apps/vouchguard/public/demo/vouch-demo.pkpass");
    expect(generated.passCap.demoNote).toBe("Demo value, not a live store record.");
    expect(generated.passCap.provenanceLine).toContain(generated.passCap.sourcePath);
    expect(generated.passCap.provenanceLine).toContain(generated.passCap.lastChanged);
    expect(generated.passCap.provenanceLine).toContain("Demo value, not a live store record.");
    // The observatory-copy guard (#776) only allows the word "live" in a sentence that negates it.
    expect(generated.passCap.provenanceLine).toMatch(/^Not live\b/);
  });

  it("keeps the pass's last-changed date equal to the recorded git date when full history is available", () => {
    const provenance = JSON.parse(readFileSync(resolve(REPO_ROOT, DEMO_PASS_PROVENANCE_PATH), "utf8"));
    expect(generated.passCap.lastChanged).toBe(provenance.lastChanged);

    // A shallow CI checkout has one commit and treats HEAD as a root, so `git log -- path` would
    // report the checkout date instead of the file's real last change. Only compare when history
    // is actually present.
    const depth = Number(execFileSync("git", ["rev-list", "--count", "HEAD"], { encoding: "utf8" }).trim());
    if (depth <= 1) return;
    const changed = execFileSync(
      "git",
      ["log", "-1", "--format=%cs", "--", generated.passCap.sourcePath],
      { cwd: REPO_ROOT, encoding: "utf8" },
    ).trim();
    expect(changed).toBe(generated.passCap.lastChanged);
  });

  it("renders the figures from the artefact, never as a literal in the page source", () => {
    expect(page).toContain('from "@/lib/pricing.generated.json"');
    expect(page).toContain("pricing.cheapest.map");
    expect(page).toContain("pricing.pricedEndpointCount");
    expect(page).toContain("pricing.passCap.provenanceLine");
    expect(page).toContain("pricing.pricedEndpointCount < pricing.cheapestTarget");

    const figures = [
      ...generated.pricedEndpoints.map((endpoint) => endpoint.priceText),
      generated.passCap.perPaymentText,
      generated.passCap.windowAmountText,
    ];
    for (const figure of new Set(figures)) {
      expect(page).not.toContain(figure);
    }
  });
});
