import type { Metadata } from "next";
import { CitationsView } from "@/components/board-site/CitationsView";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";
import { CITATIONS } from "@/lib/citations";

export const dynamic = "force-static";

const page = BOARD_PAGES.find((entry) => entry.path === "/citations")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

/**
 * `/citations` — the evidence behind 402board's success sentence (#1007).
 *
 * The route is deliberately thin: the view is a component so it can be rendered in a test without importing Next's
 * generated page type, and the ledger is committed data so a citation cannot appear without a URL, a read date and an
 * exact quote.
 */
export default function CitationsPage() {
  return <CitationsView citations={CITATIONS} />;
}
