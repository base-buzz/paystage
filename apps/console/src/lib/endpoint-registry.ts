/**
 * #960: the endpoint registry's write path, and the one rule that keeps it honest.
 *
 * A stranger submits a seller endpoint — URL, name, price and chain — and the submission is stored as
 * **`pending`**. Nothing a stranger types is ever published. `endpoint-registry.approved.json` is the only
 * input to `/.well-known/paystage-endpoints.json`, and this module's public builder drops every entry whose
 * status is not exactly `"approved"`. Approval is a human merge, not a flag a request can set.
 *
 * Errors follow the repo's RFC 9457 convention (`apps/hosted/src/problem.ts`): `type`, `title`, `status`,
 * `detail`, `error`, `is_retriable`, `field`, `fix`, served as `application/problem+json`. The console has
 * no shared copy of that helper, so this is a deliberate mirror of the fields, not a second dialect.
 *
 * Storage is deliberately not invented here. The codebase has no endpoint-registry table wired for writes,
 * so the dev-only file store is a queue for a human, and every other deployment answers 501 with a reason
 * rather than accepting a submission it cannot persist.
 */

import { validateSubmitUrl } from "./board-submit";

/** Name cap from the row's done-when. A longer name is a sentence, not a directory label. */
export const ENDPOINT_NAME_MAX = 80;
/** The URL validator below enforces its own 200-character cap; this is the number the form promises. */
export const ENDPOINT_URL_MAX = 200;
/** One request body, parsed as text. A form with four short fields is nowhere near this. */
export const ENDPOINT_BODY_MAX = 8_192;
/** Five submissions per source per minute, same shape as the anonymous join's speed bump (#718). */
export const ENDPOINT_RATE_LIMIT = { limit: 5, windowMs: 60_000 } as const;

/** Where the public registry says its shape is documented. Kept in one place so the route and the document agree. */
export const ENDPOINT_PUBLIC_PATH = "/.well-known/paystage-endpoints.json";
export const ENDPOINT_SCHEMA_PATH = "/api/endpoints/schema";

export type EndpointStatus = "pending" | "approved";

/** One stored submission. `status` is the only switch between a private queue row and a public listing. */
export interface RegistryEntry {
  id: string;
  url: string;
  name: string;
  /** Decimal text, never a float: the public JSON repeats exactly what was validated. */
  price: string;
  /** CAIP-2, e.g. `eip155:8453`. */
  chain: string;
  /** Seller-declared category of the route (#1325); absent when the seller declared none. */
  category?: string;
  categorySource?: "seller-declared";
  categoryAttestedBy?: "seller";
  categoryAttestedAt?: string;
  status: EndpointStatus;
  submittedAt: string;
  /** Present only on an approved row; set by the human who promoted it. */
  approvedAt?: string;
}

/** A store is a queue plus an approved list. The file store and the test memory store both implement this. */
export interface RegistryStore {
  list(): Promise<RegistryEntry[]>;
  append(entry: RegistryEntry): Promise<void>;
}

/** The RFC 9457 shape the hosted app uses. Mirroring it is what makes one client able to read both. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  error: string;
  is_retriable: boolean;
  retry_after_seconds?: number;
  field?: string;
  fix?: string;
}

const PROBLEM_BASE = "https://paystage.xyz/errors";

export function problem(input: {
  status: number;
  code: string;
  title: string;
  detail: string;
  retriable?: boolean;
  retryAfterSeconds?: number;
  field?: string;
  fix?: string;
}): ProblemDetails {
  return {
    type: `${PROBLEM_BASE}/${input.code}`,
    title: input.title,
    status: input.status,
    detail: input.detail,
    error: input.code,
    is_retriable: input.retriable === true,
    ...(input.retriable === true && input.retryAfterSeconds !== undefined
      ? { retry_after_seconds: input.retryAfterSeconds }
      : {}),
    ...(input.field !== undefined ? { field: input.field } : {}),
    ...(input.fix !== undefined ? { fix: input.fix } : {}),
  };
}

// —— the guards ——————————————————————————————————————————————————————————————

/** CAIP-2: a 3–8 character namespace and a 1–32 character reference, e.g. `eip155:8453`. */
const CAIP2_RE = /^[a-z][a-z0-9-]{2,7}:[-_a-zA-Z0-9]{1,32}$/;
/** Positive decimal, at most six decimal places, no sign, no exponent. */
const PRICE_RE = /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/;

function asText(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

export interface ValidSubmission {
  url: string;
  name: string;
  price: string;
  chain: string;
  /** The seller's own route category, when declared; provenance is always seller-declared. */
  category?: string;
}

/** The row's category cap: a short label, not a sentence. */
export const ENDPOINT_CATEGORY_MAX = 60;

export type ValidationResult = { ok: true; value: ValidSubmission } | { ok: false; problem: ProblemDetails };

/**
 * The only gate between an untrusted form and the queue.
 *
 * The URL rule is `validateSubmitUrl` from the board's submission path — the same https-only, no-credentials,
 * public-host rule the repo already uses for a server-side fetch, so there is one SSRF rule rather than two
 * that drift. It is imported rather than copied on purpose.
 */
export function validateSubmission(payload: unknown): ValidationResult {
  const body = (payload ?? {}) as Record<string, unknown>;

  const rawUrl = body.url;
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
    return {
      ok: false,
      problem: problem({
        status: 400,
        code: "invalid_endpoint_url",
        title: "An endpoint URL is required",
        detail: "The submission has no `url` string.",
        field: "url",
        fix: "Send an absolute https URL for the x402 endpoint, e.g. https://seller.example/api/weather.",
      }),
    };
  }
  const checkedUrl = validateSubmitUrl(rawUrl);
  if (!checkedUrl.ok) {
    return {
      ok: false,
      problem: problem({
        status: 400,
        code: "invalid_endpoint_url",
        title: "That is not a public https endpoint URL",
        detail: `url=${JSON.stringify(rawUrl.slice(0, ENDPOINT_URL_MAX))} was refused: ${checkedUrl.reason}.`,
        field: "url",
        fix: "Use an absolute https URL on a public host. localhost, 127., 10., 192.168., 169.254. and ::1 are refused, and credentials in the URL are refused.",
      }),
    };
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    return {
      ok: false,
      problem: problem({
        status: 400,
        code: "invalid_endpoint_name",
        title: "An endpoint name is required",
        detail: "The submission has no non-empty `name` after trimming.",
        field: "name",
        fix: "Send a short display name for the endpoint, up to 80 characters.",
      }),
    };
  }
  if (name.length > ENDPOINT_NAME_MAX) {
    return {
      ok: false,
      problem: problem({
        status: 400,
        code: "invalid_endpoint_name",
        title: "That endpoint name is too long",
        detail: `name is ${name.length} characters; the cap is ${ENDPOINT_NAME_MAX}.`,
        field: "name",
        fix: `Shorten the name to at most ${ENDPOINT_NAME_MAX} characters.`,
      }),
    };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    return {
      ok: false,
      problem: problem({
        status: 400,
        code: "invalid_endpoint_name",
        title: "That endpoint name contains a control character",
        detail: "A name with a newline or a control character would break a directory listing.",
        field: "name",
        fix: "Send the name as one line of printable text.",
      }),
    };
  }

  const price = asText(body.price)?.trim() ?? "";
  // The length guard keeps a 300-digit "price" away from Number() before the pattern rejects it.
  if (!PRICE_RE.test(price) || price.length > 32 || !(Number(price) > 0)) {
    return {
      ok: false,
      problem: problem({
        status: 400,
        code: "invalid_endpoint_price",
        title: "That is not a positive price",
        detail: `price=${JSON.stringify(price.slice(0, 40))} is not a positive decimal with at most six decimal places.`,
        field: "price",
        fix: "Send the per-call price in USDC as decimal text, e.g. 0.01 or 0.000001. Zero, negatives, exponents and more than six decimal places are refused.",
      }),
    };
  }

  const chain = typeof body.chain === "string" ? body.chain.trim() : "";
  if (!CAIP2_RE.test(chain)) {
    return {
      ok: false,
      problem: problem({
        status: 400,
        code: "invalid_endpoint_chain",
        title: "That is not a CAIP-2 chain id",
        detail: `chain=${JSON.stringify(chain.slice(0, 80))} does not match CAIP-2 (namespace:reference, e.g. eip155:8453).`,
        field: "chain",
        fix: "Send a CAIP-2 identifier such as eip155:8453 (Base) or eip155:84532 (Base Sepolia).",
      }),
    };
  }

  // #1325: the category is the seller's own declaration. It is optional (undeclared is a real
  // answer), recorded with attested_by: seller and the date at submission, and never labelled
  // verified anywhere.
  let category: string | undefined;
  if (body.category !== undefined && body.category !== null) {
    const rawCategory = asText(body.category)?.trim() ?? "";
    if (rawCategory !== "") {
      if (rawCategory.length > ENDPOINT_CATEGORY_MAX) {
        return {
          ok: false,
          problem: problem({
            status: 400,
            code: "invalid_endpoint_category",
            title: "That category label is too long",
            detail: `category is ${rawCategory.length} characters; the cap is ${ENDPOINT_CATEGORY_MAX}.`,
            field: "category",
            fix: `Shorten the category to at most ${ENDPOINT_CATEGORY_MAX} characters.`,
          }),
        };
      }
      // eslint-disable-next-line no-control-regex
      if (/[\u0000-\u001f\u007f]/.test(rawCategory)) {
        return {
          ok: false,
          problem: problem({
            status: 400,
            code: "invalid_endpoint_category",
            title: "That category label contains a control character",
            detail: "A category with a newline or a control character would break a directory listing.",
            field: "category",
            fix: "Send the category as one line of printable text.",
          }),
        };
      }
      category = rawCategory;
    }
  }

  return {
    ok: true,
    value: {
      url: checkedUrl.url,
      name,
      price,
      chain,
      ...(category === undefined ? {} : { category }),
    },
  };
}

/** Duplicate identity is the origin plus the path, ignoring query and a trailing slash. */
export function endpointKey(url: string): string {
  const parsed = new URL(url);
  const path = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : parsed.pathname;
  return `${parsed.host.toLowerCase()}${path}`;
}

// —— the per-IP speed bump ——————————————————————————————————————————————————

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/**
 * A source bucket, keyed by a SHA-256 of the forwarding header. The address itself is never stored or returned.
 *
 * This is the same design as `arena-join-rate-limit.ts` (#718): an in-memory counter is a speed bump, not a durable
 * quota. It resets on a restart and each instance keeps its own, which is honest for a queue that a human still reads
 * before anything is published.
 */
export async function endpointRateLimitKey(request: Request): Promise<string> {
  const forwarded =
    request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0];
  const source = forwarded?.trim() || "anonymous";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export type RateLimitResult =
  | { ok: true; remaining: number }
  | { ok: false; retryAfterSeconds: number };

export function takeEndpointToken(key: string, now: number = Date.now()): RateLimitResult {
  const bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + ENDPOINT_RATE_LIMIT.windowMs });
    return { ok: true, remaining: ENDPOINT_RATE_LIMIT.limit - 1 };
  }
  if (bucket.count >= ENDPOINT_RATE_LIMIT.limit) {
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  bucket.count += 1;
  return { ok: true, remaining: ENDPOINT_RATE_LIMIT.limit - bucket.count };
}

/** Tests and a process restart need a clean limiter. Deliberately not called by a request handler. */
export function resetEndpointRateLimit(): void {
  buckets.clear();
}

// —— the write path ————————————————————————————————————————————————————————

export interface SubmissionResult {
  status: number;
  body: ProblemDetails | {
    ok: true;
    status: "pending";
    id: string;
    endpoint: ValidSubmission;
    meaning: string;
  };
  headers: Record<string, string>;
}

/**
 * Validate, de-duplicate, and append as `pending`.
 *
 * `store: null` is the production answer: 501 with a reason, because accepting a submission into a queue that does
 * not exist is the silent drop this route exists to avoid. The status codes a caller can act on are 400 (fix the
 * field), 409 (host+path already queued or approved), 413 (body too large, handled by the route), 429 (slow down),
 * 501 (this deployment has nowhere to write) and 202 (queued, not published).
 */
export async function handleEndpointSubmission(input: {
  payload: unknown;
  sourceKey: string;
  store: RegistryStore | null;
  now?: Date;
}): Promise<SubmissionResult> {
  const now = input.now ?? new Date();
  const noStore = { "cache-control": "no-store" } as const;

  if (input.store === null) {
    return {
      status: 501,
      body: problem({
        status: 501,
        code: "endpoint_registry_not_configured",
        title: "The endpoint registry is not configured on this deployment",
        detail:
          "This deployment has no writable endpoint-registry store, so a submission cannot be recorded. Nothing was queued and nothing was published.",
        fix: "Run the dev server to append to the reviewed queue, or wire a writable store before deploying. The route refuses rather than accepting a submission it would silently drop.",
      }),
      headers: noStore,
    };
  }

  const limit = takeEndpointToken(input.sourceKey, now.getTime());
  if (!limit.ok) {
    return {
      status: 429,
      body: problem({
        status: 429,
        code: "endpoint_submission_rate_limited",
        title: "Too many submissions from this source",
        detail: `The limit is ${ENDPOINT_RATE_LIMIT.limit} submissions per ${ENDPOINT_RATE_LIMIT.windowMs / 1000} seconds per source.`,
        retriable: true,
        retryAfterSeconds: limit.retryAfterSeconds,
        fix: "Wait for the indicated delay, then retry once. This is a per-source speed bump, not an account quota.",
      }),
      headers: { ...noStore, "retry-after": String(limit.retryAfterSeconds) },
    };
  }

  const validated = validateSubmission(input.payload);
  if (!validated.ok) return { status: validated.problem.status, body: validated.problem, headers: noStore };

  const key = endpointKey(validated.value.url);
  const existing = await input.store.list();
  // A hand-edited approved file can contain a malformed URL. That row must not turn every submission into a 500.
  const duplicate = existing.find((entry) => {
    try {
      return endpointKey(entry.url) === key;
    } catch {
      return false;
    }
  });
  if (duplicate) {
    return {
      status: 409,
      body: problem({
        status: 409,
        code: "duplicate_endpoint",
        title: "That endpoint is already in the registry",
        detail: `host+path ${JSON.stringify(key)} already exists with status ${duplicate.status}.`,
        field: "url",
        fix: "Submit a different host or path. A duplicate is not a refresh: a queued or approved row is not overwritten by a public write.",
      }),
      headers: noStore,
    };
  }

  const entry: RegistryEntry = {
    id: crypto.randomUUID(),
    url: validated.value.url,
    name: validated.value.name,
    price: validated.value.price,
    chain: validated.value.chain,
    ...(validated.value.category === undefined
      ? {}
      : {
          category: validated.value.category,
          categorySource: "seller-declared" as const,
          categoryAttestedBy: "seller" as const,
          categoryAttestedAt: now.toISOString(),
        }),
    status: "pending",
    submittedAt: now.toISOString(),
  };
  await input.store.append(entry);

  return {
    status: 202,
    body: {
      ok: true,
      status: "pending",
      id: entry.id,
      endpoint: validated.value,
      meaning:
        "Stored as pending for human review. Nothing is published automatically: only entries a human moves into the approved list are served at " +
        ENDPOINT_PUBLIC_PATH +
        ".",
    },
    headers: noStore,
  };
}

// —— the public read ————————————————————————————————————————————————————————

/**
 * The only function that decides what is public.
 *
 * `status !== "approved"` is dropped, so a `pending` row can never leak even if a future store returns the whole
 * queue. The payload carries `generatedAt`, `count` and a schema pointer so a directory can tell a stale snapshot
 * from a live one and validate without reading our source.
 */
export function buildPublicRegistry(entries: RegistryEntry[], now: Date = new Date()): {
  generatedAt: string;
  count: number;
  schema: string;
  endpoints: Array<{
    id: string;
    url: string;
    name: string;
    price: string;
    chain: string;
    approvedAt?: string;
    category?: string;
    category_attestation?: {
      category: string;
      attested_by: "seller";
      source: "seller-declared";
      at: string;
    };
  }>;
} {
  const approved = entries
    .filter((entry) => entry.status === "approved")
    .map((entry) => {
      const categoryAttestation =
        typeof entry.category === "string" &&
        entry.category.trim() !== "" &&
        entry.categoryAttestedBy === "seller" &&
        entry.categorySource === "seller-declared" &&
        typeof entry.categoryAttestedAt === "string" &&
        !Number.isNaN(Date.parse(entry.categoryAttestedAt))
          ? {
              category: entry.category.trim(),
              attested_by: "seller" as const,
              source: "seller-declared" as const,
              at: entry.categoryAttestedAt,
            }
          : undefined;
      return {
        id: entry.id,
        url: entry.url,
        name: entry.name,
        price: entry.price,
        chain: entry.chain,
        // Present only when the human who promoted the row recorded it. An empty string would be an invalid date
        // that makes a strict directory reject the whole document, so the field is omitted instead.
        ...(entry.approvedAt ? { approvedAt: entry.approvedAt } : {}),
        // A category is published only with its full seller-declared provenance (#1325); a
        // category without `attested_by: seller` and the date is an assertion, not a claim we can label.
        ...(categoryAttestation === undefined
          ? {}
          : { category: categoryAttestation.category, category_attestation: categoryAttestation }),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.url.localeCompare(b.url));

  return {
    generatedAt: now.toISOString(),
    count: approved.length,
    schema: ENDPOINT_SCHEMA_PATH,
    endpoints: approved,
  };
}

/** The public document's JSON Schema, served beside the document and pointed at by `schema`. */
export function endpointRegistrySchema(): Record<string, unknown> {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://paystage.xyz/api/endpoints/schema",
    title: "PayStage approved endpoint registry",
    description:
      "Approved x402 seller endpoints. Only entries approved by a human appear here; submissions are pending and never auto-published.",
    type: "object",
    required: ["generatedAt", "count", "schema", "endpoints"],
    additionalProperties: false,
    properties: {
      generatedAt: { type: "string", format: "date-time" },
      count: { type: "integer", minimum: 0 },
      schema: { type: "string" },
      endpoints: {
        type: "array",
        items: {
          type: "object",
          required: ["id", "url", "name", "price", "chain"],
          additionalProperties: false,
          properties: {
            id: { type: "string" },
            url: { type: "string", format: "uri", pattern: "^https://" },
            name: { type: "string", minLength: 1, maxLength: ENDPOINT_NAME_MAX },
            price: { type: "string", pattern: "^(?:0|[1-9]\\d*)(?:\\.\\d{1,6})?$" },
            chain: { type: "string", pattern: "^[a-z][a-z0-9-]{2,7}:[-_a-zA-Z0-9]{1,32}$" },
            approvedAt: { type: "string", format: "date-time" },
            category: { type: "string", minLength: 1, maxLength: ENDPOINT_CATEGORY_MAX },
            category_attestation: {
              type: "object",
              required: ["category", "attested_by", "source", "at"],
              additionalProperties: false,
              properties: {
                category: { type: "string", minLength: 1, maxLength: ENDPOINT_CATEGORY_MAX },
                attested_by: { const: "seller" },
                source: { const: "seller-declared" },
                at: { type: "string", format: "date-time" },
              },
            },
          },
        },
      },
    },
  };
}
