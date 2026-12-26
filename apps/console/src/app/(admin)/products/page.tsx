import type { Metadata } from "next";
import Link from "next/link";

import "../../landing.css";
import { loopFailureSentence, readLoopItems, type LoopItemsRead } from "@/lib/admin-loop";
import { countProspects } from "@/lib/prospects-query";
import {
  CATEGORY_PRODUCTS,
  DATASETS,
  DATASET_COUNT,
  PLAN_SOURCE,
  PRODUCTS,
  PRODUCT_EVENTS_MAX_ROWS,
  PRODUCT_EVENTS_PAGE_SIZE,
  PRODUCT_EVENTS_WINDOW_DAYS,
  categoriesForProduct,
  isProductLive,
  productEventsQuery,
  summariseProductEvents,
  type DatasetStatus,
  type Product,
  type ProductEventRow,
  type ProductLoopItem,
} from "@/lib/product-sources";
import { selectRowsStrict } from "@/lib/supabase";

/**
 * `/products` — the four x402 data endpoints in the plan, their build rows in `loop.items`, and
 * the source → product pipeline.
 *
 * Every product fact comes from `lib/product-sources.ts`, a transcription of the internal PLAN.md
 * (prepared 2026-12-15) so this page never reads a file outside the repo at request time. The
 * pipeline strip's four counts each link to their list; the source chips are the reverse edge of
 * the committed category → product map on `/prospects`.
 *
 * **Build progress is read, not typed (#2066).** Each product names the `loop.items` row it is
 * built under (`rowId`, #2054–#2057); the State column renders that row's live state from the loop
 * API `/items` read (queued/taken/proposed/pushed/closed/…) and links to `/backlog#n<rowId>`.
 * There is no pooled `state: "plan"` field, so the page cannot show a stale state that disagrees
 * with the queue. An unreadable loop source renders "not read" with the named reason, never a
 * guessed state.
 *
 * **Live calls come from `events` once the row is on main** (`pushed` or `closed`). Calls are
 * `decision in (settled, pay)` rows for the endpoint's `eventTool` in the last 7 days; paying
 * agents are distinct 40-hex `payer` addresses in those rows. Before a product is live the two
 * cells stay `—` — and a live product whose events read failed says why rather than showing zero.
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

type EventsRead =
  | { state: "ok"; rows: ProductEventRow[] }
  | { state: "not_configured" | "no_service_key" | "forbidden" | "unreachable"; rows: [] };

function eventsFailureSentence(state: Exclude<EventsRead["state"], "ok">): string {
  switch (state) {
    case "not_configured":
      return "the events table is not configured on this deployment";
    case "no_service_key":
      return "the events table needs a service key the Worker does not have";
    case "forbidden":
      return "the events table refused the read (401/403)";
    case "unreachable":
      return "the events table did not answer";
  }
}

async function readProductEvents(liveTools: readonly string[]): Promise<EventsRead> {
  if (liveTools.length === 0) return { state: "unreachable", rows: [] };
  const from = new Date(Date.now() - PRODUCT_EVENTS_WINDOW_DAYS * 86_400_000).toISOString();
  const rows: ProductEventRow[] = [];
  for (let offset = 0; ; offset += PRODUCT_EVENTS_PAGE_SIZE) {
    const result = await selectRowsStrict<ProductEventRow>("events", productEventsQuery(liveTools, from, offset));
    if (!result.ok) return { state: result.reason, rows: [] };
    rows.push(...result.rows);
    if (rows.length > PRODUCT_EVENTS_MAX_ROWS) return { state: "unreachable", rows: [] };
    if (result.rows.length < PRODUCT_EVENTS_PAGE_SIZE) break;
  }
  return { state: "ok", rows };
}

/** Development-only fixture rows: all four states visible, one live product with calls. */
const FIXTURE_LOOP_ITEMS: readonly ProductLoopItem[] = [
  { id: 2054, state: "queued", title: "Build /v1/screen/entity: entity screening" },
  { id: 2055, state: "taken", title: "Build /v1/legal/litigation-profile" },
  { id: 2056, state: "proposed", title: "Build /v1/property/underwrite" },
  { id: 2057, state: "closed", title: "Build /v1/shipping/vessel-risk" },
];

function fixtureEvents(): ProductEventRow[] {
  const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const a = "0x1111111111111111111111111111111111111111";
  const b = "0x2222222222222222222222222222222222222222";
  return [
    { ts: at(2), tool: "vessel_risk", payer: a, decision: "settled" },
    { ts: at(5), tool: "vessel_risk", payer: b, decision: "settled" },
    { ts: at(9), tool: "vessel_risk", payer: a, decision: "pay" },
    { ts: at(12), tool: "vessel_risk", payer: null, decision: "settled" },
  ];
}

function MetricCell({
  kind,
  value,
  note,
  shortNote,
}: {
  kind: "calls" | "agents";
  value: string;
  note?: string;
  shortNote?: string;
}) {
  const content =
    value === "" ? (
      <>
        <span aria-hidden="true">—</span>{" "}
        <span className="admin-cell-sub" aria-hidden="true">
          {shortNote ?? "not live"}
        </span>
        <span className="visually-hidden">{note ?? "not measured — product is not live"}</span>
      </>
    ) : (
      value
    );
  const label = kind === "calls" ? "Calls 7d" : "Paying agents 7d";
  return kind === "calls" ? (
    <td className="admin-num" data-calls={value} data-label={label}>
      {content}
    </td>
  ) : (
    <td className="admin-num" data-agents={value} data-label={label}>
      {content}
    </td>
  );
}

const PROGRESS_STATES = ["queued", "taken", "proposed", "closed"] as const;

export default async function ProductsPage() {
  const liveSourceCount = await countProspects();
  // Local screenshot mode matches the existing admin fixture flag (lib/admin-fixtures.ts), without
  // letting a production build ever take this branch.
  const fixtureMode = process.env.NODE_ENV !== "production" && process.env.ADMIN_FIXTURES === "1";
  const sourceCount = fixtureMode ? 106 : liveSourceCount;
  const mappedCategories = Object.keys(CATEGORY_PRODUCTS).length;

  const itemsRead: LoopItemsRead = fixtureMode
    ? {
        ok: true,
        generatedAt: new Date().toISOString(),
        items: FIXTURE_LOOP_ITEMS.map((item) => ({
          id: item.id,
          title: item.title ?? "",
          state: item.state,
          gate: null,
          created_at: null,
          closed_at: null,
        })),
      }
    : await readLoopItems();
  const itemsById = new Map<number, { id: number; title: string; state: string }>();
  if (itemsRead.ok) for (const item of itemsRead.items) itemsById.set(item.id, item);

  const rowStateFor = (product: Product): string | null => itemsById.get(product.rowId)?.state ?? null;
  const liveProducts = itemsRead.ok ? PRODUCTS.filter((product) => isProductLive(rowStateFor(product))) : [];
  const liveTools = liveProducts.map((product) => product.eventTool);

  let eventsRead: EventsRead;
  if (fixtureMode) {
    const fixtureRows = liveTools.length > 0 ? fixtureEvents() : [];
    eventsRead = { state: "ok", rows: fixtureRows.filter((row) => liveTools.includes(row.tool ?? "")) };
  } else if (liveTools.length === 0) {
    eventsRead = { state: "ok", rows: [] };
  } else {
    eventsRead = await readProductEvents(liveTools);
  }
  const eventSummary = summariseProductEvents(eventsRead.rows, { tools: liveTools });

  const payingAgentsValue =
    !itemsRead.ok ? "—" : liveProducts.length === 0 ? "0" : eventsRead.state === "ok" ? String(eventSummary.payingAgentsTotal) : "—";

  const payingAgentsProse =
    !itemsRead.ok
      ? `paying agents could not be counted while loop.items is unread (${loopFailureSentence(itemsRead.reason)})`
      : liveProducts.length === 0
        ? "0 paying agents today because none is live"
        : eventsRead.state === "ok"
          ? `${eventSummary.payingAgentsTotal} paying agents across the ${liveProducts.length} live product${liveProducts.length === 1 ? "" : "s"} in the last 7 days`
          : `paying agents could not be counted from events (${eventsFailureSentence(eventsRead.state)})`;

  const stateCounts = new Map<string, number>();
  if (itemsRead.ok) {
    for (const product of PRODUCTS) {
      const state = rowStateFor(product) ?? "missing";
      stateCounts.set(state, (stateCounts.get(state) ?? 0) + 1);
    }
  }
  const extraStates = [...stateCounts.keys()]
    .filter((state) => !(PROGRESS_STATES as readonly string[]).includes(state))
    .sort();
  const progressOrder = [...PROGRESS_STATES, ...extraStates];

  return (
    <main>
      <h1 className="admin-title">
        Products <span className="admin-title-note">{PRODUCTS.length} of 10 · build progress</span>
      </h1>
      <p className="admin-lead">
        The four x402 data endpoints we are building, from the 106 researched sources through the 16 datasets on disk. Each product&apos;s
        row state comes from its <code>loop.items</code> build row and links to it; each product&apos;s source chips open the filtered
        prospects table, and each prospect&apos;s <strong>Feeds</strong> chip opens its product here.
      </p>
      <p className="admin-meta">
        Plan: <code>{PLAN_SOURCE.file}</code> (prepared {PLAN_SOURCE.preparedOn}). Scope is provisional — {PLAN_SOURCE.scope}. The plan&apos;s
        own rule: ship deterministic, sourced facts first; any risk score carries its inputs, weights and snapshot date and is labelled a model
        output, not a fact.
      </p>

      <section className="admin-card admin-card-pad" aria-label="Pipeline" data-pipeline style={{ marginBottom: "var(--admin-gap-4)" }}>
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
              <strong>{payingAgentsValue}</strong> paying agents
            </Link>
          </li>
        </ol>
        <p className="admin-meta" style={{ margin: "var(--admin-gap-2) 0 0" }}>
          Counts are a pipeline, not a funnel chart: {sourceCount} researched sources feed {DATASET_COUNT} datasets on disk, which feed{" "}
          {PRODUCTS.length} products, and {payingAgentsProse}. The {mappedCategories} mapped categories include every category the 106 prospects
          actually carry; the blanks show an em dash (<code>—</code>).
        </p>
      </section>

      <h2 className="admin-section">The four products</h2>
      {itemsRead.ok ? (
        <p className="admin-meta" data-build-progress style={{ margin: "0 0 var(--admin-gap-2)" }}>
          Build progress from <code>loop.items</code>
          {itemsRead.generatedAt ? ` (read ${itemsRead.generatedAt})` : ""}:{" "}
          {progressOrder.map((state, index) => (
            <span key={state}>
              {index > 0 ? " · " : null}
              <span data-state-count={state}>
                {state} <strong>{stateCounts.get(state) ?? 0}</strong>
              </span>
            </span>
          ))}
          . Each row&apos;s State below is its own loop row; the row link opens it on the backlog.
        </p>
      ) : (
        <p className="admin-meta" data-loop-state-error={itemsRead.reason} style={{ margin: "0 0 var(--admin-gap-2)" }}>
          Build progress could not be read from <code>loop.items</code>: {loopFailureSentence(itemsRead.reason)}. The State column shows{" "}
          <em>not read</em> rather than a guessed state.
        </p>
      )}
      {itemsRead.ok && liveProducts.length > 0 && eventsRead.state !== "ok" ? (
        <p className="admin-meta" data-events-error={eventsRead.state} style={{ margin: "0 0 var(--admin-gap-2)" }}>
          Live product calls could not be counted from <code>events</code>: {eventsFailureSentence(eventsRead.state)}. The live rows show{" "}
          <code>—</code> rather than a zero.
        </p>
      ) : null}
      <section id="products" className="admin-card" style={{ overflowX: "auto" }}>
        <table className="admin-table" data-mobile-card>
          <caption className="visually-hidden">
            The four planned x402 data endpoints: path, buyer, input and output, price, loop row state and link, source-category chips,
            datasets with licences, and calls/paying agents from events once live
          </caption>
          <thead>
            <tr>
              <th scope="col" style={{ minWidth: "11rem" }}>Product</th>
              <th scope="col" style={{ minWidth: "8rem" }}>Buyer</th>
              <th scope="col" style={{ minWidth: "10.5rem" }}>Input → output</th>
              <th scope="col" style={{ minWidth: "8rem" }}>Price</th>
              <th scope="col" style={{ minWidth: "5.5rem" }}>State</th>
              <th scope="col" style={{ minWidth: "10rem" }}>Sources</th>
              <th scope="col" style={{ minWidth: "15rem" }}>Datasets on disk</th>
              <th scope="col" className="admin-num" style={{ minWidth: "4rem" }}>Calls 7d</th>
              <th scope="col" className="admin-num" style={{ minWidth: "6rem" }}>Paying agents 7d</th>
            </tr>
          </thead>
          <tbody>
            {PRODUCTS.map((product) => {
              const categories = categoriesForProduct(product.slug);
              const rowItem = itemsRead.ok ? itemsById.get(product.rowId) : undefined;
              const displayedState = itemsRead.ok ? (rowItem?.state ?? null) : null;
              const stateLabel = displayedState ?? (itemsRead.ok ? "missing" : "not read");
              const live = isProductLive(displayedState);
              const eventsOk = live && eventsRead.state === "ok";
              const tally = eventSummary.bySlug[product.slug];
              const eventsNote =
                live && eventsRead.state !== "ok"
                  ? `not measured — ${eventsFailureSentence(eventsRead.state)}`
                  : "not measured — product is not live";
              const eventsShortNote = live && eventsRead.state !== "ok" ? "events unread" : "not live";
              return (
                <tr
                  key={product.slug}
                  id={product.slug}
                  data-product={product.slug}
                  data-row-id={product.rowId}
                  data-row-state={displayedState ?? ""}
                  style={{ scrollMarginTop: 72 }}
                >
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
                    <span
                      className="badge"
                      style={{ whiteSpace: "nowrap", color: "var(--text)" }}
                      title={rowItem?.title || undefined}
                    >
                      {stateLabel}
                    </span>
                    <div className="admin-cell-sub">
                      <Link href={`/backlog#n${product.rowId}`} data-row-link={product.rowId}>
                        row #{product.rowId}
                      </Link>
                    </div>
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
                  <MetricCell
                    kind="calls"
                    value={eventsOk ? String(tally.calls7d) : ""}
                    note={eventsNote}
                    shortNote={eventsShortNote}
                  />
                  <MetricCell
                    kind="agents"
                    value={eventsOk ? String(tally.payingAgents7d) : ""}
                    note={eventsNote}
                    shortNote={eventsShortNote}
                  />
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <h2 className="admin-section" id="datasets">
        Datasets on disk ({DATASET_COUNT})
      </h2>
      <p className="admin-meta">
        {PLAN_SOURCE.onDisk.items} manifest items, {PLAN_SOURCE.onDisk.raw} on disk (all 16 downloaded, 2026-12-15). Licences are the
        plan&apos;s own reads; 13 of 16 are still <strong>unknown</strong>, which is the plan&apos;s blocking gate. OpenSanctions is CC BY-NC
        4.0 and excluded from paid products; CourtListener bulk is Public Domain Mark 1.0; AISHub allows derived commercial work with credit
        but forbids raw AIS redistribution.
      </p>
      <section className="admin-card" style={{ overflowX: "auto" }}>
        <table className="admin-table" data-mobile-card>
          <caption className="visually-hidden">The 16 manifest datasets on disk with size, licence and status</caption>
          <thead>
            <tr>
              <th scope="col" style={{ minWidth: "14rem" }}>Dataset</th>
              <th scope="col" style={{ minWidth: "5rem" }}>Kind</th>
              <th scope="col" style={{ minWidth: "10rem" }}>Volume</th>
              <th scope="col" style={{ minWidth: "13rem" }}>Licence / terms</th>
              <th scope="col" style={{ minWidth: "12rem" }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {DATASETS.map((dataset) => (
              <tr key={dataset.id} data-dataset={dataset.id}>
                <td data-label="Dataset">
                  <strong>{dataset.name}</strong>
                  <div className="admin-cell-sub">{dataset.id}</div>
                </td>
                <td data-label="Kind" style={{ whiteSpace: "nowrap" }}>{dataset.kind}</td>
                <td data-label="Volume">{dataset.volume}</td>
                <td data-label="Licence / terms">{dataset.licence}</td>
                <td data-label="Status">{dataset.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p className="admin-meta" style={{ marginTop: "var(--admin-gap-3)", marginBottom: "var(--admin-gap-4)" }}>
        State is read from <code>loop.items</code> at request time and each row links to its build row. Calls and paying agents are read from{" "}
        <code>events</code> (<code>decision in (settled, pay)</code>, last 7 days, the endpoint&apos;s tool) only after the product&apos;s loop
        row is pushed or closed; before then they show <em>not live</em>. The six other products from the operator&apos;s brief appear in no
        workspace file, so they get no row and no page until the full list arrives.
      </p>
    </main>
  );
}
