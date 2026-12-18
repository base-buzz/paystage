import type { Metadata } from "next";

import { ClaimKeyPanel } from "./ClaimKeyPanel";

export const metadata: Metadata = {
  title: "Claim an API key",
  description: "Finish claiming a PayStage API key with one Ethereum signature.",
  robots: { index: false, follow: false, nocache: true },
};

/**
 * Cross-origin claim handoff (#1632). vouchguard.app's `+ Create Key` dialog opens this page in
 * a popup and hands it the key over postMessage; nothing about the key is in the URL.
 */
export default function ClaimKeyPage() {
  return (
    <>
      <p className="dev-eyebrow">Claim a key</p>
      <h1 className="dev-title">Sign in with Ethereum to claim.</h1>
      <p className="dev-lead">
        The key was already created with no sign-in. This step only binds a wallet to it so the account can be managed
        from the dashboard; skipping it leaves the key working anonymously.
      </p>
      <section className="dev-section" aria-label="Claim key">
        {/* Resolved on the server: a client component must not read process.env (check-client-env). */}
        <ClaimKeyPanel allowLocal={process.env.NODE_ENV !== "production"} />
      </section>
    </>
  );
}
