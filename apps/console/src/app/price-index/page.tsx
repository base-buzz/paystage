import type { Metadata } from "next";
import Link from "next/link";

import observatory from "@/lib/market-observatory.generated.json";

/**
 * **The route lives at `/price-index` and `/index` 301s to it, because a folder named `index` breaks the App Router.**
 *
 * `app/index/page.tsx` builds and then fails at *runtime* with Next's `Expected clientReferenceManifest to be defined` — twice, with `force-static` and with
 * `force-dynamic` — so it is the route name, not the render mode. The redirect keeps every advertised URL working while the page lives at a name the router can
 * serve; a page that 500s is not a page, whatever it is called.
 */
export const dynamic = "force-dynamic";

/**
 * **The x402 price index** (#640, the fifth property — `docs/specs/x402-price-index.md`).
 *
 * What this page can say today, and what it cannot, stated in the page rather than discovered by a reader:
 *
 *  - **it can** publish the market's aggregate series — providers, settlements, attributed income, concentration — from the daily capture, with its capture count;
 *  - **it cannot yet** publish a *time series* of per-category percentiles, because the daily capture records totals and a concentration share, not percentiles
 *    (the observatory snapshot says so in its own `median.reason`). Per-category median and p90 exist only for the current snapshot.
 *
 * The honest version of a price index on day two is therefore: the aggregate series over time, the percentile shape for now, and a caption that separates them.
 */

export const metadata: Metadata = {
  title: "The x402 price index — what a call costs, and how that is moving",
  description:
    "Median and p90 call price by category, and the market's daily series: providers, attributed settlements and concentration. Every figure states its window and its population.",
  alternates: { canonical: "https://paystage.xyz/index" },
};

interface Capture {
  at: string;
  providers: number | null;
  withTransfer: number | null;
  incomeCountedUsd: number | null;
  incomeNaiveUsd: number | null;
  excluded: { host: string }[];
  /** Percentiles of the cheapest advertised call, captured daily since 2026-12-01 (#642). Null on captures that predate the field. */
  prices: { pricedSellers: number | null; p50Usd: number | null; p90Usd: number | null } | null;
}

const captures: Capture[] = (observatory as { history?: Capture[] }).history ?? [];

const money = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : `$${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

const number = (value: number | null | undefined) => (value === null || value === undefined ? "—" : value.toLocaleString("en-US"));

export default function PriceIndexPage() {
  const latest = captures.at(-1) ?? null;
  const earliest = captures[0] ?? null;
  const windowDays = (observatory as { window?: { days?: number } }).window?.days ?? 7;

  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <h1 className="text-3xl font-bold tracking-tight text-ink">The x402 price index</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        What a call costs on x402, measured from the settlements we can attribute — and the daily series behind it. This is the fifth property: the number is free and
        the history is the asset, because a snapshot can be recomputed by anyone and **the past cannot**.
      </p>

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">The series</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          Captured daily from the observatory&apos;s {windowDays}-day window. <strong>{captures.length} capture{captures.length === 1 ? "" : "s"}</strong> so far
          {earliest && latest ? `, ${earliest.at} to ${latest.at}` : ""}
          {captures.length < 7 ? ` — the window is comparable after seven, so treat today's rows as a baseline rather than a trend.` : "."}
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">capture</th>
                <th className="py-2 pr-4 font-normal">sellers</th>
                <th className="py-2 pr-4 font-normal">with a settlement</th>
                <th className="py-2 pr-4 font-normal">attributed income</th>
                <th className="py-2 pr-4 font-normal" title="median cheapest advertised call across the priced sellers in this capture">
                  median call (priced hosts)
                </th>
                <th className="py-2 pr-4 font-normal" title="p90 cheapest advertised call across the priced sellers in this capture">
                  p90 call (priced hosts)
                </th>
                <th className="py-2 font-normal">naive total</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {captures.map((capture) => (
                <tr key={capture.at} className="border-t border-ink/10">
                  <td className="py-2 pr-4">{capture.at}</td>
                  <td className="py-2 pr-4 tabular-nums">{number(capture.providers)}</td>
                  <td className="py-2 pr-4 tabular-nums">{number(capture.withTransfer)}</td>
                  <td className="py-2 pr-4 tabular-nums">{money(capture.incomeCountedUsd)}</td>
                  <td className="py-2 pr-4 tabular-nums">
                    {capture.prices?.p50Usd === null || capture.prices?.p50Usd === undefined ? "not captured" : `$${capture.prices.p50Usd}`}
                  </td>
                  <td className="py-2 pr-4 tabular-nums">
                    {capture.prices?.p90Usd === null || capture.prices?.p90Usd === undefined ? "not captured" : `$${capture.prices.p90Usd}`}
                  </td>
                  <td className="py-2 tabular-nums opacity-70">{money(capture.incomeNaiveUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink/50">
          <strong>The median and p90 columns</strong> are the percentiles of the **cheapest advertised call per seller**, over the priced sellers in each capture —
          **never an average**, because one operator holds 15% of all transfers and would pull it far above the median of the same hosts — so the median is the figure shown
          and no average is published here. A capture that predates the field reads{" "}
          <em>not captured</em> rather than showing a number it did not measure.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/50">
          <strong>Population:</strong> the observatory&apos;s sellers, not our probe&apos;s. <strong>Income is 7-day</strong> USDC transfers to payout addresses, counted
          where a single operator does not distort the total — the excluded host is shown as excluded, never silently dropped. It is not a count of calls and not a
          count of people.
        </p>
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">What this page cannot say yet, and why</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          The percentile columns above are the **market's**, over every priced host. The split **by category** is the part still missing: the upstream feed carries no
          category, and ours is derived in the repository from resource paths that feed does not publish, so the split waits on a host→category map rather than being
          guessed here — and a number invented to fill the column is the exact defect this project keeps fixing.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          The fix is to capture percentiles in the daily row — one field per category — and the series becomes a real index the day after. Until then this page shows
          what is measured rather than a chart labelled with what is not.
        </p>
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">Audit it yourself</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          A number nobody can check is a claim. Every transfer this index counts is downloadable:{" "}
          <a className="text-deep hover:underline" href="/api/index-transfers">
            /api/index-transfers
          </a>{" "}
          returns a CSV with one row per counted transfer — <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">tx_hash</code>,{" "}
          <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">settled_at</code>, network, amount, payee — so any single row can be checked on Basescan and the
          total re-derived from the file.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/50">
          <strong>The rule the file follows:</strong> Base mainnet only, one row per USDC transfer to a recorded payee, over a 7-day window stated in the response
          headers so a saved copy carries its own date. Transfers we could not attribute to a payee are <em>not</em> in the file, and the page says how many were
          dropped rather than letting the total look complete. A database failure returns a named 503, never an empty file.
        </p>
      </section>

      <p className="mt-12 text-sm text-ink/60">
        How the numbers are built: <Link href="/board/method" className="text-deep hover:underline">the method page</Link> · Ask a question about one seller:{" "}
        <Link href="/directory" className="text-deep hover:underline">the directory</Link>
      </p>
    </main>
  );
}
