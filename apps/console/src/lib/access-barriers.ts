/**
 * The access-barrier register (#1232): which verticals gate consumption, the kind of barrier each one is, and the
 * source page that settled (or failed to settle) it.
 *
 * **The scan behind this register did not complete, and the register says so.** R361 (2026-12-14) set out to check
 * 50 registries and court portals for "approval required to consume"; it reached five sources with a clear answer —
 * one settled, four blocked or missing — and that is exactly what is published here. The rows carry the source URL
 * and the date read, and an `unverified` row names the status that failed it. Nothing is filled in from memory.
 *
 * **The seller-side source map is a different question.** 706 of 1,140 routes in the 2026-11-29 map are `key-needed`:
 * that is what sellers wrap, not what buyers may resell. This register is the buyer-side approval barrier only.
 *
 * Update a row only by re-reading its source; a row whose source now answers differently becomes a new read date,
 * not a quiet edit of the quote.
 */
export type AccessBarrierStatus = "settled" | "unverified";

export interface AccessBarrierRow {
  id: string;
  /** The vertical, as a reader would name it. */
  vertical: string;
  /** The kind of barrier: approval, licence, price-plus-terms. */
  barrier: string;
  sourceUrl: string;
  /** The date the source was read, YYYY-MM-DD. */
  dateRead: string;
  status: AccessBarrierStatus;
  /** What the source said: a quote when settled, the failing status when unverified. */
  finding: string;
  /** What this row does and does not settle. */
  note: string;
}

export const ACCESS_BARRIER_READ_AT = "2026-12-14";

export const ACCESS_BARRIER_NOTE =
  "The scan did not complete: one source settled, four were unverified that day. The seller-side source map counted 706 of 1,140 key-needed routes on 2026-11-29 — that is what sellers wrap, a different question from the buyer-side approval barrier this register asks.";

export const ACCESS_BARRIERS: readonly AccessBarrierRow[] = [
  {
    id: "pacer",
    vertical: "US federal court records (PACER)",
    barrier: "Price and terms — not an approval step",
    sourceUrl: "https://pacer.uscourts.gov/pacer-pricing-how-fees-work",
    dateRead: "2026-12-14",
    status: "settled",
    finding:
      '200. "$0.10 per page"; "You won\'t be charged more than $3 per document"; "Users are billed on a quarterly basis if they accrue more than $30 in the previous quarter"; "Spend $30 or less on court records in a quarter and fees are WAIVED".',
    note: "Registration is free and there is no approval step for a commercial consumer, so that is not an approval barrier. The barrier is cost per page plus the absence of a verified redistribution grant: the fee schedule was read, the redistribution terms were not.",
  },
  {
    id: "fcra-ftc",
    vertical: "Consumer reports (FCRA)",
    barrier: "Approval — permissible purpose",
    sourceUrl: "https://www.ftc.gov/business-guidance/resources/complying-fair-credit-reporting-act",
    dateRead: "2026-12-14",
    status: "unverified",
    finding: '403 — \'request resembles an abusive automated request\'',
    note: "The permissible-purpose text was not read from the source that day. Unverified is a finding, not a denial of the barrier.",
  },
  {
    id: "dppa",
    vertical: "Driver and vehicle records (DPPA)",
    barrier: "Approval — permissible use",
    sourceUrl: "https://www.nhtsa.gov/laws-regulations/dfppa",
    dateRead: "2026-12-14",
    status: "unverified",
    finding: '403 — Akamai "Access Denied"',
    note: "The permissible-use text was not read from the source that day; the row stays unverified until a later read.",
  },
  {
    id: "fcra-ecfr",
    vertical: "Consumer-reporting regulation text (12 CFR 1022.11)",
    barrier: "Approval — permissible purpose (regulation copy)",
    sourceUrl:
      "https://www.ecfr.gov/current/title-12/chapter-X/part-1022/subpart-A/section-1022.11",
    dateRead: "2026-12-14",
    status: "unverified",
    finding: "cross-origin redirect to unblock.federalregister.gov",
    note: "The regulation copy was not read that day: the fetch layer could not follow the cross-origin redirect. The authoritative text is the eCFR page named in the source link.",
  },
  {
    id: "nmvtis",
    vertical: "Vehicle history (NMVTIS)",
    barrier: "Approval — approved-provider status",
    sourceUrl: "https://vehiclehistory.bja.ojp.gov/providers",
    dateRead: "2026-12-14",
    status: "unverified",
    finding: "404 — the /providers route does not exist",
    note: "The approved-provider list was not read: the route returns 404. The barrier is named by the statute; the current provider route is not verified.",
  },
];

/** The rows whose source did not settle it. Kept as a list so a test can pin the unverified set. */
export const UNVERIFIED_BARRIERS: readonly string[] = ACCESS_BARRIERS.filter(
  (row) => row.status === "unverified",
).map((row) => row.id);
