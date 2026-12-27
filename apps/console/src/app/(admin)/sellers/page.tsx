import type { Metadata } from "next";

import "../../landing.css";
import {
  PROSPECTS,
  PROSPECT_SOURCES,
  SCORE_MAX,
  SCORE_MIN,
  mergeScores,
  readScores,
  type ProspectRow,
} from "@/lib/sift-prospects";
import { TableFilter } from "@/components/admin/TableFilter";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { INFLOW_CAVEAT, INFLOW_LABEL, money as inflowMoney, perTransferIncome } from "@/lib/market-inflow";
import { TRANSFERS_DEFINITION_CORE, transfersIndexCount } from "@/lib/transfers-index";

/**
 * The sellers page — the first Sift page (#668).
 *
 * Private and `noindex`: the middleware refuses an unauthenticated request before this component is
 * reached, and the metadata tells a crawler not to index the page if one ever is. The page does not
 * render a sign-in form or a public shell, because a private page that looks public is a page that
 * will be linked.
 *
 * The rows are real: every host comes from the committed checked-seller catalogue, joined to the
 * market snapshot's 7-day observatory figures. The only editable value is the operator's score,
 * stored in Supabase and posted back through the same session gate.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Sift — Prospects",
  description: "Private prospects list for the Sift operator.",
  robots: { index: false, follow: false, nocache: true },
};

const SCORE_REASON: Record<string, string> = {
  not_configured:
    "Supabase is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is missing), so the scores cannot be read.",
  no_service_key:
    "the Supabase service key is missing, so the private score table cannot be read with the identity this page needs.",
  forbidden: "the score table refused the read (401/403) — its row-level policy or the key is wrong.",
  unreachable: "the Supabase project could not be reached or returned an error.",
};

function number(value: number | null, unit = ""): string {
  if (value === null) return "unknown";
  return `${value.toLocaleString("en-US")}${unit}`;
}

function price(value: number | null): string {
  if (value === null) return "unknown";
  return `$${value.toFixed(value < 0.01 ? 4 : 3)}`;
}

function demand(row: ProspectRow): string {
  if (!row.demand) return "unknown";
  return `${row.demand.payments.toLocaleString("en-US")} payments · $${row.demand.valueUsd.toFixed(2)} · x402scan ${row.demand.capturedOn}`;
}

function settlements(row: ProspectRow): string {
  if (!row.listing) return "not in the market snapshot";
  const income = row.listing.income7dUsd;
  const average = income === null ? null : perTransferIncome(income, row.listing.transfers7d);
  const incomePart =
    income === null
      ? `${INFLOW_LABEL} unknown`
      : `${INFLOW_LABEL} $${income.toFixed(2)} (${average === null ? "per-transfer not measured" : `${inflowMoney(average)}/reported transfer`})`;
  return `${transfersIndexCount(row.listing.transfers7d)} · ${number(row.listing.payers7d)} payers · ${incomePart}`;
}

function scoreCell(row: ProspectRow): string {
  if (row.score === null) return "unscored";
  return `${row.score} / ${SCORE_MAX}`;
}

export default async function ProspectsPage() {
  const scores = await readScores();
  const rows = mergeScores(scores.ok ? scores.rows : []);
  const scored = rows.filter((row) => row.score !== null).length;

  return (
    <main>
      <div className="lp-wide-head">
        <p className="admin-eyebrow" style={{ marginBottom: 4 }}>
          Sift · market · <a href="/prospects">Prospects</a> · <a href="/costs">Costs</a>
        </p>
        <h1 className="admin-title">Sellers</h1>
        <p className="admin-lead">
          The sellers in the checked-seller catalogue, with the market snapshot&apos;s measured demand beside them. Every row is a real
          host from a committed snapshot; a missing demand or income figure is <code>unknown</code>, never zero.
        </p>
        <p className="admin-meta">
          {rows.length} prospect{rows.length === 1 ? "" : "s"} from {PROSPECT_SOURCES.directory.file} ({PROSPECT_SOURCES.directory.verifiedOn}), joined to{" "}
          {PROSPECT_SOURCES.listings.file} ({PROSPECT_SOURCES.listings.generatedAt.slice(0, 10)}). {scored} scored. Score is the one editable
          field; it is stored privately in Supabase, keyed by host.
        </p>
      </div>

      {!scores.ok ? (
        <div className="lp-note" role="alert" data-sift-scores-error={scores.reason}>
          <strong>The score column could not be read.</strong> {SCORE_REASON[scores.reason] ?? scores.reason} The prospects below are still the
          committed rows; only their scores are unavailable. This is a database failure, not an empty score table.
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div className="lp-note" role="alert">
          <strong>The committed catalogue is empty.</strong> This page does not invent rows; regenerate the catalogue snapshot before reading
          an empty list as “no prospects”.
        </div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <p className="lp-note" data-income-repeat-sentence style={{ marginBottom: 10 }}>
            <strong>Observatory income is per payee, not per host.</strong> {INCOME_REPEAT_WARNING}
          </p>
          <p className="lp-note" data-inflow-caveat style={{ marginBottom: 10 }}>
            <strong>USDC inflow, not x402 revenue.</strong> {INFLOW_CAVEAT}.
          </p>
          <p className="lp-note" data-transfers-definition style={{ marginBottom: 10 }}>
            <strong>What the 7-day transfer figure is.</strong> {TRANSFERS_DEFINITION_CORE}
          </p>
          <TableFilter head={["Host", "Category", "Price", "x402scan demand", `${INFLOW_LABEL} 7d`, "Score", "Verified"]}>
          <table className="admin-table" style={{ width: "100%", fontSize: 13 }}>
            <caption className="visually-hidden">Prospects from the checked-seller catalogue with market demand and operator score</caption>
            <thead>
              <tr>
                {["Host", "Category", "Price", "x402scan demand", `${INFLOW_LABEL} 7d`, "Score", "Verified"].map((heading) => (
                  <th key={heading} scope="col">
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const id = `score-${row.host.replace(/[^a-z0-9]+/gi, "-")}`;
                return (
                  <tr key={row.host} data-prospect={row.host}>
                    <td data-label="Host" style={{ verticalAlign: "top" }}>
                      <strong>{row.name}</strong>
                      <div className="lp-note" style={{ margin: 0 }}>
                        {row.host} · {row.routes} route{row.routes === 1 ? "" : "s"}
                      </div>
                    </td>
                    <td data-label="Category" style={{ verticalAlign: "top" }}>
                      {row.category}
                      {row.categories.length > 1 ? <div className="lp-note" style={{ margin: 0 }}>{row.categories.join(", ")}</div> : null}
                    </td>
                    <td data-label="Price" style={{ verticalAlign: "top" }}>{price(row.minPriceUsd)}</td>
                    <td data-label="x402scan demand" style={{ verticalAlign: "top" }}>{demand(row)}</td>
                    <td data-label="USDC inflow 7d" style={{ verticalAlign: "top" }}>{settlements(row)}</td>
                    <td data-label="Score" style={{ verticalAlign: "top" }}>
                      <div>{scoreCell(row)}</div>
                      <form action={`/api/prospects/${encodeURIComponent(row.host)}/score`} method="post" style={{ display: "flex", gap: 4, marginTop: 4 }}>
                        <label className="visually-hidden" htmlFor={id}>
                          Score for {row.host}
                        </label>
                        <select id={id} name="score" defaultValue={row.score === null ? "" : String(row.score)}>
                          <option value="">unscored</option>
                          {Array.from({ length: SCORE_MAX - SCORE_MIN + 1 }, (_, index) => SCORE_MIN + index).map((value) => (
                            <option key={value} value={String(value)}>
                              {value}
                            </option>
                          ))}
                        </select>
                        <button type="submit">Save</button>
                      </form>
                      {row.scoreUpdatedAt ? (
                        <div className="lp-note" style={{ margin: 0 }}>
                          set {row.scoreUpdatedAt.slice(0, 10)}
                        </div>
                      ) : null}
                    </td>
                    <td data-label="Verified" style={{ verticalAlign: "top" }}>
                      {row.lastVerifiedOn}
                      <div className="lp-note" style={{ margin: 0 }}>{row.verifiedSource}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </TableFilter>
        </div>
      )}

      <p className="lp-note">
        A listing is a claim: the host answered an x402 challenge when the probe asked. A settlement is evidence: the
        observatory counted USDC transfers to the payout address over its 7-day window, published here as a{" "}
        <strong>relative index</strong> — the field is a reported count, not settled value, and an on-chain sample of the
        top payees runs about 5.8× lower than it implies (R169, 2026-12-06). Neither is a verdict on whether the seller
        delivers.
      </p>
    </main>
  );
}
