import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import {
  INCOME_REPEAT_WARNING,
  PAYEE_MARKET,
  formatShare,
  formatUsd,
  incomeRankingSentence,
  incomeRepeatSentence,
  shortAddress,
} from "@/lib/market-payees";
import { PAYEE_SWEEP } from "@/lib/payee-sweep";
import volume from "@/lib/market-payees.volume.json";

/**
 * #809/R146 — the published payee market.
 *
 * The page must print the figures the artefact derives, the zero address must be a named no-address
 * block rather than a seller, and the concentration must re-derive here from the raw sweep rows and
 * the volume capture — not from the summary the page prints.
 */
const ZERO = /^0x0{40}$/;
const count = new Intl.NumberFormat("en-US");

type SweepRow = (typeof PAYEE_SWEEP.rows)[number];
type VolumeRow = (typeof volume.rows)[number];

const volumeByHost = new Map<string, VolumeRow>(volume.rows.map((row) => [row.host.toLowerCase(), row]));

/** Independent re-derivation: one pass over the two raw inputs, no shared helper with the generator. */
function reDerive() {
  const perPayee = new Map<string, { hosts: Set<string>; observations: Map<string, number> }>();
  let zeroIncome = 0;
  let zeroHosts = 0;
  let joinedHosts = 0;
  for (const row of PAYEE_SWEEP.rows as SweepRow[]) {
    const observed = volumeByHost.get(row.host.toLowerCase());
    if (!observed) continue;
    const payToAll = (row.payToAll ?? []).map((value) => String(value).toLowerCase());
    if (payToAll.some((value) => ZERO.test(value))) {
      zeroHosts += 1;
      zeroIncome += Number(observed.income7dUsd ?? 0);
      continue;
    }
    const address = String(row.payTo ?? "").trim().toLowerCase();
    if (!address || ZERO.test(address)) continue;
    joinedHosts += 1;
    if (!perPayee.has(address)) perPayee.set(address, { hosts: new Set(), observations: new Map() });
    const entry = perPayee.get(address);
    if (entry === undefined) throw new Error(`no entry for ${address}`);
    entry.hosts.add(row.host);
    entry.observations.set(`${observed.transfers7d}|${observed.income7dUsd}|${observed.payers7d}`, Number(observed.transfers7d ?? 0));
  }
  const rows = [...perPayee.entries()]
    .map(([address, entry]) => ({
      address,
      hosts: entry.hosts.size,
      transfers: [...entry.observations.values()].reduce((sum, value) => sum + value, 0),
    }))
    .sort((a, b) => b.transfers - a.transfers || a.address.localeCompare(b.address));
  const transfers = rows.reduce((sum, row) => sum + row.transfers, 0);
  return {
    payees: rows.length,
    hosts: joinedHosts,
    transfers,
    largest: rows[0],
    second: rows[1],
    topTwoShare: (rows[0].transfers + rows[1].transfers) / transfers,
    zeroHosts,
    zeroIncome,
  };
}

const derived = reDerive();

describe("#809 the market is counted per distinct payee", () => {
  it("re-derives the payee count, the host count and the transfer total from the raw inputs", () => {
    expect(derived.payees).toBe(PAYEE_MARKET.totals.payees);
    expect(derived.hosts).toBe(PAYEE_MARKET.totals.hosts);
    expect(derived.transfers).toBe(PAYEE_MARKET.totals.transfers7d);
    expect(PAYEE_MARKET.totals.payees).toBeLessThan(PAYEE_SWEEP.summary.distinctPayees);
    expect(PAYEE_MARKET.join.closed).toBe(true);
    expect(PAYEE_MARKET.join.joinedHosts + PAYEE_MARKET.join.noAddressHosts).toBe(PAYEE_MARKET.join.hostsWithVolume);
  });

  it("re-derives the top-two share and the largest payee's own share", () => {
    expect(PAYEE_MARKET.concentration.topTwo?.share).toBeCloseTo(derived.topTwoShare, 4);
    expect(PAYEE_MARKET.concentration.largest?.address).toBe(derived.largest.address);
    expect(PAYEE_MARKET.concentration.largest?.share).toBeCloseTo(derived.largest.transfers / derived.transfers, 4);
    expect(PAYEE_MARKET.concentration.topTwo?.share).toBeGreaterThan(0.75);
    expect(PAYEE_MARKET.concentration.largest?.share).toBeGreaterThan(0.5);
    expect(PAYEE_MARKET.concentration.largest?.hosts).toBe(2);
  });

  it("never has the zero address as a payee and removes its income from every total", () => {
    expect(PAYEE_MARKET.payees.some((row) => ZERO.test(row.address))).toBe(false);
    expect(derived.zeroHosts).toBe(PAYEE_MARKET.noAddress.zeroAddress.hosts);
    expect(derived.zeroIncome).toBeCloseTo(PAYEE_MARKET.noAddress.zeroAddress.incomeUsd, 2);
    expect(derived.zeroIncome).toBeGreaterThan(1_000_000_000);
    expect(PAYEE_MARKET.totals.incomeUsd).toBeLessThan(1_000_000);
    expect(PAYEE_MARKET.noAddress.zeroAddress.hostnames.map((row) => row.host)).toContain("api.cleave.fi");
  });

  it("refuses a zero address in the payee list", () => {
    expect(PAYEE_MARKET.payees.every((row) => !ZERO.test(row.address))).toBe(true);
    expect(PAYEE_MARKET.noAddress.zeroAddress.address).toMatch(ZERO);
  });
});

describe("#809 the page states the per-payee market", () => {
  const html = renderToStaticMarkup(createElement(PayeeMarketPage));

  it("prints the per-payee total, the top-two share and the largest payee's own line", () => {
    expect(html).toContain(count.format(PAYEE_MARKET.totals.payees));
    expect(html).toContain(formatShare(PAYEE_MARKET.concentration.topTwo?.share ?? 0));
    expect(html).toContain(formatShare(PAYEE_MARKET.concentration.largest?.share ?? 0));
    expect(html).toContain("A market where two addresses hold");
    expect(html).toContain("The largest payee alone");
  });

  it("prints the zero address as no address with its excluded income", () => {
    expect(html).toContain("The zero address is no address, not a seller");
    expect(html).toContain("0x0000000000000000000000000000000000000000");
    expect(html).toContain("$1,248,845,810.77");
    expect(html).toContain("api.cleave.fi");
    expect(html).toContain("in no payee total and no top-earner line");
  });

  it("says the market was derived, not re-swept", () => {
    expect(html).toContain("nothing was re-swept");
    expect(html).toContain("derived from the");
  });
});

/**
 * #813 / R148 — every earnings figure is the payee's, and the per-host repeat is stated.
 *
 * The page may not print a per-host income figure, and a reader must be told that summing a payee's
 * hosts is wrong. The income ranking is re-derived here from the raw sweep rows and the volume capture,
 * so the ordering and the rank changes are not taken from the artefact's own summary.
 */
describe("#813 income is published per payee", () => {
  /** Independent re-derivation: one income per distinct value a payee reports (R148). */
  function reDeriveIncome() {
    const perPayee = new Map<string, { hosts: Set<string>; values: Set<number> }>();
    for (const row of PAYEE_SWEEP.rows as SweepRow[]) {
      const observed = volumeByHost.get(row.host.toLowerCase());
      if (!observed) continue;
      if ((row.payToAll ?? []).some((value) => ZERO.test(String(value).toLowerCase()))) continue;
      const address = String(row.payTo ?? "").trim().toLowerCase();
      if (!address || ZERO.test(address)) continue;
      if (!perPayee.has(address)) perPayee.set(address, { hosts: new Set(), values: new Set() });
      const entry = perPayee.get(address);
      if (entry === undefined) throw new Error(`no entry for ${address}`);
      entry.hosts.add(row.host);
      entry.values.add(Number(observed.income7dUsd ?? 0));
    }
    return new Map(
      [...perPayee.entries()].map(([address, entry]) => [
        address,
        {
          hosts: entry.hosts.size,
          incomeUsd: Math.round([...entry.values].reduce((sum, value) => sum + value, 0) * 100) / 100,
          distinctIncomes: entry.values.size,
        },
      ]),
    );
  }

  const derivedIncome = reDeriveIncome();
  const incomeOrder = [...PAYEE_MARKET.payees].sort((a, b) => b.incomeUsd - a.incomeUsd || a.address.localeCompare(b.address));
  const top = PAYEE_MARKET.incomeRanking.top;

  it("re-derives every payee's income from the raw inputs, counting a repeated figure once", () => {
    expect(derivedIncome.size).toBe(PAYEE_MARKET.payees.length);
    for (const row of PAYEE_MARKET.payees) {
      const expected = derivedIncome.get(row.address);
      expect(expected).toBeDefined();
      expect(row.hosts).toBe(expected?.hosts);
      expect(row.incomeUsd).toBeCloseTo(expected?.incomeUsd ?? -1, 2);
    }
    const rowSum = Math.round(PAYEE_MARKET.payees.reduce((sum, row) => sum + row.incomeUsd, 0) * 100) / 100;
    expect(rowSum).toBe(PAYEE_MARKET.totals.incomeUsd);
    const multiHost = PAYEE_MARKET.payees.filter((row) => row.hosts > 1);
    expect(multiHost.length).toBeGreaterThan(0);
    // A payee whose hosts all report one figure publishes that figure once, never hosts × it.
    const repeated = multiHost.filter((row) => derivedIncome.get(row.address)?.distinctIncomes === 1);
    expect(repeated.length).toBeGreaterThan(0);
    for (const row of repeated) {
      expect(row.incomeUsd).toBeLessThan(row.hosts * row.incomeUsd + 0.01);
      expect(row.incomeUsd).toBeCloseTo(derivedIncome.get(row.address)?.incomeUsd ?? -1, 2);
    }
  });

  it("ranks the top ten by payee income, one row per payee, with the rank change re-derived", () => {
    expect(top).toHaveLength(10);
    expect(new Set(top.map((row) => row.address)).size).toBe(10);
    top.forEach((row, index) => {
      expect(row.rank).toBe(index + 1);
      expect(row.address).toBe(incomeOrder[index].address);
      expect(row.incomeUsd).toBe(incomeOrder[index].incomeUsd);
      expect(row.rankChange).toBe(row.hostOrderRank - row.rank);
      expect(row.hostOrderRank).toBeGreaterThanOrEqual(row.rank);
    });
    expect(top.some((row) => row.rankChange > 0)).toBe(true);
    expect(top[0].shareOfIncome).toBeGreaterThan(0.5);
  });

  it("prints the top ten by income with the repeat warning beside every income figure", () => {
    const html = renderToStaticMarkup(createElement(PayeeMarketPage));
    // React escapes apostrophes in static markup; the copy is what matters, not the entity.
    const text = html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    expect(text).toContain("The top ten payees by USDC inflow");
    expect(text).toContain("USDC inflow is per payee, and the host count is not a multiplier");
    expect(text).toContain(INCOME_REPEAT_WARNING);
    expect(text).toContain(incomeRepeatSentence(top[0].hosts));
    expect(text).toContain(incomeRepeatSentence(2));
    expect(text).toContain("Summing a payee's hosts would count the same income again");
    expect(text).toContain("never how many times to multiply it");
    for (const row of top) {
      expect(text).toContain(shortAddress(row.address));
      expect(text).toContain(formatUsd(row.incomeUsd));
      expect(text).toContain(formatShare(row.shareOfIncome));
      expect(text).toContain(incomeRepeatSentence(row.hosts));
    }
    expect(text).toContain("host-order rank");
    expect(text).toContain(incomeRankingSentence());
  });

  it("publishes no per-host income-per-call figure", () => {
    const html = renderToStaticMarkup(createElement(PayeeMarketPage));
    expect(html).not.toMatch(/income[^<]{0,40}per (call|transfer|request)/i);
    expect(html).not.toMatch(/per[- ]call income/i);
    expect(html).not.toContain("/ 1,462");
  });
});
