import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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

import PayeePage from "@/app/board-site/p/[payee]/page";
import { MarketMethodNote } from "@/components/board-site/MarketSections";
import type { MarketView } from "@/lib/board-model";
import WalletsPage from "@/app/wallets/page";
import { NonEvmCohortPanel, NonEvmCohortPayeeLine } from "@/components/NonEvmCohortPanel";
import {
  NON_EVM_COHORT,
  assertNonEvmCohort,
  cohortHeadlineSentence,
  cohortHostsForSolanaPayee,
  cohortPayeeBreakdownSentence,
  cohortPayees,
  recordedPayeesFromAccepts,
  type NonEvmCohortAccept,
} from "@/lib/non-evm-cohort";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const readJson = (relative: string) => JSON.parse(readFileSync(join(ROOT, relative), "utf8"));
const decode = (html: string) =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x2F;/g, "/");

const SOLANA_PAYEE = "5bZdrGYAbHdbVCqw7RVUpxma22kJehaQCHhp4nHuHCyy";
const EVM_PAYEE = "0x2E0f8B55F4a224a6017626BE5D862cb8eCb74f3b";
const SOLANA_FIRST_EVM_SECOND: NonEvmCohortAccept[] = [
  { network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", payTo: SOLANA_PAYEE },
  { network: "eip155:8453", payTo: EVM_PAYEE },
];

describe("#1621 a Solana-first/EVM-second accepts array records both payees", () => {
  it("records the Solana payee and the EVM payee behind it from one accepts array", () => {
    const recorded = recordedPayeesFromAccepts(SOLANA_FIRST_EVM_SECOND);
    expect(recorded.evm).toEqual([EVM_PAYEE]);
    expect(recorded.solana).toEqual([SOLANA_PAYEE]);
    expect(recorded.all).toHaveLength(2);
    expect(recorded.all).toContain(EVM_PAYEE);
    expect(recorded.all).toContain(SOLANA_PAYEE);
  });

  it("keeps both payees on the generated host row, Solana first and EVM second", () => {
    const host = NON_EVM_COHORT.hosts.find((row) => row.host === "api.bentcrypto.com");
    expect(host).toBeTruthy();
    expect(host!.accepts[0]!.network.startsWith("solana:")).toBe(true);
    expect(host!.accepts.some((accept) => accept.network.startsWith("eip155:"))).toBe(true);
    const recorded = recordedPayeesFromAccepts(host!.accepts);
    expect(recorded.solana).toContain(SOLANA_PAYEE);
    expect(recorded.evm).toContain(EVM_PAYEE);
    expect(recorded.all).toHaveLength(2);
  });

  it("shows the EVM accept behind a Solana-first payee on that payee's page", async () => {
    const line = decode(
      renderToStaticMarkup(createElement(NonEvmCohortPayeeLine, { address: SOLANA_PAYEE })),
    );
    expect(line).toContain("api.bentcrypto.com");
    expect(line).toContain(EVM_PAYEE);
    expect(line).toContain("also advertise an EVM payee behind it");

    const page = decode(renderToStaticMarkup(await PayeePage({ params: Promise.resolve({ payee: SOLANA_PAYEE }) })));
    expect(page).toContain(`data-non-evm-solana-payee="${SOLANA_PAYEE}"`);
    expect(page).toContain(EVM_PAYEE);
    expect(page).toContain("api.bentcrypto.com");
  });
});

describe("#1621 the cohort numbers re-derive from R588 and the 12-16 sweep", () => {
  const r588 = readJson("docs/research/r588-solana-hosts-full-accepts-2026-12-18.json");
  const summary = readJson("docs/research/r588-solana-evm-payee-summary-2026-12-18.json");
  const sweep = readJson("docs/research/r455-fresh-host-sweep-2026-12-16.json");

  it("agrees with the committed R588 read: 126 hosts, 123 answering, 70 EVM, 53 Solana-only, 55 payees", () => {
    const hosts = r588.hosts as Array<{
      status: number;
      evm?: Array<{ payTo: string }> | null;
    }>;
    expect(hosts).toHaveLength(126);
    const answered = hosts.filter((host) => host.status === 402);
    expect(answered).toHaveLength(123);
    const evmHosts = hosts.filter((host) => (host.evm ?? []).length > 0);
    expect(evmHosts).toHaveLength(70);
    expect(answered.filter((host) => (host.evm ?? []).length === 0)).toHaveLength(53);
    const payees = new Set(hosts.flatMap((host) => (host.evm ?? []).map((accept) => accept.payTo.toLowerCase())));
    expect(payees.size).toBe(55);
    expect(summary.counts).toMatchObject({
      hosts: 126,
      status402: 123,
      otherStatus: 3,
      evmAlso: 70,
      solanaOnly: 53,
      evmPayees: 55,
      evmPayeesNew: 50,
      evmPayeesInSweepEVM: 5,
      evmPayeesSharedWithOutside: 2,
      evmPayeesSharedWithinCohort: 8,
      hostsOnSharedWithin: 25,
    });
    expect(NON_EVM_COHORT.counts).toMatchObject({
      hosts: 126,
      answered402: 123,
      otherStatus: 3,
      hostsAlsoEVM: 70,
      solanaOnly: 53,
      evmPayees: 55,
      evmPayeesInSweepMap: 5,
      evmPayeesNewToSweepMap: 50,
      evmPayeesSharedOutside: 2,
      evmPayeesSharedWithin: 8,
      hostsOnSharedWithin: 25,
    });
  });

  it("derives the 50 new payees from the 12-16 clean-pass payTo set and the 8/25, 2 shared sets from R588", () => {
    const zero = `0x${"0".repeat(40)}`;
    const sweepPayees = new Set<string>();
    for (const row of sweep.rows as Array<{ payTo?: string | null }>) {
      if (typeof row.payTo !== "string") continue;
      const key = row.payTo.trim().toLowerCase();
      if (key && key !== zero) sweepPayees.add(key);
    }
    const payees = new Set(
      (r588.hosts as Array<{ evm?: Array<{ payTo: string }> | null }>).flatMap((host) =>
        (host.evm ?? []).map((accept) => accept.payTo.toLowerCase()),
      ),
    );
    const inSweep = [...payees].filter((payee) => sweepPayees.has(payee));
    expect(inSweep).toHaveLength(5);
    expect(payees.size - inSweep.length).toBe(50);
    expect(summary.sharedWithinCohort).toHaveLength(8);
    expect((summary.sharedWithinCohort as Array<{ hostCount: number }>).reduce((sum, row) => sum + row.hostCount, 0)).toBe(25);
    expect(summary.sharedOutside).toHaveLength(2);

    const derived = cohortPayees();
    expect(derived).toHaveLength(55);
    expect(derived.filter((row) => row.newToSweepMap)).toHaveLength(50);
    expect(derived.filter((row) => row.shared === "within")).toHaveLength(8);
    expect(derived.filter((row) => row.shared === "outside")).toHaveLength(2);
    expect(new Set(derived.filter((row) => row.shared === "within").flatMap((row) => row.hosts)).size).toBe(25);
    expect(() => assertNonEvmCohort()).not.toThrow();
  });

  it("renders the corrected cohort line and the 55/50/2/8 breakdown, not 19 of 20", () => {
    expect(cohortHeadlineSentence()).toBe(
      "70 of 126 Solana-first hosts also advertise an EVM payee (55.6%; 53 Solana-only).",
    );
    expect(cohortPayeeBreakdownSentence()).toContain("55 distinct EVM payees");
    expect(cohortPayeeBreakdownSentence()).toContain("50 new to the 12-16 sweep's EVM map");
    expect(cohortPayeeBreakdownSentence()).toContain("2 shared with outside hosts");
    expect(cohortPayeeBreakdownSentence()).toContain("8 shared inside the cohort (25 hosts)");

    const html = decode(renderToStaticMarkup(createElement(NonEvmCohortPanel)));
    expect(html).toContain("70 of 126 Solana-first hosts also advertise an EVM payee (55.6%; 53 Solana-only).");
    expect(html).toContain("55 distinct EVM payees");
    expect(html).toContain("50 new to the 12-16 sweep's EVM map");
    expect(html).toContain("2 shared with outside hosts");
    expect(html).toContain("8 shared inside the cohort (25 hosts)");
    expect(html).not.toContain("19 of 20");
    expect(html.match(/data-non-evm-payee-row=/g) ?? []).toHaveLength(55);
    expect(html).toContain(EVM_PAYEE);
    expect(html).toContain("0x6B0F4651eD42893ab58139938175E4a69f175F25");
    expect(html).toContain("0xc87a06DEE4c0E85912296002617120BBfd5EF990");
    expect(html).toContain("api.agentfuel.eu");
    expect(html).toContain("sanctions.nsgoods.org");
    expect(html).toContain("R588, 2026-12-18");
    expect(html).toContain("docs/research/r588-solana-hosts-full-accepts-2026-12-18.json");
  });

  it("renders the corrected cohort line in the 402board market method note", () => {
    const market = {
      now: Date.parse("2026-12-18T00:00:00Z"),
      source: {
        source: "x402 Observatory",
        capturedOn: "2026-12-18",
        generatedAt: "2026-12-18T00:00:00.000Z",
        windowDays: 7,
        definition: "USDC transfers to payout addresses over 7 days",
      },
      rows: [],
      summary: {
        marketSellers: 1,
        ranked: 1,
        withKnownPayee: 1,
        withoutPayee: 0,
        indexSettlements7d: 0,
        indexAttributed7d: 0,
        indexDropped7d: 0,
        settledLastHour: 0,
        hot: [],
        excludedFromRanking: 0,
        truncated: false,
      },
    } as unknown as MarketView;
    const html = decode(renderToStaticMarkup(createElement(MarketMethodNote, { market })));
    expect(html).toContain("data-non-evm-cohort");
    expect(html).toContain("70 of 126 Solana-first hosts also advertise an EVM payee (55.6%; 53 Solana-only).");
    expect(html).not.toContain("19 of 20");
  });

  it("shows the cohort panel on the wallet/payee page", async () => {
    const wallets = decode(
      renderToStaticMarkup(
        await WalletsPage({ searchParams: Promise.resolve({}) }),
      ),
    );
    expect(wallets).toContain("data-non-evm-cohort");
    expect(wallets).toContain("70 of 126 Solana-first hosts also advertise an EVM payee (55.6%; 53 Solana-only).");
    expect(wallets).not.toContain("19 of 20");
    expect(wallets).toContain("data-non-evm-payee-row");
  });

  it("names the 55 EVM payees and the shared sets on the payee's own line", () => {
    const evmLine = decode(
      renderToStaticMarkup(createElement(NonEvmCohortPayeeLine, { address: EVM_PAYEE })),
    );
    expect(evmLine).toContain("One of the 55 EVM payees behind the 126 Solana-first hosts");
    expect(evmLine).toContain("api.bentcrypto.com");
    expect(evmLine).toContain("shared inside the cohort");
    expect(evmLine).toContain("never attributed to a single Solana-first host");

    const solanaLine = cohortHostsForSolanaPayee(SOLANA_PAYEE);
    expect(solanaLine.hosts).toContain("api.bentcrypto.com");
    expect(solanaLine.evmHosts.some((entry) => entry.evmPayees.includes(EVM_PAYEE))).toBe(true);
  });
});
