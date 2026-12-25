/**
 * `/board.json` — the board's ranking as one dated, versioned document, mirroring `/directory.json` (#1096).
 *
 * Every row is a host listing from the same committed observatory provider capture the board's default
 * "Ranked by transfers (7-day)" table renders, with the metric, source and capture date on every row.
 * Nothing is fetched at request time and no figure is retyped: the values come from `market-rankings.ts`,
 * the payee join from the committed payee sweep, and the capture date from the capture itself.
 *
 * A row without provenance is refused, not shipped: `source` and `capturedAt` are non-empty for every row by
 * construction, and `apps/console/tests/board-json.test.ts` walks the real rows and fails the build if either
 * is missing. `payee` is the host's primary payee from the payee sweep, or `null` when the sweep recorded
 * none — a missing payee is unknown, never invented.
 */
import { PAYABLE_PROVIDERS, RANKING_CAPTURE_DATE, RANKING_SOURCE } from "@/lib/market-rankings";
import { PAYEE_SWEEP } from "@/lib/payee-sweep";

export const BOARD_JSON_SCHEMA_ID = "x402-board/v1";
export const BOARD_JSON_SCHEMA_URL = "https://402board.com/board.schema.json";
export const BOARD_JSON_METRIC = "transfers7d";
export const BOARD_JSON_UNIT = "transfers";
export const BOARD_JSON_SOURCE_NAME = "x402-observatory-providers";

export interface BoardJsonSource {
  name: string;
  url: string;
  capturedOn: string;
  definition: string;
}

export interface BoardJsonRow {
  host: string;
  payee: string | null;
  value: number;
  unit: string;
  source: string;
  capturedAt: string;
}

export interface BoardJsonDocument {
  $schema: string;
  schema: string;
  capturedAt: string;
  metric: string;
  source: BoardJsonSource;
  rows: BoardJsonRow[];
}

/** host (lower-cased) → the primary payee the sweep recorded for it, or absent. */
function payeesByHost(): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of PAYEE_SWEEP.rows) {
    const payee = row.payTo ?? row.payees?.[0] ?? null;
    if (!payee) continue;
    const host = row.host.trim().toLowerCase();
    if (!map.has(host)) map.set(host, payee.trim().toLowerCase());
  }
  return map;
}

/**
 * The rows of the transfers ranking, in rank order. The population is the payable providers with a transfer in
 * the capture's 7-day window — the same rows `transferRanking()` shows on the page, without its top-ten cut.
 */
export function boardJsonRows(): BoardJsonRow[] {
  const payees = payeesByHost();
  return [...PAYABLE_PROVIDERS]
    .filter((row) => Number.isFinite(row.transfers7d) && row.transfers7d > 0)
    .sort((a, b) => b.transfers7d - a.transfers7d || a.host.localeCompare(b.host))
    .map((row) => {
      const payee = payees.get(row.host.trim().toLowerCase()) ?? null;
      return {
        host: row.host.trim(),
        payee,
        value: row.transfers7d,
        unit: BOARD_JSON_UNIT,
        source: BOARD_JSON_SOURCE_NAME,
        capturedAt: RANKING_CAPTURE_DATE,
      };
    });
}

/** The exact object `/board.json` serves. The route calls this; the test asserts the served bytes match it. */
export function boardJsonPayload(): BoardJsonDocument {
  return {
    $schema: BOARD_JSON_SCHEMA_URL,
    schema: BOARD_JSON_SCHEMA_ID,
    capturedAt: RANKING_CAPTURE_DATE,
    metric: BOARD_JSON_METRIC,
    source: {
      name: BOARD_JSON_SOURCE_NAME,
      url: RANKING_SOURCE,
      capturedOn: RANKING_CAPTURE_DATE,
      definition:
        "USDC transfers to payout addresses in the observatory's 7-day window — source-reported, chain undocumented; " +
        "a row is a host listing, not a seller",
    },
    rows: boardJsonRows(),
  };
}

/**
 * Provenance guard: every row must name a source and a capture date. The test runs this over the live payload
 * and over negative fixtures, so a row with no provenance fails the build rather than shipping.
 */
export function boardJsonProvenanceProblems(
  rows: readonly { host?: string | null; capturedAt?: unknown; source?: unknown }[],
): string[] {
  const problems: string[] = [];
  for (const [index, row] of rows.entries()) {
    const where = `row ${index + 1} (${row.host ?? "no host"})`;
    if (typeof row.capturedAt !== "string" || row.capturedAt.trim() === "") {
      problems.push(`${where}: capturedAt is null or empty`);
    }
    if (typeof row.source !== "string" || row.source.trim() === "") {
      problems.push(`${where}: source is null or empty`);
    }
  }
  return problems;
}
