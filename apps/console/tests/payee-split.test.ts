/**
 * #1835 — the own vs shared payee split: two columns, the once-per-address rule, the overlap figure.
 *
 * The moonbeam row must show its own payee (0x3574, multi-chain) apart from the shared 0x480cd4,
 * the shared address must name api.bitrefill.com as the other host, its income must be stated
 * once with the per-host sum as a stated difference, and the measured overlap must be 6 senders
 * carrying 27 of the 1,482 shared transfers.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HostPayeeSplitPanel } from "@/components/board-site/HostPayeeSplitPanel";
import {
  PAYEE_SPLIT,
  addressIncomeSentence,
  measuredPayeeSentence,
  payeeSplitAddress,
  payeeSplitFor,
  reportOnlyCount,
} from "@/lib/payee-split";

const textOf = (element: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&mdash;|&#x2014;/g, "—")
    .replace(/&middot;/g, "·")
    .replace(/&rsquo;|&#x2019;/g, "’")
    .replace(/\s+/g, " ");

describe("the own vs shared split for moonbeam", () => {
  const host = payeeSplitFor("next.moonbeam.network");
  it("keeps the own 0x3574 in the own column with its chain count and 0x480cd4 in the shared column", () => {
    expect(host).not.toBeNull();
    const own = host!.own.map((entry) => entry.address);
    const shared = host!.shared.map((entry) => entry.address);
    expect(own).toContain("0x3574999dd4c96eb73bd6e11d4177010c83e14f5b");
    expect(shared).toContain("0x480cd46e6fade651a0437deadda53d5c8e7d846a");
    expect(own).not.toContain("0x480cd46e6fade651a0437deadda53d5c8e7d846a");
    const ownPayee = host!.own.find((entry) => entry.address === "0x3574999dd4c96eb73bd6e11d4177010c83e14f5b")!;
    expect(ownPayee.chainCount).toBeGreaterThan(1);
    expect(ownPayee.networks).toContain("eip155:8453");
    const sharedPayee = host!.shared.find((entry) => entry.address === "0x480cd46e6fade651a0437deadda53d5c8e7d846a")!;
    expect(sharedPayee.otherHosts).toContain("api.bitrefill.com");
    expect(sharedPayee.chainCount).toBe(3);
  });

  it("states a shared address's income once and the per-host sum as a difference", () => {
    const sentence = addressIncomeSentence("0x480cd46e6fade651a0437deadda53d5c8e7d846a");
    expect(sentence).toMatch(/once/);
    expect(sentence).toMatch(/summed per host/);
    expect(sentence).toMatch(/repeated/);
    const entry = payeeSplitAddress("0x480cd46e6fade651a0437deadda53d5c8e7d846a")!;
    expect(entry.hosts.length).toBeGreaterThan(1);
    expect(entry.incomeHostSumUsd!).toBeGreaterThan(entry.income7dUsd!);
  });

  it("renders both columns and the overlap figure, and never one host's income as the shared total", () => {
    const html = renderToStaticMarkup(createElement(HostPayeeSplitPanel, { host: "next.moonbeam.network" }));
    expect(html).toContain('data-payee-split-column="own"');
    expect(html).toContain('data-payee-split-column="shared"');
    expect(html).toContain("data-payee-split-overlap");
    const text = textOf(createElement(HostPayeeSplitPanel, { host: "next.moonbeam.network" }));
    expect(text).toMatch(/126,750\.89/);
    expect(text).toMatch(/0\.1738/);
    expect(text).toMatch(/6 senders pay both and carry 27 of the 1,482/);
    expect(text).toMatch(/74\.1%\)|20 of 27/);
    expect(text).toMatch(/46 of 1,031/);
    expect(text).not.toMatch(/moonbeam(?:'s)? (?:7-day )?(?:income|revenue) is \$?126,?750/i);
  });

  it("counts the report-only addresses rather than calling them own", () => {
    const host = payeeSplitFor("next.moonbeam.network")!;
    expect(host.reportPayoutAddresses).toBe(15);
    expect(host.challengePayees).toBe(3);
    expect(reportOnlyCount(host)).toBe(12);
  });

  it("has a measured sentence with the window, the overlap and the buyer-list share", () => {
    const sentence = measuredPayeeSentence();
    expect(sentence).toMatch(/7-day Base window/);
    expect(sentence).toMatch(/1,482 transfers \/ \$126,750\.89 from 1,031 senders/);
    expect(sentence).toMatch(/124 transfers \/ \$0\.1738 from 27 senders/);
    expect(sentence).toMatch(/4,544 buyers/);
    expect(PAYEE_SPLIT.rule).toMatch(/once/);
  });
});
