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

const GROUPS = [
  {
    heading: "Overview",
    items: [
      { href: "/dashboard", label: "Dashboard", hint: "the nine tabs, at a glance" },
      { href: "/charts", label: "Charts", hint: "the same nine tabs as charts" },
      { href: "/properties", label: "Properties", hint: "seven domains, one sentence each" },
      { href: "/documents", label: "Documents", hint: "the strategy documents, readable" },
      { href: "/plan", label: "Plan", hint: "the master plan, and its drift check" },
      { href: "/prospects", label: "Prospects", hint: "targets, no API" },
      { href: "/products", label: "Products", hint: "our four data APIs — sources, state, price" },
      { href: "/sellers", label: "Sellers", hint: "the market, measured demand" },
      { href: "/costs", label: "Costs", hint: "usage against free tiers" },
      { href: "/ops", label: "Ops", hint: "flight deck, volume, load wallets" },
    ],
  },
  /**
   * #1068: the three instruments that used to be unlisted on `paystage.xyz`. Their URLs are unchanged; they live under
   * the admin shell now, so this group is how an operator finds them without remembering a path.
   */
  {
    heading: "Instruments",
    items: [
      { href: "/backlog", label: "Backlog", hint: "the queue this work comes from" },
      { href: "/manifest", label: "Manifest", hint: "the seed manifest" },
      { href: "/mocks", label: "Mocks", hint: "the product walk-through" },
    ],
  },
] as const;

export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav className="flex flex-1 flex-col gap-4 px-2">
      {GROUPS.map((group) => (
        <div key={group.heading} className="flex flex-col gap-1">
          <p className="px-2 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wider text-[var(--muted)]">{group.heading}</p>
          {group.items.map((item) => {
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
        </div>
      ))}
    </nav>
  );
}
