import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { buildAccrual } from "@/lib/accrual";
import {
  deriveBoard,
  formatUsdMinor,
  normalizeSettlements,
  type Seller,
  type SettlementRow,
} from "@/lib/board-model";
import { buildRollup } from "../../hosted/src/rollup";
import { buildStatement } from "../../hosted/src/statement";

/**
 * #1106 — the numeric boundary for `events.amount_usdc`.
 *
 * One column had two decodings: `accrual.ts`/`rollup.ts`/`statement.ts` parse the `::text` value into
 * integer minor units, while the board, `/api/settled` and the attribution table read the same column
 * as a float. The two shapes are reconciled here in a single fixture, and the guard that keeps them
 * reconciled is `scripts/check-numeric-boundary.mjs`.
 */

const CHECK = new URL("../../../scripts/check-numeric-boundary.mjs", import.meta.url).pathname;

/** Build the fixture strings from parts so the scanner never matches this test file itself. */
const SELECT = "select=";
const BARE_COLUMN = ["amount", "usdc"].join("_");
const TEXT_COLUMN = `${BARE_COLUMN}::text`;
const FLOAT_CALL = `${"Number("}row.${BARE_COLUMN})`;

function runCheckAgainst(files: Record<string, string>): { status: number | null; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), "numeric-boundary-"));
  try {
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
    const result = spawnSync(process.execPath, [CHECK, dir], { encoding: "utf8" });
    return { status: result.status, stderr: result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("check-numeric-boundary.mjs", () => {
  it("exits 10 when a select reads amount_usdc without ::text", () => {
    const result = runCheckAgainst({
      "bad.ts": `export const query = "${SELECT}id,${BARE_COLUMN},ts";\n`,
    });
    expect(result.status).toBe(10);
    expect(result.stderr).toContain("select-without-text");
  });

  it("passes when the same select carries ::text", () => {
    const result = runCheckAgainst({
      "good.ts": `export const query = "${SELECT}id,${TEXT_COLUMN},ts";\n`,
    });
    expect(result.status).toBe(0);
  });

  it("exits 10 when Number() is applied to amount_usdc", () => {
    const result = runCheckAgainst({
      "float.ts": `export const total = ${FLOAT_CALL};\n`,
    });
    expect(result.status).toBe(10);
    expect(result.stderr).toContain("float-cast");
  });

  it("exits 10 when a joined column list carries the bare column", () => {
    const result = runCheckAgainst({
      "joined.ts":
        'const COLUMNS = ["id", "amount_usdc"];\n' +
        "export const query = `select=${COLUMNS.join(\",\")}`;\n",
    });
    expect(result.status).toBe(10);
    expect(result.stderr).toContain("column-without-text");
  });

  it("passes the repository's own TS/TSX", () => {
    const result = spawnSync(process.execPath, [CHECK], { encoding: "utf8" });
    expect(result.status).toBe(0);
  });
});

/* ---------- the shared fixture: one amount, four totals ---------- */

const AMOUNT = "0.250000";
/** 0.25 USDC, exact: 250,000 micro-USDC or 25 whole cents. */
const MICRO = 250_000n;
const CENTS = 25n;
const PAYEE = "0x1111111111111111111111111111111111111111";
const PAYER = "0x9999999999999999999999999999999999999999";
const TS = "2026-12-13T00:00:00.000Z";
const NETWORK = "eip155:8453";

const SELLER: Seller = {
  host: "fixture.test",
  category: "data",
  payees: [PAYEE],
  prices: [0.25],
  priceMin: 0.25,
  priceMax: 0.25,
  routes: 1,
  route: "/x",
  verifiedOn: "2026-12-01",
  probeStatus: "verified",
};

describe("the statement, accrual, rollup and board agree on one fixture", () => {
  it("every path decodes the same exact amount into the same integer total", async () => {
    // The board: the row as PostgREST returns it with `::text`, then the pure derivation.
    const row: SettlementRow = {
      tx_hash: `0x${"a".repeat(64)}`,
      ts: TS,
      pay_to: PAYEE,
      payer: PAYER,
      amount_usdc: AMOUNT,
      source: null,
    };
    const { settlements, dropped } = normalizeSettlements([row]);
    expect(dropped).toBe(0);
    const board = deriveBoard(settlements, [SELLER], Date.parse(TS));

    // The accrual: one settled decision on Base mainnet.
    const accrual = await buildAccrual(
      [{ id: "e1", ts: TS, decision: "settled", amount_usdc: AMOUNT, pay_to: PAYEE, network: NETWORK }],
      { default: "unassigned", vendors: {} },
    );

    // The rollup: one settled event attached to a mandate in the unit's subtree.
    const rollup = buildRollup("paystage", {
      mandates: [{ serial: "m-1", org_unit: "paystage", state: "active" }],
      orgUnitColumnPresent: true,
      events: {
        available: true,
        rows: [{ id: "e1", mandate_serial: "m-1", decision: "settled", amount_usdc: AMOUNT, network: NETWORK }],
      },
    });

    // The statement: the same settled event, reported in whole cents.
    const statement = buildStatement({
      period: "2026-12",
      events: [
        {
          id: "e1",
          ts: TS,
          decision: "settled",
          amount_usdc: AMOUNT,
          pay_to: PAYEE,
          payer: PAYER,
          tx_hash: `0x${"b".repeat(64)}`,
          network: NETWORK,
        },
      ],
      counterparties: new Map(),
      asOf: TS,
    });

    const boardTotal = board.summary.settledUsdMinor;
    const accrualTotal = BigInt(accrual.rows[0].total_minor);
    const rollupTotal = BigInt(rollup.spend_minor);
    const statementMicro = BigInt(statement.total_cents) * 10_000n;

    expect(boardTotal).toBe(MICRO);
    expect(board.rows[0].usdMinor).toBe(MICRO);
    expect(accrualTotal).toBe(MICRO);
    expect(rollupTotal).toBe(MICRO);
    expect(statement.total_cents).toBe(Number(CENTS));
    expect(statementMicro).toBe(MICRO);

    // The four totals are the same integer, not four floats that happen to print alike.
    expect([boardTotal, accrualTotal, rollupTotal, statementMicro]).toEqual([MICRO, MICRO, MICRO, MICRO]);
  });

  it("renders the board's exact decimal string, not a rounded float", () => {
    expect(formatUsdMinor(MICRO)).toBe("$0.250000");
    expect(formatUsdMinor(1_234n)).toBe("$0.001234");
  });
});
