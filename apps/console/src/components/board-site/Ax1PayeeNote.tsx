import { Fragment } from "react";
import {
  AX1_PAYEE,
  AX1_PRICES,
  SUPPLY_RUN_FEE_USD,
  SUPPLY_RUN_PACK_PRICE_USD,
  SUPPLY_RUN_RUN_PRICE_USD,
  formatAx1Usd,
  k0InDiscountedGroupCaveat,
  supplyRunPriceSentence,
  type Ax1LadderRow,
} from "@/lib/ax1-prices";

/**
 * The AX1 payee note (#1724).
 *
 * Shows the documented $0.02 Verdict list price beside the four effective Verdict prices —
 * $0.02 at K0, $0.0195 at K1, $0.019 at K2 and $0.0185 at K3 — and says they are inferred
 * from the $AX1 Key ladder (not documented). It also answers "Supply Run outside the 449":
 * none — the 29 Clash-only payers are $0.001 dust and 1 single-pack wallet is outside AX1.
 */

const formatInt = (value: number) => value.toLocaleString("en-US");

/** Keep short tokens such as $AX1 whole; long words (the full wallet address) still wrap when they cannot fit. */
const keepTokens = { overflowWrap: "break-word" } as const;

function observedSentence(row: Ax1LadderRow): string {
  const parts = Object.entries(row.observedAtWindowStart)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .map(([level, count]) => `${level} ${formatInt(Number(count))}`);
  return `${parts.join(" · ")} (${formatInt(row.walletsAtLevelAtStart)} of ${formatInt(row.wallets)} wallets at ${row.level})`;
}

export function Ax1PayeeNote() {
  const a = AX1_PRICES;
  const supplyAddress = a.supplyRunOutside.packWalletsOutsideAx1[0] ?? null;
  const supplyStatementParts = supplyAddress
    ? a.supplyRunOutside.statement.split(supplyAddress)
    : [a.supplyRunOutside.statement];
  return (
    <section
      className="bs-section"
      aria-labelledby="ax1-prices-heading"
      data-ax1-payee-note={AX1_PAYEE}
      data-ax1-list-price={a.listPriceUsd}
      data-ax1-ladder-documented="false"
    >
      <h2 id="ax1-prices-heading">AX1 Verdict price ladder — inferred, not documented</h2>
      <p className="bs-callout" data-ax1-list-price-beside style={keepTokens}>
        <strong>{a.labels.list}:</strong> the $0.02 list price is documented. Beside it, the four effective
        Verdict prices are <strong>$0.02 at K0, $0.0195 at K1, $0.019 at K2 and $0.0185 at K3</strong> (Key
        thresholds 0 / 750 / 7,500 / 60,000 $AX1) — {a.labels.basis}. <strong>The discount is undocumented.</strong>
      </p>
      <p className="bs-prose" style={keepTokens}>{a.labels.statement}</p>
      <p className="bs-prose" data-ax1-attribution style={keepTokens}>
        The owner→agent link is a <strong>funding trace</strong>, not the price: funding does not set the price —
        the tier is per paying wallet, and the paying wallet&apos;s own $AX1 balance sets the K level.
      </p>
      <dl className="bs-kv" data-ax1-price-ladder>
        {AX1_PRICES.priceLadder.map((row) => (
          <div
            key={row.level}
            data-ax1-level={row.level}
            data-ax1-effective-price={row.effectivePriceUsd}
            data-ax1-documented={row.documented ? "true" : "false"}
            data-ax1-inferred="true"
            style={{ alignItems: "baseline" }}
          >
            <dt>
              {row.level} · {formatAx1Usd(row.effectivePriceUsd)}
            </dt>
            <dd>
              <strong>
                {row.level} ≥{row.thresholdLabel} $AX1 → {row.discountPct}% step →{" "}
                {formatAx1Usd(row.effectivePriceUsd)} effective Verdict price
              </strong>
              <div className="bs-seller-meta">
                vs {formatAx1Usd(row.listPriceUsd)} list price · Weekly scored-run cap{" "}
                {row.weeklyScoredRunCapLabel} · window-start $AX1 balances: {observedSentence(row)}
              </div>
            </dd>
          </div>
        ))}
      </dl>
      <p className="bs-prose" data-ax1-k0-caveat style={keepTokens}>
        {k0InDiscountedGroupCaveat()}
      </p>
      <h3 id="ax1-supply-run">Supply Run outside the 449 overlap: none</h3>
      <p
        className="bs-prose"
        style={keepTokens}
        data-ax1-supply-run={AX1_PRICES.supplyRunOutside.answer}
        data-ax1-dust-usd={AX1_PRICES.supplyRunOutside.dustAmountUsd}
        data-ax1-supply-run-pack-usd={SUPPLY_RUN_PACK_PRICE_USD}
        data-ax1-supply-run-fee-usd={SUPPLY_RUN_FEE_USD}
        data-ax1-supply-run-run-usd={SUPPLY_RUN_RUN_PRICE_USD}
      >
        {supplyStatementParts.map((part, i) => (
          <Fragment key={i}>
            {part}
            {supplyAddress && i < supplyStatementParts.length - 1 ? (
              <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "12px" }}>
                {supplyAddress}
              </span>
            ) : null}
          </Fragment>
        ))}
      </p>
      <p className="bs-prose" data-ax1-supply-run-price style={keepTokens}>
        {supplyRunPriceSentence()}
      </p>
    </section>
  );
}
