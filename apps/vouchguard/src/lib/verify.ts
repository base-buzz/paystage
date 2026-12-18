/**
 * Read-side model for `/verify` — the seller-facing pass check on this domain.
 *
 * The page answers the same four states as the engine's verification pages and the issuer
 * descriptor in `.well-known/vouchguard.json`: `active`, `revoked`, `expired` or `unknown`.
 * There is no second record source: every answer comes from `GET {apiBase}/v1/mandate/:serial`,
 * where `apiBase` is the same value the descriptor publishes as `verify.api`.
 *
 * Two boundaries are load-bearing here:
 *   1. **Only the pass's own public fields.** The parser below names the fields it keeps and drops
 *      everything else, so an owner email, owner id, payee list, spend history or agent address
 *      cannot be shown even if a future endpoint added one.
 *   2. **"Could not check" is not "unknown".** A transport failure, a non-2xx answer, invalid JSON
 *      or a malformed body is `unreadable`, never `unknown`; `unknown` is reserved for a serial the
 *      record service answered about and has no record of.
 *
 * The fetch is `no-store` and the route is `force-dynamic`, because a cached `active` would
 * outlive the revocation that makes it false.
 */

import brand from "../../../../brand.json" with { type: "json" };

export const VERIFY_ANSWERS = ["active", "revoked", "expired", "unknown"] as const;
export const VERIFY_NOTE = "unknown means do not trust the pass";
export const DEFAULT_MANDATE_API = "https://api.paystage.xyz";

/** Same width as `apps/hosted/src/routes/mandate.ts`, deliberately: the page refuses exactly the
 * serials the endpoint refuses. A test reads the hosted source and compares the two patterns so a
 * mirror cannot drift into fetching a URL the endpoint rejects with 400. */
export const MANDATE_SERIAL_RE = /^(?:vch-[A-Za-z0-9]{3}|vch_[A-Za-z0-9_-]{22,64})$/;

type BrandConfig = { domain: string; apiBase?: string };
const BRAND = brand as BrandConfig;

/** The configured API base — what `.well-known/vouchguard.json` publishes today. */
export function configuredApiBase(): string {
  return (BRAND.apiBase ?? DEFAULT_MANDATE_API).replace(/\/+$/, "");
}

/**
 * The API base the page reads. Unlike the static descriptor this may be pointed at a local
 * fixture by the same `PAYSTAGE_API` override the console's verify page honours, or
 * `VOUCHGUARD_API_BASE`; with neither set it is the configured base, so the page and the
 * descriptor read the same source.
 */
export function pageApiBase(env: Record<string, string | undefined> = process.env): string {
  const override = (env.VOUCHGUARD_API_BASE ?? env.PAYSTAGE_API ?? "").trim();
  return (override || configuredApiBase()).replace(/\/+$/, "");
}

export interface VerifySource {
  /** Public page on this domain where a seller checks a pass. */
  page: string;
  /** JSON endpoint template, `{serial}` substituted by the verifier. */
  api: string;
  apiBase: string;
  answers: string[];
  note: string;
}

export function verificationSource(apiBase: string = configuredApiBase()): VerifySource {
  const base = apiBase.replace(/\/+$/, "");
  return {
    page: `https://${BRAND.domain}/verify`,
    api: `${base}/v1/mandate/{serial}`,
    apiBase: base,
    answers: [...VERIFY_ANSWERS],
    note: VERIFY_NOTE,
  };
}

export type MandateStatus = "active" | "revoked" | "expired" | "unknown";
export type SellerVerdict = "trust" | "do_not_trust" | "unknown";

export interface MandateScope {
  per_payment: string;
  window_amount: string;
  window_seconds: number;
  expires_at: string;
}

export interface MandatePrincipal {
  display: string;
  assertion: "self";
}

/** The subset of the endpoint body this page renders. Extra response fields are never represented. */
export interface MandatePayload {
  serial: string;
  status: MandateStatus;
  scope: MandateScope | null;
  principal: MandatePrincipal | null;
  verdict_for_seller: SellerVerdict | null;
  as_of: string;
}

/** The answer to an unreadable or malformed request. Never rendered as `unknown`. */
export type MandateRead =
  | { kind: "record"; payload: MandatePayload; apiUrl: string }
  | { kind: "unreadable"; serial: string; reason: string; apiBase: string }
  | { kind: "malformed"; serial: string; apiBase: string };

export function mandateJsonUrl(serial: string, apiBase: string = pageApiBase()): string {
  return `${apiBase.replace(/\/+$/, "")}/v1/mandate/${encodeURIComponent(serial)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStatus(value: unknown): value is MandateStatus {
  return value === "active" || value === "revoked" || value === "expired" || value === "unknown";
}

function isVerdict(value: unknown): value is SellerVerdict {
  return value === "trust" || value === "do_not_trust" || value === "unknown";
}

function parseScope(value: unknown): MandateScope | null {
  if (!isRecord(value)) return null;
  const { per_payment, window_amount, window_seconds, expires_at } = value;
  if (typeof per_payment !== "string" || per_payment.trim() === "") return null;
  if (typeof window_amount !== "string" || window_amount.trim() === "") return null;
  if (typeof window_seconds !== "number" || !Number.isFinite(window_seconds) || window_seconds <= 0) return null;
  if (typeof expires_at !== "string" || !Number.isFinite(Date.parse(expires_at))) return null;
  return { per_payment, window_amount, window_seconds, expires_at };
}

function parsePrincipal(value: unknown): MandatePrincipal | null {
  if (!isRecord(value)) return null;
  if (typeof value.display !== "string" || value.display.trim() === "") return null;
  if (value.assertion !== "self") return null;
  return { display: value.display, assertion: "self" };
}

/**
 * Validate the fields the page renders and drop everything else.
 *
 * A known state without a scope or principal is refused rather than rendered half-blank: the
 * page's job is to show the limits a pass is claimed to carry, and a page that cannot show them
 * must not wear an `active` chip. A malformed `as_of` is refused for the same reason — the
 * record's age is part of the claim.
 */
export function parseMandatePayload(raw: unknown): MandatePayload | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.serial !== "string" || raw.serial.trim() === "") return null;
  if (!isStatus(raw.status)) return null;
  if (typeof raw.as_of !== "string" || !Number.isFinite(Date.parse(raw.as_of))) return null;

  const status = raw.status;
  const scope = parseScope(raw.scope);
  const principal = parsePrincipal(raw.principal);
  const verdict = isVerdict(raw.verdict_for_seller) ? raw.verdict_for_seller : null;

  if (status === "unknown") {
    return { serial: raw.serial, status, scope: null, principal: null, verdict_for_seller: verdict, as_of: raw.as_of };
  }
  if (scope === null || principal === null) return null;

  return { serial: raw.serial, status, scope, principal, verdict_for_seller: verdict, as_of: raw.as_of };
}

/**
 * Read one mandate from the same endpoint `.well-known/vouchguard.json` names.
 *
 * `cache: "no-store"` is not a performance choice: a cached `active` would outlive a revocation.
 * The page also sets `force-dynamic` and `revalidate = 0`.
 */
export async function fetchMandate(
  serial: string,
  options: { apiBase?: string; fetchImpl?: typeof fetch } = {},
): Promise<MandateRead> {
  const apiBase = (options.apiBase ?? pageApiBase()).replace(/\/+$/, "");
  if (!MANDATE_SERIAL_RE.test(serial)) return { kind: "malformed", serial, apiBase };
  const apiUrl = mandateJsonUrl(serial, apiBase);
  const doFetch = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await doFetch(apiUrl, {
      cache: "no-store",
      headers: { accept: "application/json" },
    });
  } catch {
    return { kind: "unreadable", serial, reason: "the record service could not be reached", apiBase };
  }

  if (!response.ok) {
    return { kind: "unreadable", serial, reason: `the record service answered ${response.status}`, apiBase };
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return { kind: "unreadable", serial, reason: "the record was not readable JSON", apiBase };
  }

  const payload = parseMandatePayload(raw);
  if (payload === null) {
    return { kind: "unreadable", serial, reason: "the record was missing a field this page needs", apiBase };
  }
  return { kind: "record", payload, apiUrl };
}

/**
 * A QR may carry the serial as a path (`/m/<serial>`, `/v/<serial>`) or a query
 * (`/verify?serial=<serial>`), and a seller may paste the whole link instead of the serial.
 * Unsupported links fall through to the serial shape check, which refuses them safely.
 */
export function serialFromInput(input: string): string {
  const text = String(input ?? "").trim();
  if (text === "") return "";
  try {
    const url = new URL(text, "https://placeholder.invalid");
    const fromQuery = url.searchParams.get("serial");
    if (fromQuery && fromQuery.trim() !== "") return fromQuery.trim();
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length === 2 && (parts[0] === "v" || parts[0] === "m")) {
      try {
        return decodeURIComponent(parts[1]);
      } catch {
        return parts[1];
      }
    }
  } catch {
    // Not a URL: a pasted serial is the normal case.
  }
  return text;
}

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

const DATE_ONLY = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatWindow(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "per window";
  if (seconds === 86_400) return "per 24h";
  if (seconds % 86_400 === 0) return `per ${seconds / 86_400}d`;
  if (seconds % 3_600 === 0) return `per ${seconds / 3_600}h`;
  if (seconds % 60 === 0) return `per ${seconds / 60}m`;
  return `per ${seconds}s`;
}

/** Instants are shown in UTC and labelled so, matching the engine's counterparty pages. */
export function formatInstant(iso: string): string {
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) return iso;
  return `${DAY.format(parsed)} UTC`;
}

export function formatDate(iso: string): string {
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime()) ? DATE_ONLY.format(parsed) : "";
}

export type VerifyTone = "active" | "revoked" | "expired" | "unknown" | "unreadable" | "malformed";

export interface VerifyFact {
  label: string;
  value: string;
  mono?: boolean;
}

/** Everything the page renders for one answer, built from allow-listed public fields only. */
export interface VerifyView {
  tone: VerifyTone;
  badge: string;
  headline: string;
  guidance: string;
  serial: string | null;
  facts: VerifyFact[];
  fetchedAt: string;
  apiUrl: string | null;
}

const UNKNOWN_SENTENCE = "No mandate with that serial. Do not trust the pass.";
const UNKNOWN_NEXT = "Do not accept it; ask the holder to show the pass again.";

function verdictLabel(verdict: SellerVerdict | null): string {
  if (verdict === "trust") return "trust — the record says this pass is live";
  if (verdict === "do_not_trust") return "do not trust — the record says this pass is not live";
  return "unknown — the record does not say this pass is live";
}

/**
 * Turn one read into the exact words and facts the page renders. Kept pure so the wording, the
 * four states and the "no owner email" boundary are testable without a browser or a network.
 */
export function buildVerifyView(state: MandateRead, fetchedAt: string): VerifyView {
  if (state.kind === "malformed") {
    return {
      tone: "malformed",
      badge: "Not a serial",
      headline: "That is not a serial — nothing was looked up.",
      guidance:
        "A serial looks like vch_ followed by at least 22 characters, or the short code vch-ABC. Paste the serial or the link from the pass's QR.",
      serial: state.serial || null,
      facts: [],
      fetchedAt: formatInstant(fetchedAt),
      apiUrl: null,
    };
  }

  if (state.kind === "unreadable") {
    return {
      tone: "unreadable",
      badge: "Could not read",
      headline: "Could not read the record — do not trust this pass.",
      guidance: "Do not accept it; try again when the record service is reachable.",
      serial: state.serial,
      facts: [
        { label: "SERIAL", value: state.serial, mono: true },
        { label: "WHY", value: state.reason },
        { label: "FETCHED AT", value: formatInstant(fetchedAt) },
      ],
      fetchedAt: formatInstant(fetchedAt),
      apiUrl: null,
    };
  }

  const payload = state.payload;
  const facts: VerifyFact[] = [{ label: "SERIAL", value: payload.serial, mono: true }];

  if (payload.status === "unknown") {
    return {
      tone: "unknown",
      badge: "Unknown",
      headline: UNKNOWN_SENTENCE,
      guidance: UNKNOWN_NEXT,
      serial: payload.serial,
      facts: [
        ...facts,
        { label: "STATUS", value: "unknown" },
        { label: "REVOCATION", value: "No record for this serial" },
        { label: "FETCHED AT", value: formatInstant(payload.as_of) },
      ],
      fetchedAt: formatInstant(payload.as_of),
      apiUrl: state.apiUrl,
    };
  }

  const scope = payload.scope;
  const principal = payload.principal;
  if (principal) facts.push({ label: "HOLDER / PRINCIPAL", value: `${principal.display} (self-asserted)` });
  if (scope) {
    facts.push({ label: "PER PURCHASE", value: `$${scope.per_payment}` });
    facts.push({
      label: "PER WINDOW",
      value: `$${scope.window_amount} ${formatWindow(scope.window_seconds)}`,
    });
    facts.push({ label: "EXPIRES", value: formatInstant(scope.expires_at) });
  }
  facts.push({
    label: "REVOCATION",
    value:
      payload.status === "revoked"
        ? `Revoked on or before ${formatDate(payload.as_of)}`
        : payload.status === "expired"
          ? "Not revoked — expired"
          : "Not revoked",
  });
  facts.push({ label: "VERDICT FOR SELLER", value: verdictLabel(payload.verdict_for_seller) });
  facts.push({ label: "FETCHED AT", value: formatInstant(payload.as_of) });

  if (payload.status === "active" && scope) {
    return {
      tone: "active",
      badge: "Active",
      headline: `This pass is active. It permits up to $${scope.per_payment} per purchase, $${scope.window_amount} ${formatWindow(
        scope.window_seconds,
      )}, until ${formatDate(scope.expires_at)}.`,
      guidance: "Check that these limits match the deal before you accept the pass.",
      serial: payload.serial,
      facts,
      fetchedAt: formatInstant(payload.as_of),
      apiUrl: state.apiUrl,
    };
  }

  if (payload.status === "revoked") {
    const date = formatDate(payload.as_of);
    return {
      tone: "revoked",
      badge: "Revoked",
      headline: date
        ? `This pass was revoked on or before ${date}. Do not rely on it.`
        : "This pass was revoked. Do not rely on it.",
      guidance: "Do not accept it; ask the account holder for a current pass.",
      serial: payload.serial,
      facts,
      fetchedAt: formatInstant(payload.as_of),
      apiUrl: state.apiUrl,
    };
  }

  const expiry = scope ? formatDate(scope.expires_at) : "";
  return {
    tone: "expired",
    badge: "Expired",
    headline: expiry ? `This pass expired on ${expiry}. Do not rely on it.` : "This pass expired. Do not rely on it.",
    guidance: "Do not accept it; ask the account holder for a current pass.",
    serial: payload.serial,
    facts,
    fetchedAt: formatInstant(payload.as_of),
    apiUrl: state.apiUrl,
  };
}
