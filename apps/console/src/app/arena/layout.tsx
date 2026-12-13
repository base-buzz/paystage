import type { ReactNode } from "react";

import "./arena.css";

/**
 * the402pump's segment layout.
 *
 * The arena is an application, not a page on the marketing site: it owns the viewport, its top bar is the only
 * navigation, and the page itself never scrolls — each panel scrolls inside the shell. It therefore renders no
 * `SiteHeader`; that component stays in `app/layout.tsx` for every other route.
 *
 * The host rewrite in `next.config.ts` serves this route as `the402pump.fun/`, where the client pathname is `/`, so
 * the root layout also drops `SiteHeader` for that host (see the comment there). Both paths reach this shell.
 */
export default function ArenaLayout({ children }: { children: ReactNode }) {
  return (
    <div className="arena-shell" data-arena-shell>
      {children}
    </div>
  );
}
