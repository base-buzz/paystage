// Normalisers for the Richmond County (Staten Island) ACRIS + PLUTO source module.
//
// Every function is pure and dependency-free so the parser and fixture tests
// can run offline. Normalised values are deterministic outputs intended for
// RecordSeal entity matching; the raw source value is always retained in the
// record payload.

export const BOROUGH_CODES = {
  "1": "Manhattan",
  "2": "Bronx",
  "3": "Brooklyn",
  "4": "Queens",
  "5": "Staten Island",
};

export const BOROUGH_NAMES_TO_CODE = {
  NEWYORK: "1",
  NEWYORKCOUNTY: "1",
  MANHATTAN: "1",
  BRONX: "2",
  BRONXCOUNTY: "2",
  BROOKLYN: "3",
  KINGS: "3",
  KINGSCOUNTY: "3",
  QUEENS: "4",
  QUEENSCOUNTY: "4",
  RICHMOND: "5",
  RICHMONDCOUNTY: "5",
  STATENISLAND: "5",
  SI: "5",
  BK: "3",
  MN: "1",
  BX: "2",
  QN: "4",
};

const ORG_RE = /\b(LLC|L\.L\.C\.?|INC|INCORPORATED|CORP|CORPORATION|LP|L\.P\.?|LLP|LTD|LIMITED|TRUST|TRUSTEE|BANK|COMPANY|CO|HOLDINGS|ASSOCIATES|PARTNERS|PARTNERSHIP|FUND|REALTY|MORTGAGE|MERS|ESTATE|AUTHORITY|GOVERNMENT|USA|US)\b/i;

const STREET_SUFFIX = {
  STREET: "st",
  ST: "st",
  AVENUE: "ave",
  AV: "ave",
  ROAD: "rd",
  BOULEVARD: "blvd",
  DRIVE: "dr",
  LANE: "ln",
  PLACE: "pl",
  COURT: "ct",
  TERRACE: "ter",
  PARKWAY: "pkwy",
  HIGHWAY: "hwy",
  WAY: "way",
};

const DOC_TYPE_LABELS = {
  DEED: "deed",
  MTGE: "mortgage",
  AGMT: "agreement",
  RPTT: "rptt",
  "RPTT&RET": "rptt_and_return",
  "RPTT & RET": "rptt_and_return",
  "RPTT&RETT": "rptt_and_return",
  RETT: "rett",
  "TLS": "tls",
  "TL&R": "tl_and_r",
  "RPTT&RETURN": "rptt_and_return",
  SAT: "satisfaction",
  SAGE: "satisfaction",
  ASST: "assignment",
  ASSTO: "assignment",
  REL: "release",
  PREL: "release",
  DEMM: "mortgage_discharge",
  LEASE: "lease",
  AALR: "lease_assignment",
  CORR: "correction",
  CDEC: "correction",
  "AL&R": "allocation_and_return",
  "M&CON": "mortgage_consolidation",
  PAT: "power_of_attorney",
};

export function toText(value) {
  if (value === null || value === undefined) return "";
  return String(value);
}

export function collapseWhitespace(value) {
  return toText(value).replace(/\s+/g, " ").trim();
}

export function upperText(value) {
  return collapseWhitespace(value).toUpperCase();
}

export function isOrganisationName(name) {
  return ORG_RE.test(upperText(name));
}

/**
 * Normalise a party name.
 *
 * ACRIS stores people as "LAST, FIRST MIDDLE" and organisations as free text.
 * The canonical display form reorders comma-separated person names to
 * "FIRST MIDDLE LAST"; `normalised_name` is lowercase alphanumeric tokens used
 * for blocking/equality. Raw text is never modified in the payload.
 */
export function normalisePartyName(raw) {
  const displayRaw = upperText(raw);
  if (displayRaw === "") {
    return { raw: toText(raw), canonical_name: "", normalised_name: "", is_organisation: false };
  }
  const isOrg = isOrganisationName(displayRaw);
  let canonical = displayRaw;
  if (!isOrg && displayRaw.includes(",")) {
    const parts = displayRaw.split(",").map((p) => collapseWhitespace(p)).filter(Boolean);
    if (parts.length >= 2) {
      // "PATERSON, JOYCE F" -> "JOYCE F PATERSON"
      canonical = `${parts.slice(1).join(" ")} ${parts[0]}`.trim();
    }
  }
  const normalised = canonical
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return {
    raw: toText(raw),
    canonical_name: canonical,
    normalised_name: normalised,
    is_organisation: isOrg,
  };
}

export function normaliseStreetAddress(line) {
  const upper = upperText(line).replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
  if (upper === "") return { display: "", normalised: "" };
  const tokens = upper.split(" ");
  const last = tokens[tokens.length - 1];
  if (STREET_SUFFIX[last]) tokens[tokens.length - 1] = STREET_SUFFIX[last];
  return { display: upper, normalised: tokens.join(" ").toLowerCase() };
}

export function normaliseZip(raw) {
  const m = toText(raw).match(/\d{5}(?:-\d{4})?/);
  return m ? m[0].slice(0, 5) : null;
}

/**
 * Build the normalised address for an ACRIS party row or a PLUTO/one-line
 * address. `line1` is required; the rest are optional.
 */
export function normaliseAddress({ line1, line2, city, state, zip, country } = {}) {
  const street = normaliseStreetAddress(line1);
  const line2Upper = upperText(line2);
  const cityUpper = upperText(city);
  const stateUpper = upperText(state);
  const zip5 = normaliseZip(zip);
  const countryUpper = upperText(country) || null;
  const formattedParts = [
    street.display,
    line2Upper,
    cityUpper,
    [stateUpper, zip5].filter(Boolean).join(" "),
    countryUpper && countryUpper !== "US" ? countryUpper : "",
  ].filter(Boolean);
  const normalisedParts = [
    street.normalised,
    line2Upper.toLowerCase(),
    cityUpper.toLowerCase(),
    [stateUpper.toLowerCase(), zip5].filter(Boolean).join(" "),
  ].filter(Boolean);
  return {
    line1: street.display || null,
    line2: line2Upper || null,
    city: cityUpper || null,
    state: stateUpper || null,
    postal_code: zip5,
    country: countryUpper,
    formatted: formattedParts.join(", "),
    normalised: normalisedParts.join(", ").replace(/\s+/g, " ").trim(),
  };
}

export function normaliseBoroughCode(value) {
  const text = upperText(value).replace(/\s+/g, "");
  if (text === "") return null;
  if (BOROUGH_CODES[text]) return text;
  if (BOROUGH_NAMES_TO_CODE[text]) return BOROUGH_NAMES_TO_CODE[text];
  return null;
}

export function normaliseBblParts(borough, block, lot) {
  const bCode = normaliseBoroughCode(borough);
  const blockDigits = toText(block).replace(/\D/g, "");
  const lotDigits = toText(lot).replace(/\D/g, "");
  if (!bCode || blockDigits === "" || lotDigits === "") {
    return { bbl: null, borough: bCode, block: blockDigits || null, lot: lotDigits || null };
  }
  const blockPadded = blockDigits.padStart(5, "0");
  const lotPadded = lotDigits.padStart(4, "0");
  return {
    bbl: `${bCode}${blockPadded}${lotPadded}`,
    borough: bCode,
    block: blockPadded,
    lot: lotPadded,
  };
}

/**
 * Normalise a PLUTO BBL value such as "5005250020.00000000".
 */
export function normaliseBbl(raw) {
  const text = toText(raw).trim();
  if (text === "") return null;
  const integerPart = text.split(".")[0];
  if (!/^\d{1,10}$/.test(integerPart)) return null;
  return integerPart.padStart(10, "0");
}

export function normaliseDocumentId(raw) {
  return upperText(raw);
}

export function normaliseDocType(raw) {
  const code = upperText(raw);
  return {
    code: code || null,
    label: DOC_TYPE_LABELS[code] ?? (code ? code.toLowerCase() : null),
  };
}

export function normalisePartyType(raw) {
  const code = collapseWhitespace(raw);
  if (code === "1") return { code, role: "grantor" };
  if (code === "2") return { code, role: "grantee" };
  return { code: code || null, role: "unknown" };
}

export function normaliseDate(raw) {
  const text = collapseWhitespace(raw);
  if (text === "") return null;
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const date = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  const iso = date.toISOString().slice(0, 10);
  return iso === `${m[1]}-${m[2]}-${m[3]}` ? iso : null;
}

export function normaliseAmount(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

export function normaliseNumber(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function normalisePercent(raw) {
  return normaliseNumber(raw);
}

export function normaliseTextOrNull(raw) {
  const text = collapseWhitespace(raw);
  return text === "" ? null : text;
}
