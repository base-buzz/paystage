import { CERTIFY_SELLER_LABEL, intel402SellerRecordUrl } from "@/lib/board-site";

/**
 * #1732 — the paid call where a buyer already is: a "Certify this seller — $0.02" action on the 402board
 * seller and payee pages, pointing at the intel402 seller record for that host. A page that knows one host
 * names it in `?host=`; a shared or unresolved payee links the bare POST route and never guesses a host.
 */
export function CertifySellerAction({ host }: { host?: string | null }) {
  const clean = host?.trim().toLowerCase() || null;
  return (
    <p className="bs-certify" data-certify-seller={clean ?? "route"}>
      <a href={intel402SellerRecordUrl(clean)} rel="noopener noreferrer">
        {CERTIFY_SELLER_LABEL}
      </a>
      <span className="bs-certify-note">intel402 seller record · POST · paid in USDC on Base</span>
    </p>
  );
}
