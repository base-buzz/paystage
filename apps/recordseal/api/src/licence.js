/**
 * The licence gate from the RecordSeal plan (§3.2, mandatory), fail closed.
 *
 * A receipt is not signed, and no paid answer is served, if any contributing source has
 * no authoritative licence row, or its row is missing, failed, unclear, expired, past
 * review, unapproved, or does not permit commercial use and redistribution. The compact
 * `licence_check` that travels in the receipt is a summary; the row is the authority.
 *
 * The row mirrors one record from `recordseal_license_checks` (the licence register):
 *
 *   {
 *     licence_id, source_id, source_class, version,
 *     terms_sha256,                 // SHA-256 of the saved terms snapshot (64 hex)
 *     status,                       // "approved" is the only state that blocks nothing
 *     permits: { commercial_use, redistribution, derivative },
 *     attribution_required, attribution_text,
 *     checked_at, review_at, expiry_at, decided_by, decided_at
 *   }
 *
 * Keying rule (locked in docs/specs/recordseal-nz-practice.md §4): join the compact
 * `licence_check.licence_id` to the row's `licence_id`, require `status = 'approved'`
 * and `terms_sha256` to match the saved row, and fail closed otherwise. A terms-hash
 * change puts the source back into review and blocks it.
 *
 * Resolution in the Worker reads rows from the optional `RECORDSEAL_LICENCES` KV
 * binding (`licence:<licence_id>` -> JSON row). With no binding and a contributing source,
 * every source blocks as a missing row; an empty source list still passes as
 * `no-sources-checked`.
 */

const HEX64_RE = /^[0-9a-f]{64}$/;

export const APPROVED_STATUS = "approved";
export const LICENCE_ROW_PREFIX = "licence:";
export const REQUIRED_PERMITS = Object.freeze(["commercial_use", "redistribution"]);
export const COMPACT_PERMITS = Object.freeze(["commercial_use", "redistribution", "derivative"]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function validDate(value) {
  if (typeof value !== "string" || value.trim() === "") return false;
  return Number.isFinite(Date.parse(value));
}

function blocker(sourceClass, licenceId, code, reason) {
  const out = { source_class: sourceClass ?? "unknown", code, reason };
  if (typeof licenceId === "string" && licenceId.length > 0) out.licence_id = licenceId;
  return out;
}

/**
 * Validate the compact summary that travels on a source record and in the receipt.
 * `null`/missing fields mean "not verified", not permission, and block.
 */
export function validateCompactLicence(licence, sourceClass = "unknown") {
  const problems = [];
  if (!isPlainObject(licence)) {
    problems.push(blocker(sourceClass, null, "no_licence_check", "no licence check on the source record"));
    return problems;
  }
  const where = nonEmptyString(licence.source_class) ? licence.source_class : sourceClass;
  const id = nonEmptyString(licence.licence_id) ? licence.licence_id : null;
  if (typeof licence.source_class !== "string" || licence.source_class.trim() === "") {
    problems.push(blocker(where, id, "unclear_licence", "licence_check.source_class is missing"));
  }
  if (!id) problems.push(blocker(where, id, "missing_licence_id", "missing licence_id"));
  if (!nonEmptyString(licence.version)) problems.push(blocker(where, id, "unclear_licence", "missing licence version"));
  if (typeof licence.terms_sha256 !== "string" || !HEX64_RE.test(licence.terms_sha256)) {
    problems.push(blocker(where, id, "terms_not_verified", "terms_sha256 is missing or not a sha256 hex (terms not verified)"));
  }
  if (!validDate(licence.checked_at)) problems.push(blocker(where, id, "unclear_licence", "checked_at is not a date"));
  if (licence.expiry_ok !== true) {
    problems.push(blocker(where, id, "licence_expired", "licence expiry is not verified (expiry_ok is not true)"));
  }
  if (!isPlainObject(licence.permits)) {
    problems.push(blocker(where, id, "licence_not_permitted", "permits is not an object"));
  } else {
    for (const key of COMPACT_PERMITS) {
      if (typeof licence.permits[key] !== "boolean") {
        problems.push(blocker(where, id, "licence_unclear", `permits.${key} is not verified`));
      }
    }
    for (const key of REQUIRED_PERMITS) {
      if (licence.permits[key] !== true) {
        problems.push(blocker(where, id, "licence_not_permitted", `licence does not permit ${key.replace("_", " ")}`));
      }
    }
  }
  if (typeof licence.attribution_required !== "boolean") {
    problems.push(blocker(where, id, "licence_unclear", "attribution_required is not a boolean"));
  }
  if (licence.attribution_text !== null && typeof licence.attribution_text !== "string") {
    problems.push(blocker(where, id, "licence_unclear", "attribution_text is not a string or null"));
  }
  if (licence.attribution_required === true && !nonEmptyString(licence.attribution_text)) {
    problems.push(blocker(where, id, "licence_unclear", "attribution_text is required by the licence row but missing"));
  }
  return problems;
}

function statusCode(status) {
  if (status === "expired") return "licence_expired";
  if (status === "failed" || status === "unclear" || status === "pending" || status === "needs_review" || status === "reopened") {
    return "licence_unclear";
  }
  return "licence_not_approved";
}

/**
 * Validate the authoritative row against the compact summary at verification time.
 * Every check fails closed.
 */
export function validateLicenceRowAgainstCompact(compact, row, { now = new Date() } = {}) {
  const licenceId = nonEmptyString(compact?.licence_id) ? compact.licence_id : null;
  const sourceClass = nonEmptyString(compact?.source_class) ? compact.source_class : "unknown";
  const problems = [];
  if (!isPlainObject(row)) {
    problems.push(blocker(sourceClass, licenceId, "missing_licence_row", `no licence row for ${licenceId ?? "source"}`));
    return problems;
  }
  if (licenceId && nonEmptyString(row.licence_id) && row.licence_id !== licenceId) {
    problems.push(blocker(sourceClass, licenceId, "licence_id_mismatch", `licence row id ${row.licence_id} does not match ${licenceId}`));
  }
  if (row.status !== APPROVED_STATUS) {
    const status = nonEmptyString(row.status) ? row.status : "missing";
    problems.push(blocker(sourceClass, licenceId, statusCode(row.status), `licence row status is ${status} (approved required)`));
  }
  if (!nonEmptyString(row.version)) {
    problems.push(blocker(sourceClass, licenceId, "licence_unclear", "licence row has no version"));
  } else if (nonEmptyString(compact?.version) && row.version !== compact.version) {
    problems.push(blocker(sourceClass, licenceId, "licence_version_mismatch", `licence row version ${row.version} does not match ${compact.version}`));
  }
  if (typeof row.terms_sha256 !== "string" || !HEX64_RE.test(row.terms_sha256)) {
    problems.push(blocker(sourceClass, licenceId, "terms_not_verified", "licence row has no saved terms_sha256"));
  } else if (typeof compact?.terms_sha256 === "string" && compact.terms_sha256 !== row.terms_sha256) {
    problems.push(
      blocker(
        sourceClass,
        licenceId,
        "terms_hash_changed",
        "terms_sha256 changed from the approved licence row; review reopened",
      ),
    );
  }

  const nowMs = now.getTime();
  if (!validDate(row.review_at)) {
    problems.push(blocker(sourceClass, licenceId, "licence_unclear", "licence row has no valid review_at"));
  } else if (Date.parse(row.review_at) <= nowMs) {
    problems.push(blocker(sourceClass, licenceId, "licence_past_review", `licence review was due at ${row.review_at}`));
  }
  if (!validDate(row.expiry_at)) {
    problems.push(blocker(sourceClass, licenceId, "licence_unclear", "licence row has no valid expiry_at"));
  } else if (Date.parse(row.expiry_at) <= nowMs) {
    problems.push(blocker(sourceClass, licenceId, "licence_expired", `licence row expired at ${row.expiry_at}`));
  }
  if (!validDate(row.checked_at)) {
    problems.push(blocker(sourceClass, licenceId, "licence_unclear", "licence row has no valid checked_at"));
  }

  if (!isPlainObject(row.permits)) {
    problems.push(blocker(sourceClass, licenceId, "licence_not_permitted", "licence row has no permits"));
  } else {
    for (const key of REQUIRED_PERMITS) {
      if (row.permits[key] !== true) {
        problems.push(
          blocker(sourceClass, licenceId, "licence_not_permitted", `licence row does not permit ${key.replace("_", " ")}`),
        );
      }
    }
    for (const key of COMPACT_PERMITS) {
      if (typeof row.permits[key] !== "boolean") {
        problems.push(blocker(sourceClass, licenceId, "licence_unclear", `licence row permits.${key} is not verified`));
      } else if (isPlainObject(compact?.permits) && typeof compact.permits[key] === "boolean" && compact.permits[key] !== row.permits[key]) {
        problems.push(
          blocker(sourceClass, licenceId, "licence_permit_mismatch", `licence_check permits.${key} does not match the licence row`),
        );
      }
    }
  }

  if (typeof row.attribution_required !== "boolean") {
    problems.push(blocker(sourceClass, licenceId, "licence_unclear", "licence row attribution_required is not a boolean"));
  } else {
    if (typeof compact?.attribution_required === "boolean" && compact.attribution_required !== row.attribution_required) {
      problems.push(
        blocker(sourceClass, licenceId, "licence_attribution_mismatch", "licence_check attribution_required does not match the licence row"),
      );
    }
    if (row.attribution_required) {
      if (!nonEmptyString(row.attribution_text)) {
        problems.push(blocker(sourceClass, licenceId, "licence_unclear", "licence row requires attribution but has no attribution_text"));
      } else if (compact?.attribution_text !== row.attribution_text) {
        problems.push(
          blocker(sourceClass, licenceId, "licence_attribution_mismatch", "licence_check attribution_text does not match the licence row"),
        );
      }
    }
  }
  return problems;
}

/**
 * A terms change always reopens review: given an approved row and the observed terms
 * hash, return the row with status `needs_review` when they differ. Callers that store
 * rows should persist this before another answer can use the source.
 */
export function reopenReviewOnTermsChange(row, observedTermsSha256, { now = new Date() } = {}) {
  if (!isPlainObject(row)) return { reopened: false, row };
  if (row.terms_sha256 === observedTermsSha256) return { reopened: false, row };
  return {
    reopened: true,
    row: {
      ...row,
      status: "needs_review",
      review_reopened: true,
      reopened_at: now.toISOString(),
      review_reason: "terms_sha256 changed",
    },
  };
}

/** Build the compact `licence_check` summary from an authoritative row. */
export function compactLicenceCheckFromRow(row, { now = new Date(), sourceClass = null } = {}) {
  if (!isPlainObject(row)) throw new Error("licence row is required");
  const expiryOk =
    row.status === APPROVED_STATUS &&
    validDate(row.expiry_at) &&
    Date.parse(row.expiry_at) > now.getTime() &&
    validDate(row.review_at) &&
    Date.parse(row.review_at) > now.getTime();
  return {
    source_class: sourceClass ?? row.source_class ?? row.source_id ?? "unknown",
    licence_id: row.licence_id,
    version: row.version,
    terms_sha256: row.terms_sha256 ?? null,
    checked_at: row.checked_at ?? null,
    permits: {
      commercial_use: isPlainObject(row.permits) ? row.permits.commercial_use ?? null : null,
      redistribution: isPlainObject(row.permits) ? row.permits.redistribution ?? null : null,
      derivative: isPlainObject(row.permits) ? row.permits.derivative ?? null : null,
    },
    attribution_required: row.attribution_required === true,
    attribution_text: row.attribution_required === true ? row.attribution_text ?? null : null,
    expiry_ok: expiryOk,
  };
}

/** KV-backed licence-row reader (`licence:<licence_id>` -> JSON row). */
export function createLicenceStore(env) {
  const kv = env?.RECORDSEAL_LICENCES;
  if (!kv || typeof kv.get !== "function") return null;
  return {
    async get(licenceId) {
      if (!nonEmptyString(licenceId)) return null;
      const raw = await kv.get(`${LICENCE_ROW_PREFIX}${licenceId}`);
      if (!raw) return null;
      if (typeof raw === "object") return raw;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
  };
}

function lookupRow(licenceRows, licenceId) {
  if (!licenceRows) return null;
  if (licenceRows instanceof Map) return licenceRows.get(licenceId) ?? null;
  if (Array.isArray(licenceRows)) return licenceRows.find((row) => row?.licence_id === licenceId) ?? null;
  if (typeof licenceRows === "function") return licenceRows(licenceId) ?? null;
  if (typeof licenceRows === "object" && licenceId in licenceRows) return licenceRows[licenceId];
  return null;
}

/**
 * Run the full licence gate over contributing sources.
 *
 * `licenceRows` may be a Map/object/array/function (sync, useful for tests or an
 * in-memory register); `licenceStore` is an async `{ get(licenceId) }` such as the KV
 * store. When neither resolves a row, the source blocks as missing. Every contributing
 * source must clear the compact summary AND the authoritative row. An empty source list
 * cannot block and passes as `no-sources-checked`.
 */
export async function checkLicences(sources, { licenceRows = null, licenceStore = null, now = new Date() } = {}) {
  const blockers = [];
  if (!Array.isArray(sources)) {
    blockers.push(blocker("unknown", null, "invalid_sources", "sources is not an array"));
    return { ok: false, blockers, reviewReopened: false };
  }
  for (const source of sources) {
    const sourceClass = nonEmptyString(source?.source_class) ? source.source_class : "unknown";
    const compact = source?.licence_check;
    const compactBlockers = validateCompactLicence(compact, sourceClass);
    blockers.push(...compactBlockers);
    if (!isPlainObject(compact)) continue;
    const licenceId = nonEmptyString(compact.licence_id) ? compact.licence_id : null;
    let row = null;
    if (licenceRows) {
      row = lookupRow(licenceRows, licenceId);
    } else if (licenceStore && typeof licenceStore.get === "function" && licenceId) {
      try {
        row = await licenceStore.get(licenceId);
      } catch {
        row = null;
      }
    }
    if (!row) {
      if (licenceId) {
        blockers.push(blocker(sourceClass, licenceId, "missing_licence_row", `no licence row for ${licenceId}`));
      }
      continue;
    }
    blockers.push(...validateLicenceRowAgainstCompact(compact, row, { now }));
  }
  const reviewReopened = blockers.some((item) => item.code === "terms_hash_changed");
  return { ok: blockers.length === 0, blockers, reviewReopened };
}
