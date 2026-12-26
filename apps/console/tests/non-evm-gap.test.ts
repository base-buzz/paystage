import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import { NonEvmGapPanel } from "@/components/NonEvmGapPanel";
import {
  NON_EVM_GAP,
  chainSplitPhrase,
  fullReadPhrase,
  isLabelledNotCollected,
  samplePhrase,
} from "@/lib/non-evm-gap";

/**
 * #1578 — the non-EVM gap is labelled, not collected, and the page says it with its dates.
 *
 * The clean pass is read here directly: the 107 non-EVM payees must be 106 Solana + 1 Stellar on
 * 127 hosts, so the committed record cannot drift from the rows it claims to summarise.
 */
const CLEAN_PASS = JSON.parse(
  readFileSync(new URL("../../../docs/research/r455-fresh-host-sweep-2026-12-16.json", import.meta.url), "utf8"),
) as { rows: Array<{ host: string; status: number; payTo?: string }> };

const EVM = /^0x[0-9a-f]{40}$/i;
const STELLAR = /^G[A-Z2-7]{55}$/;
const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const nonEvmRows = CLEAN_PASS.rows.filter((row) => row.status === 402 && row.payTo && !EVM.test(row.payTo));

describe("#1578 the non-EVM payees are labelled skipped_non_evm, not collected", () => {
  it("re-derives 107 non-EVM payees as 106 Solana + 1 Stellar from the clean pass", () => {
    const payees = [...new Set(nonEvmRows.map((row) => row.payTo as string))];
    expect(payees).toHaveLength(107);
    expect(payees.filter((payee) => SOLANA.test(payee))).toHaveLength(106);
    expect(payees.filter((payee) => STELLAR.test(payee))).toHaveLength(1);
    expect(NON_EVM_GAP.payees).toBe(payees.length);
    expect(NON_EVM_GAP.chains).toEqual({ solana: 106, stellar: 1 });
  });

  it("re-derives the 127 hosts and keeps the host count distinct from the payee count", () => {
    const hosts = new Set(nonEvmRows.map((row) => row.host));
    expect(hosts).toHaveLength(127);
    expect(NON_EVM_GAP.hosts).toBe(hosts.size);
    expect(NON_EVM_GAP.hosts).not.toBe(NON_EVM_GAP.payees);
    expect(NON_EVM_GAP.hostsDate).toBe("2026-12-16");
  });

  it("records the 19-of-20 EVM-also sample with its date, and the fuller read beside it", () => {
    expect(NON_EVM_GAP.sample).toMatchObject({ sampled: 20, alsoEvm: 19, onlyNonEvm: 1, onlyNonEvmHost: "sol.blockrun.ai", date: "2026-12-17" });
    expect(NON_EVM_GAP.sample.alsoEvm + NON_EVM_GAP.sample.onlyNonEvm).toBe(NON_EVM_GAP.sample.sampled);
    expect(NON_EVM_GAP.fullRead.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(NON_EVM_GAP.fullRead.hosts).toBe(127);
    expect(samplePhrase()).toContain("19 of 20");
    expect(fullReadPhrase()).toContain(NON_EVM_GAP.fullRead.date);
  });

  it("is labelled and not collected, with the chain split in one phrase", () => {
    expect(isLabelledNotCollected()).toBe(true);
    expect(NON_EVM_GAP.label).toBe("skipped_non_evm");
    expect(NON_EVM_GAP.collected).toBe(false);
    expect(chainSplitPhrase()).toBe("106 Solana, 1 Stellar");
  });

  it("renders the gap on the page with its label, split, host count, dates and both misreadings refused", () => {
    const html = renderToStaticMarkup(createElement(NonEvmGapPanel));
    for (const needle of [
      "skipped_non_evm",
      "106 Solana, 1 Stellar",
      "127",
      "2026-12-16",
      "19 of 20",
      "2026-12-17",
      "labelled, not collected",
      "107 sellers have no payee",
      "the collector covers Solana",
      "data-non-evm-gap-date=\"2026-12-16\"",
      "data-non-evm-gap-collected=\"false\"",
    ]) {
      expect(html).toContain(needle);
    }
  });

  it("says a second collector is not what covers the hosts", () => {
    const html = renderToStaticMarkup(createElement(NonEvmGapPanel));
    expect(html).toContain("a second collector is not what covers the hosts");
  });
});
