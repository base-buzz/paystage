/**
 * A thin client for the MBIE / NZBN register.
 *
 * The operator already holds an access approval from the MBIE Developer Portal, so this is not a new
 * application: it is the consumer of an existing subscription. The portal is the developer front door
 * (`https://portal.api.business.govt.nz`); the API itself is served from the documented gateway below.
 * Both URLs are named so a reader is not sent to the portal and told it is the API.
 *
 * **Fail closed.** A missing subscription key is `mbie_not_configured`, never a guessed value, an
 * empty header or a previously cached key. The configuration is read from `env` on every call; there
 * is no module-level key and no fallback. This matters because a process that starts without the
 * secret must keep refusing after a later process happens to have it — "not configured" is a fact
 * about this call, not a state to remember.
 *
 * **Off the request path.** The route does not call this module. Ingestion does, on a schedule, and
 * writes the normalised record into the versioned store the endpoint reads. The endpoint therefore
 * keeps answering from storage when MBIE is slow, and a buyer never pays for a request that is
 * waiting on MBIE.
 *
 * The base URL and the endpoint names are the documented NZBN v5 shape, not an invention: the
 * register's single-entity endpoint is `/entities/{nzbn}`, with `/roles` and `/filings` beneath it.
 */

/** The portal is the documentation and subscription surface. It is not the API host. */
export const MBIE_PORTAL_URL = "https://portal.api.business.govt.nz";

/** Documented NZBN API base (v5). Source: MBIE Developer Portal, NZBN API. */
export const MBIE_NZBN_API_BASE = "https://api.business.govt.nz/gateway/nzbn/v5";

export const MBIE_TIMEOUT_MS = 15_000;

/** A 13-digit NZBN, the identifier the register uses. */
export const NZBN_PATTERN = /^\d{13}$/;

export interface MbieEnv {
  MBIE_API_KEY?: string;
}

export type MbieConfig =
  | { ok: true; apiKey: string; baseUrl: string }
  | { ok: false; code: "mbie_not_configured"; detail: string };

/** The named failures this client can produce. The route maps them, it does not invent prose. */
export type MbieErrorCode =
  | "mbie_not_configured"
  | "mbie_invalid_nzbn"
  | "mbie_not_found"
  | "mbie_upstream_unavailable"
  | "mbie_invalid_response";

export class MbieClientError extends Error {
  readonly code: MbieErrorCode;

  constructor(code: MbieErrorCode, message: string) {
    super(message);
    this.name = "MbieClientError";
    this.code = code;
  }
}

/** A raw payload is whatever the register returned. Normalisation is the only thing allowed to read it. */
export type RawMbiePayload = Record<string, unknown>;

/**
 * Read the key from the environment, once per call.
 *
 * Trimmed-but-empty is missing: a secret that is a space is not a secret. Nothing is cached and no
 * default key exists anywhere in this repository.
 */
export function mbieConfigFromEnv(env: MbieEnv | undefined): MbieConfig {
  const key = typeof env?.MBIE_API_KEY === "string" ? env.MBIE_API_KEY.trim() : "";
  if (key.length === 0) {
    return {
      ok: false,
      code: "mbie_not_configured",
      detail:
        "MBIE_API_KEY is not set in this environment. No outbound MBIE request was made; no cached or default key is used.",
    };
  }
  return { ok: true, apiKey: key, baseUrl: MBIE_NZBN_API_BASE };
}

export function isMbieConfigured(env: MbieEnv | undefined): boolean {
  return mbieConfigFromEnv(env).ok;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function assertNzbn(nzbn: string): void {
  if (!NZBN_PATTERN.test(nzbn)) {
    throw new MbieClientError(
      "mbie_invalid_nzbn",
      `NZBN ${JSON.stringify(nzbn)} is not 13 digits. The register identifies an entity by the canonical 13-digit NZBN.`,
    );
  }
}

/**
 * Fetch one documented path.
 *
 * The request carries `Ocp-Apim-Subscription-Key` and `Accept: application/json`, which is the NZBN
 * API's documented authentication. `fetchImpl` is injectable so a test can prove that a missing key
 * makes **no** request at all.
 */
async function getJson(
  path: string,
  cfg: Extract<MbieConfig, { ok: true }>,
  fetchImpl: FetchLike,
): Promise<RawMbiePayload> {
  let response: Response;
  try {
    response = await fetchImpl(`${cfg.baseUrl}${path}`, {
      method: "GET",
      headers: {
        "Ocp-Apim-Subscription-Key": cfg.apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(MBIE_TIMEOUT_MS),
    });
  } catch (error) {
    throw new MbieClientError(
      "mbie_upstream_unavailable",
      `The MBIE register did not answer: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (response.status === 404) {
    throw new MbieClientError("mbie_not_found", "The MBIE register has no entity at that path.");
  }
  if (!response.ok) {
    throw new MbieClientError(
      "mbie_upstream_unavailable",
      `The MBIE register answered ${response.status}; this response cannot say whether the entity exists.`,
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new MbieClientError("mbie_invalid_response", "The MBIE register did not return JSON.");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new MbieClientError("mbie_invalid_response", "The MBIE register returned a non-object JSON body.");
  }
  return body as RawMbiePayload;
}

/** The single-entity record: name, type, status, registration date and source register. */
export async function fetchEntity(
  nzbn: string,
  env: MbieEnv | undefined,
  fetchImpl: FetchLike = fetch,
): Promise<RawMbiePayload> {
  assertNzbn(nzbn);
  const cfg = mbieConfigFromEnv(env);
  if (!cfg.ok) throw new MbieClientError(cfg.code, cfg.detail);
  return getJson(`/entities/${encodeURIComponent(nzbn)}`, cfg, fetchImpl);
}

/** The public roles attached to an entity (directors where the entity type publishes them). */
export async function fetchRoles(
  nzbn: string,
  env: MbieEnv | undefined,
  fetchImpl: FetchLike = fetch,
): Promise<RawMbiePayload> {
  assertNzbn(nzbn);
  const cfg = mbieConfigFromEnv(env);
  if (!cfg.ok) throw new MbieClientError(cfg.code, cfg.detail);
  return getJson(`/entities/${encodeURIComponent(nzbn)}/roles`, cfg, fetchImpl);
}

/** The filing history attached to an entity. */
export async function fetchFilings(
  nzbn: string,
  env: MbieEnv | undefined,
  fetchImpl: FetchLike = fetch,
): Promise<RawMbiePayload> {
  assertNzbn(nzbn);
  const cfg = mbieConfigFromEnv(env);
  if (!cfg.ok) throw new MbieClientError(cfg.code, cfg.detail);
  return getJson(`/entities/${encodeURIComponent(nzbn)}/filings`, cfg, fetchImpl);
}

/**
 * The three documented reads an entity record needs, merged for the normaliser.
 *
 * A missing roles or filings **endpoint** is a failure here rather than an empty array: an empty
 * array is a statement that the register returned no roles, which is not the same as "the call
 * failed". The normaliser turns an absent key into `null` plus a note, never into an empty list.
 */
export async function fetchEntityBundle(
  nzbn: string,
  env: MbieEnv | undefined,
  fetchImpl: FetchLike = fetch,
): Promise<RawMbiePayload> {
  assertNzbn(nzbn);
  const cfg = mbieConfigFromEnv(env);
  if (!cfg.ok) throw new MbieClientError(cfg.code, cfg.detail);

  const [entity, roles, filings] = await Promise.all([
    getJson(`/entities/${encodeURIComponent(nzbn)}`, cfg, fetchImpl),
    getJson(`/entities/${encodeURIComponent(nzbn)}/roles`, cfg, fetchImpl),
    getJson(`/entities/${encodeURIComponent(nzbn)}/filings`, cfg, fetchImpl),
  ]);

  return {
    ...entity,
    // Preserve the endpoint payloads rather than assuming one wrapper key. The normaliser accepts
    // either an array or the documented `{ roles: [...] }` / `{ filings: [...] }` envelope.
    roles: roles.roles ?? roles,
    filings: filings.filings ?? filings,
  };
}
