/**
 * The listing-health record behind `/listing-health` (#982).
 *
 * The page answers one question with evidence: for every surface the distribution inventory says we
 * claim, what did a *committed* read of that surface last say? The record is deliberately small and
 * strict:
 *
 *   - a status is one of four strings, and no branch invents a fifth;
 *   - `absent` is never inferred from silence — it needs a quoted 404 or sitemap/absence result;
 *   - a surface with no committed read is `not read`, and it renders `not read — <why>`, never
 *     `absent` (the 2026-11-29 inventory line is an ops observation, not a read against the package);
 *   - `lastVerified` is the date the row's *status* was recorded, which is the audit's own read date.
 *     For a `not read` row it records when the absence of a read was confirmed, not a listing read;
 *     the page prints that distinction beside the table rather than letting a date imply a read;
 *   - the surface list is checked against the inventory's keys, and an extra surface is allowed only
 *     when it says why it is extra (mcp.directory is the current, load-bearing example).
 *
 * `validateListingHealth()` is the testable rule. The page renders only if it returns no issues.
 */
import health from "@/lib/listing-health.json";

export const LISTING_STATUSES = ["listed", "mismatch", "absent", "not read"] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

/** Statuses that only a read of the listing can establish. */
export const READ_STATUSES: readonly ListingStatus[] = ["listed", "mismatch", "absent"];

export interface ListingHealthRow {
  /** The inventory key, or the surface name for an extra row the inventory is missing. */
  surface: string;
  url: string;
  status: ListingStatus;
  /** The audit date on which this row's status was recorded. Never a build-time date. */
  lastVerified: string;
  /** True only when the listing itself was read on `lastVerified`. */
  read: boolean;
  /** False for a surface this page adds because the inventory is missing it. */
  inInventory: boolean;
  evidence: string;
  /** Required when `status` is `not read`; becomes the `<why>` in `not read — <why>`. */
  notReadReason?: string;
  /** Required when `inInventory` is false; why the surface is not in the inventory. */
  whyNotInInventory?: string;
}

export interface InventorySurface {
  name: string;
  url: string;
  /** The inventory's own 2026-11-29 state. Recorded for comparison, never rendered as a status. */
  state: string;
  observed: string;
}

export interface ListingDefect {
  id: string;
  surface: string;
  kind: string;
  summary: string;
  evidence: string;
  listing?: string;
  expected?: string;
  keys?: string[];
}

export interface ListingHealth {
  schema: string;
  audit: {
    source: string;
    commit: string;
    readOn: string;
    package: string;
    version: string;
    toolCount: number;
    /** The audit's own verdict for each surface it read. A row that disagrees is a contradiction. */
    verdicts: Record<string, string>;
    note: string;
  };
  inventory: {
    source: string;
    readOn: string;
    updatedAt: string;
    note: string;
    surfaces: InventorySurface[];
  };
  surfaces: ListingHealthRow[];
  defects: ListingDefect[];
}

export const LISTING_HEALTH = health as unknown as ListingHealth;

export type IssueCode =
  | "no-surfaces"
  | "duplicate-surface"
  | "missing-status"
  | "unknown-status"
  | "missing-verified-date"
  | "invalid-verified-date"
  | "verified-date-after-audit"
  | "missing-evidence"
  | "absent-without-evidence"
  | "not-read-without-reason"
  | "read-flag-disagrees"
  | "status-contradicts-audit"
  | "inventory-row-missing"
  | "phantom-inventory-row"
  | "unexplained-extra-surface"
  | "inventory-snapshot-empty";

export interface ListingHealthIssue {
  code: IssueCode;
  surface?: string;
  message: string;
}

/** `YYYY-MM-DD` and a date the runtime can parse. */
export function isAuditDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`));
}

/**
 * The four rules a health record has to satisfy. It returns every issue rather than throwing, so a
 * test can assert the code it expects instead of matching a message.
 */
export function validateListingHealth(doc: ListingHealth = LISTING_HEALTH): ListingHealthIssue[] {
  const issues: ListingHealthIssue[] = [];
  const rows = Array.isArray(doc.surfaces) ? doc.surfaces : [];
  const inventoryNames = (doc.inventory?.surfaces ?? []).map((s) => s.name);
  const inventorySet = new Set(inventoryNames);

  if (rows.length === 0) {
    issues.push({ code: "no-surfaces", message: "the health record lists no surfaces" });
  }
  if (inventorySet.size === 0) {
    issues.push({ code: "inventory-snapshot-empty", message: "the inventory snapshot has no keys to check against" });
  }

  const seen = new Set<string>();
  for (const row of rows) {
    const at = row.surface;
    if (seen.has(at)) {
      issues.push({ code: "duplicate-surface", surface: at, message: `${at} appears more than once` });
    }
    seen.add(at);

    if (!("status" in row) || row.status === undefined || row.status === null || String(row.status).trim() === "") {
      issues.push({ code: "missing-status", surface: at, message: `${at} has no status` });
    } else if (!(LISTING_STATUSES as readonly string[]).includes(row.status)) {
      issues.push({
        code: "unknown-status",
        surface: at,
        message: `${at} has status ${JSON.stringify(row.status)}; allowed: ${LISTING_STATUSES.join(", ")}`,
      });
    }

    if (!("lastVerified" in row) || row.lastVerified === undefined || row.lastVerified === null || row.lastVerified === "") {
      issues.push({ code: "missing-verified-date", surface: at, message: `${at} has no verified date` });
    } else if (!isAuditDate(row.lastVerified)) {
      issues.push({ code: "invalid-verified-date", surface: at, message: `${at} has ${JSON.stringify(row.lastVerified)} as its date` });
    } else if (isAuditDate(doc.audit?.readOn) && row.lastVerified > doc.audit.readOn) {
      issues.push({
        code: "verified-date-after-audit",
        surface: at,
        message: `${at} claims ${row.lastVerified}, later than the audit's read date ${doc.audit.readOn}`,
      });
    }

    if (typeof row.evidence !== "string" || row.evidence.trim() === "") {
      issues.push({ code: "missing-evidence", surface: at, message: `${at} has no evidence` });
    }

    if (row.status === "not read") {
      if (typeof row.notReadReason !== "string" || row.notReadReason.trim() === "") {
        issues.push({ code: "not-read-without-reason", surface: at, message: `${at} is not read but gives no reason` });
      }
      if (row.read !== false) {
        issues.push({ code: "read-flag-disagrees", surface: at, message: `${at} is not read but read is not false` });
      }
    } else if (READ_STATUSES.includes(row.status)) {
      if (row.read !== true) {
        issues.push({ code: "read-flag-disagrees", surface: at, message: `${at} is ${row.status} but is not flagged as read` });
      }
      const evidence = typeof row.evidence === "string" ? row.evidence : "";
      if (row.status === "absent" && !/\b404\b|sitemap|no listing|not listed|not present/i.test(evidence)) {
        issues.push({
          code: "absent-without-evidence",
          surface: at,
          message: `${at} is absent, but its evidence quotes no 404, sitemap result or equivalent absence`,
        });
      }
    }

    const verdict = doc.audit?.verdicts?.[at];
    if (verdict && row.status !== verdict) {
      issues.push({
        code: "status-contradicts-audit",
        surface: at,
        message: `${at} says ${row.status}, but ${doc.audit.source} says ${verdict}`,
      });
    }

    if (row.inInventory) {
      if (!inventorySet.has(at)) {
        issues.push({
          code: "phantom-inventory-row",
          surface: at,
          message: `${at} claims to be an inventory surface, but the inventory snapshot has no such key`,
        });
      }
    } else if (typeof row.whyNotInInventory !== "string" || row.whyNotInInventory.trim() === "") {
      issues.push({
        code: "unexplained-extra-surface",
        surface: at,
        message: `${at} is not in the inventory and does not say why it is an extra row`,
      });
    }
  }

  for (const name of inventoryNames) {
    if (!seen.has(name)) {
      issues.push({
        code: "inventory-row-missing",
        surface: name,
        message: `${name} is an inventory key but has no health row`,
      });
    }
  }

  return issues;
}

/** The status column. A `not read` row must show the reason, never the four-letter word alone. */
export function statusText(row: Pick<ListingHealthRow, "status" | "notReadReason">): string {
  if (row.status === "not read") {
    const reason = row.notReadReason?.trim();
    return reason ? `not read — ${reason}` : "not read — no reason recorded";
  }
  return row.status;
}

/** Counts for the lead sentence; a missing status is counted as `not read`, which is the honest default. */
export function statusCounts(rows: readonly ListingHealthRow[]): Record<ListingStatus, number> {
  const counts: Record<ListingStatus, number> = { listed: 0, mismatch: 0, absent: 0, "not read": 0 };
  for (const row of rows) {
    if ((LISTING_STATUSES as readonly string[]).includes(row.status)) counts[row.status] += 1;
    else counts["not read"] += 1;
  }
  return counts;
}

/** The inventory's own keys, in order, as the page quotes them. */
export function inventoryKeys(doc: ListingHealth = LISTING_HEALTH): string[] {
  return (doc.inventory?.surfaces ?? []).map((s) => s.name);
}
