import type { Metadata } from "next";

import "../../landing.css";
import { SellersTable } from "@/components/admin/SellersTable";
import { PROSPECT_SOURCES, SCORE_MAX, SCORE_MIN, mergeScores, readScores } from "@/lib/sift-prospects";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";

/**
 * `sift402.com/prospects` — the first Sift page (#668).
 *
 * Private and `noindex`: the middleware refuses an unauthenticated request before this component is
 * reached, and the metadata tells a crawler not to index the page if one ever is. The page does not
 * render a sign-in form or a public shell, because a private page that looks public is a page that
 * will be linked.
 *
 * The rows are real: every host comes from the committed checked-seller catalogue, joined to the
 * market snapshot's 7-day observatory figures. The only editable value is the operator's score,
 * stored in Supabase and posted back through the same session gate.
 *
 * The frame is the guide's (admin table guide §1): `admin-title` + `admin-title-note` + one-sentence
 * `admin-lead`, then the table. Spacing comes from the admin tokens, not inline margins.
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

export default async function ProspectsPage() {
  const scores = await readScores();
  const rows = mergeScores(scores.ok ? scores.rows : []);
  const scored = rows.filter((row) => row.score !== null).length;

  return (
    <main>
      <h1 className="admin-title">
        Sellers <span className="admin-title-note">{rows.length} sellers · {scored} scored</span>
      </h1>
      <p className="admin-lead">
        The sellers in the checked-seller catalogue, with the market snapshot&apos;s measured demand beside them.
      </p>
      <p className="admin-meta">
        {rows.length} prospect{rows.length === 1 ? "" : "s"} from {PROSPECT_SOURCES.directory.file} (
        {PROSPECT_SOURCES.directory.verifiedOn}), joined to {PROSPECT_SOURCES.listings.file} (
        {PROSPECT_SOURCES.listings.generatedAt.slice(0, 10)}). {scored} scored. Score is the one editable field; it is
        stored privately in Supabase, keyed by host. Every row is a real host from a committed snapshot; a missing demand
        or income figure is <code>unknown</code>, never zero.
      </p>
      <nav aria-label="Sift pages" className="admin-meta">
        <a href="/prospects">Prospects</a> · <a href="/costs">Costs</a>
      </nav>

      {!scores.ok ? (
        <div className="admin-meta" role="alert" data-sift-scores-error={scores.reason}>
          <strong>The score column could not be read.</strong> {SCORE_REASON[scores.reason] ?? scores.reason} The
          prospects below are still the committed rows; only their scores are unavailable. This is a database failure, not
          an empty score table.
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div className="admin-meta" role="alert">
          <strong>The committed catalogue is empty.</strong> This page does not invent rows; regenerate the catalogue
          snapshot before reading an empty list as “no prospects”.
        </div>
      ) : (
        <>
          <p className="admin-meta" data-income-repeat-sentence>
            <strong>Observatory income is per payee, not per host.</strong> {INCOME_REPEAT_WARNING}
          </p>
          <SellersTable
            rows={rows}
            scoreMin={SCORE_MIN}
            scoreMax={SCORE_MAX}
            sourceLabel={`${PROSPECT_SOURCES.directory.file} + ${PROSPECT_SOURCES.listings.file}`}
          />
        </>
      )}

      <p className="admin-meta">
        A listing is a claim: the host answered an x402 challenge when the probe asked. A settlement is evidence: the
        observatory counted USDC transfers to the payout address over its 7-day window, published here as a{" "}
        <strong>{TRANSFERS_INDEX_LABEL}</strong> — the field is a reported count, not settled value, and an on-chain sample of the
        top payees runs about 5.8× lower than it implies (R169, 2026-12-06). Neither is a verdict on whether the seller
        delivers.
      </p>
    </main>
  );
}
