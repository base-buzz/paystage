import type { Metadata } from "next";
import Link from "next/link";

import "../landing.css";
import {
  BATCHES,
  BEST_EV_USD,
  CEILING_FITS_IN_BEST,
  CEILING_FRACTION_OF_WORST,
  CORNERS,
  FEE_CAP,
  FLOOR_FITS_IN_WORST,
  HIT_RATE,
  PRICE,
  RECOVERY,
  WORST_EV_USD,
  priceHighUsd,
  priceLowUsd,
  usd,
} from "@/lib/unclaimed-pricing";

export const metadata: Metadata = {
  title: "Unclaimed-property screening — 10 to 25 cents per query",
  description:
    "The per-query price for unclaimed-property name screening, with the arithmetic behind it: Florida's 30 percent cap on what a claimant representative may charge, a 1 to 5 percent hit rate that is an assumption and labelled as one, and the statement that we take no share of any recovery.",
  alternates: { canonical: "https://paystage.xyz/unclaimed" },
  robots: { index: true, follow: true },
};

/**
 * `/unclaimed` — the per-query price band for unclaimed-property name screening (#699).
 *
 * Three things a price page owes a reader, and this one is built around them:
 *
 *  1. **the number, before the sale** — {PRICE.lowCents}–{PRICE.highCents} cents per query, not "contact us", and a strip
 *     that says no endpoint is live yet rather than letting a reader assume one is;
 *  2. **the working** — the fee cap quoted from the statute with its URL and read date, the two assumptions named as
 *     assumptions, and the expected-value arithmetic carried out in public so anyone can check the corners;
 *  3. **the boundary** — we sell a query, never a share of a recovery, because a share would put us in the role the
 *     statute caps and would make our invoice depend on an outcome that is not ours.
 *
 * Every dollar figure below is derived from `unclaimed-pricing.json`; none is typed here. The rendered arithmetic is
 * pinned by `tests/unclaimed-pricing.test.ts` and the sources and wiring by `scripts/check-unclaimed-pricing.mjs`.
 */
export default function UnclaimedPricingPage() {
  return (
    <main className="lp-wrap lp-prose">
      <div
        className="rounded-lg border border-ink/15 bg-ink/[0.02] p-4 text-sm leading-relaxed text-ink/70"
        role="note"
      >
        <strong className="text-ink">Not yet for sale.</strong> This page publishes the price band and its arithmetic before a
        query endpoint exists, so the reasoning can be checked before anyone is asked to pay it. When an endpoint is live it
        will answer a 402 at a price inside this band, and this note comes off. It is not an offer, and nothing here claims
        that a name will be found.
      </div>

      <h1>Unclaimed-property screening, priced per query</h1>

      <p className="lp-lead">
        One query is one name screened against unclaimed-property records the states already publish, and the answer is a hit
        or a miss. It costs <strong>{PRICE.lowCents} to {PRICE.highCents} cents</strong>. Priced per query, never per hit:
        every name in a batch costs the same, a miss costs the same as a hit, and{" "}
        <strong>we take no share of any recovery</strong>.
      </p>

      <h2>The price</h2>

      <table>
        <thead>
          <tr>
            <th scope="col">what is bought</th>
            <th scope="col">price</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>one query — one name screened</td>
            <td>
              <strong>
                {PRICE.lowCents}¢–{PRICE.highCents}¢
              </strong>
            </td>
          </tr>
          {BATCHES.map((batch) => (
            <tr key={batch.names}>
              <td>{batch.names.toLocaleString("en-US")} names</td>
              <td>
                {usd(batch.lowUsd, 0)}–{usd(batch.highUsd, 0)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <p>
        The band is a range, not a tiered plan: a batch is charged at one rate inside it, and the rate is stated before the
        batch runs. There is no minimum, no seat, and no subscription. A miss is not refunded because a miss is not a
        defective answer — it is the answer, and it cost the same to produce.
      </p>

      <h2>Why {PRICE.lowCents} to {PRICE.highCents} cents: the arithmetic a reader can check</h2>

      <p>
        The buyer is a finder — someone who screens many names hoping a few have property, and who is paid a share of what is
        recovered. What one answer is worth to them is the fee they may charge on a successful claim, multiplied by the
        chance the name is a hit. Both terms are below, and one of them is fixed by statute.
      </p>

      <h3>1. The fee a finder may charge is capped</h3>

      <p>
        {FEE_CAP.statute} puts a ceiling on what a claimant representative may collect under a recovery agreement, and the
        ceiling is in the statute&rsquo;s own words:
      </p>

      <blockquote>
        <p>
          <em>&ldquo;{FEE_CAP.quote}&rdquo;</em>
        </p>
      </blockquote>

      <p>
        So the most a finder can earn on one recovered account is <strong>{FEE_CAP.percent}% of the claimed amount</strong>. The
        page uses the statute&rsquo;s term, <em>claimed amount</em>, not &ldquo;recovered amount&rdquo;: it is the amount
        claimed that the percentage is taken from, and the fee is payable only after a filed claim has been approved —{" "}
        <em>&ldquo;{FEE_CAP.afterApprovalQuote}&rdquo;</em>. The cap applies to a finder&rsquo;s agreement with the owner. It is
        quoted here as a fact about what a finder may charge; it is not a fee of ours and it is not advice to anyone about
        their own agreement.
      </p>

      <h3>2. Two inputs are assumptions, and the page says so</h3>

      <table>
        <thead>
          <tr>
            <th scope="col">input</th>
            <th scope="col">value used</th>
            <th scope="col">status</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>maximum fee on a successful claim</td>
            <td>{FEE_CAP.percent}% of the claimed amount</td>
            <td>
              <strong>verified</strong> — the statute, read {FEE_CAP.readOn}
            </td>
          </tr>
          <tr>
            <td>amount one account recovers</td>
            <td>
              {usd(RECOVERY.low, 0)}–{usd(RECOVERY.high, 0)}
            </td>
            <td>
              <strong>assumption</strong> — no claims-distribution source has been read
            </td>
          </tr>
          <tr>
            <td>hit rate of a screened name</td>
            <td>
              {HIT_RATE.lowPercent}%–{HIT_RATE.highPercent}%
            </td>
            <td>
              <strong>assumption</strong> — not measured; see below
            </td>
          </tr>
        </tbody>
      </table>

      <h3>3. What one query is worth to a finder</h3>

      <p>
        Expected value per query is the cap applied to the recovery, weighted by the hit rate:{" "}
        <code>
          {FEE_CAP.percent / 100} × recovery × hit rate
        </code>
        . At the ends of the two assumed ranges:
      </p>

      <table>
        <thead>
          <tr>
            <th scope="col">hit rate</th>
            <th scope="col">recovery</th>
            <th scope="col">fee at the cap</th>
            <th scope="col">expected value of one query</th>
            <th scope="col">corner</th>
          </tr>
        </thead>
        <tbody>
          {CORNERS.map((corner) => (
            <tr key={corner.label}>
              <td>{corner.hitRatePercent}%</td>
              <td>{usd(corner.recoveryUsd, 0)}</td>
              <td>{usd(corner.feeAtCapUsd)}</td>
              <td>
                <strong>{usd(corner.expectedValueUsd)}</strong>
              </td>
              <td>{corner.label}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p>
        Read the corners rather than the average: at the worst corner for the buyer — {HIT_RATE.lowPercent}% hits and a{" "}
        {usd(RECOVERY.low, 0)} recovery — one query is still worth <strong>{usd(WORST_EV_USD)}</strong> to the finder, and
        our lowest price is {FLOOR_FITS_IN_WORST.toLocaleString("en-US")} times smaller than that. At the best corner it is
        worth <strong>{usd(BEST_EV_USD)}</strong>, and our highest price is {CEILING_FITS_IN_BEST.toLocaleString("en-US")}{" "}
        times smaller. Even our ceiling is about {CEILING_FRACTION_OF_WORST} of the <em>worst</em> corner&rsquo;s value. The
        band sits inside the buyer&rsquo;s expected value at every corner, which is the test a price has to pass: cheap
        enough that screening is rational, priced per answer so the cost is known before a batch runs.
      </p>

      <p className="text-ink/60">
        The arithmetic is deliberately conservative in one direction: it prices the answer to a finder and assumes they pay
        the full statutory cap for it. A finder who charges less than {FEE_CAP.percent}% — most do — has a lower expected
        value per query, and the band is still inside it at the {HIT_RATE.lowPercent}% end.
      </p>

      <h2>The hit rate is an assumption, not a measurement</h2>

      <p>
        The {HIT_RATE.lowPercent}–{HIT_RATE.highPercent}% figure is the least certain number on this page, and it is{" "}
        <strong>an assumption</strong>. Nothing in this repository measures it. Backlog row #700, which asked for it,
        established that no state&rsquo;s live search can be driven to an answer; row #704 is the pending offline
        measurement — match 1,000 names from a documented neutral population against a state&rsquo;s owner-level bulk file,
        by last name plus given-name initial, and report the hit rate with a 95% interval and a distribution by amount band.
        Until #704 runs, the band rests on an assumption, and this page says so rather than dressing it as a finding.
      </p>

      <p>
        <strong>What would settle it.</strong> A measured hit rate with its interval, beside a precision figure — because a
        hit rate without a false-positive rate is not an identification: two people share a name, and &ldquo;the name is in
        the file&rdquo; is not &ldquo;this is the owner&rdquo;. #704 produces the rate; publishing it before precision is
        measured would repeat the mistake this paragraph exists to avoid. If the measured rate lands below{" "}
        {HIT_RATE.lowPercent}%, the band comes down with it; if it lands above {HIT_RATE.highPercent}%, the band does not
        rise on one state&rsquo;s file. The rates pay a finder only after a claim is approved, so a hit on a name that cannot
        be matched to the right person is worth nothing to them.
      </p>

      <h2>Per query, never per hit</h2>

      <p>
        A per-hit price would make our invoice a function of whether a claim is approved — an outcome decided by a state, on
        an agreement between the finder and the owner. That is the finder&rsquo;s business, and the statute&rsquo;s subject;
        it is not a price a data vendor can quote before the work. Per query, the price is fixed before a batch runs, a batch
        can be budgeted to the cent, and nothing about our charge changes when a claim is approved, denied, or never filed.
      </p>

      <h2>We take no share of a recovery</h2>

      <p>
        <strong>Our price is the whole price.</strong> We do not file claims, we do not act as a claimant representative, we
        do not receive a percentage of anything recovered, and we do not ask for an assignment of any part of an account. The
        finder keeps whatever their own agreement entitles them to; the {FEE_CAP.percent}% cap governs that agreement, not
        ours. A query bought for {PRICE.lowCents}–{PRICE.highCents} cents buys an answer and nothing else.
      </p>

      <p className="text-ink/60">
        This is a structural choice, not a promise of goodwill: a share of a recovery would put us in the role the statute
        caps, would make our revenue depend on someone else&rsquo;s claim outcome, and would make a miss free for us and a
        hit expensive for the buyer — the opposite of a price a batch can be planned against.
      </p>

      <h2>The source, verbatim</h2>

      <ul>
        <li>
          <strong>{FEE_CAP.statute}</strong> — {FEE_CAP.edition}.{" "}
          <a href={FEE_CAP.url} rel="noopener">
            {FEE_CAP.url}
          </a>
        </li>
        <li>
          <strong>Read</strong> {FEE_CAP.readOn}. The quoted sentences are the statute&rsquo;s, copied rather than
          paraphrased; the full section sets out the required contents of a recovery or purchase agreement, of which
          subsection (2)(j) is the fee-and-cost ceiling quoted above.
        </li>
        <li>
          <strong>Not checked:</strong> other states&rsquo; caps. Florida is the largest unclaimed-property state by volume
          and the one whose statute was read; a 10% state and a 30% state would imply different prices, and no comparable
          page exists here for any other state. That is a gap on the record, not a claim that Florida is typical.
        </li>
      </ul>

      <h2>What this page is not</h2>

      <ul>
        <li>
          <strong>Not legal advice</strong>, and not a statement that any particular agreement is lawful. It reports a cap a
          statute places on one party and does arithmetic on that cap; a reader with an agreement should read the statute and
          their own state&rsquo;s law.
        </li>
        <li>
          <strong>No licensing, entity or access claim.</strong> We claim no US licence, registration or entity, no
          finder&rsquo;s authority in any state, and no special access to any state&rsquo;s records. The records this product
          would read are the ones the states publish themselves.
        </li>
        <li>
          <strong>Not a hit-rate claim.</strong> The band is set so that it holds even at the pessimistic end of an assumed
          range. It does not predict that a given batch will find anything.
        </li>
        <li>
          <strong>Not yet a product.</strong> The strip at the top is the state of it: a published price and its arithmetic,
          before an endpoint that answers at that price.
        </li>
      </ul>

      <p className="text-ink/60">
        Related: <Link href="/pricing">what a hosted evaluation call costs</Link> ·{" "}
        <Link href="/backlog">the backlog row this page implements</Link> ·{" "}
        <Link href="/directory">the x402 merchant directory</Link>.
      </p>
    </main>
  );
}
