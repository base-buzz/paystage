/**
 * #2096 — the OFAC name-screen response contract, written before the data-resident handler (#2091).
 *
 * The screen returns a candidate list, not a verdict and never a score. Every candidate carries the sourced
 * fields the US Treasury publishes so a reviewer can confirm or dismiss it (DOB/POB, nationality, addresses,
 * programs, aliases), plus `matched_field`, `method` and `snapshot_date` so the caller can see what fired.
 * Both answers carry the snapshot date and the scope in the same wording:
 *
 *   possible match — review as of <date> (OFAC SDN + consolidated non-SDN, US programmes)
 *   no match as of <date> (OFAC SDN + consolidated non-SDN, US programmes)
 *
 * A no-match is a scoped negative, not a clearance: the list covers OFAC programmes only (US), and
 * transliteration and alias gaps exist. The validator below is the guard: it fails a response that carries a
 * score-like field (for example `risk_score` or `score`) or a no-match answer without the snapshot date and
 * scope.
 */

export const OFAC_SCREEN_SCHEMA_VERSION = 1 as const;

/** The exact scope phrase that appears in every answer and in the wording. */
export const OFAC_SCREEN_SCOPE = "OFAC SDN + consolidated non-SDN, US programmes" as const;
export type OfacScreenScope = typeof OFAC_SCREEN_SCOPE;

export type OfacScreenVerdict = "possible_match" | "no_match";
export type OfacCandidateType = "individual" | "entity" | "vessel" | "aircraft" | "unknown";
export type OfacMatchedField = "name" | "alias";
export type OfacMatchMethod = "exact" | "token";
export type OfacAliasType = "aka" | "fka" | "nka";

/** One name from `ALT.CSV` / `CONS_PRIM.CSV` aliases; the publisher's alias type is kept. */
export interface OfacAlias {
  name: string;
  type: OfacAliasType;
}

/** One address from `ADD.CSV` / `CONS_PRIM.CSV`; country and city are the confirming fields. */
export interface OfacAddress {
  address: string;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
}

/**
 * The sourced remarks excerpt. DOB and POB are the fields that dismiss most common-name false positives;
 * a digital-currency address is a free-text remark on 114 SDN entries, never a structured field.
 */
export interface OfacRemarks {
  dob: string[];
  pob: string[];
  nationality: string[];
  digital_currency_addresses: string[];
  raw: string;
}

/** Vessel-specific SDN columns, present only when the publisher supplies them. */
export interface OfacVessel {
  type: string | null;
  flag: string | null;
  tonnage: string | null;
  owner: string | null;
  call_sign: string | null;
}

/** One candidate row. There is deliberately no score, confidence or similarity field. */
export interface OfacCandidate {
  ent_num: string;
  name: string;
  type: OfacCandidateType;
  programs: string[];
  aliases: OfacAlias[];
  addresses: OfacAddress[];
  remarks: OfacRemarks;
  title?: string | null;
  vessel?: OfacVessel | null;
  matched_field: OfacMatchedField;
  /** The original name or alias string that matched, before normalisation. */
  matched_value: string;
  method: OfacMatchMethod;
  /** The list snapshot the match was made against, not the request time. */
  snapshot_date: string;
  /** Names every field on this candidate a reviewer uses to confirm or dismiss the candidate. */
  confirming_fields: string[];
}

/**
 * The confirming fields: every candidate carries these values so a common-name hit can be dismissed cheaply.
 * `confirming_fields` on the response and on each candidate lists these names.
 */
export const OFAC_CONFIRMING_FIELDS = [
  "ent_num",
  "name",
  "type",
  "programs",
  "aliases",
  "addresses",
  "remarks.dob",
  "remarks.pob",
  "remarks.nationality",
  "remarks.digital_currency_addresses",
  "matched_field",
  "matched_value",
  "method",
  "snapshot_date",
] as const;

export interface OfacScreenResponse {
  schema_version: typeof OFAC_SCREEN_SCHEMA_VERSION;
  verdict: OfacScreenVerdict;
  /** The human wording, derived by `ofacScreenWording` from the verdict and snapshot date. */
  wording: string;
  snapshot_date: string;
  scope: OfacScreenScope;
  query: { name: string; normalized: string };
  confirming_fields: string[];
  candidates: OfacCandidate[];
  candidate_count: number;
  truncated: boolean;
  /** A candidate is for review, not a determination or a clearance. Never a score. */
  disclaimer: string;
}

export const OFAC_SCREEN_POSSIBLE_MATCH_DISCLAIMER =
  "a candidate is a possible match for review, not a determination; confirm or dismiss it from the candidate's confirming fields";

export const OFAC_SCREEN_NO_MATCH_DISCLAIMER =
  "no name or alias match against OFAC SDN + consolidated non-SDN as of the snapshot date; this is not a clearance — OFAC programmes only (US), transliteration and alias gaps exist";

const SNAPSHOT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The exact wording. `possible_match` says "review" so no caller can read a candidate as a determination, and
 * both branches name the snapshot date and the US-programme scope.
 */
export function ofacScreenWording(verdict: OfacScreenVerdict, snapshotDate: string): string {
  const scope = `(${OFAC_SCREEN_SCOPE})`;
  return verdict === "possible_match"
    ? `possible match — review as of ${snapshotDate} ${scope}`
    : `no match as of ${snapshotDate} ${scope}`;
}

export function ofacScreenDisclaimer(verdict: OfacScreenVerdict): string {
  return verdict === "possible_match" ? OFAC_SCREEN_POSSIBLE_MATCH_DISCLAIMER : OFAC_SCREEN_NO_MATCH_DISCLAIMER;
}

export interface OfacContractIssue {
  path: string;
  message: string;
}

export type OfacResponseValidation = { ok: true } | { ok: false; errors: OfacContractIssue[] };

export class OfacScreenContractError extends Error {
  readonly issues: OfacContractIssue[];

  constructor(issues: OfacContractIssue[]) {
    super(`the OFAC screen response violates its contract: ${issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")}`);
    this.name = "OfacScreenContractError";
    this.issues = issues;
  }
}

/**
 * A score-like field name is refused anywhere in the response. `risk_score`, `riskScore`, `score`,
 * `match_score`, `confidence`, `probability` and `similarity` all fail; an ordinary word that merely contains
 * the letters (for example `underscore`) does not.
 */
export function isForbiddenScoreFieldName(key: string): boolean {
  const snake = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  const tokens = snake.split(/[^a-z0-9]+/).filter(Boolean);
  return tokens.some(
    (token) =>
      token === "score" ||
      token === "scores" ||
      token === "confidence" ||
      token === "probability" ||
      token === "similarity",
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function scanScoreFields(value: unknown, path: string, errors: OfacContractIssue[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanScoreFields(item, `${path}[${index}]`, errors));
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if (isForbiddenScoreFieldName(key)) {
      errors.push({
        path: childPath,
        message: `the response carries a score-like field \`${key}\`; the OFAC screen never returns a score`,
      });
    }
    scanScoreFields(child, childPath, errors);
  }
}

function checkStringArray(errors: OfacContractIssue[], value: unknown, path: string): void {
  if (!Array.isArray(value)) {
    errors.push({ path, message: "must be an array of strings" });
    return;
  }
  value.forEach((item, index) => {
    if (typeof item !== "string") {
      errors.push({ path: `${path}[${index}]`, message: "must be a string" });
    }
  });
}

const CANDIDATE_TYPES: readonly OfacCandidateType[] = ["individual", "entity", "vessel", "aircraft", "unknown"];
const ALIAS_TYPES: readonly OfacAliasType[] = ["aka", "fka", "nka"];

function validateCandidate(value: unknown, path: string, responseSnapshotDate: string | null, errors: OfacContractIssue[]): void {
  if (!isRecord(value)) {
    errors.push({ path, message: "must be an object" });
    return;
  }

  if (typeof value.ent_num !== "string" || !/^\d+$/.test(value.ent_num)) {
    errors.push({ path: `${path}.ent_num`, message: "must be the publisher's numeric ENT_NUM as a string" });
  }
  if (typeof value.name !== "string" || value.name.trim().length === 0) {
    errors.push({ path: `${path}.name`, message: "must be a non-empty string" });
  }
  if (typeof value.type !== "string" || !CANDIDATE_TYPES.includes(value.type as OfacCandidateType)) {
    errors.push({ path: `${path}.type`, message: `must be one of ${CANDIDATE_TYPES.join(", ")}` });
  }
  checkStringArray(errors, value.programs, `${path}.programs`);

  if (!Array.isArray(value.aliases)) {
    errors.push({ path: `${path}.aliases`, message: "must be an array" });
  } else {
    value.aliases.forEach((alias, index) => {
      const aliasPath = `${path}.aliases[${index}]`;
      if (!isRecord(alias)) {
        errors.push({ path: aliasPath, message: "must be an object with name and type" });
        return;
      }
      if (typeof alias.name !== "string" || alias.name.trim().length === 0) {
        errors.push({ path: `${aliasPath}.name`, message: "must be a non-empty string" });
      }
      if (typeof alias.type !== "string" || !ALIAS_TYPES.includes(alias.type as OfacAliasType)) {
        errors.push({ path: `${aliasPath}.type`, message: `must be one of ${ALIAS_TYPES.join(", ")}` });
      }
    });
  }

  if (!Array.isArray(value.addresses)) {
    errors.push({ path: `${path}.addresses`, message: "must be an array" });
  } else {
    value.addresses.forEach((address, index) => {
      const addressPath = `${path}.addresses[${index}]`;
      if (!isRecord(address)) {
        errors.push({ path: addressPath, message: "must be an object" });
        return;
      }
      if (typeof address.address !== "string") {
        errors.push({ path: `${addressPath}.address`, message: "must be a string" });
      }
      for (const field of ["city", "state", "postal_code", "country"] as const) {
        const fieldValue = address[field];
        if (fieldValue !== null && typeof fieldValue !== "string") {
          errors.push({ path: `${addressPath}.${field}`, message: "must be a string or null" });
        }
      }
    });
  }

  if (!isRecord(value.remarks)) {
    errors.push({ path: `${path}.remarks`, message: "must be an object with dob and pob arrays" });
  } else {
    for (const field of ["dob", "pob", "nationality", "digital_currency_addresses"] as const) {
      checkStringArray(errors, value.remarks[field], `${path}.remarks.${field}`);
    }
    if (typeof value.remarks.raw !== "string") {
      errors.push({ path: `${path}.remarks.raw`, message: "must be a string" });
    }
  }

  if (value.title !== undefined && value.title !== null && typeof value.title !== "string") {
    errors.push({ path: `${path}.title`, message: "must be a string or null when present" });
  }
  if (value.vessel !== undefined && value.vessel !== null) {
    if (!isRecord(value.vessel)) {
      errors.push({ path: `${path}.vessel`, message: "must be an object or null when present" });
    } else {
      for (const field of ["type", "flag", "tonnage", "owner", "call_sign"] as const) {
        const fieldValue = value.vessel[field];
        if (fieldValue !== null && typeof fieldValue !== "string") {
          errors.push({ path: `${path}.vessel.${field}`, message: "must be a string or null" });
        }
      }
    }
  }

  if (value.matched_field !== "name" && value.matched_field !== "alias") {
    errors.push({ path: `${path}.matched_field`, message: "must be name or alias" });
  }
  if (typeof value.matched_value !== "string" || value.matched_value.trim().length === 0) {
    errors.push({ path: `${path}.matched_value`, message: "must be the non-empty original string that matched" });
  }
  if (value.method !== "exact" && value.method !== "token") {
    errors.push({ path: `${path}.method`, message: "must be exact or token" });
  }
  if (typeof value.snapshot_date !== "string" || !SNAPSHOT_DATE_RE.test(value.snapshot_date)) {
    errors.push({ path: `${path}.snapshot_date`, message: "must be the snapshot date as YYYY-MM-DD" });
  } else if (responseSnapshotDate !== null && value.snapshot_date !== responseSnapshotDate) {
    errors.push({ path: `${path}.snapshot_date`, message: `must equal the response snapshot_date ${responseSnapshotDate}` });
  }
  if (!Array.isArray(value.confirming_fields)) {
    errors.push({ path: `${path}.confirming_fields`, message: "must be an array of field names" });
  } else {
    for (const field of OFAC_CONFIRMING_FIELDS) {
      if (!value.confirming_fields.includes(field)) {
        errors.push({ path: `${path}.confirming_fields`, message: `is missing confirming field ${field}` });
      }
    }
  }
}

/**
 * Validate a screen response. Returns every contract breach rather than throwing, so a test can name the
 * failing field; `assertOfacScreenResponse` is the throwing form the screen calls on its own output.
 */
export function validateOfacScreenResponse(value: unknown): OfacResponseValidation {
  const errors: OfacContractIssue[] = [];
  scanScoreFields(value, "", errors);

  if (!isRecord(value)) {
    errors.push({ path: "", message: "the response must be a JSON object" });
    return { ok: false, errors };
  }

  if (value.schema_version !== OFAC_SCREEN_SCHEMA_VERSION) {
    errors.push({ path: "schema_version", message: `must be ${OFAC_SCREEN_SCHEMA_VERSION}` });
  }

  const verdict = value.verdict;
  if (verdict !== "possible_match" && verdict !== "no_match") {
    errors.push({ path: "verdict", message: "must be possible_match or no_match" });
  }

  let snapshotDate: string | null = null;
  if (typeof value.snapshot_date !== "string" || value.snapshot_date.length === 0) {
    errors.push({ path: "snapshot_date", message: "is required as YYYY-MM-DD on every answer, including no_match" });
  } else if (!SNAPSHOT_DATE_RE.test(value.snapshot_date)) {
    errors.push({ path: "snapshot_date", message: "must be YYYY-MM-DD" });
  } else {
    snapshotDate = value.snapshot_date;
  }

  if (typeof value.scope !== "string" || value.scope.length === 0) {
    errors.push({ path: "scope", message: `is required and must be "${OFAC_SCREEN_SCOPE}" on every answer, including no_match` });
  } else if (value.scope !== OFAC_SCREEN_SCOPE) {
    errors.push({ path: "scope", message: `must be "${OFAC_SCREEN_SCOPE}"` });
  }

  if (typeof value.wording !== "string" || value.wording.length === 0) {
    errors.push({ path: "wording", message: "is required on every answer" });
  } else if ((verdict === "possible_match" || verdict === "no_match") && snapshotDate !== null) {
    const expected = ofacScreenWording(verdict, snapshotDate);
    if (value.wording !== expected) {
      errors.push({ path: "wording", message: `must be "${expected}"` });
    }
  }

  if (!isRecord(value.query)) {
    errors.push({ path: "query", message: "must be an object with name and normalized" });
  } else {
    if (typeof value.query.name !== "string" || value.query.name.trim().length === 0) {
      errors.push({ path: "query.name", message: "must be a non-empty string" });
    }
    if (typeof value.query.normalized !== "string" || value.query.normalized.trim().length === 0) {
      errors.push({ path: "query.normalized", message: "must be a non-empty string" });
    }
  }

  if (!Array.isArray(value.confirming_fields)) {
    errors.push({ path: "confirming_fields", message: "must be an array of confirming field names" });
  } else {
    for (const field of OFAC_CONFIRMING_FIELDS) {
      if (!value.confirming_fields.includes(field)) {
        errors.push({ path: "confirming_fields", message: `is missing confirming field ${field}` });
      }
    }
  }

  if (typeof value.disclaimer !== "string" || value.disclaimer.trim().length === 0) {
    errors.push({ path: "disclaimer", message: "must state that the answer is for review or not a clearance" });
  }
  if (typeof value.truncated !== "boolean") {
    errors.push({ path: "truncated", message: "must be a boolean" });
  }

  if (!Array.isArray(value.candidates)) {
    errors.push({ path: "candidates", message: "must be an array" });
  } else {
    value.candidates.forEach((candidate, index) => validateCandidate(candidate, `candidates[${index}]`, snapshotDate, errors));
    if (typeof value.candidate_count !== "number" || value.candidate_count !== value.candidates.length) {
      errors.push({ path: "candidate_count", message: "must equal candidates.length" });
    }
    if (verdict === "no_match" && value.candidates.length !== 0) {
      errors.push({ path: "candidates", message: "must be empty when verdict is no_match" });
    }
    if (verdict === "possible_match" && value.candidates.length === 0) {
      errors.push({ path: "candidates", message: "must not be empty when verdict is possible_match" });
    }
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/** Throwing form. Throws `OfacScreenContractError` naming every breach, including any score-like field. */
export function assertOfacScreenResponse(value: unknown): asserts value is OfacScreenResponse {
  const outcome = validateOfacScreenResponse(value);
  if (!outcome.ok) throw new OfacScreenContractError(outcome.errors);
}
