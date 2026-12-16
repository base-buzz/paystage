import type { Metadata } from "next";
import Link from "next/link";
import { ProductEndpointView } from "@/components/board-site/ProductEndpointView";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";
import { PRODUCT_ENDPOINTS, formatEndpointCount } from "@/lib/product-endpoints";

const page = BOARD_PAGES.find((entry) => entry.path === "/endpoints")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

/**
 * `/endpoints` — the 476 fleet products and 1,513 documented endpoints, classified by what each endpoint answered
 * (#1376). The page reads the committed probe snapshot: a 200 endpoint with no payment challenge is labelled `free`
 * (not missing a 402 and not a price), a 404 path is labelled `missing`, and a product's paid-endpoint count counts
 * only its 402 endpoints.
 */
export default function ProductsPage() {
  const { summary, measuredOn } = PRODUCT_ENDPOINTS;
  return (
    <main className="board bs-page bs-endpoint-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/">← the board</Link>
        </p>
        <h1>Products and their documented endpoints</h1>
        <p>
          {formatEndpointCount(summary.products)} products publish {formatEndpointCount(summary.documentedEndpoints)}{" "}
          documented endpoints. Each one was called once on <span className="bs-endpoint-nowrap">{measuredOn}</span>:{" "}
          <strong>{formatEndpointCount(summary.paid)}</strong> answered 402 (paid),{" "}
          <strong>{formatEndpointCount(summary.free)}</strong> answered 200 with no payment challenge (free),{" "}
          <strong>{formatEndpointCount(summary.missing)}</strong> answered 404 (missing), and{" "}
          <strong>{formatEndpointCount(summary.other)}</strong> answered something else. An endpoint that answers 200 is
          labelled <code>free</code>, never missing a 402 and never given a price; a 404 path is labelled{" "}
          <code>missing</code>, never free.
        </p>
      </header>

      <p className="bs-callout" data-endpoint-provenance>
        <strong>What the probe measured, not what the document says.</strong> The source is the dated endpoint probe of
        the {formatEndpointCount(summary.products)} products in <code>Kopachelli/x402-fleet-docs</code> (probed{" "}
        <span className="bs-endpoint-nowrap">{measuredOn}</span>). Five of the six free endpoints carry no &ldquo;free&rdquo; word in their product document;
        fleetdata&apos;s <code>/v1/portals</code> says &ldquo;free portal list&rdquo;. This view labels the answer the
        endpoint gave — it does not claim the catalogue is wrong. <Link href="/method" className="bs-endpoint-nowrap">The method →</Link>
      </p>

      <ProductEndpointView snapshot={PRODUCT_ENDPOINTS} />
    </main>
  );
}
