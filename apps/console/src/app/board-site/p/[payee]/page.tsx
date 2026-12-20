import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BASESCAN_ADDRESS } from "@/lib/board-model";
import { PayeeBuyerClassPanel, PayeeHeldPanel, PayeeLivePanel, payeePageTitle } from "@/components/board-site/PayeePanels";
import { SharedPayeeAttributionCard } from "@/components/SharedPayeeAttributionPanel";
import { sharedPayeeFor, sharedPayeeLabel } from "@/lib/shared-payee-attribution";
import { boardUrl } from "@/lib/board-site";
import { readPayeeLiveLookup } from "@/lib/payee-live";
import { heldPayee, shortPayee } from "@/lib/scan";
import { OperatorClusterCard } from "@/components/board-site/OperatorClusterCard";
import { operatorClusterForPayee } from "@/lib/operator-labels";
import { CertifySellerAction } from "@/components/board-site/CertifySellerAction";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const EVM_ADDRESS = /^0x[0-9a-f]{40}$/i;
const OTHER_PAYEE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

type PageProps = { params: Promise<{ payee: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { payee } = await params;
  const clean = payee.trim();
  return {
    title: payeePageTitle(clean),
    description: `What 402board holds for ${shortPayee(clean)} in its 7-day captures, beside a bounded live USDC read on Base with its own block window and a failed lookup labelled failed.`,
    alternates: { canonical: boardUrl(`/p/${clean.toLowerCase()}`) },
    robots: { index: true, follow: true },
  };
}

/**
 * `/p/<payee>` — the held figure and the live chain read, side by side (#1074).
 *
 * The two panels are deliberately separate: different methods, different windows. The live read is bounded,
 * cached and rate-limited in `payee-live.ts`; a timeout renders as a failure, never as zero.
 */
export default async function PayeePage({ params }: PageProps) {
  const { payee } = await params;
  const clean = payee.trim().toLowerCase();
  if (!EVM_ADDRESS.test(clean) && !OTHER_PAYEE.test(clean)) notFound();

  const held = heldPayee(clean);
  const live = await readPayeeLiveLookup(clean);
  const operatorCluster = operatorClusterForPayee(clean);
  const shared = sharedPayeeFor(clean);

  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/scan">← scan</Link>
        </p>
        <h1>{payeePageTitle(clean)}</h1>
        {shared ? (
          <p className="bs-eyebrow" data-shared-payee-header={shared.payee}>
            {sharedPayeeLabel(shared)} — the transfer total is never one host&apos;s volume
          </p>
        ) : null}
        <p className="scan-address">
          {EVM_ADDRESS.test(clean) ? (
            <a href={BASESCAN_ADDRESS(clean)} target="_blank" rel="noopener noreferrer">
              {clean}
            </a>
          ) : (
            clean
          )}
        </p>
        <p>
          {held.market
            ? `This payee is in the 7-day volume capture and appears on ${held.listedHosts} swept host listing${held.listedHosts === 1 ? "" : "s"}.`
            : "This payee is not in our dated volume capture. That is not the same as zero."}{" "}
          The left panel is what we hold; the right panel is a live read of the last blocks, with its own window.
        </p>
      </header>

      {held.hosts.length > 0 ? (
        held.hosts.slice(0, 5).map((entry) => <CertifySellerAction key={entry.host} host={entry.host} />)
      ) : (
        <CertifySellerAction host={null} />
      )}


      {operatorCluster ? <OperatorClusterCard cluster={operatorCluster} /> : null}

      <div className="scan-split">
        <PayeeHeldPanel held={held} />
        <PayeeLivePanel lookup={live} />
      </div>

      <SharedPayeeAttributionCard address={clean} />

      <p className="bs-callout">
        <strong>The two panels are never added together.</strong> The held figure is the observatory&apos;s 7-day
        window joined to the payee sweep; the live block is a direct USDC transfer read over a much shorter block
        range. They answer different questions, so a transfer can appear live and still not change the held number.
        <br />
        <strong>Monitor/test spend is shown beside demand and never summed into it.</strong> The live lookup labels
        each Base payer with a buyer_class from the public monitor/test wallet list; unlabelled payers are the demand
        side. The two buckets are printed separately and never combined.
      </p>

      <PayeeBuyerClassPanel />
    </main>
  );
}
