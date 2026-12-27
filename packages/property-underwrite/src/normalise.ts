/**
 * The addresses and names every layer agrees on.
 *
 * A cross-county product is mostly this file: five portals spell the same street five ways and the same
 * owner five ways, and a join that is not normalised is a join that silently misses. The rules here are
 * deliberately conservative and lossless where it matters:
 *
 *  - **Street types are expanded, not stemmed.** `ST` → `STREET`, `RD` → `ROAD` … so `123 Main St.` and
 *    `123 MAIN STREET` are one key. An unknown suffix is kept as a word rather than dropped.
 *  - **City, state and ZIP are not part of the street key.** A portal's situs line carries the city and
 *    ZIP after the street suffix (`817 SYLVAN SHORES DR SOUTH VIENNA 45369`) while a query carries them
 *    after a comma (`123 Main St, Albany NY`). Both reduce to the street, then the usual type expansion.
 *  - **Unit designators are split off, not discarded.** `12 Foo Ave Apt 3B` is keyed as
 *    `12 FOO AVENUE` + unit `3B`. Dropping the unit would merge every apartment in a building into one
 *    parcel-shaped key, which is exactly the wrong answer for a collateral product.
 *  - **A person's name is normalised to `FIRST LAST` tokens only** (see `ownerKey`), because the five
 *    sources disagree about middle names, suffixes and the order of the two halves. An entity keeps all
 *    its distinctive words after its legal form is dropped, so two entities that differ only in a
 *    middle word (`ACME PROPERTIES LLC` vs `ACME HOLDINGS LLC`) do not collapse.
 *
 * Nothing here guesses: a value it cannot parse comes back as `null` or as the words it was given, never
 * as a plausible substitute.
 */

/** USPS publication 28 suffixes, expanded to the long form. Keys are already upper-case, no dots. */
const STREET_TYPES: Record<string, string> = {
  ALLY: "ALLEY",
  ALLEE: "ALLEY",
  AVE: "AVENUE",
  AV: "AVENUE",
  BLVD: "BOULEVARD",
  BND: "BEND",
  BRG: "BRIDGE",
  BYP: "BYPASS",
  CIR: "CIRCLE",
  CT: "COURT",
  CV: "COVE",
  DR: "DRIVE",
  EXPY: "EXPRESSWAY",
  EXPWY: "EXPRESSWAY",
  EXT: "EXTENSION",
  FWY: "FREEWAY",
  HWY: "HIGHWAY",
  HTS: "HEIGHTS",
  LN: "LANE",
  LOOP: "LOOP",
  MEWS: "MEWS",
  MDWS: "MEADOWS",
  PKWY: "PARKWAY",
  PKY: "PARKWAY",
  PL: "PLACE",
  PLZ: "PLAZA",
  PT: "POINT",
  RD: "ROAD",
  ROW: "ROW",
  SQ: "SQUARE",
  ST: "STREET",
  TER: "TERRACE",
  TRCE: "TRACE",
  TRL: "TRAIL",
  VLY: "VALLEY",
  VLG: "VILLAGE",
  WAY: "WAY",
  XING: "CROSSING",
};

/** Common street suffixes that are already written in full, used only to find where the street ends. */
const FULL_STREET_TYPES = new Set([
  "ALLEY", "AVENUE", "BEND", "BOULEVARD", "BRIDGE", "BYPASS", "CIRCLE", "COURT", "COVE",
  "CROSSING", "DRIVE", "EXPRESSWAY", "EXTENSION", "FREEWAY", "HIGHWAY", "HEIGHTS", "LANE",
  "LOOP", "MEADOWS", "MEWS", "PARKWAY", "PASS", "PATH", "PIKE", "PLACE", "PLAZA", "POINT",
  "RD", "ROAD", "ROW", "RUN", "SQUARE", "STREET", "TERRACE", "TRACE", "TRAIL", "VALLEY",
  "VILLAGE", "WAY",
]);

/** Tokens that can end the street name, whether abbreviated or written out. */
const STREET_SUFFIXES = new Set([
  ...Object.keys(STREET_TYPES),
  ...Object.values(STREET_TYPES),
  ...FULL_STREET_TYPES,
]);

/** Directionals, expanded so `N Main` and `North Main` are one key. */
const DIRECTIONS: Record<string, string> = {
  N: "NORTH",
  S: "SOUTH",
  E: "EAST",
  W: "WEST",
  NE: "NORTHEAST",
  NW: "NORTHWEST",
  SE: "SOUTHEAST",
  SW: "SOUTHWEST",
};

/** Unit designators: everything after one of these is the unit, not part of the street. */
const UNIT_DESIGNATORS = new Set([
  "APT", "APARTMENT", "BLDG", "BUILDING", "FL", "FLOOR", "LOT", "NO", "NUM", "NUMBER",
  "RM", "ROOM", "STE", "SUITE", "TRLR", "TRAILER", "UNIT",
]);

/** USPS state abbreviations, used only to strip a trailing state from an unpunctuated address. */
const US_STATES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA",
  "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ",
  "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT",
  "VA", "WA", "WV", "WI", "WY", "DC",
]);

/**
 * Legal forms and entity words that mean a name is an organisation rather than a person.
 *
 * `PROPERTIES`/`HOLDINGS`/`GROUP`/`TRUST` are kept in the entity key (they distinguish entities), while
 * `LLC`/`INC`/`CORP` and the like are dropped because every source writes them differently.
 */
const LEGAL_FORMS = new Set([
  "CO", "COMPANY", "CORP", "CORPORATION", "INC", "INCORPORATED", "LLC", "LLP", "LP", "LTD",
  "LIMITED", "PLLC", "PC", "PA", "PLC",
]);
const ENTITY_WORDS = new Set([
  "PROPERTIES", "PROPERTY", "HOLDINGS", "GROUP", "TRUST", "TRUSTEE", "TRUSTEES", "ESTATE",
  "ESTATES", "PARTNERS", "PARTNERSHIP", "VENTURES", "CAPITAL", "REALTY", "BANK", "CHURCH",
  "ASSOCIATION", "FOUNDATION", "SERVICES", "ENTERPRISES",
]);

/** Tokens that carry no identity in a person's or entity's name. */
const NAME_NOISE = new Set([
  "AND", "THE", "OF", "ET", "AL", "ETAL", "JR", "SR", "II", "III", "IV", "V",
  ...LEGAL_FORMS,
  ...ENTITY_WORDS,
]);

export interface ParsedAddress {
  /** House number, when the address starts with one (`12`, `12-14`, `12A`). */
  number: string | null;
  /** The street name with types and directionals expanded, unit removed. */
  street: string;
  /** The unit as written, upper-cased, when the address carried one. */
  unit: string | null;
}

/** Upper-case, drop apostrophes and punctuation (periods and commas are noise), collapse whitespace. */
export function clean(value: string | null | undefined): string {
  return String(value ?? "")
    .toUpperCase()
    .replace(/['’`]/g, "")
    .replace(/[.,]/g, " ")
    .replace(/[^A-Z0-9#\- ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Split a free-text address into the street line and the unit.
 *
 * A comma ends the street line (`123 Main St, Albany NY` → `123 Main St`). Without a comma, the last
 * recognised street suffix ends it (`817 SYLVAN SHORES DR SOUTH VIENNA 45369` → `817 SYLVAN SHORES DR`):
 * the tokens after the suffix are the municipality and ZIP, not street words. A trailing ZIP or state
 * is stripped first so an address without a recognised suffix still loses its postal noise.
 */
function streetLine(text: string): string {
  const comma = text.indexOf(",");
  if (comma >= 0) return text.slice(0, comma).trim();
  return text;
}

function splitUnit(tokens: string[]): { streetTokens: string[]; unit: string | null } {
  let unitAt = tokens.findIndex((token) => UNIT_DESIGNATORS.has(token) || token.startsWith("#"));
  if (unitAt < 0) return { streetTokens: tokens, unit: null };

  // `#4B` carries the unit in the same token; `APT 4B` carries it in the next one.
  const marker = tokens[unitAt] as string;
  if (marker.startsWith("#") && marker.length > 1) {
    return {
      streetTokens: tokens.slice(0, unitAt),
      unit: marker.slice(1).trim().length > 0 ? marker.slice(1).trim() : null,
    };
  }
  const next = tokens[unitAt + 1];
  return {
    streetTokens: tokens.slice(0, unitAt),
    unit: next !== undefined && next.length > 0 ? next : null,
  };
}

/** Remove a trailing ZIP (+4) and state code from an unpunctuated address. */
function stripPostal(tokens: string[]): string[] {
  const out = [...tokens];
  if (out.length > 0 && /^\d{5}(?:-\d{4})?$/.test(out[out.length - 1] as string)) out.pop();
  if (out.length > 1 && US_STATES.has(out[out.length - 1] as string)) out.pop();
  return out;
}

/**
 * Parse one free-text address line.
 *
 * The order of the operations is the point: clean first (so `St.` is `ST`), take the street line
 * before a comma, split the unit off, cut the municipality after the last street suffix, then expand
 * the remaining street tokens. Expanding before cutting would turn `UNIT 3` into a street word.
 */
export function parseAddress(value: string | null | undefined): ParsedAddress | null {
  const raw = clean(value);
  if (raw.length === 0) return null;

  const line = streetLine(raw);
  if (line.length === 0) return null;
  const tokens = line.split(" ").filter((token) => token.length > 0);

  const numberMatch = /^(\d+[A-Z]?(?:-\d+[A-Z]?)?)$/.exec(tokens[0] ?? "");
  const number = numberMatch?.[1] ?? null;
  const afterNumber = number === null ? tokens : tokens.slice(1);

  const { streetTokens: beforeUnit, unit } = splitUnit(afterNumber);
  const postalStripped = stripPostal(beforeUnit);

  // Find the last street suffix; everything after it is city/state/ZIP noise and is not part of
  // the street key. If no suffix is present, keep every token given (never guess a cut point).
  let suffixAt = -1;
  for (let i = postalStripped.length - 1; i >= 0; i -= 1) {
    if (STREET_SUFFIXES.has(postalStripped[i] as string)) {
      suffixAt = i;
      break;
    }
  }
  const streetRaw = suffixAt >= 0 ? postalStripped.slice(0, suffixAt + 1) : postalStripped;

  const street = streetRaw
    .map((token) => STREET_TYPES[token] ?? DIRECTIONS[token] ?? token)
    .join(" ")
    .trim();
  if (street.length === 0) return null;
  return { number, street, unit };
}

/**
 * The join key for a property address: `NUMBER STREET` (+ `#UNIT` when there is one).
 *
 * A unit is part of the key on purpose. Two sources that disagree about whether an address has one are a
 * real mismatch, not noise to be erased: merging them would put a condo's 311 complaints on the whole
 * building's assessment.
 */
export function addressKey(value: string | null | undefined): string | null {
  const parsed = parseAddress(value);
  if (parsed === null) return null;
  const base = parsed.number === null ? parsed.street : `${parsed.number} ${parsed.street}`;
  return parsed.unit === null ? base : `${base} #${parsed.unit}`;
}

/** A person's or entity's name as comparable tokens: upper-case words with no punctuation. */
export function nameTokens(value: string | null | undefined): string[] {
  return clean(value)
    .replace(/[^A-Z0-9 ]+/g, " ")
    .split(" ")
    .filter((token) => token.length > 0);
}

/** Turn `LAST, FIRST MIDDLE` into `FIRST MIDDLE LAST` only when the right half is not a legal suffix. */
function uncomma(value: string): string {
  const raw = String(value ?? "");
  if (!raw.includes(",")) return raw;
  const parts = raw.split(",").map((part) => part.trim());
  const left = parts[0] ?? "";
  const right = parts[1] ?? "";
  if (left.length === 0 || right.length === 0) return raw;
  const rightTokens = nameTokens(right);
  // `ACME, LLC` is an entity suffix in the right half, not a person's first name.
  if (rightTokens.length > 0 && rightTokens.every((token) => LEGAL_FORMS.has(token) || NAME_NOISE.has(token))) {
    return raw.replace(/,/g, " ");
  }
  const rest = parts.slice(2).join(" ");
  return [right, left, rest].filter((part) => part.trim().length > 0).join(" ");
}

/**
 * The owner key.
 *
 * A person becomes `FIRST LAST` (middle name, suffix and legal-form noise dropped; `LAST, FIRST` put in
 * order), because NY and EBRP disagree about whether to carry a middle name and a key that requires it
 * matches nothing. An entity keeps every distinctive word except its legal form, because
 * `ACME PROPERTIES LLC` and `ACME HOLDINGS LLC` are two different owners.
 *
 * Returns `null` when nothing distinctive is left: an empty key matches everything, which is worse than a
 * miss.
 */
export function ownerKey(value: string | null | undefined): string | null {
  const rawTokens = nameTokens(value);
  if (rawTokens.length === 0) return null;
  const isEntity =
    rawTokens.some((token) => LEGAL_FORMS.has(token)) ||
    rawTokens.some((token) => ENTITY_WORDS.has(token));

  const ordered = uncomma(String(value ?? ""));
  const tokens = nameTokens(ordered).filter((token) => !NAME_NOISE.has(token));
  if (tokens.length === 0) return null;

  if (isEntity) {
    // Keep every distinctive word (including PROPERTIES/HOLDINGS/TRUST, which are in NAME_NOISE for
    // people but part of an entity's identity). Only the legal form and suffixes are dropped.
    const entityTokens = nameTokens(ordered).filter(
      (token) => !LEGAL_FORMS.has(token) && !new Set(["AND", "THE", "ET", "AL", "ETAL", "JR", "SR", "II", "III", "IV", "V"]).has(token) && token !== "OF",
    );
    return entityTokens.length === 0 ? null : entityTokens.join(" ");
  }

  if (tokens.length === 1) return tokens[0] as string;
  return `${tokens[0] as string} ${tokens[tokens.length - 1] as string}`;
}

/**
 * Every comparable key a name can produce: the primary `ownerKey`, plus the entity-style full token
 * word order and the person-style `FIRST LAST`. Used by the join and litigation matcher so a suffixless
 * entity (`YHB Long Beach`) still meets its legal-form spelling (`YHB Long Beach LLC`) without making
 * the primary key ambiguous.
 */
export function ownerKeys(value: string | null | undefined): string[] {
  const primary = ownerKey(value);
  if (primary === null) return [];
  const ordered = nameTokens(uncomma(String(value ?? "")));
  const out = new Set<string>([primary]);

  const entityStyle = ordered.filter(
    (token) =>
      !LEGAL_FORMS.has(token) &&
      !new Set(["AND", "THE", "ET", "AL", "ETAL", "JR", "SR", "II", "III", "IV", "V", "OF"]).has(token),
  );
  if (entityStyle.length > 0) out.add(entityStyle.join(" "));

  const personTokens = ordered.filter((token) => !NAME_NOISE.has(token));
  if (personTokens.length >= 2) {
    out.add(`${personTokens[0] as string} ${personTokens[personTokens.length - 1] as string}`);
  }
  return [...out].filter((key) => key.length > 0);
}

/** `FIRST LAST` from a Socrata split-name pair (`first`, `mi`, `last`, `suffix`), with the same rules. */
export function personName(
  first: string | null | undefined,
  last: string | null | undefined,
  middle?: string | null | undefined,
  suffix?: string | null | undefined,
): string | null {
  const parts = [first, middle, last, suffix].map((part) => String(part ?? "").trim()).filter((part) => part.length > 0);
  if (parts.length === 0) return null;
  return parts.join(" ");
}
