/**
 * Parser for Dallas Central Appraisal District (DCAD) certified appraisal-roll
 * rows into the RecordSeal raw record shape:
 *
 *   {
 *     schema, id, source_id, source_class, source_version, jurisdiction,
 *     entity_type, native_id, source_url, source_dataset_id, retrieved_at,
 *     raw_sha256, licence_record_id, content_type, storage_location,
 *     payload, promoted_at
 *   }
 *
 * One raw record is one DCAD appraisal account, joining the ACCOUNT_INFO and
 * ACCOUNT_APPRL_YEAR rows for that ACCOUNT_NUM with the related RES_DETAIL,
 * RES_ADDL, COM_DETAIL, LAND, ACCT_EXEMPT_VALUE, APPLIED_STD_EXEMPT,
 * TOTAL_EXEMPTION and TAXABLE_OBJECT rows. `payload` holds those raw CSV row
 * objects unchanged. `raw_sha256` is the SHA-256 of the key-sorted canonical
 * JSON of `payload`; related-table arrays are sorted so input row order does
 * not change the hash.
 */

import { createHash } from "node:crypto";
import { normaliseAccountNumber, normaliseText } from "./normalise.js";
import {
  DATASET,
  JURISDICTION,
  LICENCE_RECORD_ID,
  SOURCE_CLASS,
  SOURCE_ID,
  SOURCE_VERSION,
} from "./source.js";

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

export function stableStringify(value) {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(",")}}`;
}

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

function requireRetrievedAt(value) {
  if (
    typeof value !== "string" ||
    !ISO_DATETIME_RE.test(value) ||
    Number.isNaN(Date.parse(value))
  ) {
    throw new Error(
      "context.retrieved_at must be an ISO-8601 UTC date-time (e.g. 2026-12-30T14:23:00Z)",
    );
  }
  return value;
}

function requirePlainObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value;
}

function rowObject(row, label) {
  if (row === null || row === undefined) return null;
  return { ...requirePlainObject(row, label) };
}

function rowList(value, label) {
  if (value === null || value === undefined) return [];
  const rows = Array.isArray(value) ? value : [value];
  return rows.map((row, index) => rowObject(row, `${label}[${index}]`));
}

function sortRows(rows) {
  return [...rows].sort((left, right) =>
    stableStringify(left).localeCompare(stableStringify(right)),
  );
}

function sourceQueryUrl(accountNumber) {
  const id = encodeURIComponent(accountNumber);
  return `${DATASET.account_detail_url}?ID=${id}`;
}

function normaliseBundle(bundle) {
  const object = requirePlainObject(bundle, "Dallas County account bundle");
  const accountInfoRaw = object.account_info ?? object.accountInfo ?? null;
  const accountAppraisalYearRaw =
    object.account_appraisal_year ?? object.accountAppraisalYear ?? null;
  const accountInfo = rowObject(accountInfoRaw, "account_info");
  const accountAppraisalYear = rowObject(
    accountAppraisalYearRaw,
    "account_appraisal_year",
  );
  const related = {};
  for (const [key, camel, label] of [
    ["res_detail", "resDetail", "res_detail"],
    ["res_addl", "resAddl", "res_addl"],
    ["com_detail", "comDetail", "com_detail"],
    ["land", "land", "land"],
    ["acct_exempt_value", "acctExemptValue", "acct_exempt_value"],
    ["applied_std_exempt", "appliedStdExempt", "applied_std_exempt"],
    ["total_exemption", "totalExemption", "total_exemption"],
    ["taxable_object", "taxableObject", "taxable_object"],
  ]) {
    const value = object[key] ?? object[camel];
    if (key === "res_detail") {
      const rows = rowList(value, label);
      related.res_detail = rows[0] ?? null;
      if (rows.length > 1) {
        throw new Error("account bundle has more than one res_detail row");
      }
    } else {
      related[key] = sortRows(rowList(value, label));
    }
  }
  return { accountInfo, accountAppraisalYear, related };
}

/**
 * Parse one joined DCAD account bundle into a RecordSeal raw record.
 * `context.retrieved_at` is required.
 */
export function parseAccountRecord(bundle, context = {}) {
  const { accountInfo, accountAppraisalYear, related } = normaliseBundle(bundle);
  const rawAccount =
    accountInfo?.ACCOUNT_NUM ??
    accountAppraisalYear?.ACCOUNT_NUM ??
    bundle?.ACCOUNT_NUM;
  const accountNumber = normaliseAccountNumber(rawAccount);
  if (accountNumber === null) {
    throw new Error(
      `account row has missing or invalid ACCOUNT_NUM ${JSON.stringify(rawAccount ?? null)}`,
    );
  }
  if (accountInfo === null || accountAppraisalYear === null) {
    throw new Error(
      `account ${accountNumber} bundle must include both account_info and account_appraisal_year rows`,
    );
  }
  if (
    normaliseAccountNumber(accountInfo.ACCOUNT_NUM) !== accountNumber ||
    normaliseAccountNumber(accountAppraisalYear.ACCOUNT_NUM) !== accountNumber
  ) {
    throw new Error(
      `account ${accountNumber} bundle has rows for different ACCOUNT_NUM values`,
    );
  }

  const retrievedAt = requireRetrievedAt(context.retrieved_at);
  const payload = {
    account_info: accountInfo,
    account_appraisal_year: accountAppraisalYear,
    res_detail: related.res_detail,
    res_addl: related.res_addl,
    com_detail: related.com_detail,
    land: related.land,
    acct_exempt_value: related.acct_exempt_value,
    applied_std_exempt: related.applied_std_exempt,
    total_exemption: related.total_exemption,
    taxable_object: related.taxable_object,
  };
  const rawSha256 = sha256Hex(stableStringify(payload));
  const sourceVersion = context.source_version ?? SOURCE_VERSION;
  const sourceUrl = context.source_url ?? sourceQueryUrl(accountNumber);

  return {
    schema: "recordseal.record.v1",
    id: `${SOURCE_ID}:${accountNumber}`,
    source_id: SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: sourceVersion,
    jurisdiction: context.jurisdiction ?? JURISDICTION,
    entity_type: "parcel",
    native_id: accountNumber,
    source_url: sourceUrl,
    source_dataset_id: context.source_dataset_id ?? DATASET.id,
    retrieved_at: retrievedAt,
    raw_sha256: rawSha256,
    licence_record_id: context.licence_record_id ?? LICENCE_RECORD_ID,
    content_type: "application/json",
    storage_location: context.storage_location ?? null,
    payload,
    promoted_at: context.promoted_at ?? null,
  };
}

function accountsFromInput(input) {
  if (Array.isArray(input)) {
    return { rows: input, retrievedAt: null, sourceVersion: null };
  }
  const object = requirePlainObject(input, "Dallas County roll input");
  if (Array.isArray(object.accounts)) {
    return {
      rows: object.accounts,
      retrievedAt: object.retrieved_at ?? null,
      sourceVersion: object.source_version ?? null,
    };
  }
  if (object.account_info !== undefined || object.accountInfo !== undefined) {
    return {
      rows: [object],
      retrievedAt: object.retrieved_at ?? null,
      sourceVersion: object.source_version ?? null,
    };
  }
  throw new Error(
    "input must be a fixture with an accounts array, an array of account bundles, or one account bundle",
  );
}

/**
 * Parse a fixture object, an array of account bundles, or one bundle into
 * RecordSeal raw records.
 *
 * Fixtures may supply `retrieved_at` and `source_version`; an explicit
 * `context.retrieved_at` overrides the fixture value.
 */
export function parseDcadCertifiedRoll(input, context = {}) {
  const { rows, retrievedAt, sourceVersion } = accountsFromInput(input);
  const resolvedRetrievedAt = requireRetrievedAt(
    context.retrieved_at ?? retrievedAt,
  );
  const resolvedVersion =
    context.source_version ?? sourceVersion ?? SOURCE_VERSION;

  return rows.map((row) =>
    parseAccountRecord(row, {
      ...context,
      retrieved_at: resolvedRetrievedAt,
      source_version: resolvedVersion,
    }),
  );
}

export function extractAccountRowsFromFixture(fixture) {
  const { rows } = accountsFromInput(fixture);
  return rows.map((row) => {
    const bundle = normaliseBundle(row);
    return {
      account_info: bundle.accountInfo,
      account_appraisal_year: bundle.accountAppraisalYear,
      res_detail: bundle.related.res_detail,
      res_addl: bundle.related.res_addl,
      com_detail: bundle.related.com_detail,
      land: bundle.related.land,
      acct_exempt_value: bundle.related.acct_exempt_value,
      applied_std_exempt: bundle.related.applied_std_exempt,
      total_exemption: bundle.related.total_exemption,
      taxable_object: bundle.related.taxable_object,
    };
  });
}

export function normaliseAccountText(value) {
  return normaliseText(value);
}
