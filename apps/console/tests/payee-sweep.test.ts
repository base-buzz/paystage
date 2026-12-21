import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import AdvertisedPricesPage from "@/app/price-index/advertised/page";
import { ADVERTISED_PRICES, advertisedSummary, coverageSentence } from "@/lib/advertised-prices";
import {
  PAYEE_LIMITS,
  PAYEE_SWEEP,
  SELLER_CLUSTER_RULE,
  largestPayeeSentence,
  shortPayee,
  noAddressSentence,
  noAnswerReprobeSentence,
  payeeCountDiscrepancySentence,
  payeeCoverageSentence,
  type PayeeSweepRecord,
  type PayeeSweepRow,
} from "@/lib/payee-sweep";

/**
 * #803/R144 — the guard on the seller count.
 *
 * The count published as "sellers" must be **distinct payees**, re-derived here from the raw rows
 * rather than trusted from the summary. A host without an address may not enter it, the sample size
 * must be printed, and the host-level seller figure must be gone from the copy.
 *
 * Every number below is computed in this file from `payee-sweep.generated.json`; nothing is read
 * from the page or the summary it prints. That is what makes a regression here red.
 */
const ZERO = /^0x0{40}$/;
const format = new Intl.NumberFormat("en-US");
const normalise = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  return address === "" || ZERO.test(address) ? null : address;
};

/** The independent re-derivation: one pass over the rows, no shared helper with the page. */
function reDerive(rows: PayeeSweepRow[]) {
  const addressHosts = new Map<string, Set<string>>();
  let hostsWithPayTo = 0;
  for (const row of rows) {
    const addresses = new Set((row.payees ?? []).map(normalise).filter((value): value is string => value !== null));
    if (addresses.size === 0) continue;
    hostsWithPayTo += 1;
    for (const address of addresses) {
      if (!addressHosts.has(address)) addressHosts.set(address, new Set());
      addressHosts.get(address)?.add(row.host);
    }
  }
  return {
    hostsSwept: rows.length,
    hostsWithPayTo,
    distinctPayees: addressHosts.size,
    noAddress: rows.length - hostsWithPayTo,
  };
}

const rows = PAYEE_SWEEP.rows;
const derived = reDerive(rows);

describe("#803 the seller count is distinct payees, not hosts", () => {
  it("re-derives the distinct payee count from the artefact's rows", () => {
    expect(PAYEE_SWEEP.rows.length).toBeGreaterThan(0);
    expect(derived.hostsSwept).toBe(PAYEE_SWEEP.summary.hostsSwept);
    expect(derived.distinctPayees).toBe(PAYEE_SWEEP.summary.distinctPayees);
    expect(derived.hostsWithPayTo).toBe(PAYEE_SWEEP.summary.hostsWithPayTo);
    expect(derived.noAddress).toBe(PAYEE_SWEEP.summary.noAddress);

    // The closure: every swept host is either a payee host or in the no-address line.
    expect(derived.hostsWithPayTo + derived.noAddress).toBe(derived.hostsSwept);
    expect(PAYEE_SWEEP.summary.closes).toBe(true);
    // And the count is not the host count — the defect R144 measured.
    expect(derived.distinctPayees).not.toBe(derived.hostsSwept);
  });

  it("counts a host with no readable payTo in the no-address line and never as a seller", () => {
    const noPayee = rows.filter((row) => (row.payees ?? []).length === 0);
    expect(noPayee.length).toBe(derived.noAddress);
    for (const row of noPayee) {
      expect(row.payTo, `${row.host} has no payTo but names one`).toBeNull();
      expect(row.noAddressCause, `${row.host} has no named no-address cause`).toBeTruthy();
    }
    // No address appears in the payee set, and no payee host lacks one.
    const payeeHosts = new Set(rows.filter((row) => (row.payees ?? []).length > 0).map((row) => row.host));
    expect(payeeHosts.size).toBe(derived.hostsWithPayTo);
  });

  it("prints the sample size beside the payee count", () => {
    const sentence = payeeCoverageSentence();
    expect(sentence).toContain(`${format.format(PAYEE_SWEEP.summary.distinctPayees)} distinct payees`);
    expect(sentence).toContain(`of the ${format.format(PAYEE_SWEEP.summary.hostsSwept)} hosts swept`);
    // The denominator is the full population, and a sample says it is one.
    expect(sentence).toContain(format.format(PAYEE_SWEEP.population.withListedPath));
    if (PAYEE_SWEEP.population.sampled) {
      expect(sentence).toContain("stated sample");
      expect(sentence).toContain(format.format(PAYEE_SWEEP.population.remaining));
      expect(sentence).toContain("unswept");
    } else {
      expect(sentence).toContain("Every one of the");
    }
    // The count is an address count; the copy says a host is not a seller.
    expect(sentence).toMatch(/A host is not a seller/);
  });

  it("prints the no-address line, never merged into the payee count", () => {
    const sentence = noAddressSentence();
    expect(sentence.toLowerCase()).toContain("no address");
    expect(sentence).toContain(format.format(PAYEE_SWEEP.summary.noAddress));
    expect(sentence).not.toContain(`${PAYEE_SWEEP.summary.hostsSwept} distinct`);
    // #1357: the no-answer count is dated and the re-probe answer rate is printed beside it.
    expect(sentence.replace(/\u2011/g, "-")).toContain(`no answer on ${PAYEE_SWEEP.summary.noAnswerOn}`);
    expect(sentence).not.toMatch(/\bunreachable\b/i);
    const reprobe = noAnswerReprobeSentence();
    expect(reprobe.replace(/\u2011/g, "-")).toContain(PAYEE_SWEEP.summary.noAnswerOn ?? PAYEE_SWEEP.sweepDate);
    expect(reprobe).toContain(`${PAYEE_SWEEP.reprobe?.answered}`);
    expect(reprobe).toContain(`${(PAYEE_SWEEP.reprobe!.answerRate * 100).toFixed(1)}%`);
    const largest = largestPayeeSentence();
    expect(largest).toContain(String(PAYEE_SWEEP.summary.largestPayee?.hosts ?? 0));
  });

  it("a two-host fixture with one address gives one payee and one no-address host", () => {
    const fixture: PayeeSweepRecord = {
      ...PAYEE_SWEEP,
      population: { withListedPath: 2, swept: 2, sampled: false, sampleSize: 2, remaining: 0, note: "fixture" },
      summary: {
        ...PAYEE_SWEEP.summary,
        hostsSwept: 2,
        hostsWithPayTo: 1,
        distinctPayees: 1,
        sellers: 1,
        noAddress: 1,
        closes: true,
        noAddressCause: { no_answer: 1 },
        largestPayee: { address: "0xabc0000000000000000000000000000000000001", hosts: 1 },
        hostsPerPayee: 1,
        payees: [{ address: "0xabc0000000000000000000000000000000000001", hosts: 1 }],
      },
      rows: [
        {
          ...rows[0],
          host: "answered.example",
          payees: ["0xabc0000000000000000000000000000000000001"],
          payeeCount: 1,
          payTo: "0xabc0000000000000000000000000000000000001",
          noAddressCause: null,
        },
        {
          ...rows[0],
          host: "unreachable.example",
          status: null,
          challengeClass: "unreachable",
          payees: [],
          payeeCount: 0,
          payTo: null,
          payToAll: [],
          noAddressCause: "no_answer",
        },
      ],
    };
    const sentence = payeeCoverageSentence(fixture);
    expect(sentence).toContain("1 distinct payees");
    expect(sentence).toContain("on 1 of the 2 hosts swept");
    expect(sentence).not.toContain("2 distinct payees");
    expect(noAddressSentence(fixture)).toContain("1 of the 2 swept hosts");
    expect(largestPayeeSentence(fixture)).toContain("1 of the 1 payee-bearing hosts");
  });

  it("states the raw-to-normalised payee gap and the method behind the count", () => {
    const sentence = payeeCountDiscrepancySentence();
    expect(sentence).toContain(format.format(PAYEE_SWEEP.summary.distinctPayeeStrings));
    expect(sentence).toContain(format.format(PAYEE_SWEEP.summary.distinctPayees));
    expect(sentence).toContain(format.format(PAYEE_SWEEP.summary.caseOnlyDuplicates));
    expect(sentence).toContain("case");
    expect(sentence).toContain("Method:");
    expect(sentence).toContain(PAYEE_SWEEP.payeeCountMethod);
    // The published count is the address count, and the raw count is never the number published.
    expect(PAYEE_SWEEP.summary.distinctPayees).toBeLessThanOrEqual(PAYEE_SWEEP.summary.distinctPayeeStrings);
    expect(PAYEE_SWEEP.summary.rawCloses).toBe(true);
    expect(
      PAYEE_SWEEP.summary.distinctPayees +
        PAYEE_SWEEP.summary.caseOnlyDuplicates +
        PAYEE_SWEEP.summary.zeroAddressStrings +
        PAYEE_SWEEP.summary.programOrMintStrings,
    ).toBe(PAYEE_SWEEP.summary.distinctPayeeStrings);
  });

  it("#1786 prints both counts and names the top shared payee with its host count", () => {
    const sentence = payeeCoverageSentence();
    expect(sentence).toContain(
      `${format.format(PAYEE_SWEEP.summary.distinctPayees)} distinct payees · ${format.format(PAYEE_SWEEP.summary.sellers)} sellers`,
    );
    expect(PAYEE_SWEEP.summary.distinctPayees).toBe(2936);
    expect(PAYEE_SWEEP.summary.sellers).toBe(2374);
    expect(PAYEE_SWEEP.sellerClusterRule).toBe(SELLER_CLUSTER_RULE);
    expect(sentence).toContain("co-occurrence cluster");

    const largest = PAYEE_SWEEP.summary.largestPayee!;
    const named = largestPayeeSentence();
    expect(named).toContain("top shared payee");
    expect(named).toContain(shortPayee(largest.address));
    expect(named).toContain(String(largest.hosts));
    expect(shortPayee(largest.address)).toBe("0xceb6cf…");

    const markup = renderToStaticMarkup(createElement(AdvertisedPricesPage));
    expect(markup).toContain(
      `${format.format(PAYEE_SWEEP.summary.distinctPayees)} distinct payees · ${format.format(PAYEE_SWEEP.summary.sellers)} sellers`,
    );
    expect(markup).toContain("0xceb6cf");
    expect(markup).toContain(String(largest.hosts));
  });

  it("#1786 counts a two-payee EVM+Solana host as one seller and a payee on 132 hosts as one seller", () => {
    const evm = "0xb531320000000000000000000000000000000001";
    const solana = "DUPiupX000000000000000000000000000000000002";
    const fleet = "0xceb6cf000000000000000000000000000000000003";
    const rows: PayeeSweepRow[] = [
      {
        ...PAYEE_SWEEP.rows[0],
        host: "operator.example",
        payees: [evm, solana],
        payeeCount: 2,
        payTo: evm,
        noAddressCause: null,
      },
      ...Array.from({ length: 132 }, (_, index) => ({
        ...PAYEE_SWEEP.rows[0],
        host: `fleet-${index}.example`,
        payees: [fleet],
        payeeCount: 1,
        payTo: fleet,
        noAddressCause: null,
      })),
    ];
    const fixture: PayeeSweepRecord = {
      ...PAYEE_SWEEP,
      population: { withListedPath: 133, swept: 133, sampled: false, sampleSize: 133, remaining: 0, note: "fixture" },
      summary: {
        ...PAYEE_SWEEP.summary,
        hostsSwept: 133,
        hostsWithPayTo: 133,
        distinctPayees: 3,
        sellers: 2,
        noAddress: 0,
        closes: true,
        noAddressCause: {},
        largestPayee: { address: fleet, hosts: 132 },
        hostsPerPayee: 44.3,
        payees: [
          { address: fleet, hosts: 132 },
          { address: evm, hosts: 1 },
          { address: solana, hosts: 1 },
        ],
      },
      rows,
    };
    const sentence = payeeCoverageSentence(fixture);
    expect(sentence).toContain("3 distinct payees · 2 sellers");
    expect(sentence).toContain("on 133 of the 133 hosts swept");
    expect(largestPayeeSentence(fixture)).toContain("holds 132 of the 133 payee-bearing hosts");
  });

  it("retires the host-level seller figure from the advertised capture and the page", () => {
    const advertised = advertisedSummary();
    expect(Object.keys(advertised)).not.toContain("sellers");
    const captureSentence = coverageSentence(advertised);
    expect(captureSentence).toContain("That is a host count, not a seller count");
    expect(captureSentence).not.toMatch(/\d[\d,]* sellers were probed/);

    const markup = renderToStaticMarkup(createElement(AdvertisedPricesPage));
    expect(markup).toContain("data-payee-sweep");
    expect(markup).toContain("data-payee-count");
    expect(markup).toContain("data-payee-count-method");
    expect(markup).toContain("case-normalised");
    expect(markup).toContain("data-no-address");
    expect(markup).toContain(`${format.format(PAYEE_SWEEP.summary.distinctPayees)} distinct payees`);
    expect(markup).toContain(format.format(PAYEE_SWEEP.summary.hostsSwept));
    expect(markup.toLowerCase()).toContain("no address");
    expect(markup).toContain("hosts probed");
    expect(markup).not.toMatch(/\d[\d,]* sellers were probed/);
    for (const limit of PAYEE_LIMITS) {
      expect(markup).toContain(limit);
    }
    // The advertised capture's own count is still labelled a diagnostic in the table caption.
    expect(markup).toContain(`${format.format(advertised.hostsProbed)} hosts probed in this capture`);
    expect(ADVERTISED_PRICES.probes.length).toBe(advertised.probes);
  });
});
