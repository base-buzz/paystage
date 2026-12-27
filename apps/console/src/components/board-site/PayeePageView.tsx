import Link from "next/link";
import { BASESCAN_ADDRESS } from "@/lib/board-model";
import { TRANSFERS_DEFINITION_CORE } from "@/lib/transfers-index";
import { PayeeLivePanel } from "@/components/board-site/PayeePanels";
import { CertifySellerAction } from "@/components/board-site/CertifySellerAction";
import type { PayeeLiveLookup } from "@/lib/payee-live";
import {
  assertPayeeFigure,
  formatCount,
  shortPayeeAddress,
  type DatedFigure,
  type PayeeProfile,
} from "@/lib/payee-page";

/**
 * The renderer for `/p/<address>` (#1164).
 *
 * `PayeeFigure` calls `assertPayeeFigure` at render time, so dropping an as-of date from any figure
 * throws before markup can be produced. Host rows carry `data-as-of` on each fact as well, and the
 * test suite scans the rendered HTML for any `data-figure` without a date.
 */
/** Break a path after `/` and `-` so narrow screens wrap at separators instead of mid-word. */
function BreakablePath({ value }: { value: string }) {
  const parts = value.split(/(?<=[\/\-])/).filter((part) => part !== "");
  return (
    <>
      {parts.map((part, index) => (
        <span key={`${index}-${part}`}>
          {part}
          <wbr />
        </span>
      ))}
    </>
  );
}

export function PayeeFigure({ figure }: { figure: DatedFigure }) {
  assertPayeeFigure(figure);
  return (
    <div className="bs-figure" data-figure={figure.id} data-as-of={figure.asOf}>
      <dt className="bs-figure-label">{figure.label}</dt>
      <dd className="bs-figure-body">
        <span className="bs-figure-value">{figure.value}</span>
        <span className="bs-figure-asof">as of {figure.asOf}</span>
        {figure.window ? <span className="bs-figure-window">{figure.window}</span> : null}
        {figure.note ? <span className="bs-figure-note">{figure.note}</span> : null}
      </dd>
    </div>
  );
}

export function PayeeProfileView({ profile, live }: { profile: PayeeProfile; live?: PayeeLiveLookup }) {
  const coverage = profile.coverage;
  const transfersFigure = profile.figures.find((figure) => figure.id === "transfers-7d");
  const topPayerFigure = profile.figures.find((figure) => figure.id === "top-payer-share");
  return (
    <main className="board bs-page bs-payee" data-payee={profile.address}>
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/sellers">← all sellers</Link>
        </p>
        <h1>Payee {shortPayeeAddress(profile.displayAddress)}</h1>
        <p className="bs-payee-address-line">
          {profile.isEvm ? (
            <a
              className="bs-payee-address"
              href={BASESCAN_ADDRESS(profile.address)}
              target="_blank"
              rel="noopener noreferrer"
            >
              {profile.displayAddress}
            </a>
          ) : (
            <code className="bs-payee-address">{profile.displayAddress}</code>
          )}
        </p>
        <p>
          One page per payee: the hosts that name this address, their advertised price, our 7-day transfer
          measurement, the top-1 payer share where it has been measured, and the earliest date we saw the
          address. Every figure prints the date it was measured. This page states facts about an address; it is
          not a reputation score.
        </p>
      </header>

      <CertifySellerAction host={profile.hosts.length === 1 ? profile.hosts[0].host : null} />

      <section
        className="bs-coverage"
        data-payee-coverage
        data-coverage-as-of={coverage.asOf}
        aria-labelledby="coverage-heading"
      >
        <h2 id="coverage-heading">Coverage of the payee map</h2>
        <p className="bs-coverage-line">
          <strong>{coverage.line}.</strong> <span className="bs-coverage-asof">as of {coverage.asOf}</span>
        </p>
        <p className="bs-coverage-note">
          {formatCount(coverage.hostsCapture)} host listings in the {coverage.captureWindow} observatory capture;
          {" "}
          {formatCount(coverage.hostsMatched)} matched the {coverage.sweepWindow} sweep&apos;s host-to-payee map, and
          {" "}
          {formatCount(coverage.hostsUnmapped)} did not. The {coverage.sweepWindow} sweep holds{" "}
          {formatCount(coverage.payeeRecordsRaw)} raw payee records across {formatCount(coverage.withPayee)} host
          listings; the corrected addressable challenge count is {formatCount(coverage.addressable)} after the{" "}
          {coverage.reprobeWindow} re-probe recovered {formatCount(coverage.recoverable)} of{" "}
          {formatCount(coverage.reprobed)} unaddressed 402 hosts. This build maps{" "}
          {formatCount(coverage.mappedPayeePages)} payee pages across the committed captures. The unaddressable
          share is not zero.
        </p>
      </section>

      <section className="bs-section" aria-labelledby="figures-heading">
        <h2 id="figures-heading">The figures and their measurement dates</h2>
        <dl className="bs-figures">
          {profile.figures.map((figure) => (
            <PayeeFigure key={figure.id} figure={figure} />
          ))}
        </dl>
        <p className="bs-prose" data-transfers-definition>
          <strong>What the 7-day transfer figure is.</strong> {TRANSFERS_DEFINITION_CORE}
        </p>
      </section>

      <section className="bs-section" aria-labelledby="hosts-heading">
        <h2 id="hosts-heading">
          Hosts ({formatCount(profile.hosts.length)})
        </h2>
        {profile.hosts.length === 0 ? (
          <p className="bs-prose">
            No swept host listing names this address. The page exists because another committed capture maps it; a
            listing that names no address is still not a payment.
          </p>
        ) : (
          <ul className="bs-host-list">
            {profile.hosts.map((host) => (
              <li className="bs-host-row" key={host.host} data-host={host.host}>
                <div className="bs-host-head">
                  <a className="bs-host-name" href={host.url} target="_blank" rel="nofollow noopener">
                    {host.host}
                  </a>
                  {host.method || host.path ? (
                    <span className="bs-host-path">
                      {host.method ?? ""}
                      {host.path ? (
                        <>
                          {" "}
                          <BreakablePath value={host.path} />
                        </>
                      ) : null}
                    </span>
                  ) : null}
                </div>
                <dl className="bs-host-facts">
                  <div className="bs-host-fact" data-host-figure="price" data-as-of={host.priceAsOf}>
                    <dt>Advertised price</dt>
                    <dd>
                      <strong>{host.priceText}</strong>{" "}
                      <span className="bs-host-asof">as of {host.priceAsOf}</span>
                      {host.priceNote ? <span className="bs-host-note">{host.priceNote}</span> : null}
                    </dd>
                  </div>
                  <div className="bs-host-fact" data-host-figure="transfers-7d" data-as-of={host.transfersAsOf}>
                    <dt>7-day transfers</dt>
                    <dd>
                      <strong>{host.transfersText}</strong>{" "}
                      <span className="bs-host-asof">as of {host.transfersAsOf}</span>
                      {host.transfersNote ? <span className="bs-host-note">{host.transfersNote}</span> : null}
                    </dd>
                  </div>
                  <div className="bs-host-fact" data-host-figure="probe" data-as-of={host.statusAsOf}>
                    <dt>Probe</dt>
                    <dd>
                      {host.status === null ? "not probed" : `HTTP ${host.status}`}{" "}
                      <span className="bs-host-asof">as of {host.statusAsOf}</span>
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="bs-section bs-prose" aria-labelledby="reading-heading">
        <h2 id="reading-heading">What this page is and is not</h2>
        <p>
          <strong>It is not a reputation score.</strong> It states facts about one address and links every
          observation to the sweep or capture that measured it. A missing figure is written as{" "}
          <em>not measured</em> or <em>not attributed</em>, never as zero.
        </p>
        <p>
          <strong>7-day transfers</strong> come from the x402 Observatory providers capture of{" "}
          {transfersFigure?.asOf ?? coverage.sweepWindow}. A host contributes its volume once, to the primary payee
          named in the challenge, and identical observations repeated across a payee&apos;s hostnames count once
          (R143). A secondary accept on a host is listed here but is not credited with that host&apos;s transfers.
        </p>
        <p>
          <strong>Top-1 payer share</strong> comes from the committed{" "}
          {topPayerFigure?.window ?? "per-payer on-chain sample"} (measured {topPayerFigure?.asOf ?? "on an unstated date"},
          #720), which measured only the top apps by income. An address outside that sample reads{" "}
          <em>not measured</em>; it is not 0%.
        </p>
        <p>
          <strong>Earliest seen</strong> is the first date the address appears in any committed capture we hold,
          not the date a seller was founded or a first payment arrived. A listing is a challenge read, not a
          payment. The coverage line above states how much countable income the payee map can address.
        </p>
        <p>
          To correct a listing, <Link href="/list">open the listing issue</Link>. The method note is on{" "}
          <Link href="/method">/method</Link>.
        </p>
      </section>

      {live ? (
        <section className="bs-section" aria-labelledby="live-heading">
          <h2 id="live-heading">Live read (separate window)</h2>
          <PayeeLivePanel lookup={live} />
        </section>
      ) : null}
    </main>
  );
}
