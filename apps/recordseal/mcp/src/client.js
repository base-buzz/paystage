/**
 * HTTP client for the RecordSeal API.
 *
 * No key is ever put in an error message or a log line. The API origin defaults to
 * https://api.recordseal.app, which is not deployed yet; set RECORDSEAL_API_URL to a
 * local `wrangler dev` origin (http://127.0.0.1:8787) to exercise the server today.
 */

export const DEFAULT_API_URL = "https://api.recordseal.app";
export const REQUEST_TIMEOUT_MS = 30_000;

export class RecordSealApiError extends Error {
  constructor(message, { status = null, code = null, body = null } = {}) {
    super(message);
    this.name = "RecordSealApiError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export function apiBaseUrl(apiUrl) {
  return String(apiUrl ?? process.env.RECORDSEAL_API_URL ?? DEFAULT_API_URL).replace(/\/+$/, "");
}

async function postJson({ url, body, apiKey, fetchImpl }) {
  const headers = { "content-type": "application/json", accept: "application/json" };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new RecordSealApiError(
      `Could not reach the RecordSeal API at ${url}: ${cause}. Check your network and RECORDSEAL_API_URL.`,
      { code: "network_error" },
    );
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const code = payload?.error?.code ?? null;
    const message = payload?.error?.message ?? "the API returned no error body";
    throw new RecordSealApiError(`RecordSeal API returned HTTP ${response.status}${code ? ` (${code})` : ""}: ${message}`, {
      status: response.status,
      code,
      body: payload,
    });
  }
  return payload;
}

/** POST /v1/keys/trial — issue a 50-credit trial key, no card. */
export async function issueTrialKey({ email, use_case: useCase } = {}, options = {}) {
  const body = {};
  if (email !== undefined) body.email = email;
  if (useCase !== undefined) body.use_case = useCase;
  return postJson({
    url: `${apiBaseUrl(options.apiUrl)}/v1/keys/trial`,
    body,
    fetchImpl: options.fetch ?? fetch,
  });
}

/** POST /v1/query/entity — one credit per call. */
export async function queryEntity({ entity, id, jurisdiction, api_key: apiKeyOverride } = {}, options = {}) {
  const apiKey = apiKeyOverride ?? options.apiKey ?? process.env.RECORDSEAL_API_KEY;
  if (!apiKey) {
    throw new RecordSealApiError(
      "No API key. Set RECORDSEAL_API_KEY, pass api_key, or call recordseal_trial_key once to obtain one.",
      { code: "missing_api_key" },
    );
  }
  const body = { entity, id };
  if (jurisdiction !== undefined) body.jurisdiction = jurisdiction;
  return postJson({
    url: `${apiBaseUrl(options.apiUrl)}/v1/query/entity`,
    body,
    apiKey,
    fetchImpl: options.fetch ?? fetch,
  });
}
