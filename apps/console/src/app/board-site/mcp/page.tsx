import type { Metadata } from "next";
import snapshot from "@/lib/mcp-x402-superset.generated.json";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";
import {
  MCP_TOOL_CATALOGUE,
  MCP_TOOL_CATALOGUE_CAVEATS,
  MCP_TOOL_CATALOGUE_READ_ON,
  mcpToolCatalogueMatchPct,
  mcpToolCatalogueSampleSentence,
} from "@/lib/mcp-tool-catalogue";

export const dynamic = "force-static";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/mcp")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

interface Accept {
  scheme: string | null;
  network: string | null;
  amount: string | null;
  asset: string | null;
  payTo: string | null;
  maxTimeoutSeconds?: number;
}

interface Row {
  id: number;
  server: string | null;
  url: string;
  transport: string;
  accepts: Accept[];
  priceUsd: number | null;
  x402Basis: string | null;
  sources: string[];
  source: string;
  sourceDates: Record<string, string>;
  date: string;
  called: boolean;
  calledStatus: string | null;
  toolCount: number | null;
  tools?: string[];
  registryStatus?: string;
  probeNote?: string;
}

interface SourceEntry {
  id: string;
  label: string;
  file: string;
  url: string | null;
  readAt: string;
  readable: boolean;
  records: number | null;
  endpointsListed: number;
  detail: Record<string, unknown>;
}

interface Snapshot {
  measuredAt: string;
  generatedAt: string;
  title: string;
  note: string;
  sources: SourceEntry[];
  counts: {
    totalRows: number;
    multiSourceRows: number;
    singleSourceRows: number;
    called: number;
    notCalled: number;
    withAccepts: number;
    registryStatuses: Record<string, number>;
  };
  bySource: Record<string, { sourceRows: number; uniqueRowsInSuperset: number; called: number; notCalled: number }>;
  overlap: { byCombo: { sources: string[]; count: number }[] };
  highlights: {
    x402helper: { server: string | null; url: string; tools: string[]; toolCount: number } | null;
    officialRegistry: {
      totalRecords: number;
      distinctServers: number;
      latestServers: number;
      endpoints: number;
      examples: string[];
    };
  };
  rows: Row[];
}

const DATA = snapshot as unknown as Snapshot;
const SOURCE_LABEL: Record<string, string> = Object.fromEntries(DATA.sources.map((source) => [source.id, source.label]));

function formatUsd(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "price not declared";
  const fixed = value >= 1 ? value.toFixed(2) : value.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
  return `$${fixed}`;
}

function acceptPrice(accept: Accept): string | null {
  if (accept.amount == null) return null;
  const n = Number(accept.amount);
  if (!Number.isFinite(n)) return null;
  return formatUsd(n / 1_000_000);
}

function shortNetwork(network: string | null): string {
  if (!network) return "network not declared";
  const labels: Record<string, string> = {
    "eip155:8453": "Base",
    "eip155:84532": "Base Sepolia",
    "eip155:42161": "Arbitrum",
    "eip155:137": "Polygon",
    "eip155:56": "BNB",
    "eip155:1329": "SEI",
    "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": "Solana",
  };
  return labels[network] ? `${labels[network]} (${network})` : network;
}

function handleOf(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

export default function McpSupersetPage() {
  const { counts, highlights } = DATA;
  const sources = DATA.sources;
  const registry = sources.find((source) => source.id === "mcp-registry");
  const helper = highlights.x402helper;

  return (
    <main className="board bs-page mcp-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">Measured {DATA.measuredAt} · published, not probed</p>
        <h1>MCP endpoints that take x402</h1>
        <p>
          One dated list of MCP endpoints that accept x402 — or are listed as one — across four sources: the hosts&rsquo;
          own manifests, the official MCP registry&rsquo;s <code>x402</code> matches, CDP and Circle discovery items with{" "}
          <code>type=mcp</code>, and the tools atlas&rsquo;s MCP tools. {counts.totalRows.toLocaleString("en-US")} unique
          endpoint{counts.totalRows === 1 ? "" : "s"} after dedupe by URL. x402 is early; this is a dated snapshot of
          what the sources publish, not a verdict on any seller.
        </p>
      </header>

      <p className="bs-callout">
        <strong>A listed endpoint is published, not probed.</strong> Our host-manifest pass called{" "}
        {counts.called.toLocaleString("en-US")} row{counts.called === 1 ? "" : "s"} and did not call{" "}
        {counts.notCalled.toLocaleString("en-US")}. &ldquo;Called&rdquo; means we sent one JSON-RPC{" "}
        <code>initialize</code> to <code>/mcp</code> or read <code>/.well-known/mcp.json</code>; the result is shown per
        row. It is not a liveness claim, and a seller with no answer is not a verdict on the seller.
      </p>

      <section className="bs-section" aria-labelledby="tool-catalogue" data-mcp-tool-catalogue>
        <h2 id="tool-catalogue">MCP tools are the x402 catalogue under another name</h2>
        <p className="bs-prose">
          On {MCP_TOOL_CATALOGUE_READ_ON} we read the tool list of the {MCP_TOOL_CATALOGUE.hosts} <code>/mcp</code>{" "}
          hosts: {MCP_TOOL_CATALOGUE.hostsWithToolList} answered with a list of {MCP_TOOL_CATALOGUE.toolsListed.toLocaleString("en-US")}{" "}
          tool names, and {MCP_TOOL_CATALOGUE.namesMatched.toLocaleString("en-US")} of those names (on{" "}
          {MCP_TOOL_CATALOGUE.hostsWhereNamesMatch} hosts, {mcpToolCatalogueMatchPct()}) share a segment with a manifest or
          OpenAPI path. No tool list carried a price: {MCP_TOOL_CATALOGUE.hostsMentioningX402} hosts mention x402/paid
          wording in a description — a hint, not a price. The price is on the manifest or the 402 challenge.
        </p>
        <p className="bs-prose">
          {mcpToolCatalogueSampleSentence()} A validation error is not &ldquo;free&rdquo;.
        </p>
        <ul className="bs-prose">
          {MCP_TOOL_CATALOGUE_CAVEATS.map((caveat) => (
            <li key={caveat}>{caveat}</li>
          ))}
        </ul>
      </section>

      <section className="bs-section" aria-labelledby="counts">
        <h2 id="counts">Per-source counts and the overlap</h2>
        <div className="mcp-source-grid">
          {sources.map((source) => {
            const stats = DATA.bySource[source.id];
            return (
              <article className="mcp-source-card" key={source.id} aria-labelledby={`src-${source.id}`}>
                <h3 id={`src-${source.id}`}>{source.label}</h3>
                <dl className="mcp-kv">
                  <div>
                    <dt>Endpoints listed</dt>
                    <dd>{source.endpointsListed.toLocaleString("en-US")}</dd>
                  </div>
                  <div>
                    <dt>In the deduped list</dt>
                    <dd>{stats?.uniqueRowsInSuperset.toLocaleString("en-US") ?? "0"}</dd>
                  </div>
                  <div>
                    <dt>Source records</dt>
                    <dd>{source.records == null ? "not counted" : source.records.toLocaleString("en-US")}</dd>
                  </div>
                  <div>
                    <dt>Called / not called</dt>
                    <dd>
                      {(stats?.called ?? 0).toLocaleString("en-US")} called
                      <br />
                      {(stats?.notCalled ?? 0).toLocaleString("en-US")} not called
                    </dd>
                  </div>
                  <div>
                    <dt>Read at</dt>
                    <dd>{source.readAt.slice(0, 10)}</dd>
                  </div>
                </dl>
                {source.id === "host-manifests" ? (
                  <p className="mcp-source-note">
                    {Number((source.detail as { counts?: { hostsProbed?: number; manifestsFound?: number; mcp402?: number } }).counts?.hostsProbed ?? 0).toLocaleString("en-US")}
                    {" "}hosts probed · {String((source.detail as { counts?: { manifestsFound?: number } }).counts?.manifestsFound ?? 0)}
                    {" "}<code>/.well-known/mcp.json</code> card{String((source.detail as { counts?: { manifestsFound?: number } }).counts?.manifestsFound ?? 0) === "1" ? "" : "s"} ·{" "}
                    {String((source.detail as { counts?: { mcp402?: number } }).counts?.mcp402 ?? 0)} <code>/mcp</code> 402 challenge{String((source.detail as { counts?: { mcp402?: number } }).counts?.mcp402 ?? 0) === "1" ? "" : "s"}
                  </p>
                ) : null}
                {source.id === "mcp-registry" ? (
                  <p className="mcp-source-note">
                    {String((source.detail as { pages?: number }).pages ?? "?")} page(s) of{" "}
                    <code>search=x402</code>;{" "}
                    {String((source.detail as { totalRecords?: number }).totalRecords ?? "?")} records,{" "}
                    {String((source.detail as { latestServers?: number }).latestServers ?? "?")} latest server
                    {String((source.detail as { latestServers?: number }).latestServers ?? "?") === "1" ? "" : "s"}.
                  </p>
                ) : null}
                {source.id === "cdp-discovery" ? (
                  <p className="mcp-source-note">
                    {String((source.detail as { paginationTotal?: number }).paginationTotal ?? "?")} type=mcp resource
                    {String((source.detail as { paginationTotal?: number }).paginationTotal ?? "?") === "1" ? "" : "s"} read across{" "}
                    {String((source.detail as { pages?: number }).pages ?? "?")} page(s).
                  </p>
                ) : null}
                {source.id === "circle-discovery" ? (
                  <p className="mcp-source-note">
                    {String((source.detail as { paginationTotal?: number }).paginationTotal ?? "?")} type=mcp resource
                    {String((source.detail as { paginationTotal?: number }).paginationTotal ?? "?") === "1" ? "" : "s"} —
                    the source was readable and returned none.
                  </p>
                ) : null}
                {source.id === "tools-atlas" ? (
                  <p className="mcp-source-note">
                    {String((source.detail as { mcpOrigins?: number }).mcpOrigins ?? "?")} origin
                    {String((source.detail as { mcpOrigins?: number }).mcpOrigins ?? "?") === "1" ? "" : "s"} recovered MCP tools by the atlas
                    on {String((source.detail as { measuredAt?: string }).measuredAt ?? "an unrecorded date")};{" "}
                    {String((source.detail as { mcpTools?: number }).mcpTools ?? "?")} MCP tool
                    {String((source.detail as { mcpTools?: number }).mcpTools ?? "?") === "1" ? "" : "s"}.
                  </p>
                ) : null}
              </article>
            );
          })}
        </div>

        <div className="mcp-overlap">
          <p className="bs-prose">
            <strong>{counts.multiSourceRows.toLocaleString("en-US")}</strong> endpoint
            {counts.multiSourceRows === 1 ? "" : "s"} appear in more than one source;{" "}
            <strong>{counts.singleSourceRows.toLocaleString("en-US")}</strong> appear in one source only.{" "}
            {counts.withAccepts.toLocaleString("en-US")} row{counts.withAccepts === 1 ? "" : "s"} carry explicit x402
            payment terms (payTo, amount, network). The rest are listed by a source as MCP / x402 without declaring
            terms in the index.
          </p>
          {DATA.overlap.byCombo.length > 0 ? (
            <ul className="mcp-combos">
              {DATA.overlap.byCombo.map((combo) => (
                <li key={combo.sources.join("+")}>
                  <span className="mcp-combo-count">{combo.count.toLocaleString("en-US")}</span>
                  <span className="mcp-combo-sources">
                    {combo.sources.map((id) => SOURCE_LABEL[id] ?? id).join(" ∩ ")}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </section>

      {helper ? (
        <section className="bs-section" aria-labelledby="x402helper">
          <h2 id="x402helper">x402helper&rsquo;s MCP server</h2>
          <article className="mcp-highlight">
            <p>
              <a className="mcp-highlight-url" href={helper.url} rel="nofollow noopener">
                {handleOf(helper.url)}
              </a>{" "}
              — server <strong>{helper.server}</strong>, <strong>{helper.toolCount} MCP tools</strong> listed on its{" "}
              <code>GET /mcp</code> card: {helper.tools.join(", ")}. Its card is readable and lists the tools; the
              endpoint itself answers <code>initialize</code> without a 402, and its paid routes are called through the
              tools.
            </p>
          </article>
        </section>
      ) : null}

      <section className="bs-section" aria-labelledby="registry">
        <h2 id="registry">The official registry&rsquo;s x402 servers</h2>
        <p className="bs-prose">
          The official MCP registry&rsquo;s <code>search=x402</code> returned{" "}
          {highlights.officialRegistry.totalRecords.toLocaleString("en-US")} records for{" "}
          {highlights.officialRegistry.distinctServers.toLocaleString("en-US")} server names; the latest record per name
          is {highlights.officialRegistry.latestServers.toLocaleString("en-US")} servers, contributing{" "}
          {highlights.officialRegistry.endpoints.toLocaleString("en-US")} endpoints (HTTP remotes, plus stdio packages
          as <code>stdio://</code> rows). Every one is in the list below, including{" "}
          {highlights.officialRegistry.examples.map((name) => (
            <span key={name}>
              <code>{name}</code>
              {name === highlights.officialRegistry.examples[highlights.officialRegistry.examples.length - 1] ? ". " : ", "}
            </span>
          ))}
          {registry ? `The registry source was read on ${registry.readAt.slice(0, 10)}.` : null}
        </p>
      </section>

      <section className="bs-section" aria-labelledby="list">
        <h2 id="list">The list — {counts.totalRows.toLocaleString("en-US")} MCP endpoints</h2>
        <p className="bs-prose">
          Sorted with multi-source endpoints first, then by server name. Each row carries server, endpoint URL,
          transport, the x402 terms the source declares (payTo / amount / network), the price where derivable, its
          sources and date, and whether our host-manifest pass called it. Deduped by endpoint URL.
        </p>
        <ul className="mcp-list">
          {DATA.rows.map((row) => (
            <li className="mcp-row" key={`${row.id}-${row.url}`} id={`endpoint-${row.id}`}>
              <div className="mcp-row-head">
                <span className="mcp-row-server">{row.server ?? "unknown server"}</span>
                <span className="mcp-row-sources">
                  {row.sources.map((id) => {
                    const name = SOURCE_LABEL[id] ?? id;
                    return (
                      <span className="mcp-chip" key={id} title={name}>
                        {id}
                      </span>
                    );
                  })}
                </span>
              </div>
              <a className="mcp-row-url" href={row.url.startsWith("http") ? row.url : undefined} rel="nofollow noopener">
                {row.url}
              </a>
              <dl className="mcp-row-meta">
                <div>
                  <dt>Transport</dt>
                  <dd>{row.transport}</dd>
                </div>
                <div>
                  <dt>Price</dt>
                  <dd>{formatUsd(row.priceUsd)}</dd>
                </div>
                <div>
                  <dt>Date</dt>
                  <dd>{row.date}</dd>
                </div>
                <div>
                  <dt>Called</dt>
                  <dd>
                    {row.called ? `yes — ${row.calledStatus ?? "answered"}` : "not called"}
                  </dd>
                </div>
                <div>
                  <dt>Tools</dt>
                  <dd>{row.toolCount != null ? row.toolCount : "—"}</dd>
                </div>
                <div>
                  <dt>Registry</dt>
                  <dd>{row.registryStatus ?? "—"}</dd>
                </div>
              </dl>
              {row.accepts.length > 0 ? (
                <ul className="mcp-accepts">
                  {row.accepts.map((accept, index) => (
                    <li key={`${row.id}-accept-${index}`}>
                      <span className="mcp-accept-network">{shortNetwork(accept.network)}</span>
                      <span className="mcp-accept-amount">
                        {acceptPrice(accept) ?? "amount n/a"}
                        {accept.amount != null ? ` (${accept.amount} atomic)` : ""}
                      </span>
                      {accept.scheme ? <span className="mcp-accept-scheme">{accept.scheme}</span> : null}
                      {accept.payTo ? (
                        <span className="mcp-accept-payto">
                          payTo <code>{accept.payTo}</code>
                        </span>
                      ) : (
                        <span className="mcp-accept-payto">payTo not declared</span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mcp-row-note">
                  x402 accepts not declared — {row.x402Basis ?? "source lists it without terms"}
                  {row.probeNote ? ` · ${row.probeNote}` : ""}
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>

      <p className="board-method-links">
        <a href="/method">The method →</a>
        <a href="/mcp-x402.json">Machine-readable list (same snapshot) →</a>
      </p>
    </main>
  );
}
