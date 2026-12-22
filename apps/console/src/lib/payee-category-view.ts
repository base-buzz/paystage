/**
 * Read-side model for the minimal `/wallets` page (#310).
 *
 * The page renders the hosted `GET /wallets/<address>` document, not a local classification. That keeps one
 * classifier in the repository and means this page cannot disagree with the API about what was observed.
 *
 * The distinction this file protects is the one the item is about: **no observations** and **could not
 * read** are different results. An empty document renders the exact sentence the item requires; a failed
 * fetch renders why it failed and never the empty sentence.
 */

export const EMPTY_MESSAGE = "no observations recorded for this address";

export interface WalletProvenance {
  source: string;
  observed_at: string;
}

export interface WalletObservation extends WalletProvenance {
  field: string;
  value: unknown;
}

export interface WalletLabel {
  field: string;
  value: unknown;
  provenance: WalletProvenance[];
}

export interface WalletDisagreement {
  field: string;
  values: Array<WalletProvenance & { value: unknown }>;
}

export interface WalletCategories {
  schema: string;
  address: string;
  /** Store-wide max(observed_at) from GET /wallets/:address; null when the response omits it. */
  last_collected_at: string | null;
  /** Newest observed_at among this address's own observations. */
  newest_observed_at: string | null;
  labels: WalletLabel[];
  observations: WalletObservation[];
  disagreements: WalletDisagreement[];
}

export type WalletView =
  | { kind: "idle" }
  | { kind: "empty"; address: string }
  | { kind: "ready"; categories: WalletCategories }
  | { kind: "unavailable"; address: string; reason: string };

export const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
/** Solana public keys are base58, 32–44 characters; Stellar keys are `G` plus 55 base32 (#1734). */
export const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const STELLAR_ADDRESS_RE = /^G[A-Z2-7]{55}$/;

/** Whether the address is one the hosted API can answer for (EVM, Solana or Stellar). */
export function isServedAddress(address: string): boolean {
  const trimmed = address.trim();
  return EVM_ADDRESS_RE.test(trimmed) || STELLAR_ADDRESS_RE.test(trimmed) || SOLANA_ADDRESS_RE.test(trimmed);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isProvenance(value: unknown): value is WalletProvenance {
  return (
    isRecord(value) &&
    typeof value.source === "string" &&
    value.source.trim() !== "" &&
    typeof value.observed_at === "string" &&
    value.observed_at.trim() !== ""
  );
}

/** Newest valid observed_at among one address's observations, preserving the returned date string. */
export function newestObservedAt(observations: Array<{ observed_at: string }>): string | null {
  let newestRaw: string | null = null;
  let newestMs = -Infinity;
  for (const observation of observations) {
    const ms = Date.parse(observation.observed_at);
    if (!Number.isFinite(ms)) continue;
    if (ms > newestMs) {
      newestMs = ms;
      newestRaw = observation.observed_at;
    }
  }
  return newestRaw;
}

/**
 * Validate the fields the page actually renders. Unknown extra fields are ignored (a later API addition
 * must not blank the page), but a label without provenance is refused: an unlabelled fact is the thing
 * this item forbids.
 */
export function parseWalletCategories(raw: unknown): WalletCategories | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.schema !== "string" || typeof raw.address !== "string") return null;
  if (!Array.isArray(raw.labels) || !Array.isArray(raw.observations) || !Array.isArray(raw.disagreements)) {
    return null;
  }
  const rawLastCollectedAt = raw.last_collected_at;
  if (
    rawLastCollectedAt !== undefined &&
    rawLastCollectedAt !== null &&
    typeof rawLastCollectedAt !== "string"
  ) {
    return null;
  }
  const lastCollectedAt =
    typeof rawLastCollectedAt === "string" && rawLastCollectedAt.trim() !== "" ? rawLastCollectedAt : null;

  const observations: WalletObservation[] = [];
  for (const entry of raw.observations) {
    if (!isRecord(entry) || !("value" in entry)) return null;
    if (typeof entry.field !== "string" || entry.field.trim() === "") return null;
    if (!isProvenance(entry)) return null;
    observations.push({
      source: entry.source,
      observed_at: entry.observed_at,
      field: entry.field,
      value: entry.value,
    });
  }

  const labels: WalletLabel[] = [];
  for (const entry of raw.labels) {
    if (!isRecord(entry) || typeof entry.field !== "string" || !("value" in entry)) return null;
    if (!Array.isArray(entry.provenance) || entry.provenance.length === 0) return null;
    if (!entry.provenance.every(isProvenance)) return null;
    labels.push({
      field: entry.field,
      value: entry.value,
      provenance: entry.provenance.map((p) => ({ source: p.source, observed_at: p.observed_at })),
    });
  }

  const disagreements: WalletDisagreement[] = [];
  for (const entry of raw.disagreements) {
    if (!isRecord(entry) || typeof entry.field !== "string") return null;
    if (!Array.isArray(entry.values) || entry.values.length < 2) return null;
    if (!entry.values.every((v) => isProvenance(v) && "value" in v)) return null;
    disagreements.push({
      field: entry.field,
      values: entry.values.map((v) => ({
        value: (v as { value: unknown }).value,
        source: v.source,
        observed_at: v.observed_at,
      })),
    });
  }

  return {
    schema: raw.schema,
    address: raw.address,
    last_collected_at: lastCollectedAt,
    newest_observed_at: newestObservedAt(observations),
    labels,
    observations,
    disagreements,
  };
}

/** Turn a parsed-or-raw API document into the page's view state. */
export function viewFromPayload(raw: unknown, address: string): WalletView {
  const categories = parseWalletCategories(raw);
  if (categories === null) {
    return { kind: "unavailable", address, reason: "the hosted API did not return a payee-category document" };
  }

  if (categories.observations.length === 0) {
    // Labels or disagreements without observations would be provenance-free facts. Refuse to render the
    // empty sentence over that; the honest answer is that the document is inconsistent.
    if (categories.labels.length > 0 || categories.disagreements.length > 0) {
      return {
        kind: "unavailable",
        address,
        reason: "the hosted API returned labels without observations",
      };
    }
    return { kind: "empty", address };
  }

  return { kind: "ready", categories };
}

export interface LoadWalletOptions {
  fetchImpl?: typeof fetch;
  apiBase?: string;
}

const DEFAULT_API = "https://api.paystage.xyz";

/** Fetch one address from the hosted API and classify the result for rendering. */
export async function loadWalletView(
  address: string,
  options: LoadWalletOptions = {},
): Promise<WalletView> {
  const trimmed = address.trim();
  if (!isServedAddress(trimmed)) {
    return { kind: "unavailable", address: trimmed, reason: "that is not an EVM, Solana or Stellar address" };
  }

  const base = (options.apiBase ?? process.env.PAYSTAGE_API_URL ?? DEFAULT_API).replace(/\/+$/, "");
  const doFetch = options.fetchImpl ?? fetch;

  let res: Response;
  try {
    // EVM addresses are case-insensitive; Solana base58 and Stellar G… keys are case-sensitive.
    const pathAddress = EVM_ADDRESS_RE.test(trimmed) ? trimmed.toLowerCase() : trimmed;
    res = await doFetch(`${base}/wallets/${pathAddress}`, {
      cache: "no-store",
      headers: { accept: "application/json" },
    });
  } catch {
    return { kind: "unavailable", address: trimmed, reason: "the hosted API could not be reached" };
  }

  if (!res.ok) {
    return {
      kind: "unavailable",
      address: trimmed,
      reason: `the hosted API answered HTTP ${res.status}`,
    };
  }

  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    return { kind: "unavailable", address: trimmed, reason: "the hosted API returned invalid JSON" };
  }

  return viewFromPayload(payload, trimmed);
}
