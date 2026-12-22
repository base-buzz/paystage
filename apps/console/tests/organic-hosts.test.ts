import { describe, expect, it } from "vitest";

import {
  CHANNEL_ORDER,
  ORGANIC_HOSTS,
  channelCount,
  channelValues,
  groupOrganicHosts,
  reachabilityOf,
  reachabilitySentence,
  rootStatusLabel,
  type OrganicHostRow,
} from "@/lib/organic-hosts";
import threeStates from "./fixtures/organic-hosts-three-states.json";
import barInput from "../../../data/organic-hosts/bar-2026-12-20.json";

/**
 * The organic-bar host list (#1883).
 *
 * The 2026-12-20 bar is 124 hosts. Three states are kept apart: a served page with a contact
 * signal, a served page with none, and no root page. A 404 is a status, not a quiet seller, and
 * a shared payee groups hosts into one business.
 */
const fixtureRows = threeStates.rows as OrganicHostRow[];

describe("the organic-bar host list", () => {
  it("pins the 2026-12-20 bar and its probe counts", () => {
    expect(ORGANIC_HOSTS.at).toBe("2026-12-20");
    expect(ORGANIC_HOSTS.snapshot.rows).toBe(6081);
    expect(ORGANIC_HOSTS.summary.hosts).toBe(124);
    expect(ORGANIC_HOSTS.rows).toHaveLength(124);
    expect(ORGANIC_HOSTS.bar).toMatchObject({ income7dUsdMin: 23.33, payers7dMin: 3, avgPaymentMin: 0.001, excludeLargeValueAddress: true });
  });

  it("every committed bar host meets the bar, so the list cannot be widened by hand", () => {
    const bar = ORGANIC_HOSTS.bar;
    expect(barInput.hosts).toHaveLength(ORGANIC_HOSTS.summary.hosts);
    expect(barInput.snapshot.date).toBe(ORGANIC_HOSTS.at);
    for (const host of barInput.hosts) {
      expect(host.income7dUsd).toBeGreaterThanOrEqual(bar.income7dUsdMin);
      expect(host.payers7d).toBeGreaterThanOrEqual(bar.payers7dMin);
      expect(host.income7dUsd / host.transfers7d).toBeGreaterThanOrEqual(bar.avgPaymentMin);
    }
  });

  it("accounts for every host in exactly one state, and the states sum to the population", () => {
    const states = ORGANIC_HOSTS.rows.map(reachabilityOf);
    const signal = states.filter((s) => s === "signal").length;
    const noSignal = states.filter((s) => s === "serves-no-signal").length;
    const noRoot = states.filter((s) => s === "no-root").length;
    expect(signal + noSignal + noRoot).toBe(ORGANIC_HOSTS.summary.hosts);
    expect(signal).toBe(ORGANIC_HOSTS.summary.anySignal);
    expect(noSignal).toBe(ORGANIC_HOSTS.summary.servesNoSignal);
    expect(noRoot).toBe(ORGANIC_HOSTS.summary.noRoot);
    expect(ORGANIC_HOSTS.summary.serves).toBe(signal + noSignal);
  });

  it("renders the three states from the fixture: signal, serves-no-signal, no-root", () => {
    expect(fixtureRows.map(reachabilityOf)).toEqual(["signal", "serves-no-signal", "no-root"]);
    expect(channelValues(fixtureRows[0]).map((c) => c.value)).toEqual(["mailto:hello@signal.example.com"]);
    expect(channelValues(fixtureRows[1])).toEqual([]);
    expect(rootStatusLabel(fixtureRows[2])).toBe("HTTP 404");
    expect(rootStatusLabel(fixtureRows[0])).toBe("serves · HTTP 200");
  });

  it("keeps a no-answer root distinct from a 404", () => {
    const timedOut: OrganicHostRow = { ...fixtureRows[2], status: null, error: "ETIMEDOUT" };
    expect(rootStatusLabel(timedOut)).toBe("ETIMEDOUT");
    expect(reachabilityOf(timedOut)).toBe("no-root");
  });

  it("every channel in a row has a signal, and every signal has a channel", () => {
    for (const row of ORGANIC_HOSTS.rows) {
      expect([...row.channels].sort()).toEqual([...new Set(row.signals.map((s) => s.type))].sort());
      for (const channel of row.channels) expect(CHANNEL_ORDER).toContain(channel);
    }
  });

  it("groups same-operator hosts by payee, and the payee groups are the ones the sweep saw", () => {
    const groups = groupOrganicHosts(ORGANIC_HOSTS.rows);
    const payeeGroups = groups.filter((g) => g.kind === "payee" && g.rows.length > 1);
    expect(payeeGroups.length).toBeGreaterThan(0);
    expect(groups.reduce((n, g) => n + g.rows.length, 0)).toBe(ORGANIC_HOSTS.summary.hosts);
    const ax1 = groups.find((g) => g.rows.some((r) => r.host === "ax1-new.vercel.app"));
    expect(ax1?.rows.map((r) => r.host).sort()).toEqual(["ax1-new.vercel.app", "console.ax1.vc"]);
    // A host with no payee still groups by domain, so nothing is dropped.
    expect(groups.some((g) => g.rows.some((r) => r.host === "402cron.com"))).toBe(true);
  });

  it("states the population and the no-root statuses in one sentence", () => {
    const sentence = reachabilitySentence(ORGANIC_HOSTS);
    expect(sentence).toContain("124 hosts clear the 2026-12-20 bar");
    expect(sentence).toContain("103 serve a root page and 21 do not");
    expect(sentence).toContain("carry a contact signal");
  });

  it("channelCount returns the summary count for each channel", () => {
    for (const channel of CHANNEL_ORDER) expect(channelCount(ORGANIC_HOSTS, channel)).toBe(ORGANIC_HOSTS.summary[channel === "contact-page" ? "contactPage" : channel]);
  });
});
