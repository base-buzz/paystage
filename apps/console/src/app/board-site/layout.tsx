import type { Metadata } from "next";
import type { ReactNode } from "react";
import "../board/board.css";
import "./board-site.css";
import { BoardSiteFooter, BoardSiteHeader } from "@/components/board-site/BoardSiteChrome";

/**
 * 402board's own chrome.
 *
 * The site is served by the console Worker from `app/board-site`, and 402board.com rewrites its clean paths here (see
 * `next.config.ts`). It reuses `board.css` so the board looks like the board on both hosts, and adds the site nav, the
 * mandatory `/list` CTA, and a footer that links the method from every page.
 *
 * `body > .site-header` is hidden here rather than removed from the root layout: the root layout is shared with
 * paystage.xyz, and the host is not known at render time. This stylesheet only exists on board pages, so it cannot
 * affect the PayStage site.
 */
export const metadata: Metadata = {
  metadataBase: new URL("https://402board.com"),
  title: {
    default: "402board — x402 sellers ranked by attributed settlements on Base",
    template: "%s — 402board",
  },
  description:
    "x402 sellers ranked by USDC settlements we can attribute on Base mainnet. Every row links to its settlement on Basescan. Settlements, not HTTP calls.",
  icons: {
    icon: [{ url: "/board-brand/favicon.svg", type: "image/svg+xml" }],
    shortcut: "/board-brand/favicon.svg",
    apple: [{ url: "/board-brand/mark-square.svg", type: "image/svg+xml" }],
  },
  openGraph: {
    type: "website",
    siteName: "402board",
    url: "https://402board.com/",
    images: [{ url: "/board-brand/mark-square.svg", alt: "402board" }],
  },
  robots: { index: true, follow: true },
};

export default function BoardSiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="board-site">
      <style>{`body > .site-header { display: none !important; }`}</style>
      <BoardSiteHeader />
      {children}
      <BoardSiteFooter />
    </div>
  );
}
