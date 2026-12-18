import { BOARD_PAGES, sellerPath } from "@/lib/board-site";

/**
 * The external-citation ledger for 402board (#1007).
 *
 * 402board's success sentence is "cited by someone outside the project, refreshed every 15 seconds, with the join gap
 * stated on the page". A sentence is not evidence, so this file is the evidence: one entry per citation somebody
 * outside the project published, with the URL, the date we read it, the exact sentence they wrote and the board page
 * the sentence points at.
 *
 * The ledger is deliberately committed data, not a database read: a citation is a thing we check by hand, and a
 * citation we cannot reproduce is not one we should display. The page validates the ledger before rendering it, so an
 * entry with no URL, no read date, no quote or a target that is not a board page fails the build's test rather than
 * publishing an incomplete citation.
 *
 * An empty ledger is the honest current state. The page says so and says the success sentence is not yet true; it
 * never prints "0 citations", because a score of zero reads as a measurement and this is an absence of evidence.
 */
export interface Citation {
  /** The absolute URL of the page that cited the board. It must be outside the project. */
  citingUrl: string;
  /** The date the citing page was read, as an ISO date (`YYYY-MM-DD`), never a remembered date. */
  dateRead: string;
  /** The sentence exactly as the citing page published it. */
  quote: string;
  /** The board path the sentence points at: a declared board page or a `/seller/0x…` card. */
  pointsAt: string;
}

/**
 * The ledger. Add an entry only after opening the citing page and copying the sentence verbatim; the date is the day
 * of that read. No entry is committed today because nobody outside the project has been recorded citing the board.
 */
export const CITATIONS: readonly Citation[] = [];

/** The project's own hosts. A citation from one of them is our own copy, not an outside citation. */
const PROJECT_HOSTS = ["402board.com", "paystage.xyz", "intel402.xyz", "the402pump.fun"];

function isProjectHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return PROJECT_HOSTS.some((own) => host === own || host.endsWith(`.${own}`));
}

function isIsoDate(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const date = new Date(`${trimmed}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === trimmed;
}

export interface CitationTarget {
  /** A canonical board path, with a seller address lower-cased the way `sellerPath()` does it. */
  href: string;
  /** A reader-facing name for the page the citation points at. */
  label: string;
}

/**
 * Resolve `pointsAt` to a real board destination, or `null` when it points somewhere the board does not serve.
 *
 * This is the "where it points on the board" half of the done-when: a quote with no landing page is not a citation we
 * can check, and an invented path would become a dead link in the one page meant to be evidence.
 */
export function citationTarget(pointsAt: string): CitationTarget | null {
  if (typeof pointsAt !== "string") return null;
  const path = pointsAt.trim().split("#")[0].split("?")[0];
  const page = BOARD_PAGES.find((entry) => entry.path === path);
  if (page) return { href: page.path, label: page.path === "/" ? "the board" : page.title };

  const seller = /^\/seller\/(0x[0-9a-fA-F]{40})$/.exec(path);
  if (seller) {
    const address = seller[1].toLowerCase();
    return { href: sellerPath(address), label: `the seller card for ${address}` };
  }
  return null;
}

/**
 * Every reason the ledger cannot be published, as sentences. The page renders only a ledger for which this returns an
 * empty array; a test fails on any issue, including the three fields the done-when names by hand.
 */
export function citationIssues(
  citations: readonly Citation[],
  today = new Date().toISOString().slice(0, 10),
): string[] {
  const issues: string[] = [];

  citations.forEach((citation, index) => {
    const label = `citation ${index + 1}`;

    const citingUrl = typeof citation.citingUrl === "string" ? citation.citingUrl.trim() : "";
    let url: URL | null = null;
    try {
      url = new URL(citingUrl);
    } catch {
      url = null;
    }
    if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
      issues.push(`${label} has no http(s) citing URL`);
    } else if (isProjectHost(url.hostname)) {
      issues.push(`${label} cites ${url.hostname}, which is inside the project and not an external citation`);
    }

    if (!isIsoDate(citation.dateRead)) {
      issues.push(`${label} has no read date as YYYY-MM-DD`);
    } else if (citation.dateRead.trim() > today) {
      // A "date read" cannot be a day that has not happened. ISO dates compare correctly as strings.
      issues.push(`${label} has a read date after ${today}, so it cannot be the date it was read`);
    }

    if (typeof citation.quote !== "string" || citation.quote.trim() === "") {
      issues.push(`${label} has no exact sentence quoted`);
    }

    if (!citationTarget(citation.pointsAt)) {
      issues.push(`${label} points at ${JSON.stringify(citation.pointsAt ?? "")}, which is not a board page`);
    }
  });

  return issues;
}

/** Throw rather than publish an incomplete ledger. The page and its test both call this. */
export function assertCitations(citations: readonly Citation[]): void {
  const issues = citationIssues(citations);
  if (issues.length > 0) {
    throw new Error(`invalid citation ledger:\n  - ${issues.join("\n  - ")}`);
  }
}

/**
 * The summary line a non-empty ledger renders. It returns the empty-state sentence for an empty ledger so no caller
 * can accidentally turn "nothing recorded" into a score of zero.
 */
export function citationSummary(citations: readonly Citation[]): string {
  if (citations.length === 0) return "no external citation recorded";
  return `${citations.length} external citation${citations.length === 1 ? "" : "s"}`;
}
