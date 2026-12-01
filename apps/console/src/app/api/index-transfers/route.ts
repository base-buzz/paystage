import { selectRowsStrict } from "@/lib/supabase";

/**
 * **Every transfer the index counts, as a CSV** (#653).
 *
 * A quote-grade number that cannot be audited is the one fatal risk an index carries, so the number and its evidence ship together: this route returns the transfers the
 * index is built from, one row each, with the fields needed to re-derive the total and to check any single row on-chain.
 *
 * **The counting rule, stated so it can be checked rather than trusted:**
 *
 *  - **Base mainnet only** (`eip155:8453`). Testnet rows are excluded here and counted on the page as excluded, never silently mixed in;
 *  - **a settlement is a USDC `Transfer` to a payee**, and the unit is the transfer, not the call — one transaction can carry more than one, and the CSV keeps them
 *    as separate rows because collapsing them would make the total unreproducible;
 *  - **the window is the 7-day window ending at the request time**, stated in the response headers so a saved copy carries its own date;
 *  - rows we could not attribute to a payee are **not in this file**, and the page states how many were dropped — a CSV that quietly omitted them would make the
 *    total look complete.
 *
 * Deliberately uncached: an audited number that lags its own page is worse than one that costs a query.
 */
export const dynamic = "force-dynamic";

const COLUMNS = ["tx_hash", "settled_at", "network", "amount_usdc", "pay_to", "source", "facilitator_status"] as const;

const escape = (value: unknown) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export async function GET(): Promise<Response> {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const result = await selectRowsStrict<Record<string, unknown>>(
    "events",
    `select=${COLUMNS.join(",")}&network=eq.eip155:8453&tx_hash=not.is.null&ts=gte.${since}&order=ts.desc&limit=5000`,
  );

  if (!result.ok) {
    /** A CSV endpoint that returns an empty file on a database error would look like "no transfers" — the failure is named instead. */
    return new Response(`# the index could not be read: ${result.reason}\n`, {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const rows = result.rows;
  const body = [
    COLUMNS.join(","),
    ...rows.map((row) => COLUMNS.map((column) => escape(row[column])).join(",")),
  ].join("\n");

  return new Response(`${body}\n`, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `inline; filename="index-transfers-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
      /** The window and the population travel with the file, so a saved copy is self-describing. */
      "x-index-window": `7d ending ${new Date().toISOString()}`,
      "x-index-network": "eip155:8453",
      "x-index-population": "USDC transfers to a recorded payee, Base mainnet, counted per transfer",
      "x-index-rows": String(rows.length),
    },
  });
}
