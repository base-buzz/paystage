/**
 * #744 — the holder prospect list, from the FDIC's own institutions API.
 *
 * The list is the customer list behind the holder pitch: active FDIC-insured banks with total
 * assets under $10B. The API reports `ASSET` in **thousands of dollars** (its own swagger says
 * "50000 thousands of dollars"), so every stored `totalAssetsUsd` is `ASSET * 1000`, never a
 * re-scaled guess.
 *
 * The committed artefact is deterministic: records are sorted by FDIC certificate number,
 * fields are written in one fixed order, and the fetch date is stored with the data. A re-run on
 * the same date against the same API index reproduces the file byte for byte.
 */

export const FDIC_INSTITUTIONS_URL = "https://api.fdic.gov/banks/institutions";
export const ASSET_CEILING_USD = 10_000_000_000;
export const FDIC_ASSET_UNIT = 1_000;
export const SCHEMA_VERSION = 1;
export const FETCHED_ON_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** The FDIC BankFind detail view. `cert` is the FDIC certificate number. */
export function fdicInstitutionPage(cert) {
  return `https://banks.data.fdic.gov/bankfind-suite/bankfind/details/${cert}`;
}

/**
 * The API usually returns a bare host (`www.example.bank`) and sometimes a full URL. Add the
 * scheme only when one is absent; do not upgrade an explicit `http://` to HTTPS, because that
 * would assert a TLS endpoint the API did not report.
 */
export function normalizeWebsite(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

export function contactRouteFor(cert, website) {
  if (website) return { contactRoute: website, contactRouteType: "website" };
  return { contactRoute: fdicInstitutionPage(cert), contactRouteType: "fdic-institution-page" };
}

/** One API row -> one prospect row, with the field order the artefact commits. */
export function toProspect(row) {
  const cert = Number(row.CERT);
  const website = normalizeWebsite(row.WEBADDR);
  const route = contactRouteFor(cert, website);
  return {
    cert,
    name: String(row.NAME ?? "").trim(),
    city: String(row.CITY ?? "").trim(),
    state: String(row.STALP ?? "").trim(),
    totalAssetsUsd: Number(row.ASSET) * FDIC_ASSET_UNIT,
    website,
    contactRoute: route.contactRoute,
    contactRouteType: route.contactRouteType,
  };
}

function byCertThenName(a, b) {
  return a.cert - b.cert || a.name.localeCompare(b.name, "en");
}

/**
 * Build the committed artefact from the API's `data[].data` rows.
 *
 * Rows with a missing/non-numeric `ASSET` are **not** treated as zero: an institution with no
 * reported assets is not a bank with "under $10B", it is a row we cannot place. Those rows are
 * counted under `missingAssets` and excluded from the prospect list.
 */
export function buildArtefact({ rows, fetchedOn, index = null }) {
  const known = rows.filter((row) => Number.isFinite(Number(row.ASSET)));
  const missingAssets = rows.length - known.length;
  const under1b = known.filter((row) => Number(row.ASSET) < 1_000_000).length;
  const oneToTenB = known.filter((row) => Number(row.ASSET) >= 1_000_000 && Number(row.ASSET) < 10_000_000).length;
  const under10b = known.filter((row) => Number(row.ASSET) < 10_000_000).length;
  const atLeast10b = known.filter((row) => Number(row.ASSET) >= 10_000_000).length;

  const records = rows
    .filter((row) => Number.isFinite(Number(row.ASSET)) && Number(row.ASSET) >= 0 && Number(row.ASSET) < 10_000_000)
    .map(toProspect)
    .sort(byCertThenName);

  return {
    schemaVersion: SCHEMA_VERSION,
    source: {
      name: "FDIC BankFind Suite — institutions",
      url: FDIC_INSTITUTIONS_URL,
      filters: "ACTIVE:1",
      fields: "NAME,CITY,STALP,ASSET,CERT,WEBADDR",
      apiIndex: index?.name ?? null,
      apiIndexCreatedAt: index?.createTimestamp ?? null,
      fetchedOn,
      assetUnit: "FDIC ASSET is in thousands of dollars; totalAssetsUsd = ASSET x 1000",
      ceilingUsd: ASSET_CEILING_USD,
      contactRouteNote:
        "Website from the FDIC WEBADDR field (https:// added when the API value has no scheme). " +
        "Blank WEBADDR falls back to the FDIC BankFind detail page for the certificate number.",
    },
    counts: {
      activeBanks: rows.length,
      missingAssets,
      withAssets: known.length,
      under1b,
      oneToTenB,
      under10b,
      atLeast10b,
      notUnder10b: rows.length - under10b,
    },
    records,
  };
}

/** Offline validation of a committed artefact. Returns a list of problems; empty means valid. */
export function validateArtefact(artefact) {
  const problems = [];
  if (!artefact || typeof artefact !== "object") return ["artefact is not an object"];
  if (artefact.schemaVersion !== SCHEMA_VERSION) problems.push(`schemaVersion must be ${SCHEMA_VERSION}`);
  if (!FETCHED_ON_PATTERN.test(String(artefact.source?.fetchedOn ?? ""))) {
    problems.push("source.fetchedOn must be YYYY-MM-DD");
  }
  if (artefact.source?.ceilingUsd !== ASSET_CEILING_USD) {
    problems.push(`source.ceilingUsd must be ${ASSET_CEILING_USD}`);
  }
  if (!Array.isArray(artefact.records)) return [...problems, "records is not an array"];
  if (!artefact.records.length) problems.push("records is empty");

  const certs = new Set();
  let previousCert = -Infinity;
  let under1b = 0;
  let oneToTenB = 0;
  for (const [index, record] of artefact.records.entries()) {
    const at = `records[${index}]`;
    if (!Number.isInteger(record.cert) || record.cert <= 0) problems.push(`${at}.cert must be a positive integer`);
    else if (certs.has(record.cert)) problems.push(`${at}.cert ${record.cert} is duplicated`);
    else certs.add(record.cert);
    if (!(record.cert > previousCert)) problems.push(`${at}.cert is not strictly ascending (sorted by cert)`);
    previousCert = record.cert;
    if (!record.name || !record.city || !record.state) problems.push(`${at} is missing name, city or state`);
    if (!Number.isInteger(record.totalAssetsUsd) || record.totalAssetsUsd < 0) {
      problems.push(`${at}.totalAssetsUsd must be a non-negative integer`);
    } else if (record.totalAssetsUsd >= ASSET_CEILING_USD) {
      problems.push(`${at}.totalAssetsUsd ${record.totalAssetsUsd} is not under $10B`);
    } else if (record.totalAssetsUsd < 1_000_000_000) {
      under1b += 1;
    } else {
      oneToTenB += 1;
    }
    if (typeof record.contactRoute !== "string" || !record.contactRoute.trim()) {
      problems.push(`${at}.contactRoute is empty`);
    }
    if (!["website", "fdic-institution-page"].includes(record.contactRouteType)) {
      problems.push(`${at}.contactRouteType is not website or fdic-institution-page`);
    }
  }

  if (artefact.counts?.under10b !== artefact.records.length) {
    problems.push(`counts.under10b ${artefact.counts?.under10b} does not equal records.length ${artefact.records.length}`);
  }
  if (artefact.counts?.under1b !== under1b) problems.push(`counts.under1b ${artefact.counts?.under1b} does not equal derived ${under1b}`);
  if (artefact.counts?.oneToTenB !== oneToTenB) problems.push(`counts.oneToTenB ${artefact.counts?.oneToTenB} does not equal derived ${oneToTenB}`);
  if (artefact.counts?.under1b + artefact.counts?.oneToTenB !== artefact.records.length) {
    problems.push("counts.under1b + counts.oneToTenB does not equal records.length");
  }
  if (artefact.records.slice(0, 10).some((record) => !record.contactRoute?.trim())) {
    problems.push("one of the first ten institutions has no contact route");
  }
  return problems;
}
