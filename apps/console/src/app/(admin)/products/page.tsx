import type { Metadata } from "next";
import Link from "next/link";

import "../../landing.css";
import { countProspects } from "@/lib/prospects-query";
import {
  CATEGORY_PRODUCTS,
  DATASETS,
  DATASET_COUNT,
  PAYING_AGENTS,
  PLAN_SOURCE,
  PRODUCTS,
  categoriesForProduct,
  type DatasetStatus,
} from "@/lib/product-sources";

/**
 * `/products` — the four x402 data endpoints in the plan, and the source → product pipeline.
 *
 * Every product fact comes from `lib/product-sources.ts`, a transcription of the internal PLAN.md
 * (prepared 2026-12-15) so this page never reads a file outside the repo at request time. The
 * pipeline strip's four counts each link to their list; the source chips are the reverse edge of
 * the committed category → product map on `/prospects`.
 *
 * Not a conversion-rate chart: with 0 calls that would be a chart of nothing. Not a merge with
 * Sellers: Sellers is the market's measured demand; this page is our own supply pipeline.
 */
export const metadata: Metadata = {
  title: "Products",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

function statusLabel(status: DatasetStatus): string {
  switch (status) {
    case "on-disk":
      return "on disk";
    case "partial":
      return "on disk · partial";
    case "missing":
      return "missing";
    case "excluded":
      return "excluded";
    case "optional":
      return "optional";
  }
}

function NotLiveCell({ kind }: { kind: "calls" | "agents" }) {
  const content = (
    <>
      <span aria-hidden="true">—</span>
      <span className="visually-hidden">not measured — product is not live</span>
    </>
  );
  return kind === "calls" ? (
    <td data-calls="" data-label="Calls 7d">
      {content}
    </td>
  ) : (
    <td data-agents="" data-label="Paying agents 7d">
      {content}
    </td>
  );
}

export default async function ProductsPage() {
  const liveSourceCount = await countProspects();
  // Local screenshot mode matches the existing admin fixture flag (lib/admin-fixtures.ts), without
  // letting a production build ever take this branch.
  const fixtureMode = process.env.NODE_ENV !== "production" && process.env.ADMIN_FIXTURES === "1";
  const sourceCount = fixtureMode ? 106 : liveSourceCount;
  const mappedCategories = Object.keys(CATEGORY_PRODUCTS).length;

  return (
    <main>
      <h1 className="admin-title">
        Products <span className="admin-title-note">{PRODUCTS.length} of 10 · plan</span>
      </h1>
      <p className="admin-lead">
        The four x402 data endpoints we are building, from the 106 researched sources through the 16 datasets on disk. Each product&apos;s
        source chips open the filtered prospects table; each prospect&apos;s <strong>Feeds</strong> chip opens its product here.
      </p>
      <p className="admin-meta">
        Plan: <code>{PLAN_SOURCE.file}</code> (prepared {PLAN_SOURCE.preparedOn}). Scope is provisional — {PLAN_SOURCE.scope}. The plan&apos;s
        own rule: ship deterministic, sourced facts first; any risk score carries its inputs, weights and snapshot date and is labelled a model
        output, not a fact.
      </p>

      <section className="admin-card admin-card-pad" aria-label="Pipeline" data-pipeline style={{ marginBottom: "var(--admin-gap-4)" }}>
        <h2 className="admin-section">Pipeline counts</h2>
        <ol
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "var(--admin-gap-2)",
            margin: 0,
            padding: 0,
            listStyle: "none",
            fontSize: "var(--admin-fs-body)",
          }}
        >
          <li>
            <Link href="/prospects" data-pipeline-step="sources">
              <strong>{sourceCount}</strong> sources
            </Link>
          </li>
          <li aria-hidden="true" className="admin-meta" style={{ margin: 0 }}>→</li>
          <li>
            <a href="#datasets" data-pipeline-step="datasets">
              <strong>{DATASET_COUNT}</strong> datasets
            </a>
          </li>
          <li aria-hidden="true" className="admin-meta" style={{ margin: 0 }}>→</li>
          <li>
            <a href="#products" data-pipeline-step="products">
              <strong>{PRODUCTS.length}</strong> products
            </a>
          </li>
          <li aria-hidden="true" className="admin-meta" style={{ margin: 0 }}>→</li>
          <li>
            <Link href="/dashboard?tab=money" data-pipeline-step="paying-agents">
              <strong>{PAYING_AGENTS}</strong> paying agents
            </Link>
          </li>
        </ol>
        <p className="admin-meta" style={{ margin: "var(--admin-gap-2) 0 0" }}>
          Counts are a pipeline, not a funnel chart: {sourceCount} researched sources feed {DATASET_COUNT} datasets on disk, which feed{" "}
          {PRODUCTS.length} planned products, and {PAYING_AGENTS} paying agents today because none is live. The {mappedCategories} mapped
          categories include every category the 106 prospects actually carry; the blanks show <code>—</code>.
        </p>
      </section>

      <section id="products" className="admin-card" style={{ overflowX: "auto" }}>
        <h2 className="admin-section">The four products</h2>
        <p className="admin-meta">Four planned endpoints; calls and paying agents stay — until live.</p>
        <table className="admin-table" data-mobile-card>
          <caption className="visually-hidden">
            The four planned x402 data endpoints: path, buyer, input and output, price, state, source-category chips, datasets with licences,
            and calls/paying agents until live
          </caption>
          <thead>
            <tr>
              <th scope="col" style={{ minWidth: "11rem" }}>Product</th>
              <th scope="col" style={{ minWidth: "8rem" }}>Buyer</th>
              <th scope="col" style={{ minWidth: "10.5rem" }}>Input → output</th>
              <th scope="col" style={{ minWidth: "6.5rem" }}>Price</th>
              <th scope="col" style={{ minWidth: "4.5rem" }}>State</th>
              <th scope="col" style={{ minWidth: "10rem" }}>Sources</th>
              <th scope="col" style={{ minWidth: "15rem" }}>Datasets on disk</th>
              <th scope="col" style={{ minWidth: "4rem" }}>Calls 7d</th>
              <th scope="col" style={{ minWidth: "6rem" }}>Paying agents 7d</th>
            </tr>
          </thead>
          <tbody>
            {PRODUCTS.map((product) => {
              const categories = categoriesForProduct(product.slug);
              return (
                <tr key={product.slug} id={product.slug} data-product={product.slug} style={{ scrollMarginTop: 72 }}>
                  <td data-label="Product">
                    <strong>{product.name}</strong>
                    <div className="admin-cell-sub">
                      <code>
                        {product.method} {product.path}
                      </code>
                    </div>
                    <div className="admin-cell-sub">{product.promise}</div>
                  </td>
                  <td data-label="Buyer">{product.buyer}</td>
                  <td data-label="Input → output">
                    <div>{product.input}</div>
                    <div className="admin-cell-sub">→ {product.output}</div>
                  </td>
                  <td data-label="Price">
                    {product.price ? (
                      product.price
                    ) : (
                      <>
                        <span aria-hidden="true">—</span>
                        <span className="visually-hidden">not priced</span>
                      </>
                    )}
                    <div className="admin-cell-sub">{product.priceNote}</div>
                  </td>
                  <td data-label="State">
                    <span className="badge" style={{ whiteSpace: "nowrap" }}>{product.state}</span>
                  </td>
                  <td data-label="Sources">
                    {categories.length === 0 ? (
                      <span className="admin-meta">—</span>
                    ) : (
                      <div className="admin-chips" style={{ margin: 0 }}>
                        {categories.map((category) => (
                          <Link
                            key={category}
                            href={`/prospects?category=${encodeURIComponent(category)}`}
                            className="admin-chip"
                            data-source-chip={category}
                            style={{ whiteSpace: "nowrap" }}
                          >
                            {category}
                          </Link>
                        ))}
                      </div>
                    )}
                  </td>
                  <td data-label="Datasets on disk">
                    <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
                      {product.datasets.map((dataset) => (
                        <li key={dataset.id} style={{ marginBottom: "var(--admin-gap-2)" }}>
                          <span style={{ fontWeight: 500 }}>{dataset.name}</span>
                          <div className="admin-cell-sub">
                            {dataset.volume} · {dataset.licence} · <strong>{statusLabel(dataset.status)}</strong>
                          </div>
                          {dataset.note ? <div className="admin-cell-sub">{dataset.note}</div> : null}
                        </li>
                      ))}
                    </ul>
                  </td>
                  <NotLiveCell kind="calls" />
                  <NotLiveCell kind="agents" />
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="admin-card" style={{ overflowX: "auto" }}>
        <h2 className="admin-section" id="datasets">
          Datasets on disk ({DATASET_COUNT})
        </h2>
        <p className="admin-meta">
          {PLAN_SOURCE.onDisk.items} manifest items, {PLAN_SOURCE.onDisk.raw} on disk (all 16 downloaded, 2026-12-15). Licences are the
          plan&apos;s own reads; 13 of 16 are still <strong>unknown</strong>, which is the plan&apos;s blocking gate. OpenSanctions is CC BY-NC
          4.0 and excluded from paid products; CourtListener bulk is Public Domain Mark 1.0; AISHub allows derived commercial work with credit
          but forbids raw AIS redistribution.
        </p>
        <table className="admin-table" data-mobile-card>
          <caption className="visually-hidden">The 16 manifest datasets on disk with size, licence and note</caption>
          <thead>
            <tr>
              <th scope="col" style={{ minWidth: "14rem" }}>Dataset</th>
              <th scope="col" style={{ minWidth: "5rem" }}>Kind</th>
              <th scope="col" style={{ minWidth: "10rem" }}>Volume</th>
              <th scope="col" style={{ minWidth: "13rem" }}>Licence / terms</th>
              <th scope="col" style={{ minWidth: "14rem" }}>Note</th>
            </tr>
          </thead>
          <tbody>
            {DATASETS.map((dataset) => (
              <tr key={dataset.id} data-dataset={dataset.id}>
                <td data-label="Dataset">
                  <strong>{dataset.name}</strong>
                  <div className="admin-cell-sub">{dataset.id}</div>
                </td>
                <td data-label="Kind">{dataset.kind}</td>
                <td data-label="Volume">{dataset.volume}</td>
                <td data-label="Licence / terms">{dataset.licence}</td>
                <td data-label="Note">{dataset.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p className="admin-meta" style={{ marginTop: "var(--admin-gap-3)" }}>
        Calls and paying agents stay <code>—</code> until a product is live and counted in <code>events</code>. The six other products from the
        operator&apos;s brief appear in no workspace file, so they get no row and no page until the full list arrives.
      </p>
    </main>
  );
}
