import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";

import { DeveloperAppsView } from "@/components/developers/DeveloperAppsView";
import { SIWE_SESSION_COOKIE, open } from "@/lib/siwe/session";
import { getMembership, listApps } from "@/lib/developer-store";
import type { DeveloperApp } from "@/lib/developer-program";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Developer apps",
  description:
    "Manage your app records and keys per property: create one against a property, see its key prefix, and revoke it.",
  robots: { index: false, follow: false, nocache: true },
};

const FIXTURE_ADDRESS = "0x1111111111111111111111111111111111111111";
const FIXTURE_APPS: DeveloperApp[] = [
  {
    id: "a1b2c3d4e5f60718293a4b5c",
    property: "paystage.xyz",
    name: "checkout-agent",
    key_prefix: "psk_9f3a2c1d",
    created_at: "2026-12-10T09:12:00.000Z",
    revoked_at: null,
  },
  {
    id: "b2c3d4e5f60718293a4b5c6d",
    property: "paystage.xyz",
    name: "treasury-watch",
    key_prefix: "psk_4d8e7f20",
    created_at: "2026-12-08T16:40:00.000Z",
    revoked_at: "2026-12-12T11:05:00.000Z",
  },
  {
    id: "c3d4e5f60718293a4b5c6d7e",
    property: "402board.com",
    name: "seller-rank-bot",
    key_prefix: "psk_77b1e0a9",
    created_at: "2026-12-11T14:22:00.000Z",
    revoked_at: null,
  },
];

async function sessionAddress(): Promise<string | null> {
  try {
    const store = await cookies();
    const token = store.get(SIWE_SESSION_COOKIE)?.value;
    if (!token) return null;
    const opened = await open(token);
    if (!opened) return null;
    const address = opened.payload.trim().toLowerCase();
    return /^0x[0-9a-f]{40}$/.test(address) ? address : null;
  } catch {
    return null;
  }
}

/**
 * The apps screen (#1171). Membership is checked against the server-side row, not the cookie alone:
 * a valid session without a `developer_members` row sees the join prompt rather than an empty list.
 */
export default async function DeveloperAppsPage() {
  const fixtures = process.env.DEVELOPER_FIXTURES === "1";

  let storage: "ok" | "not_configured" | "unavailable" = "ok";
  let address: string | null = null;
  let isMember = false;
  let apps: DeveloperApp[] = [];

  if (fixtures) {
    address = FIXTURE_ADDRESS;
    isMember = true;
    apps = FIXTURE_APPS;
  } else {
    address = await sessionAddress();
    if (address) {
      const membership = await getMembership(address);
      if (!membership.ok) {
        storage = membership.reason === "not_configured" ? "not_configured" : "unavailable";
      } else if (membership.value) {
        isMember = true;
        const listed = await listApps(address);
        if (!listed.ok) {
          storage = listed.reason === "not_configured" ? "not_configured" : "unavailable";
        } else {
          apps = listed.value;
        }
      }
    }
  }

  return (
    <>
      <p className="dev-eyebrow">Developer apps</p>
      <h1 className="dev-title">Your apps, one section per property.</h1>
      <p className="dev-lead">
        Create an app against a property, see its key prefix, and revoke it when you no longer use it. Revoked
        records stay listed with their revoke date so the history is clear.
      </p>

      <section className="dev-section" aria-label="App records">
        <DeveloperAppsView storage={storage} address={address} isMember={isMember} initialApps={apps} />
      </section>

      <section className="dev-section" aria-labelledby="dev-apps-note">
        <h2 id="dev-apps-note" className="dev-section-title">
          How keys work
        </h2>
        <div className="dev-card">
          <p>
            Each app record holds a key prefix for display and a SHA-256 hash of the full key. The full key is
            returned once at creation; the server cannot show it again. Revoking an app sets its revoke timestamp
            and leaves the record in place.
          </p>
          <p>
            The address that owns an app comes only from your sealed SIWE session. Another wallet cannot see or
            revoke your records.
          </p>
          <div className="dev-actions">
            <Link className="dev-btn" href="/developers/resources">
              See every resource
            </Link>
            <Link className="dev-btn" href="/developers">
              Back to join
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
