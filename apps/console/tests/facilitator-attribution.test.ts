import { describe, expect, it } from "vitest";
import fixtureMap from "./fixtures/facilitator-attribution-map.json";
import fixtureTransfers from "./fixtures/facilitator-attribution-transfers.json";
import realMap from "../../../data/exclusions/facilitator-addresses.json";
import generated from "@/lib/facilitator-attribution.generated.json";
import {
  ATTRIBUTION_REMAINDER_LABEL,
  ATTRIBUTION_SCHEMA,
  PAYEE_LABEL,
  SELF_SETTLED_LABEL,
  USDC_ADDRESS,
  attributionProblems,
  attributionStatement,
  decodeAttributionLog,
  decodeAttributionLogs,
  facilitatorFor,
  labelTransfer,
  summariseAttribution,
  withTransactionSenders,
  type DecodedTransfer,
  type FacilitatorMap,
  type RawLog,
  type SubmittedTransfer,
} from "@/lib/facilitator-attribution";

const MAP = fixtureMap as unknown as FacilitatorMap;
const MERIDIAN_1 = "0x1111111111111111111111111111111111111111";
const MERIDIAN_2 = "0x2222222222222222222222222222222222222222";
const FLUXA = "0x3333333333333333333333333333333333333333";
const RELAYER = "0x4444444444444444444444444444444444444444";
const UNKNOWN = "0x9999999999999999999999999999999999999999";
const SELLER = "0xabcabcabcabcabcabcabcabcabcabcabcabcabca";

function transfer(overrides: Partial<SubmittedTransfer> = {}): SubmittedTransfer {
  return {
    tx: `0x${"a".repeat(64)}`,
    logIndex: 0,
    block: 65_500_000,
    from: UNKNOWN,
    to: SELLER,
    amountAtomic: "1000000",
    amountUsdc: 1,
    /** Default: the buyer submitted the transfer directly (self-settled). */
    txFrom: UNKNOWN,
    ...overrides,
  };
}

function rawLog(overrides: Partial<RawLog> = {}): RawLog {
  const topic = (address: string) => `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;
  return {
    address: USDC_ADDRESS,
    topics: [
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      topic(UNKNOWN),
      topic(SELLER),
    ],
    data: `0x${(1_000_000).toString(16).padStart(64, "0")}`,
    blockNumber: "0x3e7b4e0",
    transactionHash: `0x${"b".repeat(64)}`,
    logIndex: "0x2",
    ...overrides,
  };
}

describe("decodeAttributionLog", () => {
  it("decodes a live USDC Transfer and keeps the buyer and payTo apart", () => {
    const decoded = decodeAttributionLog(rawLog());
    expect(decoded).not.toBeNull();
    expect(decoded!.from).toBe(UNKNOWN);
    expect(decoded!.to).toBe(SELLER);
    expect(decoded!.amountAtomic).toBe("1000000");
    expect(decoded!.amountUsdc).toBe(1);
    expect(decoded!.block).toBe(0x3e7b4e0);
    expect(decoded!.logIndex).toBe(2);
  });

  it("drops removed logs, a non-USDC token, a non-Transfer topic and a zero amount", () => {
    expect(decodeAttributionLog(rawLog({ removed: true }))).toBeNull();
    expect(decodeAttributionLog(rawLog({ address: "0x0000000000000000000000000000000000000001" }))).toBeNull();
    expect(
      decodeAttributionLog(
        rawLog({ topics: ["0x" + "0".repeat(64), `0x${"0".repeat(24)}${UNKNOWN.slice(2)}`, `0x${"0".repeat(24)}${SELLER.slice(2)}`] }),
      ),
    ).toBeNull();
    expect(decodeAttributionLog(rawLog({ data: `0x${"0".repeat(64)}` }))).toBeNull();
  });

  it("decodes a batch and skips the malformed rows", () => {
    const decoded = decodeAttributionLogs([rawLog(), rawLog({ removed: true })]);
    expect(decoded).toHaveLength(1);
  });
});

describe("withTransactionSenders", () => {
  it("joins tx.from onto each transfer by transaction hash and leaves an unresolved one null", () => {
    const decoded: DecodedTransfer[] = [
      { tx: `0x${"1".repeat(64)}`, logIndex: 0, block: 1, from: UNKNOWN, to: SELLER, amountAtomic: "1", amountUsdc: 0.000001 },
      { tx: `0x${"2".repeat(64)}`, logIndex: 0, block: 1, from: UNKNOWN, to: SELLER, amountAtomic: "1", amountUsdc: 0.000001 },
    ];
    const joined = withTransactionSenders(decoded, new Map([[decoded[0].tx, MERIDIAN_1.toUpperCase().replace("0X", "0x")]]));
    expect(joined[0].txFrom).toBe(MERIDIAN_1);
    expect(joined[1].txFrom).toBeNull();
  });
});

describe("labelTransfer", () => {
  it("labels each of the four fixture roles: settler:<operator>, buyer, payee and other", () => {
    const joined = fixtureTransfers.transfers as SubmittedTransfer[];
    expect(labelTransfer(joined[0], MAP)).toMatchObject({
      buyer: UNKNOWN,
      payee: SELLER,
      txFrom: MERIDIAN_1,
      role: "settler:Meridian",
      operator: "Meridian",
    });
    expect(labelTransfer(joined[1], MAP)).toMatchObject({
      buyer: UNKNOWN,
      payee: SELLER,
      txFrom: UNKNOWN,
      role: "buyer",
      operator: null,
    });
    expect(labelTransfer(joined[2], MAP)).toMatchObject({
      buyer: UNKNOWN,
      payee: SELLER,
      txFrom: SELLER,
      role: "payee",
      operator: null,
    });
    expect(labelTransfer(joined[3], MAP)).toMatchObject({
      buyer: UNKNOWN,
      payee: SELLER,
      txFrom: RELAYER,
      role: "other",
      operator: null,
    });
  });

  it("never counts a payee-submitted transfer as facilitator-settled, even when the payee is on the map", () => {
    const label = labelTransfer(
      transfer({ from: UNKNOWN, to: MERIDIAN_1, txFrom: MERIDIAN_1 }),
      MAP,
    );
    expect(label.role).toBe("payee");
    expect(label.operator).toBeNull();
  });

  it("labels a relayer that is neither on the map nor the buyer as other", () => {
    expect(labelTransfer(transfer({ txFrom: RELAYER }), MAP)).toMatchObject({
      buyer: UNKNOWN,
      payee: SELLER,
      txFrom: RELAYER,
      role: "other",
      operator: null,
    });
  });
});

describe("facilitatorFor", () => {
  it("returns the operator only for a sourced settler address, case-insensitively", () => {
    expect(facilitatorFor(MERIDIAN_1, MAP)).toBe("Meridian");
    expect(facilitatorFor(MERIDIAN_2.toUpperCase().replace("0X", "0x"), MAP)).toBe("Meridian");
    expect(facilitatorFor(FLUXA, MAP)).toBe("FluxA");
  });

  it("never guesses: an address outside the map has no facilitator", () => {
    expect(facilitatorFor(UNKNOWN, MAP)).toBeNull();
    /* The payout address is not evidence of the facilitator — that is the defect this row fixes. */
    expect(facilitatorFor(SELLER, MAP)).toBeNull();
  });

  it("consumes the committed map: 214 unique addresses across 49 operators, all chain-tagged and sourced", () => {
    const committed = realMap as unknown as FacilitatorMap;
    expect(committed.entries).toHaveLength(214);
    expect(new Set(committed.entries.map((entry) => entry.address.toLowerCase())).size).toBe(214);
    expect(new Set(committed.entries.map((entry) => entry.operator)).size).toBe(49);
    for (const entry of committed.entries) {
      expect(entry.operator.length).toBeGreaterThan(0);
      expect(Array.isArray(entry.chain) ? entry.chain.length : entry.chain.length).toBeGreaterThan(0);
      expect(entry.source).toMatch(/^https:\/\//);
      expect(entry.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const listSourced = committed.entries.filter((entry) => entry.source.includes("x402-list.com"));
    expect(listSourced).toHaveLength(133);
    for (const entry of listSourced) {
      expect(["x402scan", "swader", "manual", "facilitator-supported"]).toContain(entry.sourceOrigin);
      expect(entry.readOn).toBe("2026-12-20");
    }
    const counts = new Map<string, number>();
    for (const entry of committed.entries) counts.set(entry.operator, (counts.get(entry.operator) ?? 0) + 1);
    expect(counts.get("Coinbase")).toBe(46);
    expect(counts.get("FluxA")).toBe(6);
    expect(counts.get("PayAI")).toBe(17);
    expect(counts.get("Thirdweb")).toBe(10);
    for (const entry of committed.entries) {
      const chains = Array.isArray(entry.chain) ? entry.chain : [entry.chain];
      if (chains.includes("eip155:8453")) expect(facilitatorFor(entry.address, committed)).toBe(entry.operator);
    }
  });
});

describe("summariseAttribution", () => {
  it("attributes by tx.from, labels self-settled and leaves the rest in the remainder", () => {
    const summary = summariseAttribution(
      [
        transfer({ txFrom: MERIDIAN_1, amountAtomic: "2000000", amountUsdc: 2 }),
        transfer({ txFrom: MERIDIAN_2, amountAtomic: "3000000", amountUsdc: 3 }),
        transfer({ txFrom: FLUXA, amountAtomic: "500000", amountUsdc: 0.5 }),
        transfer({ txFrom: UNKNOWN, amountAtomic: "1000000", amountUsdc: 1 }),
        transfer({ txFrom: RELAYER, amountAtomic: "4000000", amountUsdc: 4 }),
      ],
      MAP,
    );

    expect(summary.totals).toMatchObject({ transfers7d: 5, usdc: 10.5, atomic: "10500000" });
    expect(summary.split).toEqual([
      { operator: "Meridian", addresses: 2, liveAddresses: 0, idleAddresses: 0, transfers7d: 2, usdc: 5, atomic: "5000000" },
      { operator: "FluxA", addresses: 1, liveAddresses: 0, idleAddresses: 0, transfers7d: 1, usdc: 0.5, atomic: "500000" },
    ]);
    expect(summary.selfSettled).toMatchObject({
      label: SELF_SETTLED_LABEL,
      transfers7d: 1,
      usdc: 1,
      atomic: "1000000",
      shareOfTransfers: 0.2,
      shareOfUsdc: 1 / 10.5,
    });
    expect(summary.payee).toMatchObject({
      label: PAYEE_LABEL,
      transfers7d: 0,
      usdc: 0,
      atomic: "0",
    });
    expect(summary.unattributed).toMatchObject({
      label: ATTRIBUTION_REMAINDER_LABEL,
      transfers7d: 1,
      usdc: 4,
      atomic: "4000000",
      shareOfTransfers: 0.2,
      shareOfUsdc: 4 / 10.5,
    });
    expect(summary.roleSplit.map((row) => row.role)).toEqual(["buyer", "payee", "settler:Meridian", "settler:FluxA", "other"]);
    expect(summary.roleSplit.find((row) => row.role === "settler:Meridian")).toMatchObject({ transfers7d: 2, usdc: 5 });
    expect(summary.roleSplit.find((row) => row.role === "other")).toMatchObject({ transfers7d: 1, usdc: 4 });
    expect(summary.coverage).toMatchObject({
      facilitatorAddresses: 3,
      facilitatorOperators: 2,
      transactionSendersResolved: 5,
      transactionSendersMissing: 0,
      attributedShareOfTransfers: 0.6,
      attributedShareOfUsdc: 5.5 / 10.5,
      selfSettledShareOfTransfers: 0.2,
      floorNotCensus: true,
    });
  });

  it("counts the measured live and idle settler addresses per operator without dropping the idle ones (#1777)", () => {
    const marked: FacilitatorMap = {
      ...MAP,
      entries: MAP.entries.map((entry) => ({ ...entry, activity: entry.address === MERIDIAN_1 ? "live" : "idle" })),
    };
    const summary = summariseAttribution([transfer({ txFrom: MERIDIAN_1 })], marked);
    const meridian = summary.split.find((row) => row.operator === "Meridian")!;
    /* Both addresses stay on the map; only one is measured sending. */
    expect(meridian.addresses).toBe(2);
    expect(meridian.liveAddresses).toBe(1);
    expect(meridian.idleAddresses).toBe(1);
    expect(facilitatorFor(MERIDIAN_2, marked)).toBe("Meridian");
    const line = attributionStatement(summary, {
      fromBlock: 1, toBlock: 2, from: null, to: null, sellerAddresses: 1, mapReadOn: "2026-12-03",
    }).join("\n");
    expect(line).toContain("2 settler addresses on the map 1 of them measured sending, 1 idle");
  });

  it("does not attribute the buyer's address when it is not on the map, and keeps a missing sender unresolved", () => {
    const summary = summariseAttribution(
      [transfer({ txFrom: UNKNOWN }), transfer({ txFrom: null })],
      MAP,
    );
    expect(summary.split.every((row) => row.transfers7d === 0)).toBe(true);
    expect(summary.selfSettled.transfers7d).toBe(1);
    expect(summary.unattributed.transfers7d).toBe(1);
    expect(summary.coverage.transactionSendersMissing).toBe(1);
  });

  it("keeps a payee-relayed transfer out of the facilitator split even when the payee is a mapped address", () => {
    const summary = summariseAttribution(
      [
        transfer({ from: UNKNOWN, to: MERIDIAN_1, txFrom: MERIDIAN_1, amountAtomic: "7000000", amountUsdc: 7 }),
        transfer({ from: UNKNOWN, to: SELLER, txFrom: MERIDIAN_1, amountAtomic: "1000000", amountUsdc: 1 }),
      ],
      MAP,
    );
    expect(summary.payee).toMatchObject({ transfers7d: 1, usdc: 7, atomic: "7000000" });
    expect(summary.split.find((row) => row.operator === "Meridian")).toMatchObject({ transfers7d: 1, usdc: 1 });
    expect(summary.totals.transfers7d).toBe(2);
    expect(summary.roleSplit.find((row) => row.role === "payee")).toMatchObject({ transfers7d: 1, usdc: 7 });
  });

  it("publishes both remainders even when they are almost everything", () => {
    const summary = summariseAttribution(
      [transfer({ txFrom: MERIDIAN_1, amountAtomic: "1000000", amountUsdc: 1 }), ...Array.from({ length: 9 }, () => transfer())],
      MAP,
    );
    expect(summary.split[0]).toMatchObject({ operator: "Meridian", transfers7d: 1, usdc: 1 });
    expect(summary.split[1]).toMatchObject({ operator: "FluxA", transfers7d: 0, usdc: 0 });
    expect(summary.selfSettled.transfers7d).toBe(9);
    expect(summary.selfSettled.usdc).toBe(9);
    expect(summary.unattributed.transfers7d).toBe(0);
    expect(summary.coverage.attributedShareOfTransfers).toBeCloseTo(0.1, 8);
  });

  it("keeps the arithmetic identity: split + selfSettled + remainder = totals", () => {
    const transfers = [
      transfer({ txFrom: MERIDIAN_1, amountAtomic: "7" }),
      transfer({ txFrom: FLUXA, amountAtomic: "11" }),
      transfer({ txFrom: UNKNOWN, amountAtomic: "13" }),
      transfer({ txFrom: RELAYER, amountAtomic: "17" }),
    ];
    const summary = summariseAttribution(transfers, MAP);
    const splitAtomic = summary.split.reduce((total, row) => total + BigInt(row.atomic), 0n);
    expect(splitAtomic + BigInt(summary.selfSettled.atomic) + BigInt(summary.payee.atomic) + BigInt(summary.unattributed.atomic)).toBe(
      BigInt(summary.totals.atomic),
    );
    expect(
      summary.split.reduce((total, row) => total + row.transfers7d, 0) +
        summary.selfSettled.transfers7d +
        summary.payee.transfers7d +
        summary.unattributed.transfers7d,
    ).toBe(summary.totals.transfers7d);
    expect(
      summary.roleSplit.reduce((total, row) => total + BigInt(row.atomic), 0n),
    ).toBe(BigInt(summary.totals.atomic));
    expect(summary.totals.transfers7d).toBe(4);
  });

  it("reports zero remainders explicitly when every transfer is attributed", () => {
    const summary = summariseAttribution([transfer({ txFrom: FLUXA })], MAP);
    expect(summary.selfSettled.transfers7d).toBe(0);
    expect(summary.selfSettled.usdc).toBe(0);
    expect(summary.unattributed.transfers7d).toBe(0);
    expect(summary.unattributed.usdc).toBe(0);
    expect(summary.unattributed.label).toBe(ATTRIBUTION_REMAINDER_LABEL);
    expect(summary.selfSettled.label).toBe(SELF_SETTLED_LABEL);
  });

  it("reports null shares rather than NaN when the window held nothing", () => {
    const summary = summariseAttribution([], MAP);
    expect(summary.totals.transfers7d).toBe(0);
    expect(summary.unattributed.shareOfTransfers).toBeNull();
    expect(summary.selfSettled.shareOfTransfers).toBeNull();
    expect(summary.coverage.attributedShareOfTransfers).toBeNull();
  });
});

describe("attributionStatement", () => {
  it("prints the volume, each operator, both remainders and the floor caveat", () => {
    const summary = summariseAttribution(
      [transfer({ txFrom: MERIDIAN_1, amountAtomic: "2000000", amountUsdc: 2 }), transfer({ txFrom: UNKNOWN }), transfer({ txFrom: RELAYER })],
      MAP,
    );
    const lines = attributionStatement(summary, {
      fromBlock: 65_276_723,
      toBlock: 65_579_122,
      from: "2026-11-26T14:00:00.000Z",
      to: "2026-12-03T13:56:00.000Z",
      sellerAddresses: 805,
      mapReadOn: "2026-12-03",
    }).join("\n");

    expect(lines).toContain("Volume scanned: 3 USDC transfers ($4.00)");
    expect(lines).toContain("Meridian: 1 transfers, $2.00");
    expect(lines).toContain("FluxA: 0 transfers, $0.00");
    expect(lines).toContain("Role split (classified before any facilitator share is computed):");
    expect(lines).toContain("  buyer: 1 transfers, $1.00");
    expect(lines).toContain("  payee: 0 transfers, $0.00");
    expect(lines).toContain("  settler:Meridian: 1 transfers, $2.00");
    expect(lines).toContain("  other: 1 transfers, $1.00");
    expect(lines).toContain(`Self-settled — ${SELF_SETTLED_LABEL}: 1 transfers, $1.00`);
    expect(lines).toContain(`Payee-submitted — ${PAYEE_LABEL}: 0 transfers, $0.00`);
    expect(lines).toContain(`Other — ${ATTRIBUTION_REMAINDER_LABEL}: 1 transfers, $1.00`);
    expect(lines).toContain("named, not dropped");
    expect(lines).toContain("floor on facilitator attribution, not a census");
    expect(lines).toContain("3 Base settler addresses, 2 operators, read 2026-12-03");
  });

  it("marks a partial window instead of presenting it as the full seven days", () => {
    const summary = summariseAttribution([transfer({ txFrom: FLUXA })], MAP);
    const lines = attributionStatement(summary, {
      fromBlock: 1,
      toBlock: 2,
      from: "2026-12-02T00:00:00.000Z",
      to: "2026-12-03T00:00:00.000Z",
      sellerAddresses: 1,
      mapReadOn: "2026-12-03",
      partial: true,
    }).join("\n");
    expect(lines).toContain("partial — uncovered ranges and unresolved transaction senders are listed in the JSON");
  });
});

describe("attributionProblems", () => {
  const valid = () => {
    const summary = summariseAttribution([transfer({ txFrom: MERIDIAN_1 }), transfer({ txFrom: UNKNOWN })], MAP);
    return {
      schema: ATTRIBUTION_SCHEMA,
      generatedAt: "2026-12-03T14:00:00.000Z",
      readOn: "2026-12-03",
      window: { fromBlock: 62_556_506, toBlock: 65_580_505, from: "2026-11-26T14:01:16.000Z", to: "2026-12-03T14:01:16.000Z", days: 7, blocks: 3_024_000 },
      rpc: { endpoint: "https://base-rpc.publicnode.com", primaryEndpoint: "https://base-rpc.publicnode.com", chunks: 7, failedChunks: 0, partial: false, uncovered: [] },
      totals: summary.totals,
      split: summary.split,
      roleSplit: summary.roleSplit,
      selfSettled: summary.selfSettled,
      payee: summary.payee,
      unattributed: summary.unattributed,
      coverage: { ...summary.coverage },
    };
  };

  it("accepts the shape the fetcher writes", () => {
    expect(attributionProblems(valid())).toEqual([]);
  });

  it("rejects a missing buyer role bucket", () => {
    const file = valid();
    delete (file as Record<string, unknown>).selfSettled;
    expect(attributionProblems(file).join("\n")).toContain("`selfSettled` is missing");
  });

  it("rejects a missing payee role bucket — the defect that would count payee relays as settlements", () => {
    const file = valid();
    delete (file as Record<string, unknown>).payee;
    expect(attributionProblems(file).join("\n")).toContain("`payee` is missing");
  });

  it("rejects a missing other role bucket", () => {
    const file = valid();
    delete (file as Record<string, unknown>).unattributed;
    expect(attributionProblems(file).join("\n")).toContain("`unattributed` is missing");
  });

  it("rejects a missing four-way roleSplit", () => {
    const file = valid();
    delete (file as Record<string, unknown>).roleSplit;
    expect(attributionProblems(file).join("\n")).toContain("`roleSplit` is not an array");
  });

  it("rejects a split that does not add up to the volume", () => {
    const file = valid();
    file.split[0] = { ...file.split[0], transfers7d: 99 };
    expect(attributionProblems(file).join("\n")).toMatch(/split \+ selfSettled \+ payee \+ remainder/);
  });

  it("rejects a file with no recorded endpoint or read date", () => {
    const file = valid();
    file.rpc.endpoint = "";
    file.readOn = "not-a-date";
    const problems = attributionProblems(file).join("\n");
    expect(problems).toContain("`rpc.endpoint` is missing");
    expect(problems).toContain("`readOn` is not a YYYY-MM-DD date");
  });

  it("rejects a split not marked as a floor", () => {
    const file = valid();
    (file.coverage as { floorNotCensus: boolean }).floorNotCensus = false;
    expect(attributionProblems(file).join("\n")).toContain("floorNotCensus");
  });

  it("accepts the committed generated file — the output the page would publish", () => {
    expect(attributionProblems(generated)).toEqual([]);
    expect(generated.split.length).toBeGreaterThanOrEqual(11);
    expect(generated.roleSplit.map((row) => row.role)).toContain("buyer");
    expect(generated.roleSplit.map((row) => row.role)).toContain("payee");
    expect(generated.roleSplit.map((row) => row.role)).toContain("other");
    expect(generated.selfSettled.transfers7d).toBeGreaterThanOrEqual(0);
    expect(
      generated.split.reduce((total, row) => total + row.transfers7d, 0) +
        generated.selfSettled.transfers7d +
        generated.payee.transfers7d +
        generated.unattributed.transfers7d,
    ).toBe(generated.totals.transfers7d);
  });
});
