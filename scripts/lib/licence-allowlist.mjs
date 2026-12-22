/**
 * The licence admission rule from #1265, read from `docs/state/licence-allowlist.json`.
 *
 * A dataset is admitted only when its `licenseId` (Socrata) / `license_id` (CKAN) is on the
 * written allowlist. `SEE_TERMS_OF_USE` and an absent field are both refused and reported as
 * "licence not stated" — the seller gets a reason, not a mystery. The rule is one list with a
 * source per id: no terms page is fetched and no licence is inferred from prose.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, "../..");
export const ALLOWLIST_PATH = "docs/state/licence-allowlist.json";
export const ABSENT_REPORT = "licence not stated";
export const UNKNOWN_REPORT = "licence not on the allowlist";

/** Read the licence id from a CKAN (`license_id`) or Socrata (`licenseId`) dataset record, or from a bare id. */
export function licenceIdOf(dataset) {
  if (dataset == null) return null;
  if (typeof dataset === "string") {
    const id = dataset.trim();
    return id || null;
  }
  if (typeof dataset !== "object") return null;
  const raw = dataset.licenseId ?? dataset.license_id ?? dataset.licenceId ?? dataset.licence_id ?? null;
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  return id || null;
}

export function loadAllowlist({ root = ROOT, path = ALLOWLIST_PATH } = {}) {
  return JSON.parse(readFileSync(join(root, path), "utf8"));
}

/**
 * Admit or refuse one dataset (or licence id) against the allowlist.
 *
 * Returns `{ admitted, id, reason, report, source, licenceUrl, basis }`. `source` is set on an
 * admitted or refused id; `reason` and `report` on a refusal. A missing licence id and
 * `SEE_TERMS_OF_USE` both report "licence not stated".
 */
export function admitDataset(dataset, allowlist = loadAllowlist()) {
  const id = licenceIdOf(dataset);
  if (!id) {
    return {
      admitted: false,
      id: null,
      reason: allowlist.absent?.reason ?? "the licence field is absent",
      report: allowlist.absent?.report ?? ABSENT_REPORT,
      source: null,
      licenceUrl: null,
      basis: null,
    };
  }
  const admittedEntry = (allowlist.admitted ?? []).find((entry) => entry.id === id);
  if (admittedEntry) {
    return {
      admitted: true,
      id,
      reason: null,
      report: null,
      source: admittedEntry.source ?? null,
      licenceUrl: admittedEntry.licence_url ?? null,
      basis: admittedEntry.basis ?? null,
    };
  }
  const refusedEntry = (allowlist.refused ?? []).find((entry) => entry.id === id);
  if (refusedEntry) {
    return {
      admitted: false,
      id,
      reason: refusedEntry.reason ?? "the licence id is refused by the allowlist",
      report: refusedEntry.report ?? ABSENT_REPORT,
      source: refusedEntry.source ?? null,
      licenceUrl: null,
      basis: null,
    };
  }
  return {
    admitted: false,
    id,
    reason: "the licence id is not on the allowlist",
    report: UNKNOWN_REPORT,
    source: null,
    licenceUrl: null,
    basis: null,
  };
}

export const admitLicence = admitDataset;
