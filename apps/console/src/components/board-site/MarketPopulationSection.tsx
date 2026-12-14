import {
  MARKET_POPULATION,
  MARKET_POPULATION_WINDOW,
  formatMarketCount,
} from "@/lib/market-population";

/**
 * The market population on the method note (#1144 / R339).
 *
 * The addressable denominator is the one number this section exists to publish: 4,122 hosts decoded
 * a payee in the 2026-12-06 sweep, and the 2026-12-13 re-probe of the 128 402-without-payee hosts
 * recovered 50 more after following redirects. It reads the generated record so the page cannot
 * hardcode a number that a re-sweep has moved.
 */
export function MarketPopulationSection() {
  const p = MARKET_POPULATION;
  const basis = p.addressableBasis;
  const breakdown = basis.breakdown ?? {};
  return (
    <section className="bs-section" aria-labelledby="market-population" data-market-population-section>
      <h2 id="market-population">The market population</h2>
      <p className="bs-prose">
        The {MARKET_POPULATION_WINDOW} host sweep measured the market. The corrected addressable denominator is{" "}
        <strong data-market-population="addressable">{formatMarketCount(p.addressable)}</strong> host listings whose
        payment challenge names a payee: {formatMarketCount(basis.sweepWithPayee)} decoded a <code>payTo</code> in the{" "}
        {MARKET_POPULATION_WINDOW} sweep, and {formatMarketCount(basis.recoverable)} of the{" "}
        {formatMarketCount(basis.reprobed)} hosts that answered 402 without a payee were recovered by re-probing the
        current path with redirects followed on {p.reprobeWindow ?? "the re-probe date"}. Every share names its own
        denominator and window.
      </p>
      <dl className="bs-kv">
        <div data-market-definition="probed">
          <dt>Probed</dt>
          <dd>
            <strong>{formatMarketCount(p.probed)}</strong> host listings — every host the {MARKET_POPULATION_WINDOW}{" "}
            sweep called, whether or not it answered.
          </dd>
        </div>
        <div data-market-definition="answered402">
          <dt>Answered 402</dt>
          <dd>
            <strong>{formatMarketCount(p.answered402)}</strong> host listings answered HTTP 402 with an x402 payment
            challenge. The {formatMarketCount(p.never402)} that never answered are outside this denominator.
          </dd>
        </div>
        <div data-market-definition="realPayee">
          <dt>Real payee</dt>
          <dd>
            <strong>{formatMarketCount(p.realPayee)}</strong> host listings decoded a non-zero <code>payTo</code> in
            the sweep ({formatMarketCount(p.withPayee)} decoded any <code>payTo</code>; the {p.zeroAddresses.length}{" "}
            zero-address hosts, {p.zeroAddresses.join(" and ")}, are excluded).
          </dd>
        </div>
        <div data-market-definition="addressable">
          <dt>Addressable</dt>
          <dd>
            <strong>{formatMarketCount(p.addressable)}</strong> host listings — {formatMarketCount(basis.sweepWithPayee)}{" "}
            with a decoded payee in the {MARKET_POPULATION_WINDOW} sweep plus{" "}
            {formatMarketCount(basis.recoverable)} recovered of {formatMarketCount(basis.reprobed)} null-payee 402 hosts
            on {p.reprobeWindow ?? "the re-probe date"}.
          </dd>
        </div>
      </dl>
      <p className="bs-prose" data-market-reprobe-breakdown>
        Of the {formatMarketCount(basis.reprobed)} re-probed hosts: {formatMarketCount(basis.recoverable)} recoverable —{" "}
        {formatMarketCount(breakdown.addressPresentOnFirstPass ?? 0)} had an address present on the first pass,{" "}
        {formatMarketCount(breakdown.recoveredAfterRedirect ?? 0)} served a correct challenge at the redirected URL,
        and {formatMarketCount(breakdown.recoveredFromErrorPage ?? 0)} had an address in an error page;{" "}
        {formatMarketCount(basis.stillWithoutPayee)} still answer 402 without an address;{" "}
        {formatMarketCount(basis.noLonger402)} no longer serve a 402 challenge. {p.caveat}
      </p>
    </section>
  );
}
