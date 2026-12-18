/**
 * Seller-declared category attestations (#1325, K-01).
 *
 * The 402 challenge carries no category. In the x402 ecosystem the only category data is a
 * seller's own submission, so a category attestation is a **claim** by the seller — recorded
 * with `attested_by: seller`, the date it was declared, and `source: seller-declared`. It is
 * never a verification: no third-party attester exists, and a wallet's observed facts (see
 * `@paystage/policy`'s `payee-category.ts`) describe the payee, not what the payment buys.
 *
 * This module owns only the data shapes and the provenance label:
 *
 *  - `parseSellerManifest` validates a seller manifest and produces route records carrying
 *    `attested_by: "seller"` and the declaration date;
 *  - `categoryFromDirectoryRecord` reads the same declaration from a directory record, and
 *    deliberately refuses records whose existing `categoryBasis` is `path` /
 *    `listing-description` / `default` — those are our reading, not the seller's label;
 *  - `resolveCategoryAttestation` looks a route's declaration up by resource URL;
 *  - `validateCategoryAttestation` checks an attestation handed to the evaluator directly.
 *
 * Nothing here returns a field named `verified` or `verification`, and every sentence it builds
 * says the category is a declaration, not a verification.
 */

export type CategorySource = "seller-declared" | "third-party";

export interface CategoryAttestation {
  /** The declared category, e.g. `data` or `gift-cards`. */
  category: string;
  /** Who made the declaration. A seller-declared category names `seller`. */
  attested_by: string;
  /** Provenance: `seller-declared` or a named third party. */
  source: CategorySource;
  /** ISO 8601 date or timestamp the declaration was made. */
  at?: string;
}

export const SELLER_MANIFEST_SCHEMA = "paystage.seller-manifest.v1";
export const SELLER_DECLARED = "seller-declared";

export class CategoryManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CategoryManifestError";
  }
}

export interface SellerManifestRoute {
  resource: string;
  method?: string;
  category: string;
  attested_by: "seller";
  attested_at: string;
}

export interface SellerManifest {
  schema: typeof SELLER_MANIFEST_SCHEMA;
  seller: string;
  updated_at: string;
  routes: SellerManifestRoute[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

function parseDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return Number.isNaN(Date.parse(trimmed)) ? null : trimmed;
}

/** Normalise a resource URL for comparison: lowercase host, trailing slash and fragment ignored. */
export function normalizeResourceUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:") return null;
    parsed.hash = "";
    const path = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : parsed.pathname;
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${path}${parsed.search}`;
  } catch {
    return null;
  }
}

function resourceMatches(recordResource: unknown, target: string | undefined): boolean {
  if (target === undefined) return true;
  const normalized = normalizeResourceUrl(recordResource);
  return normalized !== null && normalized === target;
}

/**
 * Validate an attestation handed to the evaluator or guard.
 *
 * A `seller-declared` attestation must name `attested_by: seller`; a `third-party` attestation
 * must name who attested it. A source or attester that claims verification is refused rather
 * than accepted: no verified category source exists.
 */
export function validateCategoryAttestation(
  input: unknown,
): { ok: true; attestation: CategoryAttestation } | { ok: false; reason: string } {
  if (!isRecord(input)) {
    return { ok: false, reason: "the category attestation is not an object" };
  }
  const category = text(input.category);
  if (category === "") return { ok: false, reason: "the category attestation names no category" };
  const attestedBy = text(input.attested_by);
  if (attestedBy === "") return { ok: false, reason: "the category attestation names no attested_by" };
  const source = input.source;
  if (source !== "seller-declared" && source !== "third-party") {
    return {
      ok: false,
      reason: "the category attestation must name source seller-declared or third-party — never verified",
    };
  }
  if (source === "seller-declared" && attestedBy.toLowerCase() !== "seller") {
    return {
      ok: false,
      reason: `a seller-declared category must name attested_by seller, got ${JSON.stringify(attestedBy)}`,
    };
  }
  let at: string | undefined;
  if (input.at !== undefined) {
    const parsed = parseDate(input.at);
    if (parsed === null) {
      return { ok: false, reason: `the category attestation date ${JSON.stringify(input.at)} is not parseable` };
    }
    at = parsed;
  }
  return {
    ok: true,
    attestation: {
      category,
      attested_by: source === "seller-declared" ? "seller" : attestedBy,
      source,
      ...(at === undefined ? {} : { at }),
    },
  };
}

/**
 * Parse a seller manifest. Every route record must explicitly carry `attested_by: "seller"`
 * and a declaration date; an entry that does not is an error rather than a category inferred
 * from anything else.
 */
export function parseSellerManifest(input: unknown): SellerManifest {
  const value = typeof input === "string" ? (JSON.parse(input) as unknown) : input;
  if (!isRecord(value)) throw new CategoryManifestError("seller manifest must be an object");
  if (value.schema !== undefined && value.schema !== SELLER_MANIFEST_SCHEMA) {
    throw new CategoryManifestError(
      `seller manifest schema must be ${JSON.stringify(SELLER_MANIFEST_SCHEMA)}, got ${JSON.stringify(value.schema)}`,
    );
  }
  const seller = text(value.seller);
  if (seller === "") throw new CategoryManifestError("seller manifest must name a seller");
  const updatedAt = parseDate(value.updated_at);
  if (updatedAt === null) {
    throw new CategoryManifestError("seller manifest must carry a parseable updated_at date");
  }
  if (!Array.isArray(value.routes)) {
    throw new CategoryManifestError("seller manifest routes must be an array");
  }

  const seen = new Set<string>();
  const routes: SellerManifestRoute[] = [];
  for (const [index, raw] of value.routes.entries()) {
    const where = `seller manifest routes[${index}]`;
    if (!isRecord(raw)) throw new CategoryManifestError(`${where} must be an object`);
    const resource = normalizeResourceUrl(raw.resource ?? raw.url);
    if (resource === null) {
      throw new CategoryManifestError(`${where}.resource must be an absolute https URL`);
    }
    if (seen.has(resource)) {
      throw new CategoryManifestError(`${where}.resource ${resource} is declared more than once`);
    }
    seen.add(resource);
    const category = text(raw.category);
    if (category === "") throw new CategoryManifestError(`${where}.category must be a non-empty string`);
    if (raw.attested_by !== "seller") {
      throw new CategoryManifestError(
        `${where}.attested_by must be "seller" — a seller manifest records the seller's declaration, never a verified classification`,
      );
    }
    if (raw.source !== undefined && raw.source !== SELLER_DECLARED) {
      throw new CategoryManifestError(
        `${where}.source must be "${SELLER_DECLARED}" — a seller manifest records the seller's declaration, never a verified classification`,
      );
    }
    const attestedAt = parseDate(raw.attested_at ?? raw.at);
    if (attestedAt === null) {
      throw new CategoryManifestError(`${where}.attested_at must be a parseable declaration date`);
    }
    const method = text(raw.method);
    routes.push({
      resource,
      ...(method === "" ? {} : { method }),
      category,
      attested_by: "seller",
      attested_at: attestedAt,
    });
  }

  return {
    schema: SELLER_MANIFEST_SCHEMA,
    seller,
    updated_at: updatedAt,
    routes,
  };
}

/** Read a seller declaration from a directory record, or undefined when it is not one. */
export function categoryFromDirectoryRecord(record: unknown): CategoryAttestation | undefined {
  if (!isRecord(record)) return undefined;

  // A nested attestation is the unambiguous form.
  const nested = record.category_attestation ?? record.categoryAttestation ?? record.attestation;
  if (isRecord(nested)) {
    const checked = validateCategoryAttestation(nested);
    return checked.ok ? checked.attestation : undefined;
  }

  // A record whose existing category is our own reading (path, listing-description or default)
  // must never be relabelled seller-declared.
  if (typeof record.categoryBasis === "string" && record.categoryBasis !== SELLER_DECLARED) {
    return undefined;
  }

  const category = text(record.category);
  if (category === "") return undefined;

  const sourceValue = text(
    record.category_source ?? record.categorySource ?? record.category_provenance ?? record.categoryProvenance ?? record.source,
  );
  if (sourceValue !== "" && sourceValue !== SELLER_DECLARED) return undefined;

  const attestedBy = text(
    record.attested_by ?? record.attestedBy ?? record.category_attested_by ?? record.categoryAttestedBy,
  );
  if (attestedBy.toLowerCase() !== "seller") return undefined;

  const attestedAt = parseDate(
    record.attested_at ??
      record.attestedAt ??
      record.category_attested_at ??
      record.categoryAttestedAt ??
      record.at,
  );
  if (attestedAt === null) return undefined;

  return {
    category,
    attested_by: "seller",
    source: SELLER_DECLARED,
    at: attestedAt,
  };
}

/** Convert one manifest route record to an attestation when its resource matches. */
function attestationFromRouteRecord(
  record: Record<string, unknown>,
  target: string | undefined,
): CategoryAttestation | undefined {
  const resource = normalizeResourceUrl(record.resource ?? record.url);
  if (resource === null) return undefined;
  if (target !== undefined && resource !== target) return undefined;
  if (record.attested_by !== "seller") return undefined;
  if (record.source !== undefined && record.source !== SELLER_DECLARED) return undefined;
  const category = text(record.category);
  const at = parseDate(record.attested_at ?? record.at);
  if (category === "" || at === null) return undefined;
  return { category, attested_by: "seller", source: SELLER_DECLARED, at };
}

/**
 * Resolve the category attestation for one resource from whatever the caller holds:
 *
 *  - a seller manifest (`{ routes: [...] }` or `{ seller_manifest: ... }`);
 *  - a directory record array or a single directory record (`{ resource, category, attested_by, ... }`);
 *  - an already-shaped `CategoryAttestation` when no resource lookup is needed.
 *
 * A record that carries no explicit seller declaration returns `undefined` — an undeclared
 * category is a real answer, not a guess from the payee's wallet.
 */
export function resolveCategoryAttestation(
  source: unknown,
  resourceUrl?: string,
): CategoryAttestation | undefined {
  if (source === undefined || source === null) return undefined;
  let target: string | undefined;
  if (resourceUrl !== undefined) {
    const normalized = normalizeResourceUrl(resourceUrl);
    if (normalized === null) return undefined;
    target = normalized;
  }

  if (Array.isArray(source)) {
    for (const entry of source) {
      if (!isRecord(entry)) continue;
      const route = attestationFromRouteRecord(entry, target);
      if (route !== undefined) return route;
      if (recordResourceMatches(entry, target)) {
        const record = categoryFromDirectoryRecord(entry);
        if (record !== undefined) return record;
      }
    }
    return undefined;
  }

  if (!isRecord(source)) return undefined;

  if (source.seller_manifest !== undefined) {
    return resolveCategoryAttestation(source.seller_manifest, resourceUrl);
  }
  if (source.sellerManifest !== undefined) {
    return resolveCategoryAttestation(source.sellerManifest, resourceUrl);
  }

  if (Array.isArray(source.routes)) {
    for (const raw of source.routes) {
      if (!isRecord(raw)) continue;
      const route = attestationFromRouteRecord(raw, target);
      if (route !== undefined) return route;
    }
    return undefined;
  }

  // A single record that names a resource: only match that resource.
  if (source.resource !== undefined || source.url !== undefined) {
    if (!recordResourceMatches(source, target)) return undefined;
    const route = attestationFromRouteRecord(source, target);
    if (route !== undefined) return route;
    return categoryFromDirectoryRecord(source);
  }

  // A bare attestation (with no resource) is usable only when the caller supplied none to match.
  return categoryFromDirectoryRecord(source);
}

function recordResourceMatches(record: Record<string, unknown>, target: string | undefined): boolean {
  if (target === undefined) return true;
  return resourceMatches(record.resource ?? record.url, target);
}

/**
 * The one provenance sentence used in reasons and headers. It says `seller-declared` and says
 * it is a declaration — never that the category was verified.
 */
export function categoryProvenanceText(attestation: CategoryAttestation): string {
  const date = attestation.at === undefined ? "" : ` on ${attestation.at}`;
  if (attestation.source === "seller-declared") {
    return `seller-declared by seller${date} — a declaration, not a verification`;
  }
  return `third-party attested by ${attestation.attested_by}${date} — a declaration, not a verification`;
}

/** The compact label carried beside a category in a header or record. */
export function categoryLabel(attestation: CategoryAttestation): string {
  return `${attestation.category} (${attestation.source})`;
}
