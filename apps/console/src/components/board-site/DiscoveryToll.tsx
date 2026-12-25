import { X402SCAN_TOLL, formatTollUsd, type X402scanToll } from "@/lib/x402scan-toll";

/**
 * Our free index beside x402scan's measured paid toll (#1278).
 *
 * Every number is read from the committed `x402scan-toll.json` artefact, so the copy cannot drift from the chain scan.
 * The sentence is about the cost of a read on the discovery step — a dated level, not a verdict on the paid-read model
 * and not a judgement on x402scan's business.
 */
export function DiscoveryToll({ toll = X402SCAN_TOLL }: { toll?: X402scanToll }) {
  return (
    <section className="bs-toll" aria-labelledby="discovery-toll-heading" data-x402scan-toll>
      <div className="bs-toll-card bs-toll-free">
        <h2 id="discovery-toll-heading">Our index is free to read</h2>
        <p>
          402board&rsquo;s x402 index is free to read — no account and no per-read payment, for a human or an agent.
        </p>
        <p>
          Every ranked row links to its settlement on Basescan, and the full directory is free at{" "}
          <code>directory.json</code>. No paid placement — a place cannot be bought.
        </p>
        <p>The board is server-rendered, with no cookies, no tracking scripts and no account.</p>
      </div>
      <div className="bs-toll-card bs-toll-paid">
        <h2>x402scan&rsquo;s paid API: {formatTollUsd(toll.pricePerReadUsd)} a read</h2>
        <p>
          One payTo{" "}
          <a href={`https://basescan.org/address/${toll.payTo}`} target="_blank" rel="noopener noreferrer">
            <code className="bs-toll-address">{toll.payTo}</code>
          </a>{" "}
          on Base USDC serves the paid reads (<code>resources/search</code> is {formatTollUsd(toll.searchPriceUsd)}).
          Measured <strong>{toll.measuredOn}</strong> with <code>eth_getLogs</code> over {toll.windowDays} days:{" "}
          <strong>
            {toll.transfers180d.toLocaleString("en-US")} payments from {toll.distinctWallets.toLocaleString("en-US")} wallets,{" "}
            {formatTollUsd(toll.totalUsdc)}
          </strong>
          .
        </p>
        <p className="bs-toll-note">
          A paid read is a <strong>toll on the discovery step</strong> — the cost of asking who sells what before any
          resource is bought. That is a dated level on one payee, not a verdict on the paid-read model, and it measures
          the cost of a read, not the size of x402scan&rsquo;s business. One payTo serves all {toll.pathsDecoded} decoded{" "}
          <code>/api/x402/*</code> paths ({toll.pathsTotal} total), so the chain cannot split a payment by path.
        </p>
      </div>
    </section>
  );
}
