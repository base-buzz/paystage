/**
 * 402board's document-price vs 402-challenge route prices (#1326 / R428).
 *
 * The snapshot (`atlas-route-prices.generated.json`) is derived from the committed capture of 100 `/openapi.json` docs
 * and 40 probed marked paths by `scripts/gen-atlas-route-prices.mjs`. Each row carries two independent facts:
 *
 *   - `docPrice` — what the operation's `x-payment-info.price.amount` declares (USD, no asset/network), for discovery
 *     and sorting;
 *   - `challengePrice` — what the paid route's 402 `accepts[]` actually quoted, converted from atomic units by the
 *     asset's own decimals. **This is the authority for pay/deny.**
 *
 * `priceAgrees` is true only when both numbers exist and match; null when a side is missing. A disagreement is kept in
 * the snapshot and sorted to the top of the view, never dropped or averaged away.
 */
import generated from "@/lib/atlas-route-prices.generated.json";

export type RoutePriceAgreement =
  | "agrees"
  | "disagrees"
  | "no-document-price"
  | "no-challenge"
  | "unconverted-challenge";

export interface AtlasRoutePriceRow {
  host: string;
  method: string;
  path: string;
  url: string;
  /** Document price in USD from `x-payment-info.price.amount`, or null when the operation declares none/noncanonical. */
  docPrice: number | null;
  docPriceText: string | null;
  docPriceRaw: string | null;
  docCurrency: string | null;
  docMode: string | null;
  /** Why the document side has no price (no mark, non-standard shape, dynamic mode, …), or null when declared. */
  docPriceNote: string | null;
  challengeStatus: number | null;
  /** Challenge price in USD converted by the asset's decimals, or null when there was no 402/unconvertible amount. */
  challengePrice: number | null;
  challengePriceText: string | null;
  challengePriceRaw: string | null;
  challengeAsset: string | null;
  challengeAssetSymbol: string | null;
  challengeNetwork: string | null;
  challengeDecimals: number | null;
  challengeSource: string | null;
  challengeVersion: number | null;
  challengeAccepts: number;
  /** true/false only when both prices exist; null when either side is missing. */
  priceAgrees: boolean | null;
  agreement: RoutePriceAgreement;
  conversionNote: string | null;
  capturedOn: string;
}

export interface AtlasRoutePriceSnapshot {
  schema: string;
  capturedOn: string;
  research: string | null;
  source: {
    name: string;
    note: string;
    documentsRead: number;
    documentsParsed: number;
    documentsWithXPaymentInfo: number;
    documentsWithAnyX402Mark: number;
    markedPaths: number;
    probedPaths: number;
  };
  authority: string;
  population: {
    routeRows: number;
    probeStatus: Record<string, number>;
    withDocPrice: number;
    withChallengePrice: number;
    withBothPrices: number;
    agrees: number;
    disagrees: number;
    challengeWithoutDocPrice: number;
    noChallenge: number;
    docWithoutChallenge: number;
    solanaConverted: number;
    unconverted: number;
  };
  rows: AtlasRoutePriceRow[];
}

export const ATLAS_ROUTE_PRICES = generated as unknown as AtlasRoutePriceSnapshot;

export function routePriceKey(row: Pick<AtlasRoutePriceRow, "host" | "method" | "path">): string {
  return `${row.host}\u0000${row.method}\u0000${row.path}`;
}

/** A count with thousands separators; every number the page prints comes from the snapshot. */
export function countLabel(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** The document-price cell: the declared USD quote, or a plain "not declared" — never a guessed number. */
export function documentPriceLabel(row: Pick<AtlasRoutePriceRow, "docPriceText">): string {
  return row.docPriceText ?? "not declared";
}

/** The challenge-price cell: the 402 quote, or why no price is known (HTTP status or unconverted atomics). */
export function challengePriceLabel(row: Pick<AtlasRoutePriceRow, "challengePriceText" | "challengeStatus" | "agreement">): string {
  if (row.challengePriceText !== null) return row.challengePriceText;
  if (row.agreement === "unconverted-challenge") return "402 — not converted";
  if (row.challengeStatus === null) return "no response";
  if (row.challengeStatus === 402) return "402 — no readable price";
  return `no 402 (HTTP ${row.challengeStatus})`;
}

/** The agreement cell: a disagreement states both numbers explicitly, never a bare "false". */
export function agreementLabel(
  row: Pick<AtlasRoutePriceRow, "agreement" | "docPriceText" | "challengePriceText">,
): string {
  switch (row.agreement) {
    case "agrees":
      return "agrees";
    case "disagrees":
      return `DISAGREES — document ${row.docPriceText ?? "not declared"}, challenge ${row.challengePriceText ?? "not read"}`;
    case "no-document-price":
      return "no document price";
    case "no-challenge":
      return "no 402 challenge";
    case "unconverted-challenge":
      return "402 price not converted";
  }
}

export function agreementClass(agreement: RoutePriceAgreement): string {
  if (agreement === "agrees") return "bs-price-agrees";
  if (agreement === "disagrees") return "bs-price-disagrees";
  if (agreement === "no-document-price") return "bs-price-nodoc";
  return "bs-price-nochallenge";
}

export function agreementState(agreement: RoutePriceAgreement): "agrees" | "disagrees" | "missing" | "no-challenge" {
  if (agreement === "agrees") return "agrees";
  if (agreement === "disagrees") return "disagrees";
  if (agreement === "no-challenge") return "no-challenge";
  return "missing";
}

/** A readable network name; an unknown network stays its raw CAIP id rather than being guessed. */
export function networkLabel(network: string | null): string {
  if (network === null || network.trim() === "") return "";
  if (network === "eip155:8453") return "Base";
  if (network === "eip155:84532") return "Base Sepolia";
  if (network === "eip155:1") return "Ethereum";
  if (network.startsWith("solana:")) return "Solana";
  return network;
}

/** The asset/network/decimals line for a challenge quote; says "no 402 accepts" when the probe returned none. */
export function challengeAssetLabel(
  row: Pick<AtlasRoutePriceRow, "challengeAssetSymbol" | "challengeAsset" | "challengeNetwork" | "challengeDecimals" | "challengeStatus">,
): string {
  if (row.challengeAssetSymbol === null && row.challengeAsset === null) {
    return row.challengeStatus === 402 ? "402 without an accept" : "no challenge";
  }
  const symbol = row.challengeAssetSymbol ?? row.challengeAsset ?? "asset";
  const network = networkLabel(row.challengeNetwork);
  const decimals = row.challengeDecimals === null ? "" : ` · ${row.challengeDecimals} decimals`;
  return `${symbol}${network ? ` · ${network}` : ""}${decimals}`;
}

export function challengeSourceLabel(
  row: Pick<AtlasRoutePriceRow, "challengeSource" | "challengeVersion" | "challengeStatus">,
): string {
  if (row.challengeStatus !== 402) return row.challengeStatus === null ? "no response" : `HTTP ${row.challengeStatus}`;
  const source = row.challengeSource === "payment-required-header" || row.challengeSource === "header" ? "PAYMENT-REQUIRED header" : row.challengeSource === "body" ? "body" : "402 response";
  return row.challengeVersion ? `HTTP 402 · v${row.challengeVersion} · ${source}` : `HTTP 402 · ${source}`;
}

export function disagreementRows(rows: readonly AtlasRoutePriceRow[]): AtlasRoutePriceRow[] {
  return rows.filter((row) => row.priceAgrees === false || row.agreement === "disagrees");
}

export function challengeWithoutDocumentPriceRows(rows: readonly AtlasRoutePriceRow[]): AtlasRoutePriceRow[] {
  return rows.filter((row) => row.challengeStatus === 402 && row.docPrice === null && row.challengePrice !== null);
}

/**
 * Sort for display: disagreements first, then agreements, then challenge-only rows, then documented rows with no
 * challenge; within each group by host, path and method. A disagreement can never be buried below an agreement.
 */
export function sortRoutePriceRows(rows: readonly AtlasRoutePriceRow[]): AtlasRoutePriceRow[] {
  const rank = (row: AtlasRoutePriceRow): number => {
    if (row.priceAgrees === false || row.agreement === "disagrees") return 0;
    if (row.agreement === "agrees") return 1;
    if (row.agreement === "no-document-price") return 2;
    if (row.agreement === "unconverted-challenge") return 3;
    return 4;
  };
  return [...rows].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      a.host.localeCompare(b.host) ||
      a.path.localeCompare(b.path) ||
      a.method.localeCompare(b.method),
  );
}
