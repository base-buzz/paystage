import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { aggregateAttribution, attributionUsdc } from "@/components/AttributionTable";
import { buildAccrual, decimalToMinor, formatMinor, normalizeCostCentreMap } from "@/lib/accrual";
import { normalizeSettlements, type SettlementRow } from "@/lib/board-model";
import { asAmount } from "@/lib/numeric";
import { buildRollup, formatMinor as formatRollupMinor } from "../../hosted/src/rollup";
import { buildCounterpartyIndex, buildStatement, type StatementEvent } from "../../hosted/src/statement";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = resolve(HERE, "../../../scripts/check-numeric-boundary.mjs");

/** Run the guard against one fixture file, exactly as CI runs it against the tree. */
function scanFixture(source: string) {
  const dir = mkdtempSync(join(tmpdir(), "numeric-boundary-"));
  try {
    writeFileSync(join(dir, "fixture.ts"), source);
    return spawnSync(process.execPath, [SCRIPT, "--scan", dir], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("check-numeric-boundary", () => {
  it("fails a select that omits ::text with exit 10 and prints file:line", () => {
    const result = scanFixture('const query = "select=id,amount_usdc,ts&decision=eq.settled";');
    expect(result.status).toBe(10);
    expect(result.stderr).toContain("fixture.ts:1");
    expect(result.stderr).toContain("missing-text-cast");
  });

  it("passes the same select with ::text", () => {
    const result = scanFixture('const query = "select=id,amount_usdc::text,ts&decision=eq.settled";');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("clean");
  });

  it("fails Number(amount_usdc) and parseFloat on the column", () => {
    const number = scanFixture('const amount = Number(row.amount_usdc);');
    expect(number.status).toBe(10);
    expect(number.stderr).toContain("fixture.ts:1");
    expect(number.stderr).toContain("amount-coercion");
    expect(scanFixture('const amount = parseFloat(row.amount_usdc);').status).toBe(10);
  });

  it("follows a variable assigned from the column, and accepts the decoders", () => {
    expect(scanFixture('const raw = row.amount_usdc;\nconst amount = Number(raw);').status).toBe(10);
    expect(scanFixture('const raw = row.amount_usdc;\nconst amount = asAmount(raw);').status).toBe(0);
    expect(scanFixture('const amount = decimalToMinor(row.amount_usdc);').status).toBe(0);
    expect(scanFixture('const amount = BigInt(row.amount_usdc);').status).toBe(0);
  });

  it("does not flag Number() on an atomic integer amount or a filter operand", () => {
    expect(scanFixture("const amount = 100_000;\nconst n = Number(amount);").status).toBe(0);
    expect(scanFixture('const query = "select=tx_hash,ts&amount_usdc=gt.0";').status).toBe(0);
  });

  it("reads a select column list assembled from an array", () => {
    const bad = scanFixture(
      'const COLUMNS = ["id", "amount_usdc"] as const;\nconst query = `select=${COLUMNS.join(",")}&limit=5`;',
    );
    expect(bad.status).toBe(10);
    const good = scanFixture(
      'const COLUMNS = ["id", "amount_usdc::text"] as const;\nconst query = `select=${COLUMNS.join(",")}&limit=5`;',
    );
    expect(good.status).toBe(0);
  });

  it("reads a .select() argument", () => {
    expect(scanFixture('const rows = supabase.from("events").select("id, amount_usdc, ts");').status).toBe(10);
    expect(scanFixture('const rows = supabase.from("events").select("id, amount_usdc::text, ts");').status).toBe(0);
  });
});

/**
 * One shared fixture, four paths through one column.
 *
 * The amounts are whole cents so the statement's integer-cent rounding is exact and every path must
 * land on the same decimal string. The board and the attribution table decode with `asAmount`;
 * the accrual and the roll-up use `BigInt`; the statement uses `decimalToMicro` and integer cents.
 */
interface SharedEvent extends StatementEvent {
  mandate_serial: string;
}

const PAYEE = "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae";
const PAYER = "0xaaaa0000000000000000000000000000000000aa";
const TX = (n: number) => `0x${String(n).repeat(64)}`;

const EVENTS: SharedEvent[] = [
  {
    id: "e1",
    ts: "2026-11-02T10:00:00.000Z",
    decision: "settled",
    amount_usdc: "0.010000",
    pay_to: PAYEE,
    payer: PAYER,
    tx_hash: TX(1),
    network: "eip155:8453",
    mandate_serial: "m1",
  },
  {
    id: "e2",
    ts: "2026-11-03T10:00:00.000Z",
    decision: "settled",
    amount_usdc: "0.020000",
    pay_to: PAYEE,
    payer: PAYER,
    tx_hash: TX(2),
    network: "eip155:8453",
    mandate_serial: "m1",
  },
  {
    id: "e3",
    ts: "2026-11-04T10:00:00.000Z",
    decision: "settled",
    amount_usdc: "1.230000",
    pay_to: PAYEE,
    payer: PAYER,
    tx_hash: TX(3),
    network: "eip155:8453",
    mandate_serial: "m1",
  },
];

describe("the shared fixture agrees across the statement, accrual, roll-up, board and attribution table", () => {
  it("renders the same exact decimal string and integer minor total", async () => {
    const expectedMinor = 1_260_000n;
    const expectedDecimal = "1.260000";

    // Statement: integer cents, rounded half-up from exact micro-USDC.
    const statement = buildStatement({
      period: "2026-11",
      events: EVENTS,
      counterparties: buildCounterpartyIndex([]),
      asOf: "2026-11-05T00:00:00.000Z",
    });
    const statementMinor = BigInt(statement.total_cents) * 10_000n;
    expect(statementMinor).toBe(expectedMinor);

    // Accrual: BigInt micro-USDC rows.
    const accrual = await buildAccrual(
      EVENTS.map((event) => ({
        id: event.id,
        ts: event.ts,
        decision: event.decision,
        amount_usdc: event.amount_usdc,
        pay_to: event.pay_to,
        network: event.network,
      })),
      normalizeCostCentreMap({ default: "unassigned" }),
    );
    const accrualMinor = accrual.rows.reduce((sum, row) => sum + BigInt(row.total_minor), 0n);
    expect(accrualMinor).toBe(expectedMinor);

    // Roll-up: BigInt micro-USDC for one mandate in the unit's subtree.
    const rollup = buildRollup(
      "paystage",
      {
        mandates: [{ serial: "m1", org_unit: null }],
        orgUnitColumnPresent: false,
        events: {
          available: true,
          rows: EVENTS.map((event) => ({
            id: event.id,
            mandate_serial: event.mandate_serial,
            decision: event.decision,
            amount_usdc: event.amount_usdc,
            network: event.network,
          })),
        },
      },
      "2026-11-05T00:00:00.000Z",
    );
    expect(rollup.spend_unavailable_reason).toBeUndefined();
    expect(BigInt(rollup.spend_minor)).toBe(expectedMinor);

    // Board: the same rows through the settlement normaliser, each decoded with asAmount.
    const rows: SettlementRow[] = EVENTS.map((event) => ({
      tx_hash: event.tx_hash,
      ts: event.ts,
      pay_to: event.pay_to,
      payer: event.payer,
      amount_usdc: event.amount_usdc,
      source: "unknown-agent",
    }));
    const { settlements, dropped } = normalizeSettlements(rows);
    expect(dropped).toBe(0);
    expect(settlements).toHaveLength(3);
    const rowByTx = new Map(rows.map((row) => [row.tx_hash, row]));
    for (const settlement of settlements) {
      expect(settlement.amountUsd).toBe(asAmount(rowByTx.get(settlement.tx)!.amount_usdc));
    }
    const boardDecimal = settlements.reduce((sum, settlement) => sum + settlement.amountUsd, 0).toFixed(6);
    expect(boardDecimal).toBe(expectedDecimal);

    // Attribution table: CSV-shaped rows, summed through asAmount and rendered to six decimals.
    const attribution = aggregateAttribution(
      EVENTS.map((event) => ({
        tx_hash: event.tx_hash!,
        settled_at: event.ts,
        amount_usdc: event.amount_usdc,
        pay_to: event.pay_to!,
      })),
    );
    const attributionDecimal = attributionUsdc([...attribution.values()][0]!);
    expect(attributionDecimal).toBe(expectedDecimal);

    // The two text renderers and the integer paths all agree with the shared fixture.
    expect(formatMinor(statementMinor)).toBe(expectedDecimal);
    expect(formatMinor(Number(expectedMinor))).toBe(expectedDecimal);
    expect(formatMinor(Number(accrualMinor))).toBe(expectedDecimal);
    expect(formatRollupMinor(rollup.spend_minor)).toBe(expectedDecimal);
    expect(formatMinor(Number(accrualMinor))).toBe(formatRollupMinor(rollup.spend_minor));
    expect([statementMinor, accrualMinor, BigInt(rollup.spend_minor)]).toEqual([
      expectedMinor,
      expectedMinor,
      expectedMinor,
    ]);
  });

  it("decodes every row's exact text the same way at the outer boundaries", () => {
    for (const event of EVENTS) {
      const minor = decimalToMinor(event.amount_usdc);
      expect(minor).not.toBeNull();
      expect(asAmount(event.amount_usdc)).toBe(Number(minor) / 1_000_000);
      expect(formatMinor(minor!)).toBe(event.amount_usdc);
    }
  });
});
