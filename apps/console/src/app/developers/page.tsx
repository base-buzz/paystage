import type { Metadata } from "next";
import Link from "next/link";

import { DeveloperJoin } from "@/components/developers/DeveloperJoin";
import { DEVELOPER_PROPERTIES } from "@/lib/developer-program";

export const metadata: Metadata = {
  title: "Developer program",
  description:
    "Create a PayStage API key with no sign-in from + Create Key in the top nav, then optionally claim it with one wallet signature. Membership is stored server-side against your address, and every resource is in one list.",
  alternates: { canonical: "https://paystage.xyz/developers" },
};

/**
 * The join screen (#1171). One SIWE signature, no form; a wallet that is already a member is sent
 * straight to the resources list by <DeveloperJoin />.
 */
export default function DeveloperJoinPage() {
  return (
    <>
      <p className="dev-eyebrow">Developer program</p>
      <h1 className="dev-title">One wallet signature. Every resource in one list.</h1>
      <p className="dev-lead">
        Create an API key from <strong>+ Create Key</strong> in the top-right of any property with no sign-in, then read
        every endpoint we serve with its price, its free allowance and a copy-paste curl. Join once with a wallet only
        when you want to claim that key and manage apps across our properties.
      </p>

      <section className="dev-section" aria-label="Create a key">
        <div className="dev-card">
          <h2>Get a key first, claim it later</h2>
          <p>
            <strong>+ Create Key</strong> in the top nav creates an anonymous key in one click and shows it once, with a
            copy button. No session is required: the key is the account. SIWE is the optional claim — sign in with
            Ethereum to bind a wallet to the key and manage it from the dashboard.
          </p>
          <p>
            Send the key as <code className="dev-mono">Authorization: Bearer psk_…</code> on the API. Only its SHA-256
            hash is stored; the full key is shown once and is never shown again after navigation.
          </p>
        </div>
      </section>

      <section className="dev-section" aria-label="Join">
        <DeveloperJoin />
      </section>

      <div className="dev-grid">
        <section className="dev-card" aria-labelledby="dev-why">
          <h2 id="dev-why">Why a membership</h2>
          <p>
            Membership gives us a wallet address to reach about listings, featured slots and usage allowances —
            never a money reward. It also records which resources and apps a developer is using, so the resources
            we document are the ones people actually call.
          </p>
          <p>There is no subscription, no billing and nothing to cancel.</p>
        </section>

        <section className="dev-card" aria-labelledby="dev-stored">
          <h2 id="dev-stored">What is stored, and where</h2>
          <p>
            The signed address and a join timestamp, in the database against that address — not only in the session
            cookie. Apps you create store a name, a property, a key prefix, the key&apos;s SHA-256 hash and a revoke
            timestamp.
          </p>
          <p>
            The full app key is shown once at creation and never stored in plaintext. There is no password field and
            no second account system: SIWE is the identity.
          </p>
        </section>

        <section className="dev-card" aria-labelledby="dev-properties">
          <h2 id="dev-properties">Apps across the properties</h2>
          <p>One wallet can hold app records on any of the project&apos;s public properties:</p>
          <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 14, lineHeight: 1.7, color: "var(--lp-dim)" }}>
            {DEVELOPER_PROPERTIES.map((property) => (
              <li key={property.id}>
                <a href={property.url} rel="noreferrer" style={{ color: "var(--lp-text)" }}>
                  {property.label}
                </a>{" "}
                <code className="dev-mono">{property.id}</code>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="dev-section" aria-labelledby="dev-next">
        <h2 id="dev-next" className="dev-section-title">
          Already a member, or just looking?
        </h2>
        <div className="dev-actions" style={{ marginTop: 0 }}>
          <Link className="dev-btn" href="/developers/resources">
            Browse all resources
          </Link>
          <Link className="dev-btn" href="/developers/apps">
            Manage your apps
          </Link>
        </div>
      </section>
    </>
  );
}
