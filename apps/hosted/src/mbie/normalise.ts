/**
 * Turn a raw MBIE / NZBN entity payload into the record the product sells.
 *
 * Three rules are structural, not advisory:
 *
 * 1. **Every non-null value is traceable to a dated source.** The record carries `freshness`
 *    (`verifiedAt` + `sourceVersion`) and `provenance` (the source URL and the sections it covers).
 *    A field that the payload did not supply is `null` with a line in `notes` naming what is
 *    missing and where it was expected — never `""`, never `0`, and never a plausible substitute.
 * 2. **Facts, not MBIE's content.** Only computed fields and public-register identity are copied:
 *    names, identifiers, statuses, dates and filing metadata. Prose, chart images and the source
 *    schema are not reproduced. That keeps the record on the "facts and statistics" side of the
 *    licence question recorded in `/work/ops/docs/specs/mbie-licence.md`.
 * 3. **Privacy Act 2020 allowlist.** A director's name is public-register data. Addresses, emails,
 *    phone numbers and birth dates are **not read**, even when the payload carries them. Reading
 *    only named fields (rather than deleting keys from a copy) is what makes that a guarantee.
 *
 * The licence object travels inside the record because attribution is a condition of the licence,
 * not a marketing-page nicety: a response that has the data but not the credit is the wrong product.
 */

import { MBIE_NZBN_API_BASE } from "./client.js";

export const MBIE_LICENCE = {
  source: "MBIE",
  licence: "CC-BY-4.0",
  licenceUrl: "https://www.mbie.govt.nz/copyright",
  derived: true,
  changes: "normalised, deduplicated and dated by PayStage",
  attribution:
    "Sourced from the MBIE NZBN register. PayStage has built a derived record on top of it; MBIE does not endorse this product.",
} as const;

export interface EntityIdentity {
  nzbn: string | null;
  companyNumber: string | null;
  legalName: string | null;
  entityType: { code: string | null; description: string | null } | null;
  sourceRegister: string | null;
}

export interface EntityStatus {
  code: string | null;
  description: string | null;
  asAt: string | null;
}

export interface EntityDates {
  registeredOn: string | null;
  lastUpdatedOn: string | null;
}

export interface EntityDirector {
  name: string | null;
  role: string | null;
  appointedOn: string | null;
  endedOn: string | null;
}

export interface EntityFiling {
  type: string | null;
  filedOn: string | null;
  documentId: string | null;
  status: string | null;
}

export interface EntityInsolvencyEvent {
  eventType: string | null;
  eventDate: string | null;
  status: string | null;
  reference: string | null;
}

export interface EntityInsolvency {
  present: boolean;
  events: EntityInsolvencyEvent[];
}

export interface EntityFreshness {
  verifiedAt: string;
  sourceVersion: string | null;
}

export interface EntityProvenance {
  source: "MBIE NZBN register";
  sourceUrl: string;
  observedAt: string;
  sourceVersion: string | null;
  /** The sections below whose non-null fields came from that one dated read. */
  sections: string[];
}

export interface NzEntityRecord {
  identity: EntityIdentity;
  status: EntityStatus | null;
  dates: EntityDates;
  directors: EntityDirector[] | null;
  filings: EntityFiling[] | null;
  insolvencyEvent: EntityInsolvency | null;
  freshness: EntityFreshness;
  provenance: EntityProvenance;
  licence: typeof MBIE_LICENCE;
  notes: string[];
}

export interface NormaliseMeta {
  /** When ingestion read the source. Required: an undated record is not a record. */
  verifiedAt: string;
  /** A payload/ETag/last-updated value naming the source version, when the source supplies one. */
  sourceVersion?: string;
  /** Override for the documented source URL; defaults to the single-entity endpoint. */
  sourceUrl?: string;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A present, non-blank string. Everything else is absence, including a bare number. */
function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function pick(object: JsonObject, ...keys: string[]): unknown {
  for (const key of keys) {
    if (object[key] !== undefined && object[key] !== null) return object[key];
  }
  return undefined;
}

function arrayFrom(value: unknown, wrapper: string): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (isObject(value) && Array.isArray(value[wrapper])) return value[wrapper] as unknown[];
  if (isObject(value) && Array.isArray(value.items)) return value.items as unknown[];
  return null;
}

function missing(notes: string[], field: string, expectedAt: string): null {
  notes.push(`${field}: not present in the source payload (expected at ${expectedAt}); returned null rather than an empty value`);
  return null;
}

function personName(role: JsonObject): string | null {
  const person = isObject(role.rolePerson)
    ? role.rolePerson
    : isObject(role.person)
      ? role.person
      : role;

  // Named fields only. `dateOfBirth`, `emailAddress`, `residentialAddress` and similar are never
  // read: this is the Privacy Act 2020 allowlist, not a filter that could be widened by accident.
  const full = text(pick(person, "fullName", "name", "personName"));
  if (full) return full;

  const first = text(pick(person, "firstName", "givenName"));
  const last = text(pick(person, "lastName", "familyName", "surname"));
  if (first && last) return `${first} ${last}`;
  return first ?? last;
}

function normaliseDirectors(raw: JsonObject, notes: string[]): EntityDirector[] | null {
  const rolesPayload = pick(raw, "roles");
  if (rolesPayload === undefined) {
    return missing(notes, "directors", "roles[] from GET /entities/{nzbn}/roles");
  }
  const roles = arrayFrom(rolesPayload, "roles");
  if (roles === null) {
    return missing(notes, "directors", "roles[] from GET /entities/{nzbn}/roles");
  }

  const directors: EntityDirector[] = [];
  for (const item of roles) {
    if (!isObject(item)) continue;
    const role = text(pick(item, "roleTypeDescription", "roleType", "role", "type"));
    // Only director roles belong in `directors`. Other public roles (shareholder, etc.) are not
    // silently mixed in, because a record that says "director" must mean director.
    if (role === null || !role.toLowerCase().includes("director")) continue;

    const name = personName(item);
    if (name === null) {
      notes.push(
        "directors[].name: a director role was present without a public person name; that row is omitted rather than given a placeholder",
      );
      continue;
    }
    directors.push({
      name,
      role,
      appointedOn: text(pick(item, "startDate", "appointedOn", "appointmentDate")),
      endedOn: text(pick(item, "endDate", "endedOn", "resignationDate")),
    });
  }

  if (directors.length === 0) {
    notes.push(
      "directors: the roles payload contained no director roles; an empty list here means the source supplied no directors, not that the endpoint was unread",
    );
  }
  return directors;
}

function normaliseFilings(raw: JsonObject, notes: string[]): EntityFiling[] | null {
  const payload = pick(raw, "filings");
  if (payload === undefined) {
    return missing(notes, "filings", "filings[] from GET /entities/{nzbn}/filings");
  }
  const filings = arrayFrom(payload, "filings");
  if (filings === null) {
    return missing(notes, "filings", "filings[] from GET /entities/{nzbn}/filings");
  }

  return filings.flatMap((item, index) => {
    if (!isObject(item)) {
      notes.push(`filings[${index}]: not an object in the source payload; omitted rather than guessed`);
      return [];
    }
    const type = text(pick(item, "filingTypeDescription", "filingType", "type", "documentType"));
    const filedOn = text(pick(item, "filingDate", "documentDate", "date", "filedOn"));
    if (type === null && filedOn === null) {
      notes.push(`filings[${index}]: neither a filing type nor a filing date was present; omitted`);
      return [];
    }
    return [
      {
        type,
        filedOn,
        documentId: text(pick(item, "documentId", "documentNumber", "id")),
        status: text(pick(item, "filingStatus", "status")),
      },
    ];
  });
}

function normaliseInsolvency(raw: JsonObject, notes: string[]): EntityInsolvency | null {
  const candidate = pick(raw, "insolvencyEvents", "insolvency");
  if (candidate === undefined) {
    return missing(
      notes,
      "insolvencyEvent",
      "insolvencyEvents[] or insolvency.events[] in the entity payload; absence is not a statement that no insolvency exists",
    );
  }

  const events = arrayFrom(candidate, "events");
  if (events === null) {
    return missing(notes, "insolvencyEvent", "insolvencyEvents[] or insolvency.events[]");
  }

  return {
    present: events.length > 0,
    events: events.flatMap((item, index) => {
      if (!isObject(item)) {
        notes.push(`insolvencyEvent.events[${index}]: not an object in the source payload; omitted`);
        return [];
      }
      const eventType = text(pick(item, "eventType", "type", "insolvencyType"));
      const eventDate = text(pick(item, "eventDate", "date", "appointedOn"));
      if (eventType === null && eventDate === null) {
        notes.push(`insolvencyEvent.events[${index}]: neither an event type nor a date was present; omitted`);
        return [];
      }
      return [
        {
          eventType,
          eventDate,
          status: text(pick(item, "status", "eventStatus")),
          reference: text(pick(item, "reference", "courtNumber", "documentId")),
        },
      ];
    }),
  };
}

/**
 * Normalise one payload.
 *
 * `meta.verifiedAt` is the ingestion timestamp and is not optional. The same value is stamped on
 * every provenance section, so "when did this field come from" has one answer per record, and a
 * stored record can always be dated.
 */
export function normaliseEntity(raw: Record<string, unknown>, meta: NormaliseMeta): NzEntityRecord {
  const notes: string[] = [];
  const verifiedAt = text(meta.verifiedAt);
  if (verifiedAt === null) {
    throw new Error("normaliseEntity: meta.verifiedAt is required; an undated record cannot be traced to a source");
  }

  const nzbn = text(pick(raw, "nzbn", "NZBN"));
  if (nzbn === null) {
    notes.push("identity.nzbn: not present in the source payload; the record cannot be addressed by NZBN");
  }

  const typeCode = text(pick(raw, "entityTypeCode", "entityType"));
  const typeDescription = text(pick(raw, "entityTypeDescription", "entityTypeName"));
  const identity: EntityIdentity = {
    nzbn,
    companyNumber: text(pick(raw, "companyNumber", "companyOfficeNumber", "companiesRegisterNumber")),
    legalName: text(pick(raw, "entityName", "legalName", "name")),
    entityType:
      typeCode === null && typeDescription === null
        ? null
        : { code: typeCode, description: typeDescription },
    sourceRegister: text(pick(raw, "sourceRegister", "registerName")),
  };
  for (const [field, value, expectedAt] of [
    ["identity.companyNumber", identity.companyNumber, "companyNumber"],
    ["identity.legalName", identity.legalName, "entityName"],
    ["identity.entityType", identity.entityType, "entityTypeCode / entityTypeDescription"],
    ["identity.sourceRegister", identity.sourceRegister, "sourceRegister"],
  ] as const) {
    if (value === null) missing(notes, field, expectedAt);
  }

  const statusCode = text(pick(raw, "entityStatusCode", "statusCode", "status"));
  const statusDescription = text(pick(raw, "entityStatusDescription", "statusDescription"));
  const statusAsAt = text(pick(raw, "statusDate", "statusEffectiveDate"));
  const status: EntityStatus | null =
    statusCode === null && statusDescription === null
      ? missing(notes, "status", "entityStatusCode / entityStatusDescription")
      : { code: statusCode, description: statusDescription, asAt: statusAsAt };
  if (status !== null && status.asAt === null) {
    notes.push("status.asAt: the source did not date this status; returned null rather than the ingestion time");
  }

  const dates: EntityDates = {
    registeredOn: text(pick(raw, "registrationDate", "registeredDate", "registeredOn")),
    lastUpdatedOn: text(pick(raw, "lastUpdatedDate", "lastUpdatedOn")),
  };
  if (dates.registeredOn === null) missing(notes, "dates.registeredOn", "registrationDate");
  if (dates.lastUpdatedOn === null) missing(notes, "dates.lastUpdatedOn", "lastUpdatedDate");

  const sourceVersion =
    text(meta.sourceVersion) ??
    text(pick(raw, "sourceVersion", "lastUpdatedDate", "version")) ??
    null;
  if (sourceVersion === null) {
    notes.push("freshness.sourceVersion: the source supplied no last-updated or version value; returned null");
  }

  const directors = normaliseDirectors(raw, notes);
  const filings = normaliseFilings(raw, notes);
  const insolvencyEvent = normaliseInsolvency(raw, notes);

  const sections = ["identity"];
  if (status !== null) sections.push("status");
  if (dates.registeredOn !== null || dates.lastUpdatedOn !== null) sections.push("dates");
  if (directors !== null) sections.push("directors");
  if (filings !== null) sections.push("filings");
  if (insolvencyEvent !== null) sections.push("insolvencyEvent");

  const sourceUrl =
    meta.sourceUrl ??
    `${MBIE_NZBN_API_BASE}/entities/${encodeURIComponent(nzbn ?? "unknown")}`;

  return {
    identity,
    status,
    dates,
    directors,
    filings,
    insolvencyEvent,
    freshness: { verifiedAt, sourceVersion },
    provenance: {
      source: "MBIE NZBN register",
      sourceUrl,
      observedAt: verifiedAt,
      sourceVersion,
      sections,
    },
    licence: MBIE_LICENCE,
    notes,
  };
}
