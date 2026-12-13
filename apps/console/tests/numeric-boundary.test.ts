/**
 * One column, one total (#1106).
 *
 * `amount_usdc` was decoded two ways: the accrual/statement path read it as text and parsed integer
 * micro-USDC, while the board, the settled statement and the attribution table read PostgREST's JSON
 * float and called `Number(...)`. On a fixture of 41 × `0.002` plus `0.1` plus `0.2` the two paths
 * disagree at the raw value (`0.38200000000000006` vs exactly `382000n` micro-USDC), so "they agree"
 * is a fact this test can fail on rather than a claim in a comment.
 *
 * Four independent producers are fed the same rows, and all four must land on the same exact string:
 *
 *   1. the **statement** (`settledTotals`, the function `/api/settled` now calls);
 *   2. the **accrual** (`buildAccrual` rows, summed as integers);
 *   3. the **roll-up** payload as `parseRollupPayload` accepts it (`spend_minor`);
 *   4. the **board** (`normalizeSettlements` → `deriveBoard`), which renders `usdExact`.
 *
 * The checker's own contract is tested here too: `--fixture pass` exits 0, `--fixture missing-cast`
 * exits 10, `--fixture float-read` exits 10. A guard whose exit codes are only described in a comment
 * is a guard nobody has tripped.
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildAccrual, PRODUCTION_NETWORK } from "@/lib/accrual";
import {
  deriveBoard,
  normalizeSettlements,
  settlementsTotalExact,
  type Seller,
  type SettlementRow,
} from "@/lib/board-model";
import { decimalToMinor, formatMinor } from "@/lib/minor-units";
import { formatMinorUsdc, parseRollupPayload } from "@/lib/rollup";
import { settledTotals } from "@/lib/settled";

const NOW = Date.parse("2026-12-13T12:00:00Z");
const MIN = 60_000;
const PROBED_PAYEE = `0x${"a".repeat(40)}`;
const OTHER_PAYEE = `0x${"b".repeat(40)}`;

/**
 * The shared fixture. `0.002` is the x402 sub-cent price, and 41 of them are exactly `82000n`
 * micro-USDC — the value a float sum gets wrong. `0.1` and `0.2` are here because they are the
 * canonical double that does not add up.
 */
const AMOUNTS: string[] = [...Array(41).fill("0.002"), "0.1", "0.2"];
const AMOUNT_MINOR = 382_000n;
const AMOUNT_EXACT = "0.382000";

type FixtureRow = {
  id: string;
  ts: string;
  amount_usdc: string;
  pay_to: string;
  tx_hash: string;
  source: string;
};

function eventRows(): FixtureRow[] {
  return AMOUNTS.map((amount, index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    ts: new Date(NOW - index * MIN).toISOString(),
    amount_usdc: amount,
    pay_to: index < 41 ? PROBED_PAYEE : OTHER_PAYEE,
    tx_hash: `0x${String(index + 1).padStart(64, "0")}`,
    source: "unknown-agent",
  }));
}

const ROWS = eventRows();

function settlementRows(): SettlementRow[] {
  return ROWS.map((row) => ({
    tx_hash: row.tx_hash,
    ts: row.ts,
    pay_to: row.pay_to,
    payer: `0x${"9".repeat(40)}`,
    // The board's query selects `amount_usdc::text`, so the fixture hands the model a string.
    amount_usdc: row.amount_usdc,
    source: "unknown-agent",
  }));
}

const SELLER: Seller = {
  host: "seller.test",
  category: "data",
  payees: [PROBED_PAYEE],
  prices: [0.002],
  priceMin: 0.002,
  priceMax: 0.002,
  routes: 1,
  route: "/x",
  verifiedOn: "2026-12-01",
  probeStatus: "verified",
};

describe("the statement, accrual, roll-up and board agree on one shared fixture", () => {
  it("the fixture is one the float decode gets wrong", () => {
    // If this ever stops diverging the fixture has been weakened, and the tests below would pass for
    // the wrong reason. It is a guard on the guard.
    const floatTotal = ROWS.reduce((sum, row) => sum + Number(row.amount_usdc), 0);
    expect(floatTotal).not.toBe(Number(formatMinor(AMOUNT_MINOR)));
    expect(decimalToMinor(formatMinor(AMOUNT_MINOR))).toBe(AMOUNT_MINOR);
  });

  it("statement: the settled total is the exact decimal string", () => {
    const totals = settledTotals(ROWS);
    expect(totals.totalMinor).toBe(AMOUNT_MINOR);
    expect(totals.totalUsdc).toBe(AMOUNT_EXACT);
    expect(totals.priced).toBe(ROWS.length);
    expect(totals.withoutAmount).toBe(0);
  });

  it("statement: a row with no amount is counted, never summed as zero", () => {
    const totals = settledTotals([...ROWS, { ts: new Date(NOW).toISOString(), source: "unknown-agent" }]);
    expect(totals.totalUsdc).toBe(AMOUNT_EXACT);
    expect(totals.withoutAmount).toBe(1);
    expect(totals.priced).toBe(ROWS.length);
  });

  it("accrual: the rows sum to the same minor total", async () => {
    const decisions = ROWS.map((row) => ({
      id: row.id,
      ts: row.ts,
      decision: "settled",
      amount_usdc: row.amount_usdc,
      pay_to: row.pay_to,
      network: PRODUCTION_NETWORK,
    }));
    const built = await buildAccrual(decisions, { default: "unassigned", vendors: {} });
    const totalMinor = built.rows.reduce((sum, row) => sum + BigInt(row.total_minor), 0n);
    expect(totalMinor).toBe(AMOUNT_MINOR);
    expect(formatMinor(totalMinor)).toBe(AMOUNT_EXACT);
    // Every row is priced: the fixture carries an amount for each decision.
    expect(built.summary.settledUnpriced).toBe(0);
    expect(built.summary.settledProduction).toBe(ROWS.length);
  });

  it("roll-up: spend_minor is the same integer and renders the same total", () => {
    const payload = parseRollupPayload({
      unit: "paystage",
      spend_minor: Number(AMOUNT_MINOR),
      spend_currency: "USDC",
      refusals: 0,
      mandates: 1,
      descendants: [],
      as_of: new Date(NOW).toISOString(),
    });
    expect(payload).not.toBeNull();
    expect(BigInt(payload!.spend_minor)).toBe(AMOUNT_MINOR);
    expect(formatMinor(BigInt(payload!.spend_minor))).toBe(AMOUNT_EXACT);
    expect(decimalToMinor(formatMinorUsdc(payload!.spend_minor))).toBe(AMOUNT_MINOR);
  });

  it("board: the settlements carry the same exact total", () => {
    const { settlements, dropped } = normalizeSettlements(settlementRows());
    expect(dropped).toBe(0);
    expect(settlements).toHaveLength(ROWS.length);
    expect(settlements.map((settlement) => settlement.amountExact)).toContain("0.002000");
    expect(settlementsTotalExact(settlements)).toBe(AMOUNT_EXACT);
  });

  it("board: the attributed row renders the exact total, not a float", () => {
    const { settlements } = normalizeSettlements(settlementRows());
    const board = deriveBoard(settlements, [SELLER], NOW);
    expect(board.rows).toHaveLength(1);
    expect(board.rows[0].settlements).toBe(41);
    // 41 × 0.002 is exactly 82000 micro-USDC. The float sum of the same rows is 0.08200000000000006.
    expect(board.rows[0].usdExact).toBe("0.082000");
    expect(board.ticker.every((line) => /^\d+\.\d{6}$/.test(line.amountExact))).toBe(true);
    expect(board.season).toBeNull();
  });

  it("board: a malformed amount is dropped, not rounded onto the page", () => {
    const rows = settlementRows();
    rows.push({
      tx_hash: `0x${"f".repeat(64)}`,
      ts: new Date(NOW).toISOString(),
      pay_to: PROBED_PAYEE,
      payer: null,
      amount_usdc: "0.0020001",
      source: "unknown-agent",
    });
    const { settlements, dropped } = normalizeSettlements(rows);
    expect(dropped).toBe(1);
    expect(settlements).toHaveLength(ROWS.length);
    expect(settlementsTotalExact(settlements)).toBe(AMOUNT_EXACT);
  });

  it("all four producers agree on the same string", async () => {
    const statement = settledTotals(ROWS).totalUsdc;
    const built = await buildAccrual(
      ROWS.map((row) => ({
        id: row.id,
        ts: row.ts,
        decision: "settled",
        amount_usdc: row.amount_usdc,
        pay_to: row.pay_to,
        network: PRODUCTION_NETWORK,
      })),
      { default: "unassigned", vendors: {} },
    );
    const accrual = formatMinor(built.rows.reduce((sum, row) => sum + BigInt(row.total_minor), 0n));
    const rollup = parseRollupPayload({
      unit: "paystage",
      spend_minor: Number(AMOUNT_MINOR),
      spend_currency: "USDC",
      refusals: 0,
      mandates: 1,
      descendants: [],
      as_of: new Date(NOW).toISOString(),
    })!;
    const board = settlementsTotalExact(normalizeSettlements(settlementRows()).settlements);
    expect(new Set([statement, accrual, formatMinor(BigInt(rollup.spend_minor)), board])).toEqual(
      new Set([AMOUNT_EXACT]),
    );
  });
});

describe("check-numeric-boundary.mjs", () => {
  const script = resolve(__dirname, "../../../scripts/check-numeric-boundary.mjs");
  const run = (args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

  it("passes a select that casts and a read that decodes", () => {
    const result = run(["--fixture", "pass"]);
    expect(result.status).toBe(0);
  });

  it("exits 10 when a select is missing ::text", () => {
    const result = run(["--fixture", "missing-cast"]);
    expect(result.status).toBe(10);
    expect(result.stderr).toContain("select-without-text");
  });

  it("exits 10 when a reader calls Number() on the column", () => {
    const result = run(["--fixture", "float-read"]);
    expect(result.status).toBe(10);
    expect(result.stderr).toContain("float-conversion");
  });

  it("exits 2 rather than 0 when it is looking at a tree it cannot see", () => {
    const result = run(["--root", resolve(__dirname, ".."), "--fixture", "no-such-fixture"]);
    expect(result.status).toBe(2);
  });
});
