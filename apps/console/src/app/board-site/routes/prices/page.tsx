import type { Metadata } from "next";
import Link from "next/link";
import { RoutePriceTable } from "@/components/board-site/RoutePriceTable";
import { ATLAS_ROUTE_PRICES, countLabel } from "@/lib/atlas-route-prices";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

export const dynamic = "force-static";

const page = BOARD_PAGES.find((entry) => entry.path === "/routes/prices")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    url: boardUrl(page.path),
    siteName: "402board",
    title: page.title,
    description: page.description,
    images: [{ url: "/board-brand/mark-square.svg", alt: "402board" }],
  },
};

/**
 * `/routes/prices` — the atlas reads `x-payment-info` from each route's document and keeps the 402 challenge as the
 * authority for pay/deny (#1326 / R428). Every row shows the document price beside the challenge price; a
 * disagreement sorts first and is flagged; raw-unit challenge amounts convert by their asset's decimals, never by a
 * blanket /1e6.
 */
export default function RoutePricesPage() {
  const snapshot = ATLAS_ROUTE_PRICES;
  const { source, population } = snapshot;
  const answered402 = population.probeStatus["402"] ?? 0;
  const solanaRows = snapshot.rows.filter(
    (row) =>
      typeof row.challengeNetwork === "string" &&
      row.challengeNetwork.startsWith("solana:") &&
      row.challengePrice !== null,
  );

  return (
    <main className="board bs-page bs-price-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/">← 402board</Link>
        </p>
        <h1>Document price vs 402 challenge</h1>
        <p>
          The atlas reads the price an OpenAPI operation declares in <code>x-payment-info</code>, probes the route&apos;s
          paid endpoint for its 402 challenge, and records both. The <strong>402 challenge is the authority</strong> for
          pay/deny; the document price is for discovery and sorting only.
        </p>
      </header>

      <p className="bs-callout" data-authority-note>
        <strong>The challenge is the authority.</strong> {snapshot.authority}
      </p>

      <dl className="bs-price-summary" data-price-summary>
        <div>
          <dt>OpenAPI documents read</dt>
          <dd>
            {countLabel(source.documentsRead)}
            <span className="bs-price-summary-sub">
              {countLabel(source.documentsParsed)} parsed from the unread-host sample
            </span>
          </dd>
        </div>
        <div>
          <dt>Documents with x-payment-info</dt>
          <dd>
            {countLabel(source.documentsWithXPaymentInfo)}
            <span className="bs-price-summary-sub">of {countLabel(source.documentsRead)} documents</span>
          </dd>
        </div>
        <div>
          <dt>Marked operations</dt>
          <dd>
            {countLabel(source.markedPaths)}
            <span className="bs-price-summary-sub">
              across {countLabel(source.documentsWithAnyX402Mark)} documents with any x402 mark
            </span>
          </dd>
        </div>
        <div>
          <dt>Routes probed</dt>
          <dd>
            {countLabel(source.probedPaths)}
            <span className="bs-price-summary-sub">
              {countLabel(answered402)} answered 402; {countLabel(population.noChallenge)} did not
            </span>
          </dd>
        </div>
        <div>
          <dt>Document price and challenge price</dt>
          <dd>
            {countLabel(population.withBothPrices)}
            <span className="bs-price-summary-sub">
              {countLabel(population.agrees)} agree · {countLabel(population.disagrees)} disagree
            </span>
          </dd>
        </div>
        <div>
          <dt>Challenge price, no document price</dt>
          <dd>
            {countLabel(population.challengeWithoutDocPrice)}
            <span className="bs-price-summary-sub">of {countLabel(answered402)} 402 answers still carry a challenge price</span>
          </dd>
        </div>
      </dl>

      <section className="bs-section" aria-labelledby="how-prices-heading">
        <h2 id="how-prices-heading">How the two prices are read</h2>
        <div className="bs-prose">
          <ul>
            <li>
              <strong>Document price.</strong> Read from the operation&apos;s canonical{" "}
              <code>x-payment-info.price.amount</code> when the mode is fixed and the currency is USD (or USDC). The raw
              amount the document wrote is kept beside it. A non-standard shape, a dynamic/tiered mode or a mark with no
              amount declares no document price — no number is invented from it.
            </li>
            <li>
              <strong>Challenge price.</strong> Read from the 402 response&apos;s <code>accepts[]</code> atomic amount
              and converted to USD using <em>that asset&apos;s decimals</em> — Solana USDC by 6, SOL by 9, an 18-decimal
              token by 18 — never by a blanket division by 1e6. An asset whose decimals are unknown stays unconverted
              rather than guessed. The challenge supplies the asset and network the document does not.
            </li>
            <li>
              <strong>Agreement.</strong> Compared exactly as decimal values. A missing document price is not a
              disagreement: the 402 challenge still supplies the price. A real disagreement is shown at the top and
              flagged in its row, never hidden.
            </li>
          </ul>
        </div>
        {solanaRows.length > 0 ? (
          <div className="bs-prose bs-price-raw-note" data-raw-unit-note>
            <p>
              <strong>Raw-unit conversion in this sample.</strong> {countLabel(population.solanaConverted)} Solana
              challenge amounts were converted by their asset&apos;s decimals, not by a network guess:
            </p>
            <ul className="bs-price-raw-list">
              {solanaRows.map((row) => (
                <li key={`${row.host}${row.path}`}>
                  <code>
                    {row.challengePriceRaw} → {row.challengePriceText}
                  </code>{" "}
                  for <code>{row.path}</code> ({row.challengeAssetSymbol ?? "asset"}, {row.challengeDecimals} decimals).
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <RoutePriceTable snapshot={snapshot} />

      <p className="bs-prose bs-routes-foot">
        Source: {source.name} — {source.note} Captured {snapshot.capturedOn}. The raw capture is committed at{" "}
        <code>scripts/fixtures/atlas-route-prices.json</code> and the derived snapshot at{" "}
        <code>apps/console/src/lib/atlas-route-prices.generated.json</code>. This is a read-only price sample, not a
        settlement or a live check; <Link href="/method">how attribution works →</Link>
      </p>
    </main>
  );
}
