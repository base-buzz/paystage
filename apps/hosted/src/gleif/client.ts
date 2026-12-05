/**
 * GLEIF name → legal-entity resolution, off the request path's failure budget.
 *
 * `GET /v1/gleif/entity?name=…` does not invent a resolver: GLEIF's Global LEI Index is CC0 and
 * keyless, and its API exposes a legal-name search plus an ultimate-parent relationship. What this
 * module adds is the part an agent about to pay needs and GLEIF does not provide: **one normalised,
 * dated answer, or a named refusal**.
 *
 * Three rules make the refusals honest:
 *  1. **No silent pick.** A query is only `found` when exactly one returned record has the same
 *     legal name after case/whitespace/punctuation normalisation. Anything else — zero exact
 *     matches, or several — is `ambiguous` with the candidates returned.
 *  2. **No invented LEI.** Every LEI and legal name in a response was read from GLEIF on this
 *     resolution. A failed upstream call is `upstream_unavailable`, never a remembered record.
 *  3. **A timeout and a cache are mandatory.** GLEIF documents 60 requests/minute/user
 *     (https://api.gleif.org/docs, read 2026-12-05). A request without a cache either burns that
 *     budget or waits on it, and an agent payment blocked on a third party is worse than a miss.
 *     Every call has a deadline, results (including misses) are cached, and concurrent identical
 *     lookups share one in-flight promise.
 *
 * Provenance is a value here, not a comment: the licence and rate-limit sentences are returned in
 * the response's `source` object with the URL and the date they were read.
 */

/** The licence sentence, quoted from GLEIF's own page rather than paraphrased. */
export const GLEIF_LICENCE_STATEMENT =
  "The data on GLEIF’s website is provided under a Creative Commons (CC0) license.";
export const GLEIF_LICENCE_URL = "https://www.gleif.org/en/about/open-data";

/** GLEIF's own rate-limit sentence. Quoted with its URL so the constant can be checked, not remembered. */
export const GLEIF_RATE_LIMIT_STATEMENT =
  "Rate limiting is currently set at 60 requests, per minute, per user, for all users.";
export const GLEIF_API_DOCS_URL = "https://api.gleif.org/docs";

/** GLEIF's own warning about fuzzy matching — it is why this route never presents a near match as the answer. */
export const GLEIF_FUZZY_MATCH_STATEMENT =
  "Fuzzy matching of any given data field is based on statistical similarity and does not guarantee that the LEI belongs to the legal entity you are searching for.";

/** The date the three sentences above were read from GLEIF's pages. Not the date of a call. */
export const GLEIF_READ_AT = "2026-12-05";

export const GLEIF_API_BASE = "https://api.gleif.org/api/v1";

/** Cache lifetimes. A Golden Copy is published daily, so a positive answer can be a day old. */
export const GLEIF_FOUND_TTL_MS = 24 * 60 * 60 * 1000;
export const GLEIF_MISS_TTL_MS = 6 * 60 * 60 * 1000;
export const GLEIF_UNAVAILABLE_TTL_MS = 30 * 1000;
/** The upstream budget for one resolution, shared by the name search and the parent read. */
export const GLEIF_TIMEOUT_MS = 4_000;
/** How many raw GLEIF records the search asks for, and the most candidates an ambiguous answer carries. */
const SEARCH_PAGE_SIZE = 10;
export const MAX_CANDIDATES = 5;
/** Per-isolate cache cap; oldest entries are evicted first. */
const MAX_CACHE_ENTRIES = 512;

export interface GleifCandidate {
  lei: string;
  legalName: string;
  jurisdiction: string;
  registrationStatus: string;
}

export interface GleifUltimateParent {
  lei: string;
  legalName: string;
  jurisdiction: string;
}

export type UltimateParentStatus =
  | "resolved"
  | "reporting_exception"
  | "none_reported"
  | "not_published";

export interface GleifEntity {
  lei: string;
  legalName: string;
  jurisdiction: string;
  registrationStatus: string;
  ultimateParent: GleifUltimateParent | null;
  ultimateParentStatus: UltimateParentStatus;
  /** Populated when GLEIF records a reporting exception; null when it does not. */
  ultimateParentReportingException: {
    category: string | null;
    reason: string | null;
    url: string;
  } | null;
  registration: {
    status: string;
    initialRegistrationDate: string | null;
    lastUpdateDate: string | null;
    nextRenewalDate: string | null;
    managingLou: string | null;
  };
  goldenCopyPublishDate: string | null;
}

export interface GleifSource {
  name: string;
  publisher: string;
  url: string;
  licence: string;
  licenceUrl: string;
  licenceStatement: string;
  readAt: string;
  rateLimit: { statement: string; url: string; readAt: string };
  fuzzyMatchingCaveat: { statement: string; url: string; readAt: string };
}

export const GLEIF_SOURCE: GleifSource = {
  name: "GLEIF Global LEI Index",
  publisher: "Global Legal Entity Identifier Foundation (GLEIF)",
  url: `${GLEIF_API_BASE}/lei-records`,
  licence: "CC0 1.0",
  licenceUrl: GLEIF_LICENCE_URL,
  licenceStatement: GLEIF_LICENCE_STATEMENT,
  readAt: GLEIF_READ_AT,
  rateLimit: { statement: GLEIF_RATE_LIMIT_STATEMENT, url: GLEIF_API_DOCS_URL, readAt: GLEIF_READ_AT },
  fuzzyMatchingCaveat: {
    statement: GLEIF_FUZZY_MATCH_STATEMENT,
    url: GLEIF_API_DOCS_URL,
    readAt: GLEIF_READ_AT,
  },
};

export type GleifResolution =
  | { kind: "found"; query: string; entity: GleifEntity; cached: boolean; fetchedAt: string }
  | { kind: "not_found"; query: string; cached: boolean; fetchedAt: string }
  | {
      kind: "ambiguous";
      query: string;
      candidates: GleifCandidate[];
      /** How many records GLEIF's search reported, not just the page returned. */
      total: number;
      returned: number;
      cached: boolean;
      fetchedAt: string;
    }
  | {
      kind: "upstream_unavailable";
      query: string;
      detail: string;
      cached: boolean;
      fetchedAt: string;
    };

export type GleifFetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface GleifResolverOptions {
  /** Test seam: every test passes a fixture fetch, so no test touches api.gleif.org. */
  fetch?: GleifFetch;
  timeoutMs?: number;
  now?: () => number;
}

export interface GleifResolver {
  resolve(rawName: string): Promise<GleifResolution>;
  cacheSize(): number;
}

interface CacheEntry {
  resolution: GleifResolution;
  expiresAt: number;
}

/** Raw GLEIF JSON: only the fields this route reads. Everything is optional at the boundary. */
interface RawRecord {
  id?: unknown;
  attributes?: {
    entity?: {
      legalName?: { name?: unknown };
      jurisdiction?: unknown;
    };
    registration?: {
      status?: unknown;
      initialRegistrationDate?: unknown;
      lastUpdateDate?: unknown;
      nextRenewalDate?: unknown;
      managingLou?: unknown;
    };
  };
  relationships?: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * The comparison key: NFKC, case-folded, punctuation and whitespace collapsed. `Apple Inc.` and
 * `APPLE INC` are the same legal name; `Apple` and `Apple Inc.` are not, and this route does not
 * pretend they are. No company-suffix stripping: `Ltd` → `Limited` is a guess about the register,
 * and a guess is how a resolver returns the wrong entity.
 */
export function normaliseLegalName(raw: string): string {
  return raw
    .normalize("NFKC")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

function legalNameOf(record: RawRecord): string | null {
  const name = record.attributes?.entity?.legalName?.name;
  return str(name);
}

function loiOf(record: RawRecord): string | null {
  return str(record.attributes?.entity?.jurisdiction);
}

function statusOf(record: RawRecord): string {
  return str(record.attributes?.registration?.status) ?? "UNKNOWN";
}

function candidateOf(record: RawRecord): GleifCandidate | null {
  const lei = str(record.id);
  const legalName = legalNameOf(record);
  if (!lei || !legalName) return null;
  return {
    lei,
    legalName,
    jurisdiction: loiOf(record) ?? "UNKNOWN",
    registrationStatus: statusOf(record),
  };
}

type FetchOutcome =
  | { ok: true; body: unknown }
  | { ok: false; detail: string; retriable: boolean };

export function createGleifResolver(options: GleifResolverOptions = {}): GleifResolver {
  const doFetch: GleifFetch =
    options.fetch ??
    ((url, init) => fetch(url, init) as unknown as ReturnType<GleifFetch>);
  const timeoutMs = options.timeoutMs ?? GLEIF_TIMEOUT_MS;
  const now = options.now ?? (() => Date.now());
  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<GleifResolution>>();

  function iso(atMs: number): string {
    return new Date(atMs).toISOString();
  }

  function remember(key: string, resolution: GleifResolution, ttlMs: number, atMs: number): void {
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    cache.set(key, { resolution, expiresAt: atMs + ttlMs });
  }

  /** One HTTP GET inside the resolution's remaining deadline. Never an unbounded upstream wait. */
  async function getJson(url: string, deadline: number): Promise<FetchOutcome> {
    const remaining = deadline - now();
    if (remaining <= 0) {
      return { ok: false, detail: `GLEIF did not answer within ${timeoutMs} ms`, retriable: true };
    }
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, remaining);
    try {
      const response = await doFetch(url, {
        headers: { accept: "application/vnd.api+json" },
        signal: controller.signal,
      });
      if (response.status === 429) {
        return { ok: false, detail: "GLEIF answered 429 (its documented limit is 60 requests per minute per user)", retriable: true };
      }
      if (!response.ok) {
        // A 404 here is "not published", which the caller distinguishes from "GLEIF is down";
        // every other non-2xx is an upstream failure and is reported as one.
        return { ok: false, detail: `GLEIF answered HTTP ${response.status}`, retriable: response.status !== 404 };
      }
      return { ok: true, body: await response.json() };
    } catch (error) {
      const reason = timedOut
        ? `GLEIF did not answer within ${timeoutMs} ms`
        : error instanceof Error
          ? error.message
          : String(error);
      return { ok: false, detail: reason, retriable: true };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchParent(
    record: RawRecord,
    deadline: number,
  ): Promise<{
    parent: GleifUltimateParent | null;
    status: UltimateParentStatus;
    exception: GleifEntity["ultimateParentReportingException"];
    failure: { detail: string } | null;
  }> {
    const relationships = isRecord(record.relationships) ? record.relationships : {};
    const ultimate = isRecord(relationships["ultimate-parent"]) ? relationships["ultimate-parent"] : {};
    const links = isRecord(ultimate.links) ? ultimate.links : {};
    const exceptionUrl = str(links["reporting-exception"]);
    if (exceptionUrl) {
      return {
        parent: null,
        status: "reporting_exception",
        exception: { category: null, reason: null, url: exceptionUrl },
        failure: null,
      };
    }
    const parentUrl = str(links["lei-record"]);
    if (!parentUrl) {
      return { parent: null, status: "none_reported", exception: null, failure: null };
    }
    const outcome = await getJson(parentUrl, deadline);
    if (!outcome.ok) {
      if (outcome.retriable) return { parent: null, status: "not_published", exception: null, failure: { detail: outcome.detail } };
      return { parent: null, status: "not_published", exception: null, failure: null };
    }
    const body = outcome.body;
    const parentRecord = isRecord(body) && isRecord(body.data) ? (body.data as RawRecord) : null;
    const lei = parentRecord ? str(parentRecord.id) : null;
    const legalName = parentRecord ? legalNameOf(parentRecord) : null;
    if (!parentRecord || !lei || !legalName) {
      return { parent: null, status: "not_published", exception: null, failure: null };
    }
    return {
      parent: { lei, legalName, jurisdiction: loiOf(parentRecord) ?? "UNKNOWN" },
      status: "resolved",
      exception: null,
      failure: null,
    };
  }

  async function resolveUncached(query: string, key: string, atMs: number): Promise<GleifResolution> {
    const deadline = atMs + timeoutMs;
    const searchUrl =
      `${GLEIF_API_BASE}/lei-records?filter%5Bentity.legalName%5D=${encodeURIComponent(query)}` +
      `&page%5Bsize%5D=${SEARCH_PAGE_SIZE}&page%5Bnumber%5D=1`;
    const outcome = await getJson(searchUrl, deadline);
    if (!outcome.ok) {
      const resolution: GleifResolution = {
        kind: "upstream_unavailable",
        query,
        detail: outcome.detail,
        cached: false,
        fetchedAt: iso(now()),
      };
      remember(key, resolution, GLEIF_UNAVAILABLE_TTL_MS, atMs);
      return resolution;
    }

    const body = isRecord(outcome.body) ? outcome.body : {};
    const data = Array.isArray(body.data) ? (body.data as RawRecord[]) : [];
    const meta = isRecord(body.meta) ? body.meta : {};
    const pagination = isRecord(meta.pagination) ? meta.pagination : {};
    const total = typeof pagination.total === "number" ? pagination.total : data.length;
    const goldenCopy = isRecord(meta.goldenCopy) ? meta.goldenCopy : {};
    const goldenCopyPublishDate = str(goldenCopy.publishDate);

    const wanted = normaliseLegalName(query);
    const exact = data.filter((record) => {
      const name = legalNameOf(record);
      return name !== null && normaliseLegalName(name) === wanted;
    });

    if (exact.length > 1) {
      const candidates = exact
        .map(candidateOf)
        .filter((c): c is GleifCandidate => c !== null)
        .slice(0, MAX_CANDIDATES);
      const resolution: GleifResolution = {
        kind: "ambiguous",
        query,
        candidates,
        total,
        returned: data.length,
        cached: false,
        fetchedAt: iso(now()),
      };
      remember(key, resolution, GLEIF_MISS_TTL_MS, atMs);
      return resolution;
    }

    if (exact.length === 0) {
      if (total === 0) {
        const resolution: GleifResolution = {
          kind: "not_found",
          query,
          cached: false,
          fetchedAt: iso(now()),
        };
        remember(key, resolution, GLEIF_MISS_TTL_MS, atMs);
        return resolution;
      }
      // GLEIF found similar names but none is this name. Returning one of them would be the silent
      // pick this route exists to refuse, so the near matches are candidates and the answer says so.
      const candidates = data
        .map(candidateOf)
        .filter((c): c is GleifCandidate => c !== null)
        .slice(0, MAX_CANDIDATES);
      const resolution: GleifResolution = {
        kind: "ambiguous",
        query,
        candidates,
        total,
        returned: data.length,
        cached: false,
        fetchedAt: iso(now()),
      };
      remember(key, resolution, GLEIF_MISS_TTL_MS, atMs);
      return resolution;
    }

    const record = exact[0];
    const lei = record ? str(record.id) : null;
    const legalName = record ? legalNameOf(record) : null;
    if (!record || !lei || !legalName) {
      const resolution: GleifResolution = {
        kind: "upstream_unavailable",
        query,
        detail: "GLEIF returned a record without an LEI or legal name; no answer was assembled",
        cached: false,
        fetchedAt: iso(now()),
      };
      remember(key, resolution, GLEIF_UNAVAILABLE_TTL_MS, atMs);
      return resolution;
    }

    const parent = await fetchParent(record, deadline);
    if (parent.failure) {
      // The entity resolved but GLEIF's parent read did not. Refusing the whole answer is the honest
      // choice: a record sold as "LEI + ultimate parent" with a missing half is not the product.
      const resolution: GleifResolution = {
        kind: "upstream_unavailable",
        query,
        detail: `entity ${lei} resolved, but its ultimate parent could not be read: ${parent.failure.detail}`,
        cached: false,
        fetchedAt: iso(now()),
      };
      remember(key, resolution, GLEIF_UNAVAILABLE_TTL_MS, atMs);
      return resolution;
    }

    const registration = isRecord(record.attributes?.registration) ? record.attributes.registration : {};
    const entity: GleifEntity = {
      lei,
      legalName,
      jurisdiction: loiOf(record) ?? "UNKNOWN",
      registrationStatus: statusOf(record),
      ultimateParent: parent.parent,
      ultimateParentStatus: parent.status,
      ultimateParentReportingException: parent.exception,
      registration: {
        status: statusOf(record),
        initialRegistrationDate: str(registration.initialRegistrationDate),
        lastUpdateDate: str(registration.lastUpdateDate),
        nextRenewalDate: str(registration.nextRenewalDate),
        managingLou: str(registration.managingLou),
      },
      goldenCopyPublishDate,
    };
    const resolution: GleifResolution = {
      kind: "found",
      query,
      entity,
      cached: false,
      fetchedAt: iso(now()),
    };
    remember(key, resolution, GLEIF_FOUND_TTL_MS, atMs);
    return resolution;
  }

  return {
    async resolve(rawName: string): Promise<GleifResolution> {
      const query = rawName.trim();
      const key = normaliseLegalName(query);
      const atMs = now();

      const hit = cache.get(key);
      if (hit && hit.expiresAt > atMs) {
        return { ...hit.resolution, cached: true };
      }
      if (hit) cache.delete(key);

      const shared = inFlight.get(key);
      if (shared) {
        const resolution = await shared;
        return { ...resolution, cached: true };
      }

      const pending = resolveUncached(query, key, atMs);
      inFlight.set(key, pending);
      try {
        return await pending;
      } finally {
        inFlight.delete(key);
      }
    },
    cacheSize(): number {
      return cache.size;
    },
  };
}
