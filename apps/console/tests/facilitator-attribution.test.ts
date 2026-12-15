import { describe, expect, it } from "vitest";
import fixtureMap from "./fixtures/facilitator-attribution-map.json";
import realMap from "../../../data/exclusions/facilitator-addresses.json";
import generated from "@/lib/facilitator-attribution.generated.json";
import {
  ATTRIBUTION_REMAINDER_LABEL,
  ATTRIBUTION_SCHEMA,
  USDC_ADDRESS,
  USDC_DECIMALS,
  attributionProblems,
  attributionStatement,
  decodeAttributionLog,
  decodeAttributionLogs,
  facilitatorFor,
  summariseAttribution,
  type DecodedTransfer,
  type FacilitatorMap,
  type RawLog,
} from "@/lib/facilitator-attribution";

const MAP = fixtureMap as unknown as FacilitatorMap;
const MERIDIAN_1 = "0x1111111111111111111111111111111111111111";
const MERIDIAN_2 = "0x2222222222222222222222222222222222222222";
const FLUXA = "0x3333333333333333333333333333333333333333";
const UNKNOWN = "0x9999999999999999999999999999999999999999";
const SELLER = "0xabcabcabcabcabcabcabcabcabcabcabcabcabca";

function transfer(overrides: Partial<DecodedTransfer> = {}): DecodedTransfer {
  return {
    tx: `0x${"a".repeat(64)}`,
    logIndex: 0,
    block: 65_500_000,
    from: UNKNOWN,
    to: SELLER,
    amountAtomic: "1000000",
    amountUsdc: 1,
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
  it("decodes a live USDC Transfer and keeps the payer and payTo apart", () => {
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

  it("consumes the committed map: 9 addresses across 3 operators", () => {
    const committed = realMap as unknown as FacilitatorMap;
    expect(committed.entries).toHaveLength(9);
    expect(new Set(committed.entries.map((entry) => entry.operator))).toEqual(new Set(["Meridian", "RelAI", "FluxA"]));
    for (const entry of committed.entries) expect(facilitatorFor(entry.address, committed)).toBe(entry.operator);
  });
});

describe("summariseAttribution", () => {
  it("attributes each settler's transfer to its operator and leaves the rest in the remainder", () => {
    const summary = summariseAttribution(
      [
        transfer({ from: MERIDIAN_1, amountAtomic: "2000000", amountUsdc: 2 }),
        transfer({ from: MERIDIAN_2, amountAtomic: "3000000", amountUsdc: 3 }),
        transfer({ from: FLUXA, amountAtomic: "500000", amountUsdc: 0.5 }),
        transfer({ from: UNKNOWN, amountAtomic: "4000000", amountUsdc: 4 }),
      ],
      MAP,
    );

    expect(summary.totals).toMatchObject({ transfers7d: 4, usdc: 9.5, atomic: "9500000" });
    expect(summary.split).toEqual([
      { operator: "Meridian", addresses: 2, transfers7d: 2, usdc: 5, atomic: "5000000" },
      { operator: "FluxA", addresses: 1, transfers7d: 1, usdc: 0.5, atomic: "500000" },
    ]);
    expect(summary.unattributed).toMatchObject({
      label: ATTRIBUTION_REMAINDER_LABEL,
      transfers7d: 1,
      usdc: 4,
      atomic: "4000000",
      shareOfTransfers: 0.25,
      shareOfUsdc: 4 / 9.5,
    });
    expect(summary.coverage).toMatchObject({
      facilitatorAddresses: 3,
      facilitatorOperators: 2,
      attributedShareOfTransfers: 0.75,
      floorNotCensus: true,
    });
  });

  it("publishes the remainder even when it is almost everything", () => {
    const summary = summariseAttribution(
      [transfer({ from: MERIDIAN_1, amountAtomic: "1000000", amountUsdc: 1 }), ...Array.from({ length: 9 }, () => transfer())],
      MAP,
    );
    expect(summary.split[0]).toMatchObject({ operator: "Meridian", transfers7d: 1, usdc: 1 });
    expect(summary.split[1]).toMatchObject({ operator: "FluxA", transfers7d: 0, usdc: 0 });
    expect(summary.unattributed.transfers7d).toBe(9);
    expect(summary.unattributed.usdc).toBe(9);
    expect(summary.coverage.attributedShareOfTransfers).toBeCloseTo(0.1, 8);
  });

  it("keeps the arithmetic identity: split + remainder = totals", () => {
    const transfers = [
      transfer({ from: MERIDIAN_1, amountAtomic: "7" }),
      transfer({ from: FLUXA, amountAtomic: "11" }),
      transfer({ from: UNKNOWN, amountAtomic: "13" }),
    ];
    const summary = summariseAttribution(transfers, MAP);
    const splitAtomic = summary.split.reduce((total, row) => total + BigInt(row.atomic), 0n);
    expect(splitAtomic + BigInt(summary.unattributed.atomic)).toBe(BigInt(summary.totals.atomic));
    expect(summary.split.reduce((total, row) => total + row.transfers7d, 0) + summary.unattributed.transfers7d).toBe(
      summary.totals.transfers7d,
    );
    expect(summary.totals.transfers7d).toBe(3);
  });

  it("reports a zero remainder explicitly when every transfer is attributed", () => {
    const summary = summariseAttribution([transfer({ from: FLUXA })], MAP);
    expect(summary.unattributed.transfers7d).toBe(0);
    expect(summary.unattributed.usdc).toBe(0);
    expect(summary.unattributed.label).toBe(ATTRIBUTION_REMAINDER_LABEL);
  });

  it("reports null shares rather than NaN when the window held nothing", () => {
    const summary = summariseAttribution([], MAP);
    expect(summary.totals.transfers7d).toBe(0);
    expect(summary.unattributed.shareOfTransfers).toBeNull();
    expect(summary.coverage.attributedShareOfTransfers).toBeNull();
  });
});

describe("attributionStatement", () => {
  it("prints the volume, each operator, the named remainder and the floor caveat", () => {
    const summary = summariseAttribution(
      [transfer({ from: MERIDIAN_1, amountAtomic: "2000000", amountUsdc: 2 }), transfer({ from: UNKNOWN })],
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

    expect(lines).toContain("Volume scanned: 2 USDC transfers ($3.00)");
    expect(lines).toContain("Meridian: 1 transfers, $2.00");
    expect(lines).toContain("FluxA: 0 transfers, $0.00");
    expect(lines).toContain(`Remainder — ${ATTRIBUTION_REMAINDER_LABEL}: 1 transfers, $1.00`);
    expect(lines).toContain("named, not dropped");
    expect(lines).toContain("floor on facilitator attribution, not a census");
    expect(lines).toContain("3 settler addresses, 2 operators, read 2026-12-03");
  });

  it("marks a partial window instead of presenting it as the full seven days", () => {
    const summary = summariseAttribution([transfer({ from: FLUXA })], MAP);
    const lines = attributionStatement(summary, {
      fromBlock: 1,
      toBlock: 2,
      from: "2026-12-02T00:00:00.000Z",
      to: "2026-12-03T00:00:00.000Z",
      sellerAddresses: 1,
      mapReadOn: "2026-12-03",
      partial: true,
    }).join("\n");
    expect(lines).toContain("partial — uncovered ranges are listed in the JSON");
  });
});

describe("attributionProblems", () => {
  const valid = () => {
    const summary = summariseAttribution([transfer({ from: MERIDIAN_1 }), transfer()], MAP);
    return {
      schema: ATTRIBUTION_SCHEMA,
      generatedAt: "2026-12-03T14:00:00.000Z",
      readOn: "2026-12-03",
      window: { fromBlock: 62_556_506, toBlock: 65_580_505, from: "2026-11-26T14:01:16.000Z", to: "2026-12-03T14:01:16.000Z", days: 7, blocks: 3_024_000 },
      rpc: { endpoint: "https://base-rpc.publicnode.com", primaryEndpoint: "https://base-rpc.publicnode.com", chunks: 7, failedChunks: 0, partial: false, uncovered: [] },
      totals: summary.totals,
      split: summary.split,
      unattributed: summary.unattributed,
      coverage: { ...summary.coverage },
    };
  };

  it("accepts the shape the fetcher writes", () => {
    expect(attributionProblems(valid())).toEqual([]);
  });

  it("rejects a missing remainder — the defect this row exists to prevent", () => {
    const file = valid();
    delete (file as Record<string, unknown>).unattributed;
    expect(attributionProblems(file).join("\n")).toContain("`unattributed` is missing");
  });

  it("rejects a split that does not add up to the volume", () => {
    const file = valid();
    file.split[0] = { ...file.split[0], transfers7d: 99 };
    expect(attributionProblems(file).join("\n")).toMatch(/split \+ remainder/);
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
    expect(generated.split).toHaveLength(3);
    expect(generated.unattributed.transfers7d).toBe(generated.totals.transfers7d - generated.split.reduce((total, row) => total + row.transfers7d, 0));
  });

  it("rejects a settler-activity diagnostic whose counts do not add up", () => {
    const file = valid() as ReturnType<typeof valid> & { facilitatorActivity?: unknown };
    file.facilitatorActivity = {
      totals: { transfers7d: 3, atomic: "3" },
      toKnownSellers: { transfers7d: 1, atomic: "1" },
      outsideSellerSet: { transfers7d: 2, atomic: "2" },
      perOperator: [
        { operator: "Meridian", transfers7d: 2, atomic: "2", toKnownSellerTransfers: 1, toKnownSellerAtomic: "1" },
        { operator: "FluxA", transfers7d: 1, atomic: "1", toKnownSellerTransfers: 0, toKnownSellerAtomic: "0" },
      ],
    };
    expect(attributionProblems(file)).toEqual([]);
    file.facilitatorActivity = { ...(file.facilitatorActivity as object), toKnownSellers: { transfers7d: 2, atomic: "2" } };
    expect(attributionProblems(file).join("\n")).toContain("toKnownSellerTransfers do not add up");
  });
});
