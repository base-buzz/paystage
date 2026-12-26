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

function observedSentence(row: Ax1LadderRow): string {
  const parts = Object.entries(row.observedAtWindowStart)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .map(([level, count]) => `${level} ${formatInt(Number(count))}`);
  return `${parts.join(" · ")} (${formatInt(row.walletsAtLevelAtStart)} of ${formatInt(row.wallets)} wallets at ${row.level})`;
}

export function Ax1PayeeNote() {
  const a = AX1_PRICES;
  return (
    <section
      className="bs-section"
      aria-labelledby="ax1-prices-heading"
      data-ax1-payee-note={AX1_PAYEE}
      data-ax1-list-price={a.listPriceUsd}
      data-ax1-ladder-documented="false"
    >
      <h2 id="ax1-prices-heading">AX1 Verdict price ladder — inferred, not documented</h2>
      <p className="bs-callout" data-ax1-list-price-beside>
        <strong>{a.labels.list}:</strong> the $0.02 list price is documented. Beside it, the four effective
        Verdict prices are <strong>$0.02 at K0, $0.0195 at K1, $0.019 at K2 and $0.0185 at K3</strong> (Key
        thresholds 0 / 750 / 7,500 / 60,000 $AX1) — {a.labels.basis}. <strong>The discount is undocumented.</strong>
      </p>
      <p className="bs-prose">{a.labels.statement}</p>
      <dl className="bs-kv" data-ax1-price-ladder>
        {AX1_PRICES.priceLadder.map((row) => (
          <div
            key={row.level}
            data-ax1-level={row.level}
            data-ax1-effective-price={row.effectivePriceUsd}
            data-ax1-documented={row.documented ? "true" : "false"}
            data-ax1-inferred="true"
          >
            <dt>
              {row.level} · {formatAx1Usd(row.effectivePriceUsd)}
            </dt>
            <dd>
              <strong>
                {row.level} ≥{row.thresholdLabel} $AX1 → {row.discountPct}% step →{" "}
                {formatAx1Usd(row.effectivePriceUsd)} effective Verdict price
              </strong>
              <span className="bs-seller-meta">
                {" "}
                vs {formatAx1Usd(row.listPriceUsd)} list price · Weekly scored-run cap{" "}
                {row.weeklyScoredRunCapLabel} · window-start $AX1 balances: {observedSentence(row)}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="bs-prose" data-ax1-k0-caveat>
        {k0InDiscountedGroupCaveat()}
      </p>
      <h3 id="ax1-supply-run">Supply Run outside the 449 overlap: none</h3>
      <p
        className="bs-prose"
        data-ax1-supply-run={AX1_PRICES.supplyRunOutside.answer}
        data-ax1-dust-usd={AX1_PRICES.supplyRunOutside.dustAmountUsd}
        data-ax1-supply-run-pack-usd={SUPPLY_RUN_PACK_PRICE_USD}
        data-ax1-supply-run-fee-usd={SUPPLY_RUN_FEE_USD}
        data-ax1-supply-run-run-usd={SUPPLY_RUN_RUN_PRICE_USD}
      >
        {AX1_PRICES.supplyRunOutside.statement}
      </p>
      <p className="bs-prose" data-ax1-supply-run-price>
        {supplyRunPriceSentence()}
      </p>
    </section>
  );
}
