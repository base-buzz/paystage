import { OVERLAP, TOP8_PAYEES, AX1_CLASH_OVERLAP, PAYEE_7D, R637_PROGRAM, PAIR_7D, R241 } from "@/lib/payer-overlap-top8";
import { OBSERVATORY_CAPTURE_DATE } from "@/lib/board-source";
import { SharedSellerOverlapCallout } from "@/components/board-site/SharedSellerOverlapCallout";

/**
 * R241's cross-seller payer overlap panel for the top eight payees.
 *
 * The panel renders from docs/state/r241-payer-overlap-2026-12-16.json (committed, dated
 * 2026-12-16). The check in `payer-overlap-top8.test.ts` asserts the 518/9,378 and 449/478
 * figures against that file.
 *
 * Provider grouping uses payee, not host: `console.ax1.vc` and `ax1-new.vercel.app` are one
 * seller (one Base payee); `next.moonbeam.network` and `api.bitrefill.com` are one seller.
 * `api.vapinetwork.ai` and `blockrun.ai` each expose more than one Base payee, so they are
 * more than one seller for this count.
 *
 * The ax1+clashofcoins pair is the AX1 Console Supply Run partner quest: Clash of Coins buys
 * the $0.02 `ax1-hourly-resource-pack` hourly; AX1 takes the $0.01 fee. Distinct payees
 * (0x7284D41b…299C vs 0x8b29DABD…721d), separate operators (AX1 vs Clash of Coins), one
 * agent base, not independent demand.
 */

const count = new Intl.NumberFormat("en-US");
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct1 = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });

function money2(value: number): string {
  return money.format(value);
}

function count2(value: number): string {
  return count.format(value);
}

/** The R241 read date, the capture date every figure in this panel carries. */
const R241_CAPTURED_AT = R241.at.slice(0, 10);

/**
 * Smallest money formatter for fees/packs (3 decimal places for $0.01, $0.02).
 */
function money3(value: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

export function PayerOverlapTop8() {
  return (
    <section className="board-section" aria-labelledby="payer-overlap-heading" data-payer-overlap>
      <div className="board-section-head">
        <h2 id="payer-overlap-heading">Cross-seller payer overlap — top eight payees</h2>
        <span className="board-section-sub">
          {count2(OVERLAP.overlapWallets)} of {count2(OVERLAP.totalDistinctPayers)} payers buy from more than one ·{" "}
          R241 · 7 days to {R241_CAPTURED_AT}
        </span>
      </div>

      {/* The eight — ranked by observatory `payers7d`, which is the R241 ranking unit. */}
      <p className="board-summary" data-payer-overlap-scope>
        The eight payees with the most distinct payers in the 7-day window, ranked by the
        observatory&apos;s `payers7d` — the R241 ranking unit. Two hostnames on one Base payee are
        one seller; one hostname with several Base payees is several sellers. Provider grouping is
        by payee, not host.
      </p>

      <div className="board-table-wrap">
        <table className="board-table" data-payer-overlap-table>
          <thead>
            <tr>
              <th scope="col" className="board-col-rank">#</th>
              <th scope="col">Payee</th>
              <th scope="col">Hostnames</th>
              <th scope="col" className="board-col-num">Observatory payers 7d</th>
              <th scope="col" className="board-col-num">Our payers 7d</th>
              <th scope="col" className="board-col-num">Transfers 7d</th>
              <th scope="col" className="board-col-num">USDC 7d</th>
            </tr>
          </thead>
          <tbody>
            {TOP8_PAYEES.map((payee) => (
              <tr key={payee.address} data-payer-overlap-payee={payee.address}>
                <td className="board-num board-col-rank" data-label="rank" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>{payee.rank}</td>
                <td data-label="payee" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
                  <a
                    className="board-payto"
                    href={`https://basescan.org/address/${payee.address}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={payee.address}
                  >
                    <code>{payee.addressShort}</code>
                  </a>
                  {payee.ax1SupplyRunPartner ? (
                    <>
                      {" "}
                      <span className="board-tag board-tag-axiom" data-ax1-supply-run="true">AX1 Supply Run</span>
                    </>
                  ) : null}
                </td>
                <td data-label="hostnames" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
                  <ul className="board-host-list">
                    {payee.hostnames.map((h) => (
                      <li key={h} data-host={h}>
                        <a href={`https://${h}`} rel="nofollow noopener">{h}</a>
                      </li>
                    ))}
                    {payee.additionalPayees ? (
                      <li className="board-host-list-note" data-label="note">
                        +{payee.additionalPayees.length} more Base payee{payee.additionalPayees.length > 1 ? "s" : ""}
                      </li>
                    ) : null}
                  </ul>
                </td>
                <td className="board-num board-col-num" data-label="Observatory payers 7d" data-source="observatory" data-captured-at={OBSERVATORY_CAPTURE_DATE}>
                  {count2(payee.observatoryPayers7d)}
                </td>
                <td className="board-num board-col-num" data-label="Our payers 7d" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
                  {count2(payee.ourPayers7d)}
                </td>
                <td className="board-num board-col-num" data-label="Transfers 7d" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
                  {count2(payee.ourTransfers7d)}
                </td>
                <td className="board-num board-col-num" data-label="USDC 7d" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
                  {money2(payee.ourUsd7d)}
                </td>
              </tr>
            ))}
            <tr className="board-total-row" data-payer-overlap-total>
              <td className="board-num" data-label="rank" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>—</td>
              <td data-label="payee" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>All eight · distinct payers</td>
              <td data-label="hostnames" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>8 sellername units, 11 Base payees</td>
              <td className="board-num board-col-num" data-label="Observatory payers 7d" data-source="observatory" data-captured-at={OBSERVATORY_CAPTURE_DATE}>—</td>
              <td className="board-num board-col-num" data-label="Our payers 7d" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
                <strong>{count2(OVERLAP.totalDistinctPayers)}</strong>
              </td>
              <td className="board-num board-col-num" data-label="Transfers 7d" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
                {count2(OVERLAP.totalTransfers)}
              </td>
              <td className="board-num board-col-num" data-label="USDC 7d" data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
                {money2(OVERLAP.totalUsd)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Overlap summary */}
      <p className="board-summary" data-payer-overlap-finding>
        <strong>Overlap:</strong> {count2(OVERLAP.overlapWallets)} of {count2(OVERLAP.totalDistinctPayers)} distinct payers
        ({pct1.format(OVERLAP.overlapSharePct / 100)}) paid more than one of the eight.{" "}
        {OVERLAP.byCount.filter((r) => r.payeesPaid >= 2).reduce((s, r) => s + r.wallets, 0)} paid exactly two;{" "}
        {OVERLAP.byCount.filter((r) => r.payeesPaid >= 3).reduce((s, r) => s + r.wallets, 0)} paid three or more.
        Multi-seller wallets carry {money2(OVERLAP.overlapUsd)} of {money2(OVERLAP.totalUsd)} (
        {pct1.format(OVERLAP.overlapUsdSharePct / 100)}).
      </p>

      {/* #1949 / R807: the shared 0x480cd4 row and the 6 senders paying both payees. */}
      <SharedSellerOverlapCallout />

      {/* The ax1+clashofcoins pair */}
      <div className="board-callout board-callout-axiom" data-payer-overlap-pair={AX1_CLASH_OVERLAP.ax1Payee}>
        <div className="board-callout-head">
          <h3>The ax1 + clashofcoins pair — AX1 Console Supply Run partner quest</h3>
          <span className="board-tag board-tag-axiom" data-pair="true">one agent base, not independent demand</span>
        </div>
        <p className="board-note" data-pair-description>
          {AX1_CLASH_OVERLAP.label}. Distinct payees: AX1{" "}
          <a href={`https://basescan.org/address/${AX1_CLASH_OVERLAP.ax1Payee}`} target="_blank" rel="noopener noreferrer">
            <code>{AX1_CLASH_OVERLAP.ax1Payee}</code>
          </a>
          , Clash of Coins{" "}
          <a href={`https://basescan.org/address/${AX1_CLASH_OVERLAP.clashPayee}`} target="_blank" rel="noopener noreferrer">
            <code>{AX1_CLASH_OVERLAP.clashPayee}</code>
          </a>
          . Separate operators: {AX1_CLASH_OVERLAP.ax1Operator} vs {AX1_CLASH_OVERLAP.clashOperator}.
          One agent base — the same 449 wallets buy from both — not two independent demand curves.
        </p>
        <dl className="board-kv" data-pair-stats>
          <div>
            <dt>Shared wallets</dt>
            <dd data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
              {count2(AX1_CLASH_OVERLAP.sharedWallets)} of {count2(AX1_CLASH_OVERLAP.ofTotalOverlap)} overlap wallets;{" "}
              {count2(AX1_CLASH_OVERLAP.sharedWallets)} of {count2(AX1_CLASH_OVERLAP.clashPayersTotal)} Clash payers
              ({pct1.format(AX1_CLASH_OVERLAP.clashPayersAlsoPayAx1Pct / 100)}) also pay AX1.
            </dd>
          </div>
          <div>
            <dt>AX1 side</dt>
            <dd data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
              {count2(AX1_CLASH_OVERLAP.ax1PayersAlsoPayClash)} of {count2(AX1_CLASH_OVERLAP.ax1PayersTotal)} AX1 payers
              ({pct1.format(AX1_CLASH_OVERLAP.ax1PayersAlsoPayClashPct / 100)}) also pay Clash.
            </dd>
          </div>
          <div>
            <dt>Clash-only wallets</dt>
            <dd data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>{count2(AX1_CLASH_OVERLAP.clashOnlyWallets)} Clash payers paid Clash alone; {count2(AX1_CLASH_OVERLAP.multiSellerWalletsAmongClash)} paid Clash + at least one other.</dd>
          </div>
          <div>
            <dt>Shared USD</dt>
            <dd data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>{money2(AX1_CLASH_OVERLAP.sharedUsd)}</dd>
          </div>
        </dl>
      </div>

      {/* R637 measured program */}
      <div className="board-callout board-callout-axiom" data-payer-overlap-program>
        <div className="board-callout-head">
          <h3>R637 — the measured Supply Run program</h3>
          <span className="board-tag board-tag-axiom" data-program="true">not a demand signal — a measured agent base</span>
        </div>
        <p className="board-note" data-program-description>
          The 449-wallet overlap is the Supply Run agent base. R637 re-scanned those 449 wallets over
          R241&apos;s 7-day window and joined the transfers to the Supply Run config (R453: pack $0.02,
          fee $0.01, 60-minute interval, AX1 Console partner quest for Clash of Coins).
        </p>
        <dl className="board-kv" data-program-stats>
          <div>
            <dt>Runs (7 days)</dt>
            <dd data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
              {count2(R637_PROGRAM.runs)} runs = {count2(R637_PROGRAM.clashPacks)} × $0.02 Clash packs
              ({money3(R637_PROGRAM.clashPacksUsd)}) + {count2(R637_PROGRAM.ax1Fees)} × $0.01 AX1 fees
              ({money3(R637_PROGRAM.ax1FeesUsd)}) = {money2(R637_PROGRAM.programUsd)}.
            </dd>
          </div>
          <div>
            <dt>Share of pair&apos;s 7-day volume</dt>
            <dd data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
              {money2(R637_PROGRAM.programUsd)} = {pct1.format(R637_PROGRAM.programShareOfPairPct / 100)} of the pair&apos;s{" "}
              {money2(PAIR_7D.usd7d)} combined (AX1 {money2(PAYEE_7D.ax1.usd7d)} + Clash {money2(PAYEE_7D.clash.usd7d)}).
              Split by payee: {pct1.format(R637_PROGRAM.programShareOfClashPct / 100)} of Clash&apos;s,{" "}
              {pct1.format(R637_PROGRAM.programShareOfAx1Pct / 100)} of AX1&apos;s.
            </dd>
          </div>
          <div>
            <dt>Wallets</dt>
            <dd data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
              {count2(R637_PROGRAM.walletsWithBoth)} of {count2(AX1_CLASH_OVERLAP.sharedWallets)} have both the pack and the fee;{" "}
              {count2(R637_PROGRAM.walletsRunning)} run at a {R637_PROGRAM.medianGapMinutes.toFixed(2)}-minute median gap between pack rows
              (every one of the {count2(R637_PROGRAM.walletsWithAtLeast3Packs)} wallets with ≥3 packs is 60.07–60.08 min);{" "}
              {count2(R637_PROGRAM.within5MinFeePairs)} of {count2(R637_PROGRAM.clashPacks)} packs have the AX1 fee within 5 minutes.
            </dd>
          </div>
          <div>
            <dt>Wallet kinds</dt>
            <dd data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
              {count2(R637_PROGRAM.pureProgramWallets)} pure program wallets (no other AX1, no other Clash);
              {count2(R637_PROGRAM.walletsWithOtherAx1Actions)} also buy other AX1 actions
              ({count2(R637_PROGRAM.otherAx1Transfers)} transfers / {money2(R637_PROGRAM.otherAx1Usd)} —{" "}
              {pct1.format(R637_PROGRAM.otherAx1ShareOfPairUsd / 100)} of the pair&apos;s USD).
            </dd>
          </div>
          <div>
            <dt>Caveat</dt>
            <dd data-source="settlements-index" data-captured-at={R241_CAPTURED_AT}>
              The 449&apos;s total to the pair is {money2(R637_PROGRAM.overlapWalletsTotalUsd)} —{" "}
              {money2(R637_PROGRAM.programUsd)} is the program; the rest ({money2(R637_PROGRAM.otherAx1Usd)}) is other AX1
              actions. The 449&apos;s {money2(R637_PROGRAM.overlapWalletsTotalUsd)} is{" "}
              <strong>not program demand</strong> — do not show it as such.
            </dd>
          </div>
        </dl>
      </div>

      <p className="board-note" data-payer-overlap-source>
        Source: R241 (docs/state/r241-payer-overlap-{R241_CAPTURED_AT}.json, {R241_CAPTURED_AT}) for the eight payees,
        the {count2(OVERLAP.overlapWallets)}/{count2(OVERLAP.totalDistinctPayers)} and{" "}
        {count2(AX1_CLASH_OVERLAP.sharedWallets)}/{count2(AX1_CLASH_OVERLAP.ofClashPayers)} figures, the payee 7-day totals,
        and the R637 measured program (r637Program embedded in the same R241 JSON). Window: {R241.window.fromAt} →
        {R241.window.toAt} (Base blocks {R241.window.fromBlock.toLocaleString("en-US")}–{R241.window.toBlock.toLocaleString("en-US")}).
        Payer = <code>from</code> on a Base USDC <code>Transfer</code> to the payee; a wallet can be a person, an agent or a script.
      </p>
    </section>
  );
}
