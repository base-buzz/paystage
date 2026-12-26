import Link from "next/link";
import { BOARD_NAV, BOARD_PAGES, BOARD_SITE } from "@/lib/board-site";
import { CreateKeyButton } from "@/components/CreateKeyButton";
import { DASHBOARD_NAV, dashboardHrefFor } from "@/lib/dashboard-nav";

/**
 * The real nav, on every page.
 *
 * The board, the seller list, the method and status are the four things a visitor can act on; the footer carries the
 * legal pages. "Add your project" is a button rather than a text link because the operator asked for the CTA to be
 * findable from anywhere — a seller should not have to read the page to learn they can be measured.
 */
export function BoardSiteHeader() {
  return (
    <header className="bs-header">
      <div className="bs-header-inner">
        <Link className="bs-brand" href="/" aria-label="402board home">
          {/* The drawn wordmark, not a second text lockup: the header cannot drift from the brand file. It is inked
              for a light plate, so the dark site inverts it — the paths are untouched. */}
          <img src="/board-brand/wordmark.svg" alt="402board" width={160} height={36} />
        </Link>
        <nav className="bs-nav" aria-label="402board">
          {BOARD_NAV.map((page) => (
            <Link key={page.path} href={page.path}>
              {page.navLabel}
            </Link>
          ))}
          {/* #1633: the account dashboard, one page for every property. */}
          <a href={dashboardHrefFor("402board.com")}>{DASHBOARD_NAV.label}</a>
        </nav>
        <div className="bs-header-actions">
          <Link className="bs-cta" href="/list">
            Add your project
          </Link>
          <CreateKeyButton property="402board.com" variant="board" />
        </div>
      </div>
    </header>
  );
}

export function BoardSiteFooter() {
  const legal = BOARD_PAGES.filter((page) => page.path === "/about" || page.path === "/terms" || page.path === "/privacy");
  return (
    <footer className="bs-footer" id="method">
      <p className="bs-footer-method">
        <strong>Settlements we attribute to x402 payees on Base, by this method — not HTTP calls.</strong>{" "}
        <Link href="/method">How attribution works, the populations and the limits →</Link>
      </p>
      <p className="bs-footer-links">
        {legal.map((page) => (
          <Link key={page.path} href={page.path}>
            {page.title}
          </Link>
        ))}
        <Link href="/list">Add your project</Link>
        <a href="/directory.json">directory.json</a>
        <a href="/.well-known/security.txt">Security</a>
        <span>{BOARD_SITE.name} · Base mainnet (eip155:8453) · USDC only</span>
      </p>
    </footer>
  );
}
