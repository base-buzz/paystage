import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PayeeProfileView } from "@/components/board-site/PayeePageView";
import { boardUrl, payeePath } from "@/lib/board-site";
import { readPayeeProfile, shortPayeeAddress } from "@/lib/payee-page";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type PageProps = { params: Promise<{ address: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { address } = await params;
  const decoded = decodeURIComponent(address);
  const profile = readPayeeProfile(decoded);
  const label = shortPayeeAddress(profile?.displayAddress ?? decoded);
  const canonical = profile ? payeePath(profile.address) : payeePath(decoded);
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

/**
 * `/p/<address>` — one citable page per payee (#1164).
 *
 * The page reads only committed captures through `readPayeeProfile`; no network call happens at
 * request time. The address is looked up case-insensitively for EVM and other address spellings
 * alike, and an address no capture maps answers 404 rather than inventing a page.
 */
export default async function PayeePage({ params }: PageProps) {
  const { address } = await params;
  let decoded = address;
  try {
    decoded = decodeURIComponent(address);
  } catch {
    decoded = address;
  }
  const profile = readPayeeProfile(decoded);
  if (!profile) notFound();
  return <PayeeProfileView profile={profile} />;
}
