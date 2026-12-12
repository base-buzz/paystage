import type { Metadata } from "next";
import "../landing.css";
import Link from "next/link";
import CENSUS from "@/lib/census.generated.json";
import ORIGINS from "@/lib/origin-categories.generated.json";
import REGISTRY from "@/lib/registry-census.generated.json";
import { CHECKED_SELLERS } from "@/lib/checked-sellers";
import { supplyMethodSentence } from "@/lib/census-method";
import { SUPPLY_TOTALS } from "@/lib/supply-totals";
import { NetworkVerdictChip } from "@/components/NetworkVerdictChip";

/**
 * Issue 1 — the census, published with its method.
 *
 * The registry figures come from `registry-census.generated.json`, derived by `scripts/gen-registry-census.mjs` from the
 * 2026-11-15 MCP Registry census; the supply figures come from `census.generated.json`. Neither half is typed here, and
 * `scripts/check-issue-figures.mjs` recomputes every printed percentage — including `remote / servers` — from its inputs.
 * The liveness sample (#118) is deliberately **not** quoted: its own decision was to hold the claim until the series is
 * two or three months old, and a half-published number is exactly what this post exists to avoid.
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
 * Two different questions live on this page and must not blur: the registry tells you what *exists*, the catalogues tell
 * you what is *for sale*. A catalogue entry is a seller's claim, not something we probed, and zero flagged payees is the
 * absence of a match against the cited lists — not a clean bill of health.
 */
const supply = CENSUS.supply;
const origin = ORIGINS;
/**
 * The registry half: the generator computes the four figures, the version counts, `rows − duplicates = servers` and the
 * percentage. The page renders the generated copy, so the metadata description and the stat note use one formatted
 * value instead of "69%" against a typed "69.3%".
 */
const registry = REGISTRY.registry;
const registryCopy = REGISTRY.copy;
const registrySourceDate = REGISTRY.source.measuredAt;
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
  title: "State of x402 — November 2026",
  description: registryCopy.description,
};

export default function StateOfX402() {
  return (
    <main className="lp-wrap lp-prose">
      <p className="lp-eyebrow">STATE OF X402 · ISSUE 1 · NOVEMBER 2026</p>
      <h1>The x402 registry, counted</h1>
      <p className="lp-lead">
        Every month we count what is actually listed for x402 agents, and publish the count with its method. Not a
        roundup of announcements — a census, so next month&apos;s number means something.
      </p>

      <h2>What the registry holds today</h2>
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
        The registry above counts what is <em>published</em>. This counts what is <em>for sale</em>: one walk of PayAI&apos;s
        public discovery endpoint, screened against the same OFAC and drainer lists the evaluator ships.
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
        addresses — a 2% hit rate would be the surprising number. The finding worth carrying is the coverage one:{" "}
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
        <strong>Request method.</strong> {supplyMethodSentence(supply, CHECKED_SELLERS.methodSplit)}
      </p>
      <p>
        Source: the official MCP Registry, queried in full and deduplicated by server name —{" "}
        {count(registry.rows)} rows collapse to {count(registry.servers)} distinct servers, because a publisher with twenty
        versions otherwise takes twenty slots. Snapshot taken <strong>{registrySourceDate}</strong>. The count is
        generated from its census file and checked by <code>scripts/check-issue-figures.mjs</code>; the{" "}
        {registryCopy.percentages[0]?.text ?? registry.remoteSharePercent} remote share is computed from{" "}
        {count(registry.remote)} / {count(registry.servers)}, not typed.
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
