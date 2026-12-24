/**
 * Plain-text rendering for a terminal agent, a log line or a server-rendered email.
 *
 * The web component is the reference card; this is the headless equivalent. It shows the same two
 * promises side by side — the per-purchase price and the period cap — and the seller's board row.
 * It never invents a board-row fact: a missing trust record is "not recorded", never "verified".
 */
import { parseAsk, periodLabel, type Ask, type AskInput, type AskTrust, type SellerBoardRow } from "./types.js";
import { matchSellerRow, trustFromSellerRow } from "./seller-row.js";

function payeeLine(payee: string | null): string {
  return payee ?? "no payee quoted";
}

export function describeVerifiedPayee(trust: Pick<AskTrust, "verifiedPayee"> | null): string {
  if (trust === null || trust.verifiedPayee === null) return "not recorded";
  return trust.verifiedPayee ? "verified payee" : "not on the verified-payee list";
}

export function describeDenyList(trust: Pick<AskTrust, "denyList"> | null): string {
  if (trust === null) return "unknown";
  if (trust.denyList === "clear") return "not on the shipped deny list";
  if (trust.denyList === "listed") return "ON the deny list";
  return "unknown";
}

export function describeIssuer(ask: Ask): string {
  if (ask.issuer.kind === "card") return "card-network credential (the issuer handles the card credential)";
  return "stablecoin mandate";
}

export interface TextRenderOptions {
  /** The seller row was fetched separately; match it against the ask before showing it. */
  sellerRow?: SellerBoardRow;
}

/** Render an ask for a terminal or a plain-text notification. */
export function renderAskText(askLike: Ask | AskInput, options: TextRenderOptions = {}): string {
  const ask = parseAsk(askLike);
  let trust: AskTrust | null = ask.trust;
  if (options.sellerRow) {
    const match = matchSellerRow(options.sellerRow, ask);
    if (match.match) trust = trustFromSellerRow(options.sellerRow, ask.sellerRowUrl ?? ask.trust?.boardRow);
    else trust = { ...trustFromSellerRow(options.sellerRow), denyList: "unknown", verifiedPayee: null };
  }
  const lines = [
    `PERMISSION REQUEST${ask.askId ? ` ${ask.askId}` : ""}`,
    `Seller:      ${ask.seller.name} (${ask.seller.host})`,
    `Payee:       ${payeeLine(ask.seller.payee)}`,
    `Resource:    ${ask.resource.method} ${ask.resource.url}`,
    `This call:   ${ask.price.amount} ${ask.currency}${ask.price.network ? ` on ${ask.price.network}` : ""}`,
    `Period cap:  up to ${ask.grant.cap} ${ask.currency} per ${ask.grant.period} (${periodLabel(ask.grant.period)})`,
    `Expires:     ${ask.grant.expiresAt}`,
    `Issuer:      ${describeIssuer(ask)}`,
    `Board row:   ${describeVerifiedPayee(trust)} · deny list: ${describeDenyList(trust)}`,
  ];
  const boardUrl = trust?.boardRow ?? ask.trust?.boardRow ?? ask.sellerRowUrl;
  if (boardUrl) lines.push(`Board link:  ${boardUrl}`);
  lines.push("Decisions:   approve | deny | approve-for-period");
  lines.push("This asks for permission; it does not take a payment, hold a balance or handle card details.");
  return lines.join("\n");
}
