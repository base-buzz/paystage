import type { ReactNode } from "react";

import "@/components/deck/deck.css";

/**
 * the402pump deck route. The shell itself is rendered by the page so the top bar, ticker, three columns
 * and footer share one read instant; this layout exists to load the deck stylesheet into the route chunk.
 * The umbrella SiteHeader returns null for `/arena`, so no marketing chrome is rendered on the game host.
 */
export default function ArenaLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
