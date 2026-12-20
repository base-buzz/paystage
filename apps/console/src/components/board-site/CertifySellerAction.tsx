import { INTEL402_SELLER_DOCS, intel402SellerUrl } from "@/lib/board-site";

/**
 * #1732 — the paid call where a buyer already is: a "Certify this seller — $0.02" action on the 402board
 * seller and payee pages, pointing at the intel402 seller record for that host. The board ranks the seller;
 * the certificate answers the question the ranking cannot (in-census/probed state, route count, price band,
 * category median, income when we hold it).
 *
 * The record is a POST of $0.02 in USDC to api.paystage.xyz; a browser GET on that URL answers 405, so the
 * action links to the record and says it is a POST, with the documentation beside it. `host: null` renders the
 * documentation link only — a payee with no probed host has no seller record to name.
 */
export function CertifySellerAction({ host, note }: { host: string | null; note?: string }) {
  const clean = host === null ? null : host.trim().toLowerCase();
  const href = clean === null ? INTEL402_SELLER_DOCS : intel402SellerUrl(clean);
  return (
    <p className="bs-callout" data-certify-seller={clean ?? "none"}>
      <a href={href}>{clean === null ? "Certify a seller — $0.02" : "Certify this seller — $0.02"}</a>{" "}
      <span className="muted">
        {note ??
          (clean === null
            ? "No probed host is tied to this payee; the certificate takes a host. What the certificate answers: "
            : "The intel402 seller record for this host: a POST of $0.02 in USDC; a browser GET answers 405. What it answers: ")}
        <a href={INTEL402_SELLER_DOCS}>{INTEL402_SELLER_DOCS.replace("https://", "")}</a>
      </span>
    </p>
  );
}
