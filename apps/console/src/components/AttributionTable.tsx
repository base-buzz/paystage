"use client";

import { useEffect, useState } from "react";

import { asAmount, UNREADABLE } from "@/lib/numeric";

/**
 * Per-seller attribution, computed **in the browser from the same CSV the index publishes** (#653).
 *
 * Deliberately not a server-side aggregate: the console Worker hit its CPU limit once tonight, and a page that re-queries the database to show numbers the CSV already
 * carries would add load to answer a question whose evidence is a file. Here the file *is* the input — if the two ever disagree, the CSV wins, because it is the thing
 * a reader can keep.
 */
export interface AttributionRow {
  tx_hash: string;
  settled_at: string;
  amount_usdc: string | null;
  pay_to: string;
}

export interface SellerAttribution {
  count: number;
  usdc: number;
  /** True when any row for this payee carried a value the decoder refused. The whole total is then unreadable. */
  unreadable: boolean;
  last: string;
}

/**
 * Sum one payee's rows through `asAmount`. A row the decoder refuses marks the payee unreadable rather
 * than contributing a zero: a partial sum published as a total is the defect `asAmount` exists to stop.
 */
export function aggregateAttribution(rows: AttributionRow[]): Map<string, SellerAttribution> {
  const bySeller = new Map<string, SellerAttribution>();
  for (const row of rows) {
    const key = row.pay_to.toLowerCase();
    const entry = bySeller.get(key) ?? { count: 0, usdc: 0, unreadable: false, last: row.settled_at };
    entry.count += 1;
    const amount = asAmount(row.amount_usdc);
    if (amount === null) entry.unreadable = true;
    else entry.usdc += amount;
    if (row.settled_at > entry.last) entry.last = row.settled_at;
    bySeller.set(key, entry);
  }
  return bySeller;
}

/** The USDC cell: six decimals from the exact decoded rows, or `unreadable` when one row was refused. */
export function attributionUsdc(entry: SellerAttribution): string {
  return entry.unreadable ? UNREADABLE : entry.usdc.toFixed(6);
}

export function AttributionTable() {
  const [rows, setRows] = useState<AttributionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/index-transfers")
      .then(async (res) => {
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
        const text = await res.text();
        const [header, ...lines] = text.trim().split("\n");
        const columns = header.split(",");
        const index = (name: string) => columns.indexOf(name);
        const parsed: AttributionRow[] = lines.map((line) => {
          /** The CSV is written by us and has no embedded commas in these columns; a full parser would be the wrong complexity for a 4-field subset. */
          const cells = line.split(",");
          return {
            tx_hash: cells[index("tx_hash")] ?? "",
            settled_at: cells[index("settled_at")] ?? "",
            amount_usdc: cells[index("amount_usdc")] ?? "0",
            pay_to: cells[index("pay_to")] ?? "",
          };
        });
        setRows(parsed);
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  if (error) {
    return (
      <p className="mt-4 text-sm text-ink/70">
        The transfer list could not be read ({error}) — so this page shows nothing rather than a total it cannot support.
      </p>
    );
  }
  if (!rows) return <p className="mt-4 text-sm text-ink/50">Reading the transfer list…</p>;

  const sellers = [...aggregateAttribution(rows).entries()].sort((a, b) => b[1].count - a[1].count);

  if (sellers.length === 0) {
    return <p className="mt-4 text-sm text-ink/70">No attributed transfers in the window — an empty list, not a missing one.</p>;
  }

  return (
    <>
      <p className="mt-3 text-xs text-ink/50">
        {rows.length} counted transfer{rows.length === 1 ? "" : "s"} across {sellers.length} payee{sellers.length === 1 ? "" : "s"}, from the same CSV this page links.
      </p>
      <table className="mt-4 w-full border-collapse text-sm">
        <thead>
          <tr className="text-left text-ink/50">
            <th className="py-2 pr-4 font-normal">payee</th>
            <th className="py-2 pr-4 text-right font-normal">transfers</th>
            <th className="py-2 pr-4 text-right font-normal">USDC</th>
            <th className="hidden py-2 text-right font-normal sm:table-cell">latest</th>
          </tr>
        </thead>
        <tbody className="text-ink/75">
          {sellers.map(([payee, entry]) => (
            <tr key={payee} className="border-t border-ink/10">
              <td className="py-2 pr-4">
                <a className="whitespace-nowrap text-deep hover:underline" href={`https://basescan.org/address/${payee}`} rel="nofollow noopener">
                  {payee.slice(0, 10)}…{payee.slice(-6)}
                </a>
              </td>
              <td className="py-2 pr-4 text-right tabular-nums">{entry.count}</td>
              <td className="py-2 pr-4 text-right tabular-nums">{attributionUsdc(entry)}</td>
              <td className="hidden py-2 text-right tabular-nums opacity-70 sm:table-cell">{entry.last.replace("T", " ").slice(0, 16)} UTC</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
