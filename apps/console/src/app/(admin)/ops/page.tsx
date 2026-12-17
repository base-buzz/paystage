import type { Metadata } from "next";

import "../../landing.css";
import { ProgressStrip } from "@/components/ProgressStrip";
import { SyntheticWallets } from "@/components/SyntheticWallets";
import { VolumeChart } from "@/components/VolumeChart";
import { getMetrics } from "@/lib/metrics";

/**
 * `/ops` — the operator flight deck, on the admin host and nowhere else.
 *
 * The public `/console` used to carry the call-volume chart, the release/download progress and the load wallets. Those
 * are answers to "is our own machine behaving", not "should I trust this payment", so they moved here beside the
 * dashboard, sellers and costs pages. The middleware host guard is what makes "nowhere else" true: `/ops` on
 * `paystage.xyz` is a 404, and on the admin host it sits behind the same SIWE session and allowlist as the rest of the
 * dashboard.
 */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Ops",
  description: "Operator flight deck: call volume, release progress and load wallets.",
  robots: { index: false, follow: false, nocache: true },
};

export default async function OpsPage() {
  const m = await getMetrics();

  return (
    <main>
      <h1 className="admin-title">
        Ops <span className="admin-title-note">flight deck</span>
      </h1>
      <p className="admin-lead">
        Our own behaviour, measured: call volume by source, release and download progress, and the wallets our loadgen
        and probes pay from. The public trust feed is on <code>paystage.xyz/status</code>.
      </p>
      {m.note ? <p className="admin-meta">{m.note}</p> : null}

      <div className="ops-stack">
        <VolumeChart data={m.volume} />
        <ProgressStrip />
        <SyntheticWallets />
      </div>
    </main>
  );
}
