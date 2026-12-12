import type { Metadata } from "next";

import "../../landing.css";
import { ProspectsTable } from "@/components/admin/ProspectsTable";
import { countProspects, prospectHosts } from "@/lib/prospects-query";
import { readProspectConversion } from "@/lib/prospect-conversion";
import { conversionSourceSentence, formatConversionTimestamp } from "@/lib/prospect-conversion-model";

/**
 * Prospects — the 106 researched targets.
 *
 * The header is two lines and the table starts immediately: the page is a tool, not a brochure. Search, filters and sorting live in the
 * client table (it scrolls, so a full page reload would lose the position), and every filter writes the URL so a view can be shared.
 *
 * The URL filters (`category`, `product`, …) are read on the server and handed to the table as its initial state, so a link from
 * `/products` lands on the filtered table rather than flashing the whole 106 and wiping the query string.
 *
 * The mint-conversion strip (#1244) reports state, never a ranking: endpoints minted (wrapped or uploaded), whether the 402 is live on
 * an HTTP probe, paid calls from a wallet we do not control, and the last such call. The total conversion count across all 106 is
 * rendered here, while each row carries its own state from the same read.
 */
export const metadata: Metadata = {
  title: "Prospects",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function listParam(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).filter(Boolean);
}

function stringParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export default async function ProspectsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const minPayers = Number(stringParam(params.minPayers)) || 0;
  const [total, hosts] = await Promise.all([countProspects(), prospectHosts()]);
  const conversion = hosts ? await readProspectConversion(hosts) : null;
  const summary = conversion?.summary ?? null;
  const sourceSentence = summary ? conversionSourceSentence(summary) : null;
  return (
    <main>
      <h1 className="admin-title">
        Prospects <span className="admin-title-note">{total} sources, no API</span>
      </h1>
      <p className="admin-lead">
        Public sources worth reaching — targets, not customers.
      </p>

      <section
        className="admin-card admin-card-pad"
        data-conversion-summary
        aria-labelledby="conversion-summary-h"
        style={{ marginBottom: "var(--admin-gap-3)" }}
      >
        <h2 id="conversion-summary-h" className="admin-section" style={{ marginTop: 0 }}>
          Mint conversion
        </h2>
        {!summary ? (
          <p className="admin-meta" data-conversion-unreadable>
            Mint conversion could not be read: the prospects table did not answer, so no conversion count is shown.
          </p>
        ) : (
          <>
            {summary.converted !== null ? (
              <p
                style={{ margin: "0 0 var(--admin-gap-2)" }}
                data-conversion-count={summary.converted}
                data-conversion-total={summary.total}
              >
                <strong>
                  {summary.converted} of {summary.total}
                </strong>{" "}
                prospects have at least one external paid call.
              </p>
            ) : (
              <p className="admin-meta" data-conversion-unreadable>
                The external paid call count is not shown: {sourceSentence ?? "a source could not be read."}
              </p>
            )}

            {summary.minted !== null && (
              <p className="admin-meta" style={{ margin: "0 0 var(--admin-gap-2)" }}>
                <strong>{summary.minted}</strong> minted ({summary.wrapped} wrapped, {summary.uploaded} uploaded) ·{" "}
                {summary.minted_never_called !== null
                  ? `${summary.minted_never_called} minted but never called`
                  : "never-called count not read"}{" "}
                · {summary.live} live on probe
              </p>
            )}

            {summary.converted !== null && (
              <p className="admin-meta" style={{ margin: "0 0 var(--admin-gap-2)" }}>
                {summary.external_paid_calls} external paid call{summary.external_paid_calls === 1 ? "" : "s"} · last{" "}
                {summary.last_external_call ? formatConversionTimestamp(summary.last_external_call) : "none yet"} · read{" "}
                {formatConversionTimestamp(summary.as_of)}
              </p>
            )}
            {sourceSentence && summary.minted !== null && (
              <p className="admin-meta">{sourceSentence}</p>
            )}

            <p className="admin-meta" style={{ margin: 0 }}>
              External means a paid call recorded on a minted endpoint with a payer address outside our own wallet list
              ({summary.own_wallet_addresses} addresses, <code>data/payments/known-payers.json</code>). The exclusion is by
              address, not by the caller&apos;s source label. Rows stay in research order — conversion is state, not a ranking.
            </p>
          </>
        )}
      </section>

      {/*
        The dollar column is deliberately absent. The only formula the data supports is category × a shared price, which produces three
        distinct values across 46 rows and ties every Texas property-tax row with every California registry row — a category sort with a
        dollar sign. An empty column that says why is worth more than a full column that ties.
      */}
      <p className="admin-meta">
        Potential revenue is not estimated: no buyer count exists to multiply. The requests column is unserved demand — requests, not callers — and
        the chase rule on each host is printed rather than guessed.
      </p>
      <ProspectsTable
        initialQuery={stringParam(params.q)}
        initialCategories={listParam(params.category)}
        initialProduct={stringParam(params.product)}
        initialVerdicts={listParam(params.verdict)}
        initialEases={listParam(params.ease)}
        initialMinPayers={minPayers}
      />
    </main>
  );
}
