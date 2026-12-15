import type { ReactNode } from "react";
import Link from "next/link";

import "../landing.css";
import "./developers.css";

/**
 * The developer program's three screens share one shell and one sub-navigation (#1171):
 * join, resources and apps. The site header still comes from the root layout.
 */
export default function DevelopersLayout({ children }: { children: ReactNode }) {
  return (
    <main className="dev-shell">
      <nav className="dev-subnav" aria-label="Developer program">
        <Link href="/developers">Join</Link>
        <Link href="/developers/resources">Resources</Link>
        <Link href="/developers/apps">Apps</Link>
      </nav>
      {children}
    </main>
  );
}
