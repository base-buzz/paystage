"use client";

/**
 * The sidebar's destinations: grouped, collapsible sections in the shadcn-admin template's shape — icon-free
 * labels with a group heading and a disclosure toggle. The template (satnaing/shadcn-admin) was asked for by
 * the operator on 2026-12-11; its structure is kept without bringing in its Radix sidebar primitive, because
 * the console's `Button` already set the precedent: hand-roll the contract rather than add a dependency that
 * fails the repo's own package check (`clsx`, `class-variance-authority` and `lucide-react` all returned exit
 * 2 on staleness or footprint).
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

interface NavItem {
  href: string;
  label: string;
  hint: string;
}

interface NavGroup {
  id: string;
  label: string;
  items: readonly NavItem[];
}

const GROUPS: readonly NavGroup[] = [
  {
    id: "overview",
    label: "Overview",
    items: [
      { href: "/dashboard", label: "Dashboard", hint: "the ten tabs, at a glance" },
      { href: "/charts", label: "Charts", hint: "the same ten tabs as charts" },
      { href: "/distribution", label: "Distribution", hint: "sitemaps, directory submissions" },
      { href: "/ops", label: "Ops", hint: "flight deck, volume, load wallets" },
    ],
  },
  {
    id: "market",
    label: "Market",
    items: [
      { href: "/sellers", label: "Sellers", hint: "the market, measured demand" },
      { href: "/products", label: "Products", hint: "our four data APIs — sources, state, price" },
      { href: "/prospects", label: "Prospects", hint: "targets, no API" },
      { href: "/properties", label: "Properties", hint: "seven domains, one sentence each" },
    ],
  },
  {
    id: "tabs",
    label: "Dashboard tabs",
    items: [
      { href: "/dashboard?tab=machine", label: "Machine", hint: "host vitals, CI, model router, telemetry" },
      { href: "/dashboard?tab=queue", label: "Queue", hint: "loop queue, gates, merge health" },
      { href: "/dashboard?tab=research", label: "Research", hint: "the R# queue and claim ledger" },
      { href: "/dashboard?tab=money", label: "Money", hint: "payments, volume, provenance" },
      { href: "/dashboard?tab=spend", label: "Spend", hint: "model spend against the cap" },
      { href: "/dashboard?tab=traffic", label: "Traffic", hint: "sources by property" },
      { href: "/dashboard?tab=competitors", label: "Competitors", hint: "the watchtower, change feed" },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    items: [
      { href: "/admin/packages", label: "Packages", hint: "real calls, not downloads" },
      { href: "/improvements", label: "Improvements", hint: "the loop's RSI milestones, state and measure" },
      { href: "/costs", label: "Costs", hint: "usage against free tiers" },
      { href: "/documents", label: "Documents", hint: "the strategy documents, readable" },
      { href: "/plan", label: "Plan", hint: "the master plan, and its drift check" },
    ],
  },
  /**
   * #1068: the three instruments that used to be unlisted on `paystage.xyz`. Their URLs are unchanged; they live under
   * the admin shell now, so this group is how an operator finds them without remembering a path.
   */
  {
    id: "instruments",
    label: "Instruments",
    items: [
      { href: "/backlog", label: "Backlog", hint: "the queue this work comes from" },
      { href: "/manifest", label: "Manifest", hint: "the seed manifest" },
      { href: "/mocks", label: "Mocks", hint: "the product walk-through" },
    ],
  },
];

export function AdminNav() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const toggle = (id: string) => setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3">
      {GROUPS.map((group) => {
        const open = !collapsed[group.id];
        const hasActive = group.items.some((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
        return (
          <div key={group.id} className="flex flex-col">
            <button
              type="button"
              onClick={() => toggle(group.id)}
              aria-expanded={open}
              aria-controls={`nav-group-${group.id}`}
              className="flex items-center justify-between rounded-md px-2 py-2 text-[11px] font-medium uppercase tracking-wider text-[var(--muted)] transition-colors hover:bg-[var(--panel-2)] hover:text-[var(--text)]"
            >
              <span>{group.label}</span>
              <span aria-hidden className="text-[10px] leading-none">
                {open ? "▾" : "▸"}
              </span>
              {hasActive && !open ? <span className="sr-only"> (current page in this section)</span> : null}
            </button>
            {open ? (
              <div id={`nav-group-${group.id}`} className="flex flex-col gap-0.5 pb-1">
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
            ) : null}
          </div>
        );
      })}
    </nav>
  );
}
