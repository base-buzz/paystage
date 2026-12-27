/**
 * #2012 / R894 — the shared row `0x480cd4` label on `/market/payees`.
 *
 * The promise: the page names the four origins x402scan's recipient page gives the payee (not one
 * host), says the 24h row's buyers are the listed buyers (9/9 in the 7d set, no new buyer), and
 * prints every buyer count with its window. The rendered HTML is asserted; the copy is read from
 * the committed record, not re-typed in the component.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SharedPayeeOriginsPanel } from "@/components/SharedPayeeOriginsPanel";
import { PAYEE_CLUSTERS, clusterLabel, clusterNamesSentence } from "@/lib/payee-clusters";
import { SHARED_PAYEE_ORIGINS, assertSharedPayeeOriginsTraceable } from "./shared-payee-origins";

const ORIGINS = ["api.bitrefill.com", "next.moonbeam.network", "data.taifoon.dev", "search.taifoon.dev"];

const render = () => renderToStaticMarkup(SharedPayeeOriginsPanel());

describe("shared row 0x480cd4 — four origins", () => {
  it("renders the four origins x402scan names, not one host", () => {
    const html = render();
    expect(html).toContain("data-shared-payee-origins");
    for (const host of ORIGINS) {
      expect(html).toContain(host);
      expect(html).toContain(`data-shared-origin-host="${host}"`);
    }
    expect(SHARED_PAYEE_ORIGINS.origins.map((origin) => origin.host)).toEqual(ORIGINS);
    expect(html).toContain("four origins");
    expect(html).toContain("not one host");
  });

  it("says the 24h row's buyers are the listed buyers, 9/9 in the 7d set, no new buyer", () => {
    const html = render();
    expect(html).toContain("The 24h row&#x27;s buyers are the listed buyers");
    expect(html).toContain("9/9");
    expect(html).toContain("9 of 9");
    expect(html).toContain("no new buyer");
  });

  it("prints each buyer count with its window", () => {
    const html = render();
    expect(html).toContain("9 buyers (24h)");
    expect(html).toContain("61 buyers (7d)");
    expect(html).toContain("115 buyers (30d)");
    for (const window of ["24h", "7d", "30d"]) {
      expect(html).toContain(`data-buyer-window="${window}"`);
      expect(html).toContain(`data-buyer-count="${window}"`);
    }
  });

  it("labels the source and read date, and keeps the paystage Base-7d definition separate", () => {
    const html = render();
    expect(html).toContain("read 2026-12-25");
    expect(html).toContain("R894");
    expect(html).toContain("not a live walk today");
    expect(html).toContain("basePayers 976");
    expect(html).toContain("reportedPayers7d 1,276");
    expect(html).toContain("data-shared-payee-origins-different-definition");
  });

  it("replaces the payee-cluster sweep label api.bitrefill.com with the four origins", () => {
    const shared = PAYEE_CLUSTERS.topClusters.find((row) => row.payees.includes(SHARED_PAYEE_ORIGINS.payee));
    expect(shared).toBeDefined();
    expect(shared!.label).toBe("api.bitrefill.com");
    const label = clusterLabel(shared!);
    for (const host of ORIGINS) expect(label).toContain(host);
    expect(label).toContain("four origins");
    expect(clusterNamesSentence()).toContain("four origins");
  });

  it("refuses a record whose label names one host only", () => {
    const broken = structuredClone(SHARED_PAYEE_ORIGINS);
    broken.labels.headline = "api.bitrefill.com is the origin of the shared row.";
    broken.labels.origins = "api.bitrefill.com is the one host that owns the shared row.";
    expect(() => assertSharedPayeeOriginsTraceable(broken)).toThrow(/do not name/);
  });
});
