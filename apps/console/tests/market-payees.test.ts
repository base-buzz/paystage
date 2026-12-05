import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import { PAYEE_MARKET, formatShare } from "@/lib/market-payees";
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
    expect(derived.transfers).toBe(PAYEE_MARKET.totals.transfers);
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
