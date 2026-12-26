import type { Metadata } from "next";
import Link from "next/link";

import {
  MISSOURI_CAP_SENTENCE,
  MISSOURI_MATCH_CAP,
  MISSOURI_PAGES_FOR_SMITH,
  MISSOURI_PER_PAGE,
} from "@/lib/unclaimed-missouri";
import "../landing.css";
import {
  BREAK_EVEN_SECONDS_PER_STATE,
  CHOSEN_STATES,
  FAN_OUT_ROWS,
  HOSTING,
  MEASURED_PORTALS,
  MINIMUM_CHARGE_USD,
  NAMES_PER_DROPLET_MONTH,
  NAMED_RATE_IS_R68_TIMES,
  PER_STATE,
  POPULATION_SOURCE,
  SECONDS_PER_STATE,
  TOTAL,
  TOTAL_AT_R68_RATE,
  TOTAL_SHARE_OF_CEILING,
  TOTAL_SHARE_OF_FLOOR,
  TRANCHE,
  GET_STATES,
  POST_STATES,
  SESSION_STATES,
  BLOCKED_STATES,
  JS_APP_STATES,
  TRANCHES_POPULATION_SHARE,
  TRANCHE_SHARE_OF_CEILING,
  USD_PER_BROWSER_MINUTE,
  VARIANCE,
  centsFine,
  count as fanCount,
  minutes as fanMinutes,
  percent as fanPercent,
  seconds as fanSeconds,
  times as fanTimes,
  usdFine,
} from "@/lib/unclaimed-fanout";
import {
  CLASS_LABELS,
  CLASS_ORDER,
  COUNTS as UQC_COUNTS,
  MEASURED_INFERRED,
  MISSOURI_GET_URL,
  QUERY_CLASS_CSS,
  READ_AT,
  READ_DATE,
  SEED_QUERY,
  STATE_BY_NAME,
  STATES,
} from "@/lib/unclaimed-query-class";
import {
  DATASET_CLASS_LABELS,
  DATASET_READ_DATE,
  DATASETS,
  TEXAS_DATASET,
} from "@/lib/unclaimed-datasets";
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
import {
  OKLAHOMA_UNVERIFIED_ELSEWHERE,
  OPEN_DATA_ROUTE_UNMEASURED,
  PROVENANCE_ROWS,
  UNVERIFIED_ELSEWHERE,
} from "@/lib/hit-rate-provenance";
import { productClass } from "@/lib/product-names";

/** #724: this page prices the escheated-property list, the product sold as unclaimed property. */
const ESCHEATED = productClass("escheated-property");

const hostOf = (url: string) => {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
};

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
  const provenanceValue = (id: string) => PROVENANCE_ROWS.find((row) => row.id === id)?.valueDisplay ?? "not measured";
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

      <p className="text-sm leading-relaxed text-ink/70">
        <strong>Which list this is.</strong> The product is unclaimed property, and this page prices one class of list:{" "}
        <strong>{ESCHEATED.name}</strong> — {ESCHEATED.definition} That is not the same as a municipal{" "}
        <strong>uncashed cheques</strong> list, which names the payees of cheques a county issued but nobody cashed, or a{" "}
        <strong>name lookup</strong> index, which carries no amounts at all. The three names and their one-line definitions
        are on <Link href="/history">the history page</Link>.
      </p>

      <p className="text-sm leading-relaxed text-ink/70" data-missouri-cap>
        <strong>The one plain-GET lookup is capped.</strong> Missouri&rsquo;s{" "}
        <a href={MISSOURI_GET_URL} rel="noopener">
          GET results
        </a>{" "}
        return <strong>{MISSOURI_PER_PAGE} records per page</strong> and <strong>{MISSOURI_PAGES_FOR_SMITH} pages</strong>{" "}
        for a surname such as Smith: <strong>{MISSOURI_MATCH_CAP} matches</strong>, with the page stating{" "}
        <em>&ldquo;{MISSOURI_CAP_SENTENCE}&rdquo;</em>. Page 26 is empty.{" "}
        <strong>One surname search is not a full list</strong> of the state&rsquo;s records: a cap-aware prefix partition
        narrows most buckets below {MISSOURI_MATCH_CAP}, but a token that prefixes the surname (such as Sm) matches every
        Smith record, so the cap&rsquo;s tail cannot be reached and a complete list needs a bulk source.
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

      <p>
        <strong>{OKLAHOMA_UNVERIFIED_ELSEWHERE}.</strong> Oklahoma is the state this measurement was taken in, and it is not
        projected to any other: R82 scanned all 79 state portals in the NAUPA directory and found exactly one publishing an
        owner-level file, so there is no second observation to compare against. Wisconsin&rsquo;s own file is a{" "}
        <em>different measurement</em> — distinct owners as a share of the state&rsquo;s resident population, with a median of{" "}
        {provenanceValue("wi-median")} and a p90 of {provenanceValue("wi-p90")} — and it is published on{" "}
        <Link href="/price-index">the price page</Link> with its own file and date: <strong>{UNVERIFIED_ELSEWHERE}.</strong>{" "}
        That owner share and the recall and precision above are never merged into one hit rate.
      </p>

      <p data-open-data-route>
        <strong>Why there is no second state here.</strong> {OPEN_DATA_ROUTE_UNMEASURED}
      </p>

      <section
        className="uqc"
        id="unclaimed-dataset-registry"
        data-read-date={DATASET_READ_DATE}
        data-row="1954"
      >
        <style>{QUERY_CLASS_CSS}</style>
        <h2 id="dataset-access">The dataset access registry: Texas is request-only</h2>

        <p className="uqc-lead">
          The query class above describes how a state&rsquo;s public search answers. A <strong>dataset access class</strong>{" "}
          describes whether the bulk records behind that search can be downloaded at all. Each registry row states its
          access class and the date it was read. <strong>Texas&rsquo;s data is request-only</strong>, not a free file and not
          a second free observation, and the portal search is at{" "}
          <a href={TEXAS_DATASET.search_url} rel="noopener">
            ClaimItTexas.org
          </a>
          .
        </p>

        <table className="uqc-states" data-dataset-registry>
          <thead>
            <tr>
              <th scope="col">state</th>
              <th scope="col">dataset</th>
              <th scope="col">access class</th>
              <th scope="col">read</th>
              <th scope="col">what the dataset URL serves</th>
            </tr>
          </thead>
          <tbody>
            {DATASETS.map((dataset) => (
              <tr
                key={dataset.state}
                data-state={dataset.state}
                data-dataset={dataset.dataset}
                data-access-class={dataset.access_class}
                data-read-date={dataset.read_date}
                {...(dataset.state === "TX" ? { "data-texas-access-class": dataset.access_class } : {})}
              >
                <td className="uqc-state-cell" data-label="State">
                  <strong>{dataset.state_name}</strong> <code>{dataset.state}</code>
                </td>
                <td data-label="Dataset">
                  <a className="uqc-state-url" href={dataset.url} rel="noopener" title={dataset.url}>
                    {dataset.dataset}
                  </a>
                </td>
                <td data-label="Access class">
                  <span className={`uqc-badge ${dataset.access_class}`}>{dataset.access_class}</span>
                  <br />
                  <span className="uqc-note">{DATASET_CLASS_LABELS[dataset.access_class]}</span>
                </td>
                <td data-label="Read">
                  <span className="uqc-basis">{dataset.read_date}</span>
                </td>
                <td data-label="What the dataset URL serves">{dataset.access_class_reason}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="uqc-callout" data-texas-request-only>
          <h3>Texas — request-only</h3>
          <p>
            <code>{TEXAS_DATASET.dataset}</code> is a <strong>README-only blob</strong>: a{" "}
            <code>{TEXAS_DATASET.view_type}</code> view whose only blob is a {fanCount(TEXAS_DATASET.blob_bytes)}-byte README
            (<code>{TEXAS_DATASET.blob_filename}</code>); the rows API answers {TEXAS_DATASET.rows_api_status}.{" "}
            <strong>No row count or owner columns are downloadable.</strong> The dataset page says:{" "}
            <em>&ldquo;{TEXAS_DATASET.page_description}&rdquo;</em>
          </p>
          <p>
            Access is by email request to <code>{TEXAS_DATASET.request_email}</code> with these required contact details:{" "}
            {TEXAS_DATASET.required_contact_details.join(", ")}. What is sent is a {TEXAS_DATASET.delivery}, refreshed{" "}
            {TEXAS_DATASET.refresh}. The README&rsquo;s own wording is: <em>&ldquo;{TEXAS_DATASET.readme}&rdquo;</em>
          </p>
          <p className="uqc-note">
            Read <strong>{TEXAS_DATASET.read_date}</strong>. Texas law may require a private investigation company licence
            ({TEXAS_DATASET.licence_citation}) to contact Texas businesses or residents about unclaimed property.{" "}
            <strong>Texas is not a free file and not a second free observation</strong>: the portal search is at{" "}
            <a href={TEXAS_DATASET.search_url} rel="noopener">
              {TEXAS_DATASET.search_site}
            </a>
            , not a downloadable owner-level file.
          </p>
        </div>
      </section>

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

      <section className="uqc" id="unclaimed-query-class" data-read-date={READ_DATE} data-row="1560">
        <style>{QUERY_CLASS_CSS}</style>
        <h2 id="query-class">What the fan-out costs to run, priced per query class</h2>

        <p className="uqc-lead">
          The band prices an answer. Producing one means querying each state&rsquo;s search, and the 50 states do not answer
          the same way. On <time dateTime={READ_AT}>{READ_DATE}</time>, a plain GET with a browser user agent read all 50
          official state portals: <strong>{UQC_COUNTS.get} answers an owner-name query from a plain GET (Missouri)</strong>,{" "}
          <strong>{UQC_COUNTS["js-app"]} are JavaScript apps that need a browser</strong> (Wisconsin answers with no challenge;{" "}
          Arkansas and Georgia sit behind an anti-bot challenge a browser does not clear), {UQC_COUNTS.session} carry only a
          site-search form, and {UQC_COUNTS.blocked} are blocked to this client. No state is left in the POST class. That is why
          the fan-out is priced per class, not one flat per-state number.
        </p>
        <div className="uqc-chips" aria-label="Query-class summary">
          {CLASS_ORDER.map((id) => (
            <span key={id} className={`uqc-chip ${id}`}>
              <strong>{UQC_COUNTS[id]}</strong> {id}
            </span>
          ))}
        </div>
        <p className="uqc-stamp">
          Read date <strong>{READ_DATE}</strong> · measured {MEASURED_INFERRED.measured_states} / inferred{" "}
          {MEASURED_INFERRED.inferred_states} states
        </p>

        <div className="uqc-callout" data-missouri-get>
          <h3>One state answers an owner-name query from a plain GET: Missouri</h3>
          <p>
            Seeded <code>lastName=Smith</code> on {READ_DATE}: HTTP {SEED_QUERY.status}, {fanCount(SEED_QUERY.bytes)} B,
            &ldquo;Smith&rdquo; ×{SEED_QUERY.matches_case_insensitive} case-insensitive, a results page — no browser, no
            cookie.
          </p>
          <a className="uqc-url" href={MISSOURI_GET_URL} rel="noopener">
            {MISSOURI_GET_URL}
          </a>
        </div>

        <h3 id="fanout-per-class">Fan-out price per class, per name</h3>

        <p>R68 timed three state portals to a usable form:</p>

        <table>
          <thead>
            <tr>
              <th scope="col">state portal</th>
              <th scope="col">seconds to usable</th>
            </tr>
          </thead>
          <tbody>
            {MEASURED_PORTALS.map((portal) => (
              <tr key={portal.state}>
                <td>{portal.state}</td>
                <td>{portal.secondsToUsable.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <p>
          R68 adds about four seconds to fill, submit and read a result and rounds the unit to{" "}
          <strong>{fanSeconds(SECONDS_PER_STATE)} seconds per state per name</strong>. A browser-minute is one browser
          session running for sixty seconds. The host is a{" "}
          <a href={HOSTING.url} rel="noopener">
            {HOSTING.provider} {HOSTING.plan} Basic Droplet
          </a>
          , quoted at <strong>{usdFine(HOSTING.usdPerHour)} per hour</strong> when read on {HOSTING.readOn}. One browser
          session at a time gives <strong>{usdFine(USD_PER_BROWSER_MINUTE)} per browser-minute</strong> (
          {usdFine(HOSTING.usdPerHour)} ÷ 60 ÷ {HOSTING.concurrentBrowserSessions} session). The provider&rsquo;s billing
          rule, copied rather than paraphrased, is: &ldquo;{HOSTING.quote}&rdquo;
        </p>

        <table data-fanout-per-class>
          <thead>
            <tr>
              <th scope="col">query class</th>
              <th scope="col">states</th>
              <th scope="col">browser-minutes / name</th>
              <th scope="col">hosting cost / name</th>
              <th scope="col">status</th>
              <th scope="col">how it is priced</th>
            </tr>
          </thead>
          <tbody>
            {FAN_OUT_ROWS.map((row) => (
              <tr key={row.id} data-class-row={row.id} data-class-states={row.states}>
                <td>
                  <span className={`uqc-badge ${row.id}`}>{row.id}</span>
                  <br />
                  <span className="uqc-note">{CLASS_LABELS[row.id]}</span>
                </td>
                <td>
                  <strong>{row.states}</strong>
                </td>
                <td>
                  {row.estimate.status === "not-priced" ? "not priced" : fanMinutes(row.estimate.browserMinutes)}
                </td>
                <td>
                  {row.estimate.status === "not-priced" ? (
                    "not priced"
                  ) : row.estimate.costUsd === null ? (
                    "unverified"
                  ) : (
                    <>
                      {usdFine(row.estimate.costUsd)}{" "}
                      <span className="text-ink/60">({centsFine(row.estimate.costUsd)})</span>
                    </>
                  )}
                </td>
                <td>
                  <strong>{row.estimate.status}</strong>
                  {row.basis === row.estimate.status ? null : (
                    <>
                      <br />
                      <span className={`uqc-basis ${row.basis}`}>class {row.basis}</span>
                    </>
                  )}
                </td>
                <td>{row.note}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <p>
          The {JS_APP_STATES}-state js-app row is <strong>an extrapolation, not a measurement</strong>: three of those
          portals were timed, and the other thirty are assumed to behave like them. It comes to{" "}
          <strong>{usdFine(TOTAL.costUsd)} per name</strong> — {fanPercent(TOTAL_SHARE_OF_CEILING)} of the top of the
          band and {fanPercent(TOTAL_SHARE_OF_FLOOR)} of the bottom. A droplet kept running and fully used would answer
          about {fanCount(NAMES_PER_DROPLET_MONTH)} names a month at that rate. R68 costed the same fan-out at its
          planning rate of one cent per browser-minute: {usdFine(TOTAL_AT_R68_RATE)} per name. The named quote is{" "}
          {fanTimes(NAMED_RATE_IS_R68_TIMES)} times cheaper, so the model&rsquo;s premise that the hosting bill sets the
          margin does not survive a fetched price. What the price has to survive is coverage: a browser-rendered state
          would have to take {fanSeconds(BREAK_EVEN_SECONDS_PER_STATE)} seconds of browser time before hosting alone
          reached the top of the band.
        </p>

        <p className="uqc-note">
          Per class, not per state: {GET_STATES} GET opens no browser (Missouri, capped at 250); {JS_APP_STATES} JS apps
          are {fanMinutes(TOTAL.browserMinutes)} browser-minutes = {usdFine(TOTAL.costUsd)} per name, extrapolated from
          three timed portals and not measured on {JS_APP_STATES}. Of those {JS_APP_STATES}, <strong>Wisconsin</strong> is
          browser-addressable with no challenge (R552: ~4 s per query, 2.57 s per result page, 250-match cap, 50 rows per
          page, 5 pages) beside <strong>Missouri</strong>'s plain GET, while <strong>Arkansas</strong> (Turnstile) and{" "}
          <strong>Georgia</strong> (reCAPTCHA) issue no token to an automated browser and need a human, not a browser;
          their browser cost is unverified rather than priced as 0. {POST_STATES} states remain in the POST class,{" "}
          {SESSION_STATES} site-search-only states stay unverified because no property-lookup form was found, and{" "}
          {BLOCKED_STATES} blocked states are not priced.
        </p>

        <h3 id="state-classes">Every state, its class and the read date</h3>

        <p>
          <strong>Measured:</strong> {MEASURED_INFERRED.measured_classes.join(", ")} (
          {MEASURED_INFERRED.measured_states} states). <strong>Inferred:</strong>{" "}
          {MEASURED_INFERRED.inferred_classes.join(", ")} ({MEASURED_INFERRED.inferred_states} states).{" "}
          {MEASURED_INFERRED.rule}
        </p>

        <table className="uqc-states">
          <thead>
            <tr>
              <th scope="col">state</th>
              <th scope="col">query class</th>
              <th scope="col">basis</th>
              <th scope="col">read</th>
              <th scope="col">evidence</th>
            </tr>
          </thead>
          <tbody>
            {STATES.map((state) => (
              <tr
                key={state.state}
                data-state={state.state}
                data-query-class={state.query_class}
                data-read-date={state.read_date}
                data-basis={state.basis}
              >
                <td className="uqc-state-cell" data-label="State">
                  <strong>{state.name}</strong> <code>{state.state}</code>
                  <br />
                  <a className="uqc-state-url" href={state.url} rel="noopener" title={state.url}>
                    {hostOf(state.url)}
                  </a>
                </td>
                <td data-label="Class">
                  <span className={`uqc-badge ${state.query_class}`}>{state.query_class}</span>
                  <br />
                  <span className="uqc-note">{CLASS_LABELS[state.query_class]}</span>
                </td>
                <td data-label="Basis">
                  <span className={`uqc-basis ${state.basis}`}>{state.basis}</span>
                </td>
                <td data-label="Read">
                  <span className="uqc-basis">{state.read_date}</span>
                </td>
                <td data-label="Evidence">
                  {state.evidence}
                  {state.seed_result ? (
                    <>
                      {" "}
                      · seeded GET returns HTTP {state.seed_result.status}, {fanCount(state.seed_result.bytes)} B,
                      &ldquo;Smith&rdquo; ×{state.seed_result.matches_case_insensitive}
                    </>
                  ) : null}
                  {state.state === "MO" && state.get_url ? (
                    <>
                      <br />
                      <code className="uqc-get-url">{state.get_url}</code>
                    </>
                  ) : null}
                  {state.anti_bot.length ? (
                    <>
                      <br />
                      <span className="uqc-note">anti-bot: {state.anti_bot.join(", ")}</span>
                    </>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3>The twelve-state first tranche</h3>

        <p>
          <strong>The rule is population.</strong> The twelve states with the largest resident population in the Census
          Bureau&rsquo;s{" "}
          <a href={POPULATION_SOURCE.url} rel="noopener">
            {POPULATION_SOURCE.dataset}
          </a>
          , column <code>{POPULATION_SOURCE.column}</code>, read {POPULATION_SOURCE.readOn}. Population is the only
          per-state quantity on the record, and it sets how many names one integration can reach. The guarded ratio from
          #702 is a category-level ratio, not a per-state one, and per-state search volume is unmeasured, so neither can
          rank states. The twelve chosen hold {fanPercent(TRANCHES_POPULATION_SHARE * 100, 1)} of the national
          population.
        </p>

        <table>
          <thead>
            <tr>
              <th scope="col">state</th>
              <th scope="col">query class</th>
              <th scope="col">resident population, {POPULATION_SOURCE.column}</th>
            </tr>
          </thead>
          <tbody>
            {CHOSEN_STATES.map((state) => {
              const entry = STATE_BY_NAME.get(state.name);
              const cls = entry?.query_class ?? "session";
              return (
                <tr key={state.name}>
                  <td>{state.name}</td>
                  <td>
                    <span className={`uqc-badge ${cls}`}>{cls}</span>
                  </td>
                  <td>{fanCount(state.population)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <p>
          Priced by class the tranche holds <strong>{TRANCHE.counts["js-app"]} js-app</strong>, {TRANCHE.counts.get} get,{" "}
          {TRANCHE.counts.post} post, {TRANCHE.counts.session} site-search-only and {TRANCHE.counts.blocked} blocked
          states. At the same rate the tranche costs <strong>{usdFine(TRANCHE.costUsd)} per name</strong> (
          {centsFine(TRANCHE.costUsd)}, {fanPercent(TRANCHE_SHARE_OF_CEILING)} of the band&rsquo;s ceiling) and{" "}
          {fanMinutes(TRANCHE.browserMinutes)} browser-minutes — {TRANCHE.browserStates} browser-rendered states, not
          twelve. Twelve first is not a saving — it is a measurement: the per-state time is known for three portals and
          unknown for the other forty-seven, and a block is not a slow page.
        </p>

        <p>
          <strong>What is not measured.</strong> Per-state variance beyond those three portals is{" "}
          <strong>{VARIANCE.status}</strong>, and this page puts no number on it. R701 timed Texas at 13.4 s to a
          fillable form and then hit a browser-verification challenge at submit, so one known state is slower than the
          unit rate and one known state produced no answer. The {JS_APP_STATES}-state js-app figure is an extrapolation
          from three portals and is labelled that way wherever it appears; it is not a measured total, and no
          blocked-state or site-search-only rate is priced. The hosting number also excludes proxies, anti-bot clearance
          and engineering time. If a droplet were started and destroyed per name, the provider&rsquo;s{" "}
          {usdFine(MINIMUM_CHARGE_USD)} minimum would dominate at {centsFine(MINIMUM_CHARGE_USD)} per name.
        </p>
      </section>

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
