import type { Metadata } from "next";
import { RouteLeaderboard } from "@/components/board-site/RouteLeaderboard";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

const page = BOARD_PAGES.find((entry) => entry.path === "/routes")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    url: boardUrl(page.path),
    siteName: "402board",
    title: page.title,
    description: page.description,
    images: [{ url: "/board-brand/mark-square.svg", alt: "402board" }],
  },
};

/**
 * `/routes` — the price-sorted atlas with a sanity rule (#1294).
 *
 * Every figure comes from the committed route-leaderboard snapshot generated from the tools atlas; the page has no
 * data fetch and no client JavaScript. The advertised-price column sorts both ways through the query string, and a
 * host filter lets every host row link straight to its own routes.
 */
export default async function RoutesPage({
  searchParams,
}: {
  searchParams: Promise<{ origin?: string | string[]; sort?: string | string[] }>;
}) {
  const params = await searchParams;
  return <RouteLeaderboard search={params} />;
}
