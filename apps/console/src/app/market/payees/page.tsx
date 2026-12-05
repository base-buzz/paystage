import type { Metadata } from "next";
import Link from "next/link";

import {
  PAYEE_MARKET,
  PAYEE_MARKET_LIMITS,
  formatCount,
  formatShare,
  formatUsd,
  largestPayeeSentence,
  marketTotalsSentence,
  noAddressSentence,
  payeeTotalSentence,
  shortAddress,
  topTwoSentence,
  zeroAddressSentence,
} from "@/lib/market-payees";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "The x402 market, counted per payee",
  description:
    "The 7-day market joined onto the payTo address from the unpaid challenge: distinct payees, the top-two concentration, and the zero address reported as no address with its income excluded from every total.",
  robots: { index: true, follow: true },
};

/**
 * `/market/payees` — the payee-level market (#809 / R146).
 *
 * The page types no figure. Every number is read from `market-payees.generated.json`, derived by
 * `scripts/gen-market-payees.mjs` from the #803 payee sweep and the dated volume capture. The zero
 * address is a **no-address** block, not a seller: its $1.25B of income is printed beside the totals,
 * never inside them, and it appears in no table row.
 */
export default function PayeeMarketPage() {
  const market = PAYEE_MARKET;
  const top = market.payees.slice(0, 20);
  const zero = market.noAddress.zeroAddress;

  return (
    <main className="mx-auto max-w-6xl px-6 py-16">
      <p className="text-xs uppercase tracking-wide text-ink/40">The x402 market · per payee</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-ink">The market, counted per seller</h1>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink/70">
        This page joins the dated 7-day volume onto the <strong>payTo address in the unpaid challenge</strong>, so the
        market is counted per payee rather than per hostname. It is derived from the{" "}
        <Link className="underline underline-offset-2" href="/price-index/advertised">
          #803 payee sweep
        </Link>{" "}
        and the observatory capture of <strong>{market.sources.volume.captureAt ?? "an unstated date"}</strong>;{" "}
        <strong>nothing was re-swept</strong>, and the guard re-derives every figure from the two committed inputs.
      </p>

      <section className="mt-8 grid gap-4 sm:grid-cols-3" data-payee-market-totals>
        <div className="rounded border border-ink/15 bg-ink/[0.03] p-5">
          <p className="text-xs uppercase tracking-wide text-ink/40">distinct payees with volume</p>
          <p className="mt-1 text-3xl font-bold text-ink">{formatCount(market.totals.payees)}</p>
          <p className="mt-1 text-xs text-ink/55">
            on {formatCount(market.join.joinedHosts)} of {formatCount(market.join.sweptHosts)} swept hosts
          </p>
        </div>
        <div className="rounded border border-ink/15 bg-ink/[0.03] p-5">
          <p className="text-xs uppercase tracking-wide text-ink/40">measured transfers</p>
          <p className="mt-1 text-3xl font-bold text-ink">{formatCount(market.totals.transfers)}</p>
          <p className="mt-1 text-xs text-ink/55">de-duplicated per payee, 7-day observatory window</p>
        </div>
        <div className="rounded border border-ink/15 bg-ink/[0.03] p-5">
          <p className="text-xs uppercase tracking-wide text-ink/40">measured income</p>
          <p className="mt-1 text-3xl font-bold text-ink">{formatUsd(market.totals.incomeUsd)}</p>
          <p className="mt-1 text-xs text-ink/55">after the no-address block leaves the total</p>
        </div>
      </section>

      <section className="mt-10 rounded border border-ink/15 bg-ink/[0.03] p-5" data-payee-market-concentration>
        <h2 className="text-sm font-bold text-ink">The concentration, stated explicitly</h2>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-ink/70" data-top-two>
          {topTwoSentence()}
        </p>
        <p className="mt-3 max-w-4xl border-l-2 border-ink/20 pl-4 text-base font-semibold leading-relaxed text-ink" data-largest-payee>
          {largestPayeeSentence()}
        </p>
      </section>

      <section className="mt-8 rounded border border-amber-600/30 bg-amber-500/[0.06] p-5" data-zero-address>
        <h2 className="text-sm font-bold text-ink">The zero address is no address, not a seller</h2>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-ink/70" data-zero-address-sentence>
          {zeroAddressSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70">{noAddressSentence()}</p>
        <p className="mt-3 text-xs leading-relaxed text-ink/50">
          The zero address is <span className="font-mono">{zero.address}</span>. It is excluded from the payee count and
          from every transfer and income total above; the amount shown here is the amount that left those totals.
        </p>
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-bold tracking-tight text-ink">The top 20 payees by transfers</h2>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70">{marketTotalsSentence()}</p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-3 text-left text-xs text-ink/50">
              {formatCount(market.totals.payees)} payees in the artefact; the 20 largest by de-duplicated transfers are shown.
              Full addresses are in the committed <span className="font-mono">market-payees.generated.json</span>.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">payee</th>
                <th className="py-2 pr-4 font-normal" title="hostnames advertising this address as their primary payTo">
                  hosts
                </th>
                <th className="py-2 pr-4 font-normal">transfers</th>
                <th className="py-2 pr-4 font-normal">share of transfers</th>
                <th className="py-2 font-normal">income</th>
              </tr>
            </thead>
            <tbody>
              {top.map((row, index) => (
                <tr key={row.address} className="border-t border-ink/10">
                  <td className="py-2 pr-4 font-mono text-xs" title={row.address}>
                    <span className="mr-2 text-ink/40">{index + 1}.</span>
                    {shortAddress(row.address)}
                  </td>
                  <td className="py-2 pr-4">{formatCount(row.hosts)}</td>
                  <td className="py-2 pr-4">{formatCount(row.transfers)}</td>
                  <td className="py-2 pr-4">{formatShare(row.transfers / market.totals.transfers)}</td>
                  <td className="py-2">{formatUsd(row.incomeUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-10 rounded border border-ink/15 bg-ink/[0.03] p-5">
        <h2 className="text-sm font-bold text-ink">What this measurement can and cannot say</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink/70">
          {PAYEE_MARKET_LIMITS.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
        <p className="mt-3 text-xs leading-relaxed text-ink/50">{payeeTotalSentence()}</p>
      </section>
    </main>
  );
}
