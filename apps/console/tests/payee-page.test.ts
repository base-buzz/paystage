import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/payee-live", () => ({
  readPayeeLiveLookup: async () => ({
    status: "failed",
    reason: "test transport",
    readAt: "2026-12-18T00:00:00.000Z",
    cached: false,
    rateLimited: false,
    window: null,
    endpoint: null,
    transfers: null,
    totalInWindow: null,
    truncated: false,
  }),
}));

import PayeePage, { generateMetadata } from "@/app/board-site/p/[payee]/page";
import { PayeeProfileView } from "@/components/board-site/PayeePageView";
import { PayeeHeldPanel } from "@/components/board-site/PayeePanels";
import { heldPayee } from "@/lib/scan";
import {
  MAPPED_PAYEE_ADDRESSES,
  MAPPED_PAYEE_COUNT,
  assertPayeeFigure,
  formatCount,
  hasPayee,
  readPayeeProfile,
  type DatedFigure,
  type PayeeProfile,
} from "@/lib/payee-page";
import {
  PAYEE_INCOME_COVERAGE,
  PAYEE_MAP_COVERAGE,
  payeeCoverageLine,
} from "@/lib/payee-coverage";
import HOST_SWEEP from "../../../docs/state/host-sweep-2026-12-06.json";
import PAYEE_SWEEP from "@/lib/payee-sweep.generated.json";
import OBSERVATORY from "@/lib/market-observatory.providers.json";
import PAYER from "@/lib/market-payer-concentration.generated.json";
import DIRECTORY from "@/lib/directory.generated.json";
import CHAIN_SPLIT from "@/lib/market-chain-split-addresses.json";

/**
 * #1164 — `/p/<address>` answers 200 for every payee we can map, prints hosts, advertised price,
 * 7-day transfers, top-1 payer share, earliest seen and each figure's measurement date, carries the
 * #1142 coverage line, and refuses to render a figure without its as-of.
 *
 * The mapped-payee population and the expected figures are re-derived here from the raw artefacts,
 * never taken from the page or the module summary.
 */
const ZERO = /^0x0+$/i;

function normalise(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim().toLowerCase();
  return clean === "" || ZERO.test(clean) ? null : clean;
}

function expectedMappedAddresses(): Set<string> {
  const mapped = new Set<string>();
  const add = (value: unknown) => {
    const key = normalise(value);
    if (key) mapped.add(key);
  };
  for (const row of HOST_SWEEP.rows as Array<{ payTo?: string | null }>) add(row.payTo);
  for (const row of PAYEE_SWEEP.rows as Array<{ payTo?: string | null; payees?: string[] | null }>) {
    add(row.payTo);
    for (const payee of row.payees ?? []) add(payee);
  }
  for (const row of DIRECTORY.rows as Array<{ payTo?: string | null }>) add(row.payTo);
  for (const seller of CHAIN_SPLIT.sellers as Array<{ chains?: Array<{ address?: string | null }> | null }>) {
    for (const chain of seller.chains ?? []) add(chain.address);
  }
  for (const app of PAYER.apps as Array<{ payoutAddress?: string | null }>) add(app.payoutAddress);
  return mapped;
}

const expectedMapped = expectedMappedAddresses();
const BITREFILL = "0x480cd46e6fade651a0437deadda53d5c8e7d846a";
const AX1 = "0x7284d41b5b852f2bd4c99bdf95043d84452d299c";
const SURPLUS = "0x0f99fc0cbd7a114b2da171fda5a0167858f7afc2";
const XPAY = "0x589a2314a2e05f45e40c4823da3ba58d421db3d8";

function figureOf(profile: PayeeProfile, id: string): DatedFigure {
  const found = profile.figures.find((figure) => figure.id === id);
  expect(found, `profile ${profile.address} has no ${id} figure`).toBeTruthy();
  return found as DatedFigure;
}

function assertEveryRenderedFigureHasAsOf(html: string): void {
  const tags = html.match(/<[^>]*\bdata-figure="[^"]+"[^>]*>/g) ?? [];
  expect(tags.length).toBeGreaterThan(0);
  for (const tag of tags) {
    const asOf = /data-as-of="([^"]*)"/.exec(tag)?.[1] ?? "";
    expect(asOf, `figure tag without an as-of: ${tag}`).not.toBe("");
    expect(Number.isFinite(Date.parse(asOf)), `unparseable as-of in ${tag}`).toBe(true);
  }
  const hostTags = html.match(/<[^>]*\bdata-host-figure="[^"]+"[^>]*>/g) ?? [];
  for (const tag of hostTags) {
    const asOf = /data-as-of="([^"]*)"/.exec(tag)?.[1] ?? "";
    expect(asOf, `host figure tag without an as-of: ${tag}`).not.toBe("");
    expect(Number.isFinite(Date.parse(asOf))).toBe(true);
  }
}

describe("#1164 the payee map covers every address we can map", () => {
  it("re-derives the mapped payee set from the committed captures and serves every one", () => {
    expect(MAPPED_PAYEE_COUNT).toBe(MAPPED_PAYEE_ADDRESSES.length);
    expect(expectedMapped.size).toBeGreaterThan(3000);
    expect(new Set(MAPPED_PAYEE_ADDRESSES)).toEqual(expectedMapped);
    for (const address of expectedMapped) {
      expect(hasPayee(address), `${address} is mapped but hasPayee is false`).toBe(true);
      expect(readPayeeProfile(address), `${address} is mapped but has no profile`).not.toBeNull();
    }
  });

  it("maps both EVM and non-EVM payees and excludes the zero address", () => {
    expect(MAPPED_PAYEE_ADDRESSES.some((address) => address.startsWith("0x"))).toBe(true);
    expect(MAPPED_PAYEE_ADDRESSES.some((address) => !address.startsWith("0x"))).toBe(true);
    expect(hasPayee("0x0000000000000000000000000000000000000000")).toBe(false);
    expect(readPayeeProfile("0x0000000000000000000000000000000000000000")).toBeNull();
    expect(readPayeeProfile(`0x${"1".repeat(40)}`)).toBeNull();
    expect(readPayeeProfile("not-an-address")).toBeNull();
  });

  it("answers with a rendered page for a mapped address, keeps the live fallback for an unmapped one, and 404s a non-address", async () => {
    const html = renderToStaticMarkup(await PayeePage({ params: Promise.resolve({ payee: BITREFILL }) }));
    expect(html).toContain(`data-payee="${BITREFILL}"`);
    expect(html).toContain("What this page is and is not");
    const unknown = renderToStaticMarkup(await PayeePage({ params: Promise.resolve({ payee: `0x${"2".repeat(40)}` }) }));
    expect(unknown).toContain('data-panel="held"');
    expect(unknown).toContain("Not measured in our dated captures — not zero.");
    await expect(PayeePage({ params: Promise.resolve({ payee: "not-an-address" }) })).rejects.toThrow();
  });

  it("accepts a mixed-case EVM spelling and a Solana payee", () => {
    const checksum = "0x480CD46E6faDe651a0437DeaddA53D5c8e7D846A";
    expect(readPayeeProfile(checksum)?.address).toBe(BITREFILL);
    const solana = PAYEE_SWEEP.rows
      .flatMap((row) => row.payees ?? [])
      .find((payee) => !payee.toLowerCase().startsWith("0x")) as string;
    expect(solana).toBeTruthy();
    const profile = readPayeeProfile(solana.toUpperCase());
    expect(profile).not.toBeNull();
    const html = renderToStaticMarkup(createElement(PayeeProfileView, { profile: profile! }));
    expect(html).toContain(profile!.displayAddress);
  });
});

describe("#1164 the held payee panel labels income as the payee's, repeated per host", () => {
  it("labels the per-host 7-day figure as the payee's income when a payee shares its hosts", () => {
    const held = heldPayee(AX1);
    expect(held.market).not.toBeNull();
    expect(held.market?.hosts).toBeGreaterThan(1);
    const html = renderToStaticMarkup(createElement(PayeeHeldPanel, { held }));
    expect(html).toContain("data-income-repeat-sentence");
    expect(html).toMatch(/the payee(?:&#x27;|')s income/);
    expect(html).toContain("Income is the payee&#x27;s total, repeated on each of its hosts");
  });
});

describe("#1164 the page shows hosts, price, transfers, payer share, earliest seen and as-of dates", () => {
  it("shows bitrefill/moonbeam's two hosts, advertised price and deduplicated 7-day transfers", () => {
    const profile = readPayeeProfile(BITREFILL)!;
    expect(profile.hosts.map((host) => host.host)).toEqual(["api.bitrefill.com", "next.moonbeam.network"]);
    expect(profile.hosts.map((host) => host.priceText)).toEqual(["$0.001", "$0.001"]);
    expect(profile.hosts.every((host) => host.priceAsOf === "2026-12-06")).toBe(true);

    // Re-derive the 7-day transfers from the observatory rows, summing distinct host observations.
    const obsByHost = new Map(OBSERVATORY.rows.map((row) => [row.host.toLowerCase(), row]));
    const observations = new Map<string, number>();
    for (const host of profile.hosts) {
      const row = obsByHost.get(host.host.toLowerCase());
      if (row) observations.set(`${row.transfers7d}|${row.income7dUsd}|${row.payers7d}`, row.transfers7d);
    }
    const expectedTransfers = [...observations.values()].reduce((sum, value) => sum + value, 0);
    expect(figureOf(profile, "host-listings").value).toBe("2");
    expect(figureOf(profile, "advertised-price").value).toBe("$0.001");
    expect(figureOf(profile, "transfers-7d").value).toBe(formatCount(expectedTransfers));
    expect(figureOf(profile, "transfers-7d").asOf).toBe("2026-12-06");
    expect(figureOf(profile, "transfers-7d").window).toContain("7-day");

    // The 6-hour per-payer sample measured this address: its top payer share, with its own date.
    expect(figureOf(profile, "top-payer-share").value).toBe(
      `${(((PAYER.apps.find((app) => app.host === profile.hosts[0].host)?.topPayerShare ?? 0) as number) * 100).toFixed(1)}%`,
    );
    expect(figureOf(profile, "top-payer-share").asOf).toBe(PAYER.window.toIso.slice(0, 10));
    expect(figureOf(profile, "top-payer-share").window).toContain("6 hours");

    // Earliest seen is the earliest observation across the captures (chain-coverage probe, 2026-12-02).
    expect(figureOf(profile, "earliest-seen").value).toBe("2026-12-02");
    expect(Number.isFinite(Date.parse(figureOf(profile, "earliest-seen").asOf))).toBe(true);
  });

  it("deduplicates identical observations across one payee's hostnames (ax1)", () => {
    const profile = readPayeeProfile(AX1)!;
    expect(profile.hosts).toHaveLength(2);
    const ax1 = profile.figures.find((figure) => figure.id === "transfers-7d")!;
    // Both hosts report the same (transfers7d, income7dUsd, payers7d) observation: 968,204 once.
    expect(ax1.value).toBe("968,204");
    expect(figureOf(profile, "earliest-seen").value).toBe("2026-11-24");
  });

  it("renders every summary and host figure with an as-of date, and carries the coverage line", async () => {
    const html = renderToStaticMarkup(await PayeePage({ params: Promise.resolve({ payee: XPAY }) }));
    assertEveryRenderedFigureHasAsOf(html);
    expect(html).toContain("data-payee-coverage");
    expect(html).toContain('data-coverage-as-of="2026-12-13"');
    expect(html).toContain("of $571,721 countable, 63.6% is addressable");
    expect(html).toContain("2026-12-06");
    expect(html).toContain("as of 2026-12-06");
    expect(html).toContain(`as of ${PAYER.window.toIso.slice(0, 10)}`);
    expect(html).toContain("www.api-xpay.com");
    // The top-payer share is from the 6-hour sample, not a 7-day figure.
    expect(html).toContain(`${((PAYER.apps.find((app) => app.host === "www.api-xpay.com")?.topPayerShare as number) * 100).toFixed(1)}%`);
  });

  it("writes not measured rather than zero for a payee outside the payer sample", () => {
    const profile = readPayeeProfile(BITREFILL)!;
    const notSample = readPayeeProfile(XPAY)!;
    expect(figureOf(notSample, "top-payer-share").value).toBe(
      `${((PAYER.apps.find((app) => app.host === "www.api-xpay.com")?.topPayerShare as number) * 100).toFixed(1)}%`,
    );
    // bitrefill is in the sample; find a mapped address that is not measured for payer share.
    const outside = MAPPED_PAYEE_ADDRESSES.find((address) => {
      const candidate = readPayeeProfile(address);
      return candidate && figureOf(candidate, "top-payer-share").value === "not measured";
    });
    expect(outside).toBeTruthy();
    const outsideProfile = readPayeeProfile(outside!)!;
    expect(figureOf(outsideProfile, "top-payer-share").asOf).toBe(PAYER.window.toIso.slice(0, 10));
    expect(figureOf(outsideProfile, "top-payer-share").value).toBe("not measured");
    expect(renderToStaticMarkup(createElement(PayeeProfileView, { profile: outsideProfile }))).not.toMatch(/>0%</);
  });

  it("shows the primary payee's 7-day transfers and a secondary accept as not attributed", () => {
    const profile = readPayeeProfile(SURPLUS)!;
    expect(profile.hosts.map((host) => host.host)).toContain("api.surplusintelligence.ai");
    expect(figureOf(profile, "top-payer-share").value).toBe(
      `${((PAYER.apps.find((app) => app.host === "api.surplusintelligence.ai")?.topPayerShare as number) * 100).toFixed(1)}%`,
    );
    expect(figureOf(profile, "transfers-7d").value).toBe("333");

    const multiPayeeRow = PAYEE_SWEEP.rows.find(
      (row) => (row.payees ?? []).length > 1 && (row.payees ?? []).some((payee) => normalise(payee) !== normalise(row.payTo)),
    )!;
    const secondary = normalise((multiPayeeRow.payees ?? []).find((payee) => normalise(payee) !== normalise(multiPayeeRow.payTo)));
    expect(secondary).toBeTruthy();
    const secondaryProfile = readPayeeProfile(secondary!)!;
    expect(secondaryProfile).not.toBeNull();
    expect(["not measured", "not attributed"]).toContain(figureOf(secondaryProfile, "transfers-7d").value);
  });

  it("sets the canonical address and title in metadata", async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ payee: "0x480CD46E6faDe651a0437DeaddA53D5c8e7D846A" }) });
    expect(metadata.alternates?.canonical).toBe(`https://402board.com/p/${BITREFILL}`);
    expect(String(metadata.title)).toContain("Payee");
  });
});

describe("#1164 the coverage line and population counts re-derive from the committed artefacts", () => {
  it("states the #1142 line and its arithmetic", () => {
    expect(payeeCoverageLine()).toBe("of $571,721 countable, 63.6% is addressable");
    expect(PAYEE_INCOME_COVERAGE.addressableIncomeUsd + PAYEE_INCOME_COVERAGE.unaddressableIncomeUsd).toBeCloseTo(
      PAYEE_INCOME_COVERAGE.countableIncomeUsd,
      2,
    );
    expect(
      ((PAYEE_INCOME_COVERAGE.addressableIncomeUsd / PAYEE_INCOME_COVERAGE.countableIncomeUsd) * 100).toFixed(1),
    ).toBe("63.6");
  });

  it("re-derives the 2026-12-06 payee records and the 4,172 addressable challenge count", () => {
    const raw = new Set<string>();
    let withPayee = 0;
    const normalised = new Set<string>();
    for (const row of HOST_SWEEP.rows as Array<{ payTo?: string | null }>) {
      if (typeof row.payTo !== "string" || row.payTo.trim() === "") continue;
      withPayee += 1;
      raw.add(row.payTo.trim());
      const key = normalise(row.payTo);
      if (key) normalised.add(key);
    }
    expect(HOST_SWEEP.rows).toHaveLength(5113);
    expect(withPayee).toBe(PAYEE_MAP_COVERAGE.withPayee);
    expect(raw.size).toBe(PAYEE_MAP_COVERAGE.payeeRecordsRaw);
    expect(normalised.size).toBe(PAYEE_MAP_COVERAGE.distinctNonZeroPayees);
    expect(PAYEE_MAP_COVERAGE.payeeRecordsRaw).toBe(2361);
    expect(PAYEE_MAP_COVERAGE.addressable).toBe(4172);
    expect(PAYEE_MAP_COVERAGE.recoverable).toBe(50);
  });
});

describe("#1164 a figure without its as-of fails instead of rendering", () => {
  it("assertPayeeFigure rejects a blank or missing as-of", () => {
    expect(() => assertPayeeFigure({ id: "hosts", label: "Hosts", value: "2", asOf: "" })).toThrow(/as-of/i);
    expect(() =>
      assertPayeeFigure({ id: "hosts", label: "Hosts", value: "2", asOf: undefined as unknown as string }),
    ).toThrow(/as-of/i);
    expect(() => assertPayeeFigure({ id: "hosts", label: "Hosts", value: "2", asOf: "not a date" })).toThrow(/as-of/i);
  });

  it("the page renderer throws when any figure loses its as-of", () => {
    const profile = readPayeeProfile(BITREFILL)!;
    const broken: PayeeProfile = {
      ...profile,
      figures: profile.figures.map((figure, index) => (index === 0 ? { ...figure, asOf: "" } : figure)),
    };
    expect(() => renderToStaticMarkup(createElement(PayeeProfileView, { profile: broken }))).toThrow(/as-of/i);

    const missing: PayeeProfile = {
      ...profile,
      figures: profile.figures.map((figure, index) =>
        index === 2 ? ({ ...figure, asOf: undefined } as unknown as DatedFigure) : figure,
      ),
    };
    expect(() => renderToStaticMarkup(createElement(PayeeProfileView, { profile: missing }))).toThrow(/as-of/i);
  });
});
