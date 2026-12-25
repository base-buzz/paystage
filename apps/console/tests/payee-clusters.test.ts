/**
 * #1789 / R725 / R726 — the cluster section on /market/payees.
 *
 * The page must show income by payee cluster with the host count beside it, name the top three,
 * and state the fleets' near-zero income and the per-payee repeat rule. Every figure is read from
 * `payee-clusters.generated.json`; this test re-derives the rendered numbers from it rather than
 * trusting the page's own strings.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import {
  CLUSTER_LIMITS,
  PAYEE_CLUSTERS,
  clusterHeadlineSentence,
  clusterRepeatSentence,
  formatClusterShare,
} from "@/lib/payee-clusters";

const html = renderToStaticMarkup(createElement(PayeeMarketPage));
/** React escapes apostrophes in text nodes; compare against the same escapes. */
const text = (value: string) => value.replace(/'/g, "&#x27;");

describe("#1789 income by payee cluster", () => {
  it("renders the cluster section with a host count for every income cluster", () => {
    expect(html).toContain("data-payee-clusters");
    for (const row of PAYEE_CLUSTERS.topClusters) {
      expect(html).toContain(`data-cluster-rank="${row.rank}"`);
    }
    expect(html).toContain("data-cluster-headline");
    expect(html).toContain("data-cluster-repeat");
    expect(html).toContain("data-cluster-rule");
  });

  it("names the three top income clusters and states the fleets' near-zero income", () => {
    const [first, second, third] = PAYEE_CLUSTERS.topClusters;
    for (const row of [first, second, third]) {
      expect(html).toContain(row.label);
    }
    const fleet = PAYEE_CLUSTERS.hostFleets[0];
    expect(html).toContain(fleet.label);
    expect(html).toContain(`data-fleet-rank="1"`);
    expect(fleet.hosts).toBeGreaterThan(first.hosts * 20);
    expect(fleet.incomeUsd).toBeLessThan(first.incomeUsd / 1000);
  });

  it("prints the top-ten share as the artefact's own figure and never as 100%", () => {
    const share = formatClusterShare(PAYEE_CLUSTERS.income7dUsd.topTenShare);
    expect(share).toBe("98.55%");
    expect(html).toContain(share);
    expect(clusterHeadlineSentence()).toContain(share);
    // The copy prints the row's rounded market total; the code reads the exact cents from the artefact.
    const rounded = `$${Math.round(PAYEE_CLUSTERS.income7dUsd.totalUsd).toLocaleString("en-US")}`;
    expect(clusterHeadlineSentence()).toContain(rounded);
    expect(clusterHeadlineSentence()).not.toContain(PAYEE_CLUSTERS.income7dUsd.totalUsd.toLocaleString("en-US"));
    expect(PAYEE_CLUSTERS.income7dUsd.topTenShare).toBeLessThan(1);
  });

  it("carries the per-payee repeat rule and the cluster rule verbatim", () => {
    expect(clusterRepeatSentence()).toContain("per payee and repeated on every host");
    expect(html).toContain(PAYEE_CLUSTERS.rule.slice(0, 60));
    for (const limit of CLUSTER_LIMITS) expect(html).toContain(text(limit));
  });

  it("the top income cluster is a single-host seller and out-earns the biggest fleet", () => {
    expect(PAYEE_CLUSTERS.topClusters[0].hosts).toBe(1);
    expect(PAYEE_CLUSTERS.topClusters[0].incomeUsd).toBeGreaterThan(PAYEE_CLUSTERS.hostFleets[0].incomeUsd);
  });
});
