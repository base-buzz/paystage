import type { Metadata } from "next";
import "../landing.css";
import Link from "next/link";
import CENSUS from "@/lib/census.generated.json";
import ORIGINS from "@/lib/origin-categories.generated.json";
import REGISTRY from "@/lib/registry-census.generated.json";
import { CHECKED_SELLERS } from "@/lib/checked-sellers";
import { supplyMethodSentence } from "@/lib/census-method";
import { SUPPLY_RESOURCES, SUPPLY_ACCEPTS } from "@/lib/population-figure";
import { SUPPLY_TOTALS } from "@/lib/supply-totals";
import { NetworkVerdictChip } from "@/components/NetworkVerdictChip";
import { MARKET, MARKET_SOURCE } from "@/lib/listings";
import { priceBandActivity, priceBandActivitySentence } from "@/lib/market-series";

/**
 * Issue 1 — the census, published with its method.
 *
 * The registry figures are derived from `ops/docs/state/census/latest.json` (measured 2026-12-01) by
 * `scripts/gen-registry-census.mjs` into `registry-census.generated.json`. `2026-11.json` is not in the ops tree, and
 * the census it names (the official MCP Registry) is not the file that exists there (PayAI's discovery endpoint); the
 * page now names the census it actually reads, including the fact that every row's version is null. The liveness
 * sample (#118) is deliberately **not** quoted: its own decision was to hold the claim until the series is two or
 * three months old, and a half-published number is exactly what this post exists to avoid.
 */
/**
 * The supply side, from the newest inventory snapshot (`ops/docs/state/supply/YYYY-MM-DD.json`), through the single
 * derivation in `scripts/lib/census.mjs` (#498).
 *
 * These values used to be typed here — and they drifted: the page said 13,306 Base accepts and 7,314 Solana accepts,
 * which were the 2026-11-22 numbers, while it named 2026-11-24 as the measurement date. `census.generated.json` is
 * generated from the raw rows and `scripts/derive-census.mjs` fails the build when it stops matching them, so this page
 * cannot quote a second copy.
 *
 * Two different questions live on this page and must not blur: the census counts the server rows that *exist*, and the
 * catalogue counts the payment accepts those rows advertise. A catalogue entry is a seller's claim, not something we
 * probed, and zero flagged payees is the absence of a match against the cited lists — not a clean bill of health.
 */
const supply = CENSUS.supply;
const origin = ORIGINS;
const registry = REGISTRY.registry;
const registryCopy = REGISTRY.copy;

/**
 * The one printed percentage on the registry half is recomputed from its inputs here. The generated manifest also
 * records it; the guard makes a hand-edited manifest fail the page rather than publish two different numbers.
 */
const remoteShare = `${((registry.remote / registry.servers) * 100).toFixed(1)}%`;
const declaredRemoteShare = registryCopy.percentages.find((entry) => entry.id === "remoteShare")?.text;
if (declaredRemoteShare !== remoteShare) {
  throw new Error(
    `state-of-x402: remote share ${remoteShare} disagrees with registry-census.generated.json (${declaredRemoteShare ?? "missing"})`,
  );
}
const spendControl =
  origin.byCategory.find((category) => category.slug === "agent-spend-control") ?? {
    slug: "agent-spend-control",
    label: "Sells or gates agent spend",
    note: "",
    count: 0,
    share: 0,
  };
const count = (value: number | null) => (value === null ? "—" : value.toLocaleString("en-US"));
const SUPPLY = [
  {
    value: count(SUPPLY_TOTALS.advertised.value),
    label: SUPPLY_TOTALS.advertised.label,
    note: SUPPLY_TOTALS.advertised.note,
  },
  {
    value: count(SUPPLY_TOTALS.accepts.value),
    label: SUPPLY_TOTALS.accepts.label,
    note: SUPPLY_TOTALS.accepts.note,
  },
  {
    value: count(SUPPLY_TOTALS.payees.value),
    label: SUPPLY_TOTALS.payees.label,
    note: `${SUPPLY_TOTALS.payees.note} A settlement-recipient count — wallets that actually received a transfer, as x402scan publishes — is a different measurement and will be larger; the two are not comparable.`,
  },
  {
    value: count(supply.networks),
    label: "network labels",
    note: `${count(supply.baseAccepts)} accepts on eip155:8453 (Base) alone; ${count(supply.listingTotals.testnet)} on a testnet, named below.`,
  },
  { value: count(supply.flagged), label: "flagged by our lists", note: "against 24 cited addresses — see the caveat below; all networks" },
  { value: count(supply.solanaAccepts), label: "accepts on Solana", note: "outside what an EVM policy can express today; 21 of these use an unrecognised Solana reference" },
];

export const metadata: Metadata = {
  title: "State of x402 — December 2026",
  description: `${registry.servers.toLocaleString("en-US")} x402 servers in the discovery census, ${remoteShare} with a remote endpoint, and ${registry.safetyVocabulary.toLocaleString("en-US")} already using safety vocabulary. Method and snapshot included.`,
};

export default function StateOfX402() {
  return (
    <main className="lp-wrap lp-prose">
      <p className="lp-eyebrow">STATE OF X402 · ISSUE 1 · DECEMBER 2026</p>
      <h1>The x402 registry, counted</h1>
      <p className="lp-lead">
        Every month we count what is actually listed for x402 agents, and publish the count with its method. Not a
        roundup of announcements — a census, so next month&apos;s number means something.
      </p>

      <h2>What the discovery census holds today</h2>
      <div className="sx-stats">
        {registryCopy.stats.map((s) => (
          <div className="sx-stat" key={s.label}>
            <div className="sx-stat-value">{s.value}</div>
            <div className="sx-stat-label">{s.label}</div>
            <div className="sx-stat-note">{s.note}</div>
          </div>
        ))}
      </div>

      <h2>What the catalogues list</h2>
      <p>
        The census above counts the server rows. This counts what is <em>for sale</em>: a separate walk of the same
        PayAI discovery endpoint, screened against the same OFAC and drainer lists the evaluator ships.
      </p>
      <div className="sx-stats">
        {SUPPLY.map((s) => (
          <div className="sx-stat" key={s.label}>
            <div className="sx-stat-value">{s.value}</div>
            <div className="sx-stat-label">{s.label}</div>
            <div className="sx-stat-note">{s.note}</div>
          </div>
        ))}
      </div>
      <p className="lp-note">
        The headline is mainnet-only. The {count(supply.listingTotals.testnet)} testnet and{" "}
        {count(supply.listingTotals.unclassified)} unclassified accepts excluded from it are named below, each with the
        cited chain-id source that decided it; the {count(supply.listingTotals.all)} accepts read include all three.
      </p>
      <p data-price-band-activity>
        <strong>Price-band activity.</strong> {priceBandActivitySentence(priceBandActivity(MARKET.listings))} The
        listings snapshot is dated {MARKET_SOURCE.capturedOn}; payers are the observatory&apos;s 7-day count, not
        buyers, and a host with a payer is not a settled sale.
      </p>
      <table className="lp-table">
        <caption className="lp-note">Networks excluded from the mainnet total</caption>
        <thead>
          <tr>
            <th>network</th>
            <th>verdict</th>
            <th>accepts</th>
          </tr>
        </thead>
        <tbody>
          {supply.networkBreakdown
            .filter((row) => row.verdict !== "mainnet")
            .map((row) => (
              <tr key={row.network}>
                <td>
                  <code>{row.network}</code>
                  <br />
                  <span className="lp-note">{row.name}</span>
                </td>
                <td>
                  <NetworkVerdictChip network={row.network} />
                </td>
                <td>{count(row.accepts)}</td>
              </tr>
            ))}
        </tbody>
      </table>
      <p>
        <strong>Zero flagged is not a clean bill of health.</strong> It means no payee in this catalogue matches one of 24 curated, cited
        addresses. The finding worth carrying is the coverage one:{" "}
        <strong>{count(supply.solanaAccepts)} accepts are on Solana</strong> and {count(supply.bareLabelAccepts)} use a bare <code>base</code> label instead of a CAIP-2 identifier, so a
        large share of this market sits outside what an EVM-and-CAIP-2 policy can express at all.
      </p>

      <h2>What the origins sell</h2>
      <p>
        The catalogue above counts endpoints. This counts the organisations behind them: all {count(origin.denominator)}{" "}
        origins in the sweep, classified by the title each one publishes. {count(origin.classified)} of{" "}
        {count(origin.denominator)} were classified ({(origin.coverage * 100).toFixed(1)}%) on {origin.date}.
      </p>
      {origin.publishable ? (
        <>
          <table className="lp-table">
            <thead>
              <tr>
                <th>category</th>
                <th>origins</th>
                <th>share</th>
              </tr>
            </thead>
            <tbody>
              {origin.byCategory.map((category) => (
                <tr key={category.slug}>
                  <td>
                    {category.label}
                    <br />
                    <span className="sx-stat-note">{category.note}</span>
                  </td>
                  <td>{count(category.count)}</td>
                  <td>{(category.share * 100).toFixed(1)}%</td>
                </tr>
              ))}
              {origin.unclassified > 0 ? (
                <tr>
                  <td>
                    Unclassified
                    <br />
                    <span className="sx-stat-note">no batch placed this row; rerunning retries it</span>
                  </td>
                  <td>{count(origin.unclassified)}</td>
                  <td>{((origin.unclassified / origin.denominator) * 100).toFixed(1)}%</td>
                </tr>
              ) : null}
            </tbody>
          </table>
          <p>
            <strong>
              {count(spendControl.count)} origins sell or gate how agents spend.
            </strong>{" "}
            That category is deliberately narrow: the title has to name spending, a budget, spend limits or a treasury
            desk. Generic payment gateways, pay-per-call APIs, preflight checks and wallet trust sit in the platform
            category instead, so {count(spendControl.count)} is a floor on spend-related services, not a ceiling. It is{" "}
            {(spendControl.share * 100).toFixed(1)}% of the sweep.
          </p>
          <p>
            <strong>Method.</strong> Each origin was classified from its published title alone by{" "}
            <code>{origin.model}</code>, in batches of {origin.batchSize}, with a fixed taxonomy of{" "}
            {origin.byCategory.length} categories. This
            is classification, not judgement: the model was not asked whether a service works, is safe, or is worth
            paying for, and its confidence was not used to exclude a row. Titles are untrusted data and were not
            executed. A row the classifier could not place would be published as <code>unclassified</code>; the
            coverage figure above is the share that were placed.
          </p>
        </>
      ) : (
        <p>
          <strong>No distribution is published.</strong> Only {count(origin.classified)} of {count(origin.denominator)}{" "}
          origins were classified ({(origin.coverage * 100).toFixed(1)}%), below the {origin.threshold * 100}%
          threshold set before the run. A distribution built on a fifth of the data is not worth publishing; the
          coverage failure is the finding.
        </p>
      )}

      <h2>Method</h2>
      <p>
        Supply figures: one complete walk of PayAI&apos;s discovery endpoint on <strong>{CENSUS.snapshot.replace(".json", "")}</strong>, refreshed weekly, screened against the same lists
        the evaluator ships. The inventory is a catalogue read, not a probe of each seller — a listing is a claim, and the payee registry only accepts hosts
        whose 402 challenge we have read ourselves.
      </p>
      <p>
        <strong>Request method.</strong> {supplyMethodSentence(
          {
            rowFields: supply.rowFields,
            methods: supply.methods,
            resources: SUPPLY_RESOURCES,
            accepts: SUPPLY_ACCEPTS,
          },
          CHECKED_SELLERS.methodSplit,
        )}
      </p>
      <p>
        Source: PayAI&apos;s public discovery endpoint, queried in full — {count(registry.rows)} rows, one per advertised
        resource{registry.repeatedNames > 0 ? `, with ${count(registry.repeatedNames)} repeated endpoint names each counted as a separate listing` : ""}.{" "}
        {registryCopy.versionNote} Snapshot measured <strong>{REGISTRY.source.measuredDate}</strong> (census sha256{" "}
        <code>{REGISTRY.source.sha256.slice(0, 12)}…</code>). The remote share is computed from remote ÷ servers, not
        typed.
      </p>
      <p>
        &ldquo;Safety vocabulary&rdquo; means the description contains one of: preflight, guard, policy, spend control,
        spend limit, allowlist, allow-list. That is a keyword count, not a quality judgement — it tells you the words are
        spreading, not whether the checks work.
      </p>

      <h2>What we are not claiming</h2>
      <p>
        We have measured how many of these endpoints actually respond, but we are <strong>not</strong> publishing that
        number yet: it needs two or three months of a stable series before it is worth quoting, and a single sample
        would be a claim wearing a statistic&apos;s clothes. When it is published, the sample size and date will appear
        beside it, as they do above.
      </p>

      <h2>Why count at all</h2>
      <p>
        The x402 ecosystem is discussed almost entirely in announcements. A count with a method is falsifiable: if
        someone says &ldquo;there are thousands of x402 servers&rdquo;, they can be checked against this. That is the
        same reason{" "}
        <a href="https://github.com/base-buzz/paystage/blob/main/LIMITS.md">LIMITS.md</a> exists for the product.
      </p>

      <p className="lp-prose-back">
        <Link href="/">← PayStage</Link> · <Link href="/glossary">glossary</Link> ·{" "}
        <a href="https://github.com/base-buzz/paystage">source</a>
      </p>
    </main>
  );
}
