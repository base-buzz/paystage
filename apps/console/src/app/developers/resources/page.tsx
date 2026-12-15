import type { Metadata } from "next";
import Link from "next/link";

import { DeveloperResourceList } from "@/components/developers/DeveloperResourceList";
import { DEVELOPER_RESOURCES, paidResourceCount } from "@/lib/developer-resources";

export const metadata: Metadata = {
  title: "Developer resources",
  description:
    "Every PayStage resource in one list: its price, its free allowance and a copy-paste curl — from x402 evaluations and intel402 to the free directory and discovery JSON.",
  alternates: { canonical: "https://paystage.xyz/developers/resources" },
};

/**
 * The resources list (#1171). Everything we serve in one list, grouped nowhere else: each card
 * carries the price, the free allowance and a copy-paste curl. Anyone can read it; joining records
 * the membership and unlocks app management.
 */
export default function DeveloperResourcesPage() {
  const total = DEVELOPER_RESOURCES.length;
  const paid = paidResourceCount();
  const free = total - paid;

  return (
    <>
      <p className="dev-eyebrow">Developer resources</p>
      <h1 className="dev-title">Every resource, one list.</h1>
      <p className="dev-lead">
        Method, path, price, free allowance and a <strong>copy-paste curl</strong> for every endpoint we serve.
        Paid calls use x402 in USDC on Base; free endpoints need no key and no account.
      </p>

      <p className="dev-list-summary">
        <span>
          <strong>{total}</strong> resources
        </span>
        <span>
          <strong>{paid}</strong> paid over x402
        </span>
        <span>
          <strong>{free}</strong> free
        </span>
      </p>

      <div className="dev-actions">
        <Link className="dev-btn dev-btn-primary" href="/developers">
          Join with a wallet
        </Link>
        <Link className="dev-btn" href="/developers/apps">
          Manage your apps
        </Link>
      </div>

      <DeveloperResourceList resources={DEVELOPER_RESOURCES} />
    </>
  );
}
