import type { Metadata } from "next";
import Link from "next/link";
import "../../landing.css";
import "../board.css";
import { readBoard, unavailableReason } from "@/lib/board";
import {
  ATTRIBUTION_RULE,
  BOARD_METHOD_SUMMARY,
  INDEX_UNAVAILABLE_BODY,
  STATUS,
  formatAgo,
  formatUtc,
  probePopulationSentence,
} from "@/lib/board-model";
import {
  NO_OBSERVED_SETTLEMENT,
  SETTLING_ADDRESS_KIND,
  attributionCapture,
  observedDefinition,
  settlingCounts,
  facilitatorSettlingRows,
} from "@/lib/facilitator-settling";
import { SPONSOR_ABSENCE } from "@/lib/sponsor-concentration";
import { FACILITATOR_SPLIT, facilitatorSplitHeadline } from "@/lib/facilitator-split";
import { SponsorConcentrationPanel } from "@/components/SponsorConcentrationPanel";

/**
 * `/board/method` — the method note, one click from every number on the board (#553).
 *
 * The board is only worth reading if a visitor can check what a word means and how a row got there. This page states
 * the attribution rule, prints the exact query the board runs, defines the three status words, and says what a
 * settlement is not. It reads the same `readBoard()` as the board, so the coverage figures here cannot disagree with
 * the board's.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  metadataBase: new URL("https://402board.com"),
  // `absolute`: the root layout appends "— PayStage", and this page speaks for 402board.
  title: { absolute: "How 402board attributes a settlement" },
  description:
    "The attribution rule behind 402board: one USDC transfer on Base mainnet to a payee a probed seller lists, matched by payee and price. What verified, unverified and no settlement attributed mean, and what a settlement is not.",
  alternates: { canonical: "https://402board.com/board/method" },
};

export default async function BoardMethodPage() {
  const read = await readBoard();

  return (
    <main className="board board-method-page">
      <header className="board-top">
        <div className="board-brand">
          <span className="board-wordmark">402board</span>
          <span className="board-net">our index: Base mainnet · USDC</span>
        </div>
        <span className="board-asof">
          <Link href="/board">← the board</Link>
        </span>
      </header>

      <h1>How a settlement is attributed</h1>
      <p className="board-lead">
        <strong>{BOARD_METHOD_SUMMARY}.</strong> This page is the method note: the rule, the query, the vocabulary and
        the limits. Every figure on the board comes from the query below and the committed probe snapshot, computed at
        request time.
      </p>

      <section aria-labelledby="rule">
        <h2 id="rule">The rule</h2>
        <p>{ATTRIBUTION_RULE}</p>
        <ol className="board-steps">
          <li>
            <strong>One settlement is one transfer.</strong> A row in the settlement index is a USDC{" "}
            <code>Transfer</code> (or an EIP-3009 <code>AuthorizationUsed</code> that moved USDC) on Base mainnet,
            chain id 8453, asset <code>0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913</code>, with a transaction hash.
            Nothing without a hash is a settlement on this board.
          </li>
          <li>
            <strong>The payee and the price are matched to a probed seller.</strong> We attribute the transfer to the
            seller whose <code>payTo</code> equals the transfer&apos;s recipient — where that <code>payTo</code> came
            from our checked-seller liveness and price monitor — and only when the amount equals one of the prices that seller quoted for a
            probed route. A transfer to a probed seller&apos;s address at an amount that seller never quoted still
            counts as a settlement but is shown as unattributed: we cannot tell what was bought, and guessing would
            invent a sale.
          </li>
          <li>
            <strong>No match is still a settlement.</strong> A transfer to a payee we never probed is counted as{" "}
            <em>unattributed</em> and still appears in the ticker and in the totals. It just cannot rank a seller we
            have no listing for.
          </li>
          <li>
            <strong>The windows are UTC and derived, not stored.</strong> The board and the King of the Hill replay the
            last 24 hours of rows in the query result; the Daily Sprint starts at 00:00 UTC. No counter is persisted,
            so a window can never be stale relative to the rows.
          </li>
        </ol>
      </section>

      <section aria-labelledby="query">
        <h2 id="query">The query</h2>
        <p>
          The board runs exactly this read against the <code>events</code> table that our x402 call log already writes
          — one query, no second data path:
        </p>
        <pre className="board-code">
          <code>GET /rest/v1/events?{read.query}</code>
        </pre>
        <p className="board-note">
          The same query with a different <code>ts</code> boundary is the evidence behind any single row: filter by{" "}
          <code>pay_to</code>, order by <code>ts</code> descending, and open the <code>tx_hash</code> on Basescan.
        </p>
        <p className="board-note">
          The last-hour strip on the board is a <strong>second, separate read</strong> and is not part of this query:
          it asks a public Base RPC for the USDC <code>Transfer</code> logs in the last 1,800 blocks, joins them in memory
          against the committed watched-payTo fixture, and renders a run of more than 10 transfers from one address inside
          10 seconds as one <code>×N</code> card. It is read-only chain data and never writes a payment. When the RPC
          does not answer, the strip is labelled <strong>replay, not live</strong>.
        </p>
      </section>

      <section aria-labelledby="counting-units">
        <h2 id="counting-units">The three counting units</h2>
        <p>
          A count names its unit beside the number: a <strong>resource</strong> is one advertised x402 endpoint URL, a{" "}
          <strong>host</strong> is one URL hostname (the observatory&apos;s <code>providers</code> field is a hostname
          count), and a <strong>payee</strong> is one lower-cased <code>payTo</code> address. They are never summed, and
          a resource count is never called a seller count.
        </p>
      </section>

      {/* demand-units:start */}
      <section aria-labelledby="demand-units" data-demand-units>
        <h2 id="demand-units">Demand units: account, call, token</h2>
        <p>
          A demand figure is only as good as its unit. These are three different things and they must not be added
          together or read as one wallet count.
        </p>
        <dl className="board-vocab">
          <div>
            <dt>Registered account</dt>
            <dd>
              A free sign-up on a platform. <strong>It is not a buyer</strong> and not evidence of paid demand.
              vAPI&apos;s 2026-12-14 post claims <strong>200,000 registered accounts</strong>; that is a registration
              count, not a count of paying wallets.
            </dd>
          </div>
          <div>
            <dt>Paid call</dt>
            <dd>
              A settled x402 <strong>USDC</strong> payment to a listed API — the response carries{" "}
              <code>PAYMENT-RESPONSE</code> and the client writes a receipt; search and inspect are free.{" "}
              <strong>A paid call is not by itself demand</strong>: a count can be produced by quests or by one wallet
              repeating a cheap API. A paid-call figure carries its concentration —{" "}
              <strong>unique paying wallets</strong>, <strong>top-payer share</strong>,{" "}
              <strong>median payer spend</strong> and <strong>top-listing share</strong> — and its paid volume.
            </dd>
          </div>
          <div>
            <dt>Inference token</dt>
            <dd>
              A unit of Router model inference billed to <strong>Compute</strong> (a daily USD limit from active vAPI
              stake, treasury-funded and free to the user) or to a prepaid Router balance.{" "}
              <strong>It is not a paid Call.</strong> vAPI&apos;s <strong>1B inference tokens</strong> and 178K
              inference requests are Router usage, not x402 paid demand.
            </dd>
          </div>
        </dl>
        <p className="board-note">
          <strong>The vAPI campaign as the worked example.</strong> The 2026-12-14 post claims{" "}
          <strong>200,000 registered accounts</strong>, <strong>1B inference tokens</strong> and{" "}
          <strong>+188K paid API calls</strong> in two weeks. All three are <strong>platform/campaign usage</strong>,
          not buyer demand. The Earn campaign has a <strong>1M vAPI reward pool</strong>, separate from the launch
          allocation (25% unlock, the rest linearly over six months), and no points-to-token rate, distribution formula
          or date is published. It pays points for paid-call <strong>count</strong> — monthly quests at 100, 500 or
          2,000 eligible paid Calls and badges at 10 and 50 — and{" "}
          <strong>repeated paid Calls to the same API count, also when sent from a script</strong>; calls to an API you
          listed yourself do not count.
        </p>
        <p className="board-note">
          The public Call stats (2026-12-16) put the vAPI-routed subset at{" "}
          <strong>218,556 transactions / $467.77 over 30 days ($0.00214 per call)</strong>; in 7 days that is{" "}
          <strong>4.7% of Call transactions but 0.18% of volume</strong>. One listing — <strong>LI.FI</strong> at
          $0.001 — is <strong>29,517 of 69,926 vAPI-routed 7-day calls (42.2%)</strong> and 10.0% of the routed
          volume. A sample of 5,000 LI.FI settlement rows has <strong>112 payers</strong>,{" "}
          <strong>top-10 79.8% of the calls</strong>, <strong>top payer 16.2%</strong> and{" "}
          <strong>median payer spend $0.002</strong>; the public routed unique-payer count is not published (318
          LI.FI 7-day buyers is a lower bound).{" "}
          <strong>The public Call data cannot separate the 188K from Earn quest participation.</strong>
        </p>
        <p className="board-note">
          <strong>A seller-milestone post must name its unit, paid volume and distinct paying buyers.</strong> A
          registered-account or inference-token count is not a demand figure, and the 1M vAPI pool plus the
          repeated-script-call rule are campaign mechanics, not a buyer measure.
        </p>
      </section>
      {/* demand-units:end */}

      <section aria-labelledby="vocabulary">
        <h2 id="vocabulary">The three status words</h2>
        <dl className="board-vocab">
          <div>
            <dt>{STATUS.verified}</dt>
            <dd>
              Our probe asked this host for a resource without paying and got a correct x402 payment challenge back.
              The date beside it is the last day that happened. It is a fact about the listing, not about sales.
            </dd>
          </div>
          <div>
            <dt>{STATUS.unverified}</dt>
            <dd>
              We could not check the host: it did not answer, or answered something we do not accept as a payment
              challenge. That is our failure, and it is not a statement that the seller has closed.
            </dd>
          </div>
          <div>
            <dt>{STATUS.noSettlement}</dt>
            <dd>
              We recorded no settlement to this seller&apos;s listed payee in the window. It is a fact about our index.
              It does not mean the seller has no buyers, and it is not a verdict on the business. A seller with no
              attributed settlement is not ranked, because every board row links to a transfer.
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="facilitator-settling">
        <h2 id="facilitator-settling">The settling address beside a facilitator</h2>
        {(() => {
          const capture = attributionCapture();
          const counts = settlingCounts(facilitatorSettlingRows());
          return (
            <>
              <p>
                A settlement carries three addresses, and they are not interchangeable: the payer, the{" "}
                <code>payTo</code> that receives the money, and — on Solana — the fee sponsor in the challenge&apos;s{" "}
                <code>extra.feePayer</code>. The fee sponsor is optional and can be absent from a settlement: it
                pays the network fee in SOL gas when the settlement uses it, takes no cut of the USDC, and when it
                is absent the buyer or the payee pays the fee. Of {SPONSOR_ABSENCE.settlements} incoming USDC
                payments sampled from the active Solana payees on {SPONSOR_ABSENCE.measuredOn},{" "}
                {SPONSOR_ABSENCE.withAdvertisedSponsor} of {SPONSOR_ABSENCE.settlements} contained either advertised
                sponsor (the buyer paid the fee in {SPONSOR_ABSENCE.buyerPaidFee}, the payee in{" "}
                {SPONSOR_ABSENCE.payeePaidFee}) — {SPONSOR_ABSENCE.caveat}. Source:{" "}
                <code>{SPONSOR_ABSENCE.source}</code>. The address beside a
                facilitator on the board is {SETTLING_ADDRESS_KIND}. {observedDefinition()}
              </p>
              <p>
                {counts.observed} of the {counts.total} facilitators on the board are <strong>observed</strong> in the
                committed capture; {counts.unattributed} are <strong>unattributed</strong> and print{" "}
                <code>{NO_OBSERVED_SETTLEMENT}</code> with no address. Capture: <code>{capture.path}</code>, read{" "}
                {capture.readOn}, window {capture.from ?? "unrecorded"} to {capture.to ?? "unrecorded"}; map:{" "}
                <code>{capture.mapPath}</code>, read {capture.mapReadOn}. Absence from the capture is a gap in what we
                observed, never evidence that a facilitator has no settlement address.
              </p>
              <p data-facilitator-split-method>
                <strong>The split is a pool, not an address.</strong> {facilitatorSplitHeadline()} Source:{" "}
                <code>{FACILITATOR_SPLIT.sources.research}</code>, {FACILITATOR_SPLIT.window.label}, read{" "}
                {FACILITATOR_SPLIT.recordedOn}. Each facilitator figure states whether it is by count or by value, and a
                per-payee total sums every settler rather than quoting one settler&apos;s share.
              </p>
            </>
          );
        })()}
      </section>

      <SponsorConcentrationPanel />

      <section aria-labelledby="not">
        <h2 id="not">What a settlement is not</h2>
        <ul className="board-list">
          <li>
            <strong>Not an HTLC.</strong> There is no hashlock, timelock or escrow in the number. A settlement is the
            transfer, after the fact.
          </li>
          <li>
            <strong>Not an invoice.</strong> Nothing here records what was ordered, delivered or owed. A seller&apos;s
            revenue is not this column.
          </li>
          <li>
            <strong>Not a call count.</strong> An HTTP request that got a 402 and stayed unpaid is not a settlement.
            Calls and settlements are different measurements and this page publishes the second.
          </li>
          <li>
            <strong>Not complete.</strong> We index transfers we know about, to payees we have probed. A seller whose
            address is not in our probe is invisible to the ranking even if it is busy — a coverage gap, stated rather
            than filled.
          </li>
        </ul>
      </section>

      <section aria-labelledby="now">
        <h2 id="now">What the index holds right now</h2>
        {read.ok ? (
          <dl className="board-facts">
            <div>
              <dt>Settlements</dt>
              <dd>{read.board.index.settlements} rows in the index</dd>
            </div>
            <div>
              <dt>Last settlement</dt>
              <dd>
                {read.board.index.lastAt
                  ? `${formatUtc(read.board.index.lastAt)} (${formatAgo(read.board.now, read.board.index.lastAt)})`
                  : "none recorded"}
              </dd>
            </div>
            <div>
              <dt>Attributed in 24h</dt>
              <dd>
                {read.board.summary.attributed24h} of {read.board.summary.settlements24h} settlements in the window
              </dd>
            </div>
            <div>
              <dt>Provenance</dt>
              <dd>
                our loadgen {read.board.index.provenance["dev-loadgen"]} settlement{" "}
                {read.board.index.provenance["dev-loadgen"] === 1 ? "" : "s"} · our probe{" "}
                {read.board.index.provenance["our-probe"]} settlement{" "}
                {read.board.index.provenance["our-probe"] === 1 ? "" : "s"} · operator agent{" "}
                {read.board.index.provenance["operator-agent"]} settlement{" "}
                {read.board.index.provenance["operator-agent"] === 1 ? "" : "s"} · unknown agent{" "}
                {read.board.index.provenance["unknown-agent"]} settlement{" "}
                {read.board.index.provenance["unknown-agent"] === 1 ? "" : "s"}
              </dd>
            </div>
            <div>
              <dt>Probe snapshot</dt>
              <dd>
                {probePopulationSentence(read.board.coverage.probedSellers, read.board.coverage.probeDate)};{" "}
                {read.board.coverage.excluded.length} hostnames excluded because their listed payee is not a Base address
              </dd>
            </div>
          </dl>
        ) : (
          <p className="board-note">
            {INDEX_UNAVAILABLE_BODY} Reason: {unavailableReason(read.reason)}.
          </p>
        )}
      </section>

      <p className="board-method-links">
        <Link href="/board">← back to the board</Link>
      </p>
    </main>
  );
}
