import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { AdminNav, AdminNavMobile } from "@/components/admin/AdminNav";
import { AdminThemeToggle } from "./AdminThemeToggle";

/**
 * The admin host's shell, following the shadcn-admin template (satnaing/shadcn-admin) the operator named on 2026-12-11.
 *
 * Tailwind v4 is already the console's utility layer (`globals.css` imports it), so the shell is written in utility classes against this app's
 * token variables — the template's proportions (a 15rem rail, a 3.5rem header, 1.5rem gutters) without its Radix sidebar primitive. It keeps the
 * wordmark and favicon and nothing else from `paystage.xyz`: no site nav, no marketing, no link back into the public pages.
 */
export const metadata: Metadata = {
  title: { default: "Operator dashboard", template: "%s — dashboard" },
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--panel)] md:flex">
        <Link href="/" className="flex items-center gap-2 px-4 py-3.5 no-underline text-[var(--text)]">
          <img src="/favicon.svg" alt="" width={18} height={18} />
          <span className="text-sm font-semibold tracking-tight">PayStage</span>
          <span className="rounded border border-[var(--border)] px-1.5 py-px text-[10px] uppercase tracking-wider text-[var(--muted)]">
            admin
          </span>
        </Link>
        <AdminNav />
        <div className="border-t border-[var(--border)] px-4 py-3 text-[11px] text-[var(--muted)]">admin.paystage.xyz</div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-14 min-w-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--panel)] px-3 md:gap-3 md:px-6">
          <span className="text-sm font-medium">Dashboard</span>
          <span className="hidden text-[11px] text-[var(--muted)] sm:inline">operator dashboard</span>
          <span className="flex-1" />
          <AdminThemeToggle />
        </header>
        <AdminNavMobile />
        <main className="admin-content min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
