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
  { href: "/prospects", label: "Prospects", hint: "targets, no API" },
  { href: "/sellers", label: "Sellers", hint: "the market, measured demand" },
  { href: "/costs", label: "Costs", hint: "usage against free tiers" },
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
            <span className="text-sm font-medium">{item.label}</span>
            <span className="text-[11px] text-[var(--muted)]">{item.hint}</span>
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
    <nav aria-label="Admin sections" className="flex gap-1 overflow-x-auto border-b border-[var(--border)] bg-[var(--panel)] px-3 py-2 md:hidden">
      {ADMIN_NAV_ITEMS.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`shrink-0 rounded-md px-2 py-1 text-xs no-underline ${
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
