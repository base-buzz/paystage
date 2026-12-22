import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BASESCAN_ADDRESS, sellersFromDirectory } from "@/lib/board-model";
import { PayeeBuyerClassPanel, PayeeHeldPanel, PayeeLivePanel, payeePageTitle } from "@/components/board-site/PayeePanels";
import { PayeeProfileView } from "@/components/board-site/PayeePageView";
import { CertifySellerAction } from "@/components/board-site/CertifySellerAction";
import { SharedPayeeAttributionCard } from "@/components/SharedPayeeAttributionPanel";
import { Ax1PayeeNote } from "@/components/board-site/Ax1PayeeNote";
import { AX1_PAYEE } from "@/lib/ax1-prices";
import { sharedPayeeFor, sharedPayeeLabel } from "@/lib/shared-payee-attribution";
import { boardUrl, payeePath } from "@/lib/board-site";
import { readPayeeProfile, shortPayeeAddress } from "@/lib/payee-page";
import { readPayeeLiveLookup } from "@/lib/payee-live";
import { heldPayee } from "@/lib/scan";
import { OperatorClusterCard } from "@/components/board-site/OperatorClusterCard";
import { operatorClusterForPayee } from "@/lib/operator-labels";
import { ONE_SHOT_PAYEE_LABEL, oneShotPayeeByAddress } from "@/lib/one-shot-payees";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const EVM_ADDRESS = /^0x[0-9a-f]{40}$/i;
const OTHER_PAYEE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

type PageProps = { params: Promise<{ payee: string }> };

function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { payee } = await params;
  const clean = decodeParam(payee).trim();
  const profile = readPayeeProfile(clean);
  if (profile) {
    const label = shortPayeeAddress(profile.displayAddress);
    const canonical = payeePath(profile.address);
    return {
      title: `Payee ${label}`,
      description: `What 402board holds for ${label}: host listings, advertised price, 7-day transfers, top-1 payer share, earliest-seen date and the measurement date of each figure, with the payee-map coverage line.`,
      alternates: { canonical: boardUrl(canonical) },
      openGraph: {
        type: "website",
        siteName: "402board",
        url: boardUrl(canonical),
        title: `Payee ${label}`,
        description: `Hosts, advertised price, 7-day transfers, top-1 payer share and measurement dates for ${label} on 402board.`,
        images: [{ url: "/board-brand/mark-square.svg", alt: "402board" }],
      },
      robots: { index: true, follow: true },
    };
  }
  const canonical = payeePath(clean);
  return {
    title: payeePageTitle(clean),
    description: `What 402board holds for ${shortPayeeAddress(clean)} in its 7-day captures, beside a bounded live USDC read on Base with its own block window and a failed lookup labelled failed.`,
    alternates: { canonical: boardUrl(canonical) },
    openGraph: {
      type: "website",
      siteName: "402board",
      url: boardUrl(canonical),
      title: payeePageTitle(clean),
      description: `Held 7-day figures and a bounded live USDC read for ${shortPayeeAddress(clean)} on 402board.`,
      images: [{ url: "/board-brand/mark-square.svg", alt: "402board" }],
    },
    robots: { index: true, follow: true },
  };
}

/**
 * `/p/<address>` — one citable page per payee (#1164) and the live Base read (#1074).
 *
 * A payee the committed captures can map renders the #1164 profile: hosts, advertised price,
 * 7-day transfers, top-1 payer share, earliest-seen date, the measurement date of every figure and
 * the #1142 coverage line. A valid address the captures cannot map still answers 200 with the #1074
 * held + live panels, where a missing aged figure reads `not measured`, never zero. Anything that is
 * neither is a 404.
 */
export default async function PayeePage({ params }: PageProps) {
  const { payee } = await params;
  const decoded = decodeParam(payee).trim();
  const EVM = EVM_ADDRESS.test(decoded);
  const profile = readPayeeProfile(decoded);
  if (!profile && !EVM && !OTHER_PAYEE.test(decoded)) notFound();

  const clean = profile ? profile.address : EVM ? decoded.toLowerCase() : decoded;
  const live = await readPayeeLiveLookup(clean);
  if (profile) {
    return (
      <PayeeProfileView
        profile={profile}
        live={live}
        ax1Note={clean === AX1_PAYEE ? <Ax1PayeeNote /> : null}
      />
    );
  }

  const held = heldPayee(clean);
  const operatorCluster = operatorClusterForPayee(clean);
  const shared = sharedPayeeFor(clean);
  const seller = sellersFromDirectory().sellers.find((entry) => entry.payees.includes(clean)) ?? null;
  const certifyHost =
    seller?.host ??
    (held.hosts.length === 1 ? held.hosts[0].host : null) ??
    (shared && shared.candidate_hosts.length === 1 ? shared.candidate_hosts[0].host : null) ??
    (operatorCluster && operatorCluster.hosts.length === 1 ? operatorCluster.hosts[0] : null);
  const oneShot = oneShotPayeeByAddress(clean);

  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/scan">← scan</Link>
        </p>
        <h1>{payeePageTitle(clean)}</h1>
        {oneShot ? (
          <p className="bs-eyebrow" data-one-shot-payee={oneShot.host}>
            {ONE_SHOT_PAYEE_LABEL} on {oneShot.host} · sampled {oneShot.sampleDate} · not a seller wallet
          </p>
        ) : null}
        {shared ? (
          <p className="bs-eyebrow" data-shared-payee-header={shared.payee}>
            {sharedPayeeLabel(shared)} — the transfer total is never one host&apos;s volume
          </p>
        ) : null}
        <p className="scan-address">
          {EVM ? (
            <a href={BASESCAN_ADDRESS(clean)} target="_blank" rel="noopener noreferrer">
              {clean}
            </a>
          ) : (
            clean
          )}
        </p>
        <p>
          {oneShot
            ? `This address is one sample from ${oneShot.host}, which quotes a fresh EVM payee on every 402 request. The field names the class and the sample date; no wallet family or account type is inferred.`
            : held.market
              ? `This payee is in the 7-day volume capture and appears on ${held.listedHosts} swept host listing${held.listedHosts === 1 ? "" : "s"}.`
              : "This payee is not in our dated volume capture. That is not the same as zero."}{" "}
          The left panel is what we hold; the right panel is a live read of the last blocks, with its own window.
        </p>
      </header>

      <CertifySellerAction host={certifyHost} />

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
