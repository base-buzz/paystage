import type { Metadata } from "next";
import Link from "next/link";

import {
  ADVERTISED_LIMITS,
  ADVERTISED_PRICES,
  advertisedPriceRows,
  advertisedSummary,
  atomicLabel,
  coverageSentence,
  readDateOf,
  versionSplitSentence,
} from "@/lib/advertised-prices";
import {
  PAYEE_LIMITS,
  PAYEE_SWEEP,
  largestPayeeSentence,
  noAddressSentence,
  payeeCountDiscrepancySentence,
  payeeCoverageSentence,
} from "@/lib/payee-sweep";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "What x402 sellers advertise in their 402 challenge",
  description:
    "The accepts[] blocks parsed from real, unpaid 402 challenges: scheme, network, asset, payee and the advertised maximum, with the date each challenge was read and the URL probed. The seller count is distinct payees, with its sample size.",
};

/**
 * The browsable, dated accept table (#773).
 *
 * This lives one level under `/price-index` because the index is already dense with the daily
 * series, the linked provider paths and the hit-rate provenance. It is still **one surface**: the
 * page renders only the committed capture, and the table is the whole product — no quote endpoint
 * is sold, because the price is already public before payment.
 */
export default function AdvertisedPricesPage() {
  const rows = advertisedPriceRows();
  const summary = advertisedSummary();
  const capture = ADVERTISED_PRICES.capture;
  const payees = PAYEE_SWEEP.summary;

  return (
    <main className="mx-auto max-w-6xl px-6 py-16">
      <p className="text-xs uppercase tracking-wide text-ink/40">The x402 price index · advertised prices</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-ink">What sellers advertise in their own 402</h1>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink/70">
        R122 found that <strong>17 of 22 probed quote routes charged for the quote</strong>, while the price was already
        public in the unpaid challenge. So this page does not sell a quote: it parses the <code>accepts[]</code> block
        from real 402 responses and shows it, dated, in one place. A buyer can browse the advertised price before they
        have a resource URL.
      </p>

      <section className="mt-8 rounded border border-ink/15 bg-ink/[0.03] p-5" data-payee-sweep>
        <h2 className="text-sm font-bold text-ink">The seller count: distinct payees, clustered into sellers</h2>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-count>
          {payeeCoverageSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-no-address>
          {noAddressSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-count-method>
          {payeeCountDiscrepancySentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70">{largestPayeeSentence()}</p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70">
          The addresses are joined to the dated 7-day volume on the{" "}
          <Link className="underline underline-offset-2" href="/market/payees">
            payee-level market
          </Link>
          , where the top two payees&apos; share of transfers and the zero address&apos;s excluded income are stated separately.
        </p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink/55">
          {PAYEE_LIMITS.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
      </section>

      <p className="mt-6 max-w-4xl text-sm leading-relaxed text-ink/70">{coverageSentence(summary)}</p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-challenge-version-split>
        {versionSplitSentence(summary)}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-ink/50">
        Capture window: <strong className="whitespace-nowrap">{capture.window.from ?? "undated"}</strong> to{" "}
        <strong className="whitespace-nowrap">{capture.window.to ?? "undated"}</strong>. Every row below carries the date its own challenge was read,
        from <span className="whitespace-nowrap">{new Date(capture.startedAt).toISOString()}</span> to{" "}
        <span className="whitespace-nowrap">{new Date(capture.finishedAt).toISOString()}</span>.
      </p>

      <section className="mt-10 rounded border border-ink/15 bg-ink/[0.03] p-5">
        <h2 className="text-sm font-bold text-ink">The honest limits</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink/70">
          {ADVERTISED_LIMITS.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ol>
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-bold tracking-tight text-ink">The advertised accepts, as captured</h2>
        <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/50">
          One row is one <code>accepts[]</code> entry from one probe. A challenge offering several networks appears once
          per network, because each is a separate advertised option. Amounts are shown in the asset&apos;s{" "}
          <strong>atomic units</strong>, exactly as the challenge wrote them, and are not converted to dollars. A row
          with no amount is an entry the challenge published without one.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-3 text-left text-xs text-ink/50">
              {payees.distinctPayees.toLocaleString("en-US")} distinct payees · {payees.sellers.toLocaleString("en-US")} sellers · {payees.hostsSwept.toLocaleString("en-US")} hosts swept{PAYEE_SWEEP.population.sampled ? " (stated sample)" : ""} ·{" "}
              {summary.hostsProbed.toLocaleString("en-US")} hosts probed in this capture · {summary.readableChallenges} readable challenges ({summary.v2} v2,{" "}
              {summary.v1} v1) · {summary.entries} advertised options · {summary.unreadable} unreadable, each with its own cause.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal" title="the host probed — a host is not a seller; the seller count is distinct payees">
                  host
                </th>
                <th className="py-2 pr-4 font-normal">read date</th>
                <th className="py-2 pr-4 font-normal">URL probed</th>
                <th className="py-2 pr-4 font-normal">scheme</th>
                <th className="py-2 pr-4 font-normal">network</th>
                <th className="py-2 pr-4 font-normal">asset</th>
                <th className="py-2 pr-4 font-normal">payTo</th>
                <th className="py-2 pr-4 font-normal" title="the maximum the challenge asks for, in the asset's atomic units">
                  maxAmountRequired
                </th>
                <th className="py-2 font-normal">challenge</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {rows.map((row) => (
                <tr key={row.key} data-advertised-price-row={row.key} className="border-t border-ink/10 align-top">
                  <td className="py-2 pr-4">{row.host}</td>
                  <td className="py-2 pr-4 whitespace-nowrap" title={row.readAt}>
                    {readDateOf(row)}
                  </td>
                  <td className="max-w-[18rem] py-2 pr-4 break-all">
                    <a className="text-deep hover:underline" href={row.url} rel="noopener noreferrer">
                      {row.url}
                    </a>
                    <span className="block text-xs text-ink/40">{row.method}</span>
                  </td>
                  <td className="py-2 pr-4">{row.scheme ?? "—"}</td>
                  <td className="py-2 pr-4 break-all">{row.network ?? "—"}</td>
                  <td className="py-2 pr-4 break-all">{row.asset ?? "—"}</td>
                  <td className="py-2 pr-4 break-all">{row.payTo ?? "—"}</td>
                  <td className="py-2 pr-4 tabular-nums">
                    {atomicLabel(row.maxAmountRequired)}
                    {row.maxAmountRequired !== null && row.amountField !== null ? (
                      <span className="block text-xs text-ink/40">field: {row.amountField}</span>
                    ) : null}
                  </td>
                  <td className="max-w-[14rem] py-2 text-xs leading-relaxed text-ink/55">
                    {row.x402Version !== null ? <span className="block font-medium text-ink/70">x402 v{row.x402Version}</span> : null}
                    {row.challengeClass === "stale_path" ? <span className="block font-medium text-ink/70">stale path</span> : null}
                    {row.failure ?? `${row.status ?? "no answer"} · ${row.challengeSource ?? "unreadable"} challenge`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="mt-10 text-sm text-ink/60">
        <Link href="/price-index" className="text-deep hover:underline">
          ← the x402 price index
        </Link>
      </p>
    </main>
  );
}
