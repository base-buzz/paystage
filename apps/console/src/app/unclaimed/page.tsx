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
import {
  BANDS,
  BAND_BASIS,
  CITY_QUALIFIED_INTERVAL,
  CITY_QUALIFIED_RATE,
  COUNTS,
  EXACT_GIVEN_INTERVAL,
  EXACT_GIVEN_RATE,
  INTERVAL,
  MATCHED_ROWS,
  PRECISION,
  PRECISION_COUNTS,
  PRECISION_INTERVAL,
  PRECISION_LABEL,
  PRECISION_RATE,
  PRICE_ASSUMPTION_STATUS,
  PRICE_ASSUMPTION_UNTESTED,
  RATE,
  RECALL_LABEL,
  SAMPLE,
  SINGLE_ADDRESS_PRECISION,
  SOURCE,
  bytesLabel,
  count,
  percent,
  shortHash,
} from "@/lib/unclaimed-hit-rate";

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
              <strong>assumption</strong> — this is a claim probability for a specific person, not a name-match rate;
              #704 measured the latter below and it is a different quantity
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
        the full statutory cap for it. A finder who charges less than {FEE_CAP.percent}% has a lower expected value per
        query, and the band is still inside it at the {HIT_RATE.lowPercent}% end.
      </p>

      <h2>The price input is an assumption. The bulk file can be measured, and here is that measurement</h2>

      <p>
        The {HIT_RATE.lowPercent}–{HIT_RATE.highPercent}% figure is the least certain number on this page, and it remains{" "}
        <strong>an assumption</strong> about one thing: the chance that a screened person turns out to own property. Backlog
        row #700, which asked for it, probed eight states&rsquo; live searches and drove none of them to an answer. Row #704
        took the route that does exist — the free owner-level bulk file Oklahoma publishes — and ran the offline measurement
        the earlier version of this page said was pending. It produces a real rate, but it is a <em>name-match</em> rate, not
        the claim probability the price rests on, and this page keeps the two apart.
      </p>

      <h3>Two figures, two different questions</h3>

      <p>
        <strong>Recall &mdash; {RECALL_LABEL}.</strong> <strong>{count(COUNTS.hits)} of {count(COUNTS.denominator)} names</strong>{" "}
        appear at least once in{" "}
        <a href={SOURCE.url} rel="noopener">
          {SOURCE.fileName}
        </a>
        , matched by <strong>last name + given-name initial</strong>. That is{" "}
        <strong>{percent(RATE, 2)}</strong>, with a 95% interval of{" "}
        {percent(INTERVAL[0], 1)} to {percent(INTERVAL[1], 1)}. The denominator is every name drawn, not every hit:{" "}
        {count(COUNTS.misses)} names returned nothing. Recall counts whether the file returns <em>anything</em> for a
        name; a common name returns a record for someone else, so recall is an upper bound on finding the screened
        person, not a hit rate.
      </p>

      <p>
        <strong>Precision &mdash; {PRECISION_LABEL}.</strong> A random sample of{" "}
        {count(PRECISION_COUNTS.sampled)} of the {count(COUNTS.hits)} recalled names (seed{" "}
        <code>{PRECISION.sample.seed}</code>) was checked against a second identifier in the file: the matching record&rsquo;s{" "}
        <code>OwnerCity</code> plus its street address, with the full given name required, not just the initial.{" "}
        <strong>
          {count(PRECISION_COUNTS.plausible)} of {count(PRECISION_COUNTS.sampled)}
        </strong>{" "}
        plausibly belong to one person: <strong>{percent(PRECISION_RATE, 2)}</strong>, 95% interval{" "}
        {percent(PRECISION_INTERVAL[0], 1)} to {percent(PRECISION_INTERVAL[1], 1)}. This is a different denominator and a
        different question from recall, and it is not a correction to the {percent(RATE, 1)}. The strictest reading —
        the full name resolving to exactly one address, no homonym spread — is {percent(SINGLE_ADDRESS_PRECISION, 1)} (
        {count(PRECISION.sensitivity.singleAddress.plausible)} of {count(PRECISION_COUNTS.sampled)}), a floor.
      </p>

      <table>
        <thead>
          <tr>
            <th scope="col">measurement</th>
            <th scope="col">value</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>names screened</td>
            <td>
              <strong>{count(COUNTS.denominator)}</strong>
            </td>
          </tr>
          <tr>
            <td>names with at least one matching record</td>
            <td>
              <strong>{count(COUNTS.hits)}</strong>
            </td>
          </tr>
          <tr>
            <td>names with no matching record</td>
            <td>{count(COUNTS.misses)}</td>
          </tr>
          <tr>
            <td>recall rate &mdash; {RECALL_LABEL}</td>
            <td>
              <strong>{percent(RATE, 2)}</strong> ({count(COUNTS.hits)} of {count(COUNTS.denominator)})
            </td>
          </tr>
          <tr>
            <td>recall 95% Wilson interval</td>
            <td>
              {percent(INTERVAL[0], 1)}–{percent(INTERVAL[1], 1)}
            </td>
          </tr>
          <tr>
            <td>precision &mdash; {PRECISION_LABEL}</td>
            <td>
              <strong>{percent(PRECISION_RATE, 2)}</strong> ({count(PRECISION_COUNTS.plausible)} of{" "}
              {count(PRECISION_COUNTS.sampled)} sampled)
            </td>
          </tr>
          <tr>
            <td>precision 95% Wilson interval</td>
            <td>
              {percent(PRECISION_INTERVAL[0], 1)}–{percent(PRECISION_INTERVAL[1], 1)}
            </td>
          </tr>
          <tr>
            <td>precision sample (recalled names, seed)</td>
            <td>
              {count(PRECISION_COUNTS.sampled)} of {count(PRECISION.sample.frameSize)}, seed <code>{PRECISION.sample.seed}</code>
            </td>
          </tr>
          <tr>
            <td>city-qualified subset (the matching record also carries a usable city)</td>
            <td>
              {percent(CITY_QUALIFIED_RATE, 2)} ({count(COUNTS.cityQualifiedHits)} of {count(COUNTS.denominator)};{" "}
              {percent(CITY_QUALIFIED_INTERVAL[0], 1)}–{percent(CITY_QUALIFIED_INTERVAL[1], 1)})
            </td>
          </tr>
          <tr>
            <td>exact given-name subset (a conservative floor: a record carrying only initials cannot match)</td>
            <td>
              {percent(EXACT_GIVEN_RATE, 2)} ({count(COUNTS.exactGivenHits)} of {count(COUNTS.denominator)};{" "}
              {percent(EXACT_GIVEN_INTERVAL[0], 1)}–{percent(EXACT_GIVEN_INTERVAL[1], 1)})
            </td>
          </tr>
        </tbody>
      </table>

      <h3>The file, its metadata, and the page that links it</h3>

      <ul>
        <li>
          <strong>File:</strong>{" "}
          <a href={SOURCE.url} rel="noopener">
            {SOURCE.fileName}
          </a>{" "}
          — {bytesLabel(SOURCE.bytes)}, {count(SOURCE.dataRows)} data rows, {SOURCE.columns} columns.
        </li>
        <li>
          <strong>Columns used:</strong> {SOURCE.columnsUsed.join(", ")}.
        </li>
        <li>
          <strong>Published:</strong> {SOURCE.publishedDate} — {SOURCE.publishedDateEvidence}. Fetched {SOURCE.fetchedAt}.
        </li>
        <li>
          <strong>SHA-256:</strong> <code>{shortHash(SOURCE.sha256)}</code>, so a different file is detectable.
        </li>
        <li>
          <strong>Linked from:</strong>{" "}
          <a href={SOURCE.linkingPage} rel="noopener">
            {SOURCE.linkingPage}
          </a>
          , the state&rsquo;s data-portal page whose download control points at this exact CSV.
        </li>
        <li>
          <strong>Records the parser could not fully read:</strong> {count(SOURCE.malformedRows)} of {count(SOURCE.dataRows)} carry a
          stray quote in an address field. They are counted and their owner name is still matched; their city and amount are
          reported as unknown rather than guessed.
        </li>
      </ul>

      <h3>Where the 1,000 names came from</h3>

      <p>
        The names are a <strong>neutral population</strong>, drawn independently of Oklahoma&rsquo;s file: US Census 2010
        surnames weighted by how many people carry each one, and US Census 1990 given names weighted by frequency, combined
        at 50/50 across the female and male lists. The draw is weighted sampling without replacement keyed by seed{" "}
        <code>{SAMPLE.seed}</code>, so the same sources and seed reproduce the same 1,000 names; the derivation, the source
        URLs, their SHA-256 hashes and the byte sizes are committed in <code>data/r704/neutral-names.json</code> and printed
        with the measurement. A name was not chosen because it matched.
      </p>

      <h3>Amounts, by band</h3>

      <p>{BAND_BASIS} A name can match several unrelated records — the median hit name matched{" "}
        {count(MATCHED_ROWS.medianPerHitName)} rows — so the band uses the largest single record, not a sum that would read
        as one person&rsquo;s property.
      </p>

      <table>
        <thead>
          <tr>
            <th scope="col">largest matched record</th>
            <th scope="col">hit names</th>
            <th scope="col">share of the {count(COUNTS.hits)} hits</th>
          </tr>
        </thead>
        <tbody>
          {BANDS.map((band) => (
            <tr key={band.id}>
              <td>{band.label}</td>
              <td>{count(band.names)}</td>
              <td>{percent(band.names / COUNTS.hits, 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p>
        <strong>What this does to the {HIT_RATE.lowPercent}–{HIT_RATE.highPercent}% input.</strong> It{" "}
        {PRICE_ASSUMPTION_STATUS} Recall at {percent(RATE, 1)} measures whether a name returns a record; precision at{" "}
        {percent(PRECISION_RATE, 1)} measures how many of those returned records carry the full name plus a usable city
        and address, and even that is a name-to-address corroboration, not a claim probability.{" "}
        <strong>{PRICE_ASSUMPTION_UNTESTED}</strong> Neither figure moves the band.
      </p>

      <h2>What would settle the 1–5%</h2>

      <p>
        A claim-probability measurement: of the people screened, how many actually own property the file can be tied to.
        That needs a query-side identifier — an address, a city, a date of birth — matched to the file&rsquo;s owner
        record, then a verified claim outcome. Name alone cannot produce it, and the bulk file does not carry the query
        side of that join. Until then the band keeps its assumption, and the measured recall and precision sit beside it
        rather than in place of it. This is the distinction the earlier version of this page asked for: &ldquo;the name is
        in the file&rdquo; is not &ldquo;this is the owner&rdquo;, and even &ldquo;this record carries an address&rdquo; is
        not &ldquo;this person owns unclaimed property&rdquo;.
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
          <strong>Not checked:</strong> other states&rsquo; caps. Florida is the state whose statute was read for this page; a
          10% state and a 30% state would imply different prices, and no comparable page exists here for any other state. That
          is a gap on the record, not a claim that Florida is typical.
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
