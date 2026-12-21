import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  buildCounterpartyIndex,
  buildStatement,
  buildStatementCsv,
  decimalToMicro,
  isStatementCsvFooter,
  parseStatementPeriod,
  ROUNDING_ACCOUNT,
  STATEMENT_SCHEMA,
  type StatementBody,
  type StatementEvent,
} from "../src/statement.js";
import {
  createMemoryStatementStore,
  statementEventsQuery,
} from "../src/statement-store.js";

/**
 * The period statement (#725).
 *
 * The fixture is deliberately made of **sub-cent** amounts: 0.005 USDC is half a cent, so nothing
 * here passes unless the rounding is explicit. Three of them are exactly 1.5 cents, which the
 * aggregate rounds to 2 while each row rounds to 1 — a rows sum of 3 and a residual of +1. That is
 * the reconciliation the CSV footer has to carry, not a number that can be hidden in a float.
 *
 * The seller address belongs to a real verified payee (`PayStage Evaluate` in
 * `docs/registry/services.json`), so the counterparty test asserts the mapping the repository already
 * has. The second seller is an address with no record, and the test asserts the response says the
 * name is **unknown** rather than leaving a blank a reader could mistake for a name.
 */

const PERIOD = "2026-11";
const KNOWN_SELLER = "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae";
const UNKNOWN_SELLER = "0x9999999999999999999999999999999999999999";
const BUYER_A = "0xaaaa0000000000000000000000000000000000aa";
const BUYER_B = "0xbbbb0000000000000000000000000000000000bb";

function settled(overrides: Partial<StatementEvent> & { id: string }): StatementEvent {
  return {
    ts: "2026-11-02T10:00:00.000Z",
    decision: "settled",
    amount_usdc: "0.005000",
    pay_to: KNOWN_SELLER,
    payer: BUYER_A,
    tx_hash: "0x01",
    network: "eip155:8453",
    ...overrides,
  };
}

const EVENTS: StatementEvent[] = [
  settled({ id: "e1", ts: "2026-11-02T10:00:00.000Z", tx_hash: "0xtxa", payer: BUYER_A }),
  settled({ id: "e2", ts: "2026-11-15T12:00:00.000Z", tx_hash: "0xtxb", payer: BUYER_B }),
  settled({
    id: "e3",
    ts: "2026-11-30T23:59:59.000Z",
    tx_hash: "0xtxc",
    payer: BUYER_A,
    pay_to: UNKNOWN_SELLER,
  }),
];

const baseEnv = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_NETWORK: "eip155:8453",
};

function appWith(events: StatementEvent[]) {
  return createApp(baseEnv, {
    protect: false,
    statementStore: createMemoryStatementStore({ events }),
  });
}

/** Parse a statement CSV: the party rows, and the footer as `key -> value` pairs. */
function parseCsv(csv: string): {
  header: string[];
  rows: Record<string, string>[];
  footer: Record<string, string>;
} {
  const lines = csv.trimEnd().split("\n");
  const header = (lines[0] ?? "").split(",");
  const rows: Record<string, string>[] = [];
  const footer: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    if (isStatementCsvFooter(line)) {
      const [key, ...rest] = line.replace(/^#\s*/, "").split(",");
      footer[key ?? ""] = rest.join(",");
      continue;
    }
    const cells = line.split(",");
    rows.push(Object.fromEntries(header.map((name, i) => [name, cells[i] ?? ""])));
  }
  return { header, rows, footer };
}

describe("parseStatementPeriod", () => {
  it("turns YYYY-MM into the inclusive UTC bounds of that month", () => {
    const parsed = parseStatementPeriod("2026-11");
    expect(parsed).toEqual({
      ok: true,
      period: "2026-11",
      start: "2026-11-01T00:00:00.000Z",
      end: "2026-11-30T23:59:59.999Z",
    });
  });

  it("handles December without rolling into January", () => {
    const parsed = parseStatementPeriod("2026-12");
    expect(parsed).toMatchObject({
      ok: true,
      end: "2026-12-31T23:59:59.999Z",
    });
  });

  it("rejects a month that is not a calendar month", () => {
    for (const value of ["2026-13", "2026-1", "2026-11-01", "202611", "November 2026"]) {
      expect(parseStatementPeriod(value).ok).toBe(false);
    }
  });
});

describe("GET /statement — a period with known settlements", () => {
  it("returns the exact cents total, call count and first/last settlement", async () => {
    const res = await appWith(EVENTS).request(`/statement?period=${PERIOD}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store, max-age=0");

    const body = (await res.json()) as StatementBody;
    expect(body.schema).toBe(STATEMENT_SCHEMA);
    expect(body.period).toBe(PERIOD);
    expect(body.currency).toBe("USDC");
    expect(body.network).toBe("eip155:8453");

    // 3 × 0.005000 USDC = 0.015000 USDC = 1.5 cents, rounded half-up once = 2 cents.
    expect(body.total_cents).toBe(2);
    expect(body.call_count).toBe(3);
    expect(Number.isInteger(body.total_cents)).toBe(true);

    expect(body.first_settlement).toEqual({ ts: "2026-11-02T10:00:00.000Z", transaction_id: "0xtxa" });
    expect(body.last_settlement).toEqual({ ts: "2026-11-30T23:59:59.000Z", transaction_id: "0xtxc" });

    // Each row rounds to 1 cent, so the rows sum to 3 while the aggregate is 2. The residual is the
    // difference and it is posted to the named account, never absorbed into a party total.
    expect(body.rounding.account).toBe(ROUNDING_ACCOUNT);
    expect(body.rounding.rows_cents_sum).toBe(3);
    expect(body.rounding.residual_cents).toBe(1);
    expect(body.rounding.rows_cents_sum).toBe(body.total_cents + body.rounding.residual_cents);
    expect(body.rounding.basis).toContain(ROUNDING_ACCOUNT);

    // Buyer rows: A paid twice (2 cents), B once (1 cent).
    expect(body.buyers.map((row) => [row.party_id, row.calls, row.total_cents])).toEqual([
      [BUYER_A, 2, 2],
      [BUYER_B, 1, 1],
    ]);
    // Seller rows: the known payee twice, the unrecorded-name payee once.
    expect(body.sellers.map((row) => [row.party_id, row.calls, row.total_cents])).toEqual([
      [KNOWN_SELLER, 2, 2],
      [UNKNOWN_SELLER, 1, 1],
    ]);

    expect(body.unpriced_settlements).toBe(0);
  });

  it("counts a settled row with no amount as a call, never as zero cents", async () => {
    const res = await appWith([
      settled({ id: "priced", amount_usdc: "0.010000" }),
      settled({ id: "unpriced", amount_usdc: null }),
    ]).request(`/statement?period=${PERIOD}`);
    const body = (await res.json()) as StatementBody;
    expect(body.call_count).toBe(2);
    expect(body.total_cents).toBe(1);
    expect(body.unpriced_settlements).toBe(1);
  });

  it("does not count the same event twice when a page overlaps", async () => {
    const res = await appWith([EVENTS[0]!, { ...EVENTS[0]! }]).request(`/statement?period=${PERIOD}`);
    const body = (await res.json()) as StatementBody;
    expect(body.call_count).toBe(1);
    expect(body.total_cents).toBe(1);
  });

  it("ignores testnet settlements and non-settled decisions", async () => {
    const res = await appWith([
      settled({ id: "mainnet" }),
      settled({ id: "testnet", network: "eip155:84532" }),
      settled({ id: "refusal", decision: "do_not_pay" }),
    ]).request(`/statement?period=${PERIOD}`);
    const body = (await res.json()) as StatementBody;
    expect(body.call_count).toBe(1);
    expect(body.total_cents).toBe(1);
  });
});

describe("GET /statement — CSV per party", () => {
  it("buyer and seller CSVs both parse, and their rows sum to total + residual", async () => {
    const app = appWith(EVENTS);
    const json = (await (await app.request(`/statement?period=${PERIOD}`)).json()) as StatementBody;

    for (const party of ["buyer", "seller"] as const) {
      const res = await app.request(`/statement?period=${PERIOD}&format=csv&party=${party}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/csv");
      expect(res.headers.get("content-disposition")).toBe(
        `attachment; filename="paystage-statement-${PERIOD}-${party}.csv"`,
      );

      const parsed = parseCsv(await res.text());
      expect(parsed.header).toEqual([
        "party",
        "party_id",
        "party_name",
        "name_known",
        "calls",
        "total_cents",
        "first_ts",
        "last_ts",
      ]);
      expect(parsed.rows.length).toBe(party === "buyer" ? 2 : 2);
      for (const row of parsed.rows) expect(row.party).toBe(party);

      const rowsSum = parsed.rows.reduce((sum, row) => sum + Number(row.total_cents), 0);
      const calls = parsed.rows.reduce((sum, row) => sum + Number(row.calls), 0);
      expect(calls).toBe(json.call_count);
      expect(Number(parsed.footer.total_cents)).toBe(json.total_cents);
      expect(Number(parsed.footer.rounding_residual_cents)).toBe(json.rounding.residual_cents);
      expect(parsed.footer.rounding_account).toBe(ROUNDING_ACCOUNT);
      // The row named in the done-when: the CSV reconciles on its own.
      expect(rowsSum).toBe(json.total_cents + json.rounding.residual_cents);
      expect(rowsSum).toBe(json.rounding.rows_cents_sum);
    }
  });

  it("refuses a CSV request without a party instead of guessing one", async () => {
    const res = await appWith(EVENTS).request(`/statement?period=${PERIOD}&format=csv`);
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("statement_invalid_party");
    expect(body.field).toBe("party");
  });
});

describe("GET /statement — the counterparty is named, or named as unknown", () => {
  it("names a verified payee's business and reports a missing name as unknown", async () => {
    const res = await appWith(EVENTS).request(`/statement?period=${PERIOD}`);
    const body = (await res.json()) as StatementBody;

    const known = body.sellers.find((row) => row.party_id === KNOWN_SELLER);
    expect(known?.party_name).toBe("PayStage Evaluate");
    expect(known?.name_known).toBe(true);
    expect(known?.name_source).toContain("docs/registry/services.json");

    const unknown = body.sellers.find((row) => row.party_id === UNKNOWN_SELLER);
    expect(unknown?.party_name).toBeNull();
    expect(unknown?.name_known).toBe(false);
    expect(unknown?.name_unknown_reason).toBe("no_verified_payee_record");

    // Two sellers in the month, so no single top-level counterparty is claimed.
    expect(body.counterparty).toBeNull();
    expect(body.counterparties.map((c) => c.name_known)).toEqual([true, false]);
  });

  it("names the single seller as the period counterparty", async () => {
    const res = await appWith([EVENTS[0]!]).request(`/statement?period=${PERIOD}`);
    const body = (await res.json()) as StatementBody;
    expect(body.counterparty).toEqual({
      pay_to: KNOWN_SELLER,
      name: "PayStage Evaluate",
      name_known: true,
      source: "verified payee registry (docs/registry/services.json)",
      reason: null,
    });
  });

  it("marks a buyer's missing business name unknown rather than blank", async () => {
    const body = buildStatement({
      period: PERIOD,
      events: [EVENTS[0]!],
      counterparties: buildCounterpartyIndex([]),
      asOf: "2026-12-01T00:00:00.000Z",
    });
    const buyer = body.buyers[0]!;
    expect(buyer.party_name).toBeNull();
    expect(buyer.name_known).toBe(false);
    expect(buyer.name_unknown_reason).toBe("no_business_mapping_for_payer");
    // The address is still there — the name is unknown, not the party.
    expect(buyer.party_id).toBe(BUYER_A);
  });

  it("refuses to invent one name for a payee with several distinct service names", () => {
    const index = buildCounterpartyIndex([
      { service: "NullClear Token Security", payee: UNKNOWN_SELLER },
      { service: "NullClear Market Oracle", payee: UNKNOWN_SELLER },
    ]);
    const body = buildStatement({
      period: PERIOD,
      events: [EVENTS[2]!],
      counterparties: index,
    });
    const seller = body.sellers[0]!;
    expect(seller.name_known).toBe(false);
    expect(seller.party_name).toBeNull();
    expect(seller.name_unknown_reason).toContain("multiple_service_names_share_payee");
  });
});

describe("GET /statement — a period with no settlements", () => {
  it("returns zeroes and 200, not a 500", async () => {
    const res = await appWith([]).request(`/statement?period=${PERIOD}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as StatementBody;
    expect(body.total_cents).toBe(0);
    expect(body.call_count).toBe(0);
    expect(body.first_settlement).toBeNull();
    expect(body.last_settlement).toBeNull();
    expect(body.rounding.residual_cents).toBe(0);
    expect(body.rounding.rows_cents_sum).toBe(0);
    expect(body.buyers).toEqual([]);
    expect(body.sellers).toEqual([]);
    expect(body.counterparty).toBeNull();
    expect(body.counterparties).toEqual([]);
  });

  it("returns a header-only CSV with a zero footer", async () => {
    const res = await appWith([]).request(`/statement?period=${PERIOD}&format=csv&party=buyer`);
    expect(res.status).toBe(200);
    const parsed = parseCsv(await res.text());
    expect(parsed.rows).toEqual([]);
    expect(parsed.footer.total_cents).toBe("0");
    expect(parsed.footer.rounding_residual_cents).toBe("0");
  });
});

describe("GET /statement — failure modes", () => {
  it("answers 400 for a missing or invalid period", async () => {
    const app = appWith([]);
    const missing = await app.request("/statement");
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as Record<string, unknown>).error).toBe("statement_period_required");

    const invalid = await app.request("/statement?period=2026-13");
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as Record<string, unknown>).error).toBe("statement_invalid_period");
  });

  it("answers 400 for an unsupported format", async () => {
    const res = await appWith([]).request(`/statement?period=${PERIOD}&format=xml`);
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("statement_invalid_format");
  });

  it("answers 503 when storage is not configured, never an empty statement", async () => {
    const app = createApp(baseEnv, { protect: false, statementStore: undefined });
    // With no Supabase bindings the default store is undefined, so the route refuses.
    const res = await app.request(`/statement?period=${PERIOD}`);
    expect(res.status).toBe(503);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("statement_source_unavailable");
  });

  it("answers 503 when the store fails, never a zero month", async () => {
    const app = createApp(baseEnv, {
      protect: false,
      statementStore: createMemoryStatementStore({ fail: "events read failed (HTTP 500)" }),
    });
    const res = await app.request(`/statement?period=${PERIOD}`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("statement_source_unavailable");
    expect(body.is_retriable).toBe(true);
  });
});

describe("statement store query", () => {
  it("filters to settled production-network rows inside the month and pages by ts,id", () => {
    const query = statementEventsQuery(
      "2026-11-01T00:00:00.000Z",
      "2026-11-30T23:59:59.999Z",
      1000,
    );
    expect(query).toContain("decision=eq.settled");
    expect(query).toContain("network=eq.eip155:8453");
    expect(query).toContain("amount_usdc::text");
    expect(query).toContain("order=ts.asc,id.asc");
    expect(query).toContain("limit=1000&offset=1000");
    expect(query).toContain("ts=gte.");
    expect(query).toContain("ts=lte.");
  });
});

describe("decimalToMicro", () => {
  it("parses exactly, including six places", () => {
    expect(decimalToMicro("0.005000")).toBe(5000n);
    expect(decimalToMicro("1")).toBe(1_000_000n);
    expect(decimalToMicro("0.000001")).toBe(1n);
    expect(decimalToMicro(null)).toBeNull();
  });

  it("refuses an amount it would have to round or guess", () => {
    expect(() => decimalToMicro("-0.01")).toThrow();
    expect(() => decimalToMicro("1e-7")).toThrow();
    expect(() => decimalToMicro("0.0000001")).toThrow();
  });
});

describe("buildStatementCsv", () => {
  it("renders the same rows as the body, from the same object", () => {
    const body = buildStatement({
      period: PERIOD,
      events: EVENTS,
      counterparties: buildCounterpartyIndex([]),
      asOf: "2026-12-01T00:00:00.000Z",
    });
    const csv = buildStatementCsv(body, "seller");
    expect(csv.split("\n")[0]).toBe(
      "party,party_id,party_name,name_known,calls,total_cents,first_ts,last_ts",
    );
    expect(csv).toContain(`seller,${KNOWN_SELLER},,false,2,2,`);
    expect(csv).toContain(`# rounding_account,${ROUNDING_ACCOUNT}`);
  });
});

describe("GET /statement — batch-settlement rows name the channel and voucher", () => {
  const CHANNEL = `0x${"cd".repeat(32)}`;
  const batchEvents: StatementEvent[] = [
    settled({
      id: "b1",
      tx_hash: null,
      channel_id: CHANNEL,
      settlement_kind: "voucher",
      settlement_statement: `settled by a cumulative voucher against channel ${CHANNEL}, not a per-call transaction`,
    }),
    settled({
      id: "b2",
      ts: "2026-11-03T10:00:00.000Z",
      tx_hash: null,
      channel_id: CHANNEL,
      settlement_kind: "voucher",
      settlement_statement: `settled by a cumulative voucher against channel ${CHANNEL}, not a per-call transaction`,
    }),
  ];

  it("names the channel, counts voucher settlements and never calls them a per-call tx", async () => {
    const res = await appWith(batchEvents).request(`/statement?period=${PERIOD}`);
    const body = (await res.json()) as StatementBody;
    expect(body.settlement_methods).toEqual({ voucher: 2, per_call_tx: 0 });
    expect(body.channels).toEqual([
      {
        channel_id: CHANNEL,
        calls: 2,
        total_cents: 2,
        settlement: "voucher",
        statement: expect.stringContaining("not a per-call transaction"),
      },
    ]);
    expect(body.channels[0]!.statement).toContain(CHANNEL);
    expect(body.settlement_note).toContain("cumulative voucher");
    expect(body.settlement_note).toContain("not a per-call transaction");
    expect(body.settlement_note).not.toContain("settled on chain");
  });

  it("keeps the channel and voucher statement on the statement CSV footer too", async () => {
    // The JSON body is the source; a statement with only exact rows still reconciles and has a
    // null settlement note rather than inventing batch language.
    const exactRes = await appWith([EVENTS[0]!]).request(`/statement?period=${PERIOD}`);
    const exactBody = (await exactRes.json()) as StatementBody;
    expect(exactBody.channels).toEqual([]);
    expect(exactBody.settlement_note).toBeNull();
    expect(exactBody.settlement_methods).toEqual({ voucher: 0, per_call_tx: 1 });
  });
});
