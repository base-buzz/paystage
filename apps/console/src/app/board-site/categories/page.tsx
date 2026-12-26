import type { Metadata } from "next";
import { BoardCategories } from "@/components/board-site/BoardCategories";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

export const dynamic = "force-static";

const page = BOARD_PAGES.find((entry) => entry.path === "/categories")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  openGraph: {
    type: "website",
    url: boardUrl(page.path),
    siteName: "402board",
    title: page.title,
    description: page.description,
    images: [{ url: "/board-brand/mark-square.svg", alt: "402board" }],
  },
  robots: { index: true, follow: true },
};

/**
 * `/categories` — dated categories over the observatory's provider capture (#1271).
 *
 * The first category is `stock/equity/RWA`: the 16 stock/equity/RWA-named providers already in the
 * 2026-12-13 capture, with the one endpoint that names tokenized equities called out and both measured
 * volumes (transfers and reported income) linked with their capture date.
 */
export default function CategoriesPage() {
  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <h1>Categories</h1>
        <p>
          Dated slices of the x402 provider capture, with every host, price and measured volume drawn from the
          committed capture and its date stated beside it.
        </p>
      </header>
      <BoardCategories />
    </main>
  );
}
