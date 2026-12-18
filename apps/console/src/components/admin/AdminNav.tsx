"use client";

/**
 * The sidebar's destinations, in the shadcn-admin template's shape: icon + label, an active state, and a muted group heading.
 *
 * The template (satnaing/shadcn-admin) was asked for by the operator on 2026-12-11. Its structure is kept — collapsible-width sidebar, icon
 * rail, active row — without bringing in its Radix sidebar primitive, because the console's `Button` already set the precedent: hand-roll the
 * contract rather than add a dependency that fails the repo's own package check (`clsx`, `class-variance-authority` and `lucide-react` all
 * returned exit 2 on staleness or footprint).
 */
import Link from "next/link";
import { usePathname } from "next/navigation";

export const ADMIN_NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", hint: "the nine tabs, at a glance" },
  { href: "/charts", label: "Charts", hint: "the same nine tabs as charts" },
  { href: "/properties", label: "Properties", hint: "seven domains, one sentence each" },
  { href: "/documents", label: "Documents", hint: "the strategy documents, readable" },
  { href: "/plan", label: "Plan", hint: "the master plan, and its drift check" },
  { href: "/prospects", label: "Prospects", hint: "targets, no API" },
  { href: "/products", label: "Products", hint: "our four data APIs — sources, state, price" },
  { href: "/sellers", label: "Sellers", hint: "the market, measured demand" },
  { href: "/admin/packages", label: "Packages", hint: "real calls, not downloads" },
  { href: "/costs", label: "Costs", hint: "usage against free tiers" },
  { href: "/ops", label: "Ops", hint: "flight deck, volume, load wallets" },
] as const;

export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav className="flex flex-1 flex-col gap-1 px-2">
      <p className="px-2 pb-1 pt-2 text-xs font-medium uppercase tracking-wider text-[var(--muted)]">Overview</p>
      {ADMIN_NAV_ITEMS.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`group flex flex-col rounded-md px-2 py-1.5 no-underline transition-colors ${
              active
                ? "bg-[var(--panel-2)] text-[var(--text)]"
                : "text-[var(--muted)] hover:bg-[var(--panel-2)] hover:text-[var(--text)]"
            }`}
          >
            <span className="text-sm font-medium leading-5">{item.label}</span>
            <span className="text-[11px] leading-4 text-[var(--muted)]">{item.hint}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** The same destinations as a horizontal strip on phones, where the sidebar rail is hidden. */
export function AdminNavMobile() {
  const pathname = usePathname();
  return (
    <nav aria-label="Admin sections" className="flex flex-wrap gap-1 border-b border-[var(--border)] bg-[var(--panel)] px-3 py-2 md:hidden">
      {ADMIN_NAV_ITEMS.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`rounded-md px-2 py-1 text-xs no-underline ${
              active ? "bg-[var(--panel-2)] text-[var(--text)]" : "text-[var(--muted)]"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** The current page's name in the top bar, so a Costs page never reads "Dashboard". */
export function AdminHeaderTitle() {
  const pathname = usePathname();
  const match = ADMIN_NAV_ITEMS.find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
  const label = match?.label ?? (pathname === "/signin" ? "Sign in" : "Dashboard");
  return <span className="text-sm font-medium">{label}</span>;
}
