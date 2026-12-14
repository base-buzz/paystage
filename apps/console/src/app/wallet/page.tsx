import type { Metadata } from "next";

import "../landing.css";
import { SiweStub } from "@/components/SiweStub";
import { SyncPrefs } from "@/components/SyncPrefs";

/**
 * `/wallet` — the wallet/pass surface the console's developer and device panels belong to.
 *
 * `SiweStub` scans the connected wallet's outstanding USDC approvals; `SyncPrefs` carries two settings between devices
 * with a signed message. Neither is part of the try-it job, so they moved here when `/console` became one route with one
 * purpose. The page is linked from the header's overflow menu and from the console's foot, not from the primary nav: a
 * visitor who wants a payment verdict should not have to pass a wallet-connection screen to get one.
 */

export const metadata: Metadata = {
  title: "Wallet",
  description:
    "Connect a wallet to scan outstanding USDC approvals and carry PayStage settings between devices. Nothing is signed on-chain.",
  robots: { index: false, follow: false },
};

export default function WalletPage() {
  const siweEnabled = process.env.NEXT_PUBLIC_SIWE_ENABLED === "1";

  return (
    <main id="main" className="lp">
      <div className="lp-wrap wallet-wrap">
        <p className="lp-eyebrow">Wallet &amp; pass</p>
        <h1 className="lp-h1 wallet-title">Your wallet, your settings.</h1>
        <p className="lp-lede wallet-lede">
          Connect once with a signed message. The scan is read-only, the settings are optional, and nothing here signs a
          transaction or moves funds. Checking a pass instead? <a className="link" href="/verify">Verify a pass</a>.
        </p>

        <div className="wallet-stack">
          <SiweStub enabled={siweEnabled} />
          <SyncPrefs primary={!siweEnabled} />
        </div>
      </div>
    </main>
  );
}
