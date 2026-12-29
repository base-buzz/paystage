/**
 * The licence gate from the RecordSeal plan (§3.2, mandatory).
 *
 * A receipt is not signed, and no paid answer is served, if any contributing source has
 * no licence row or its row is failed, unclear, expired, past review, or does not permit
 * commercial use and redistribution. This module checks the compact licence summary
 * that travels with each source record; the authoritative row lives in
 * `recordseal_license_checks` (not built yet). Until that table exists there are no
 * approved third-party sources, so the query path contributes no source records and
 * the gate passes with an empty list — and the receipt says `no-sources-checked`.
 */

const HEX64_RE = /^[0-9a-f]{64}$/;

/** An empty source list cannot block; every contributing source must clear all checks. */
export function checkLicences(sources) {
  const blockers = [];
  for (const source of sources) {
    const licence = source?.licence_check;
    const where = source?.source_class ?? "unknown";
    if (!licence || typeof licence !== "object") {
      blockers.push({ source_class: where, reason: "no licence check on the source record" });
      continue;
    }
    if (typeof licence.licence_id !== "string" || licence.licence_id.length === 0) blockers.push({ source_class: where, reason: "missing licence_id" });
    if (typeof licence.terms_sha256 !== "string" || !HEX64_RE.test(licence.terms_sha256)) blockers.push({ source_class: where, reason: "missing terms_sha256" });
    if (licence.expiry_ok !== true) blockers.push({ source_class: where, reason: "licence expired or past review" });
    if (licence.permits?.commercial_use !== true) blockers.push({ source_class: where, reason: "licence does not permit commercial use" });
    if (licence.permits?.redistribution !== true) blockers.push({ source_class: where, reason: "licence does not permit redistribution" });
  }
  return { ok: blockers.length === 0, blockers };
}
