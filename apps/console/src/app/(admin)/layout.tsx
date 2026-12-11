import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { AdminThemeToggle } from "./AdminThemeToggle";

/**
 * The admin host's shell: a dashboard, not a page of the site.
 *
 * `admin.paystage.xyz` serves this and the dashboard, nothing else (middleware 404s every other path, and the root layout hides the public
 * header on this host). The shape is the shadcn dashboard pattern — a fixed sidebar of destinations, a compact top bar, a content column —
 * built from this app's own tokens rather than a component library, because the console has no Tailwind and adding one for two pages would
 * be a second styling system.
 *
 * It keeps the wordmark and the favicon, and nothing else from `paystage.xyz`: no site nav, no marketing, no link back into the public
 * pages.
 */
export const metadata: Metadata = {
  title: { default: "Sift — operator dashboard", template: "%s — Sift" },
  robots: { index: false, follow: false },
};

const NAV = [
  { href: "/sift/prospects", label: "Prospects", hint: "sellers, demand, scores" },
  { href: "/sift/costs", label: "Costs", hint: "usage against free tiers" },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="admin-shell">
      <aside className="admin-side">
        <Link href="/sift/prospects" className="admin-brand">
          <img src="/favicon.svg" alt="" width={18} height={18} />
          <span className="admin-brand-name">PayStage</span>
          <span className="admin-brand-tag">admin</span>
        </Link>
        <nav className="admin-nav">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="admin-nav-item">
              <span className="admin-nav-label">{item.label}</span>
              <span className="admin-nav-hint">{item.hint}</span>
            </Link>
          ))}
        </nav>
        <div className="admin-side-foot">
          <span className="admin-host">admin.paystage.xyz</span>
        </div>
      </aside>
      <div className="admin-main">
        <header className="admin-top">
          <span className="admin-crumb">Sift</span>
          <span className="admin-top-note">operator dashboard</span>
          <span className="admin-top-spacer" />
          <AdminThemeToggle />
        </header>
        <div className="admin-content">{children}</div>
      </div>
    </div>
  );
}
