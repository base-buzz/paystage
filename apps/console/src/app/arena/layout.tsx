import type { ReactNode } from "react";

import { DeckFooter } from "@/components/deck/DeckFooter";
import { DeckPromoBar } from "@/components/deck/DeckPromoBar";
import { DeckTicker } from "@/components/deck/DeckTicker";
import { DeckTopBar } from "@/components/deck/DeckTopBar";

import "@/components/deck/deck.css";

/**
 * the402pump's deck shell.
 *
 * The arena is an application, not a page on the marketing site: it owns the viewport, its top bar is the only
 * navigation, and the page itself never scrolls — each column scrolls inside the shell. It therefore renders no
 * `SiteHeader`; that component stays in `app/layout.tsx` for every other route.
 *
 * Measured shell, not a restyle: a 36px promo bar, 64px top bar, 32px ticker band, a flex deck
 * (`360 / 450 / 360 / 360`, `min-width: 360px`, `grow 1`, 4px gaps, 16px side padding, 4px vertical) and a 33px
 * footer. The numbers come from `docs/plan/pumpfun-deck-clone.md` §1; the column contents are the page's.
 *
 * The host rewrite in `next.config.ts` serves this route as `the402pump.fun/`, where the client pathname is `/`, so the
 * root layout also drops `SiteHeader` for that host (see the comment there). Both paths reach this shell.
 */
export default function ArenaLayout({ children }: { children: ReactNode }) {
  const now = Date.now();
  return (
    <div className="deck-shell" data-deck-shell>
      <DeckPromoBar />
      <DeckTopBar />
      <DeckTicker />
      <div className="deck-container" data-deck-container>
        {children}
      </div>
      <DeckFooter now={now} />
    </div>
  );
}
