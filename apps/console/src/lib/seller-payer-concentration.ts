/**
 * Per-seller payer concentration for the 402board market table (#1100).
 *
 * This module reads the dated artifact `seller-payer-concentration.generated.json` (mirrored
 * byte-for-byte from ops `docs/state/seller-payer-concentration.json`). It types no figure:
 * every share is the 7-day Base payer cohort's measured payee-level top-1/top-10 share, and
 * a host listing outside the cohort resolves to `null` so the page renders `not measured`,
 * never 0.
 *
 * Two concentration figures sit on the board and are never the same number:
 *   - **Accepts concentration** — top-10 share of advertised accepts in the catalogue
 *     (`census.generated.json`), a supply count of catalogue rows;
 *   - **Payer concentration · 7d** — top-1 and top-10 payer wallets' share of a payee's
 *     Base USDC transfers in the 7-day window (`payee-cohorts`), a demand-side measure.
 *
 * A wallet is an address, not a buyer or a person; a repeat wallet is never attributed to
 * the seller.
 */
import ARTIFACT_JSON from "@/lib/seller-payer-concentration.generated.json";

export type SellerPayerConcentrationRow = {
  host: string;
  payee: string;
  top1Share: number | null;
  top10Share: number | null;
  baseTransfers: number;
  basePayers: number;
  repeat: number;
  oneOff: number;
  highRepeat: number;
  windowFrom: string;
  windowTo: string;
  chain: "base";
};

export type SellerPayerConcentrationArtifact = {
  schema: "seller-payer-concentration/v1";
  measuredAt: string;
  window: {
    label: "7 days";
    fromIso: string;
    toIso: string;
    chain: "base";
    baseOnly: true;
    verifiedLabel: boolean;
  };
  scope: {
    population: string;
    hosts: number;
    payees: number;
    chain: "base";
    caveat: string;
    notMeasured: string;
    conflicts: number;
  };
  definitions: {
    top1Share: string;
    top10Share: string;
    wallets: string;
    payee: string;
    notMeasured: string;
  };
  source: {
    cohort: { path: string; measuredAt: string; payees: number | null; hosts: number | null };
    sweep: { path: string; at: string | null; rows: number | null };
  };
  rows: SellerPayerConcentrationRow[];
};

export const SELLER_PAYER_CONCENTRATION = ARTIFACT_JSON as unknown as SellerPayerConcentrationArtifact;

export const SELLER_PAYER_ARTIFACT = "apps/console/src/lib/seller-payer-concentration.generated.json";

/** The window string every payer-share cell and header carries. */
export function sellerPayerWindowLabel(artifact: SellerPayerConcentrationArtifact = SELLER_PAYER_CONCENTRATION): string {
  return `${artifact.window.label} · ${artifact.window.chain === "base" ? "Base only" : artifact.window.chain} · ${artifact.window.fromIso.slice(0, 10)} → ${artifact.window.toIso.slice(0, 10)}`;
}

/** A share, to one decimal. A null share is an em dash, never a fabricated 0.0%. */
export function formatSellerPayerShare(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

/** Host (lower-cased) → its measured payee-level concentration row, or absent when not measured. */
export function sellerPayerConcentrationByHost(
  artifact: SellerPayerConcentrationArtifact = SELLER_PAYER_CONCENTRATION,
): Map<string, SellerPayerConcentrationRow> {
  assertSellerPayerConcentration(artifact);
  return new Map(artifact.rows.map((row) => [row.host.toLowerCase(), row]));
}

/** Refuse to render a payer-concentration row that lost its Base-only window or broke its arithmetic. */
export function assertSellerPayerConcentration(artifact: SellerPayerConcentrationArtifact = SELLER_PAYER_CONCENTRATION): void {
  const fail = (message: string): never => {
    throw new Error(`seller-payer-concentration: ${message}`);
  };
  if (artifact.schema !== "seller-payer-concentration/v1") fail(`unexpected schema ${String(artifact.schema)}`);
  if (artifact.window?.label !== "7 days") fail("window is not 7 days");
  if (artifact.window?.chain !== "base" || artifact.window?.baseOnly !== true) fail("window is not Base only");
  if (!/base[- ]only/i.test(artifact.scope?.caveat ?? "")) fail("scope does not state Base only");
  if (!/wallets?,\s*not buyers/i.test(artifact.scope?.caveat ?? "")) fail("scope does not say wallets, not buyers");
  if (!/not measured/i.test(artifact.scope?.notMeasured ?? "")) fail("scope does not name the not measured state");
  if (!Array.isArray(artifact.rows) || artifact.rows.length !== artifact.scope.hosts) fail("rows do not match scope.hosts");
  for (const row of artifact.rows) {
    if (row.chain !== "base") fail(`${row.host}: chain is not base`);
    if (row.windowFrom !== artifact.window.fromIso || row.windowTo !== artifact.window.toIso) fail(`${row.host}: window does not match artifact`);
    if (row.baseTransfers === 0) {
      if (row.top1Share !== null || row.top10Share !== null) fail(`${row.host}: zero transfers must have null shares`);
    } else {
      if (typeof row.top1Share !== "number" || row.top1Share < 0 || row.top1Share > 1) fail(`${row.host}: top1Share out of range`);
      if (typeof row.top10Share !== "number" || row.top10Share < 0 || row.top10Share > 1) fail(`${row.host}: top10Share out of range`);
      if ((row.top1Share as number) > (row.top10Share as number) + 1e-9) fail(`${row.host}: top1Share > top10Share`);
    }
  }
}
