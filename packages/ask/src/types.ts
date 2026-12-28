/**
 * The `ask` object — one shape for a stablecoin request and a card-network credential request.
 *
 * An ask is a request for permission, not a payment. It names the seller, the resource, the price of
 * this purchase and the cap the person is invited to grant for a period. The card renders it and the
 * headless API resolves it; neither takes money, holds a balance or touches card data.
 *
 * Both the brief's flat shape (`{ seller, resource, price, currency, cap, period, issuer,
 * sellerRowUrl }`) and the draft spec's nested shape (`price.amount`, `grant.cap`, ...) parse into
 * the same canonical object, so a teammate can send whichever one its code already has.
 */

import { AS_OF_FIELD, parseAsOf } from "./as-of.js";

export type Period = "day" | "week" | "month";
export type IssuerKind = "stablecoin" | "card";
export type AskDecision = "approve" | "deny" | "approve-for-period";
export type DenyListState = "clear" | "listed" | "unknown";

export interface AskSeller {
  /** Hostname of the seller's endpoint. Lower-cased on parse. */
  host: string;
  /** The payee address quoted by the 402 challenge, when known. */
  payee?: string;
  /** Display name; defaults to the host. */
  name?: string;
}

export interface AskResource {
  method?: string;
  url: string;
}

export interface AskPrice {
  /** Per-purchase amount as a decimal string in whole units (`"0.02"`). */
  amount: string;
  /** Asset symbol, e.g. `USDC` or the card credential's currency. */
  currency: string;
  /** CAIP-2 network, e.g. `eip155:8453`. Optional for a card-network credential. */
  network?: string;
}

export interface AskGrant {
  /** Period ceiling, as a decimal string in whole units (`"5.00"`). */
  cap: string;
  period: Period;
  /** ISO 8601 instant the grant ends. Always bounded. */
  expiresAt: string;
}

export interface AskIssuer {
  kind: IssuerKind;
  /** Where the card may POST a period approval to get a signed mandate. */
  mandateEndpoint?: string;
  /** For `kind: "card"`, the issuer's own credential flow. The card never handles card data. */
  credentialFlowUrl?: string;
  /** Optional display label for the issuer. */
  label?: string;
}

export interface AskTrust {
  /** Whether the seller's host is on the verified-payee registry for this payee. `null` = not recorded. */
  verifiedPayee: boolean | null;
  /** Whether the payee is on the shipped deny lists. Absence from a list is not a promise of safety. */
  denyList: DenyListState;
  /** Human-readable board row URL. */
  boardRow?: string;
  checkedOn?: string;
  source?: string;
}

export interface SellerBoardRow {
  host?: string;
  payee?: string | null;
  /** `null` when the board did not record a verified-payee result; never invent `true`. */
  verifiedPayee: boolean | null;
  denyList: DenyListState;
  boardRowUrl?: string;
  rank?: number | null;
  settlements24h?: number | null;
  usd24h?: number | null;
  checkedOn?: string;
  source?: string;
}

/** The loose input accepted from callers: flat row shape, nested spec shape, or both. */
export interface AskInput {
  askId?: string;
  seller?: AskSeller | string;
  resource?: AskResource | string;
  price?: AskPrice | string | number;
  currency?: string;
  grant?: Partial<AskGrant>;
  cap?: string;
  period?: string;
  expiresAt?: string;
  issuer?: AskIssuer | string;
  decisionEndpoint?: string;
  sellerRowUrl?: string;
  trust?: Partial<AskTrust> | null;
  sellerRow?: SellerBoardRow | null;
  /**
   * The one date the ask carries: the date the facts in it are true for, published as an
   * ISO-8601 date in UTC (`YYYY-MM-DD`). A datetime is accepted and truncated to its UTC date
   * (#2022). It anchors a grant's expiry when none was supplied. `presentedAt` is accepted as a
   * legacy alias of the same slot and normalised into `as_of`; `fetchedAt`/`generatedAt` are
   * never read as a date.
   */
  as_of?: string;
  /** @deprecated Legacy name for `as_of`; parsed into `as_of` and not returned. */
  presentedAt?: string;
  [key: string]: unknown;
}

/** The canonical ask every function in this package consumes and returns. */
export interface Ask {
  askId: string;
  seller: { host: string; payee: string | null; name: string };
  resource: { method: string; url: string };
  price: { amount: string; currency: string; network: string | null };
  currency: string;
  grant: { cap: string; period: Period; expiresAt: string };
  cap: string;
  period: Period;
  expiresAt: string;
  issuer: {
    kind: IssuerKind;
    mandateEndpoint: string | null;
    credentialFlowUrl: string | null;
    label: string | null;
  };
  decisionEndpoint: string | null;
  sellerRowUrl: string | null;
  trust: AskTrust | null;
  /** The one date: when the facts in this ask are true for, `YYYY-MM-DD` UTC. Never a fetch or generation time. */
  as_of: string;
}

export interface AskResolution {
  decision: AskDecision;
  askId: string;
  /** Present for `approve-for-period`: the bounded grant that was approved. */
  grant?: AskGrant;
  /** Present when a real signed mandate was issued by the local signer or the issuer endpoint. */
  mandate?: import("./mandate.js").Mandate;
  /** Free-text reason for a denial, passed through when supplied. */
  reason?: string;
  /** The JSON body the configured endpoint returned, when one was called. */
  endpointResponse?: unknown;
  at: string;
}

export interface MandateIssuanceOptions {
  /** The person or organisation granting authority. Required. */
  principal: string;
  /** The agent receiving authority. Must differ from `principal`. Required. */
  agent: string;
  /** Receipt signing key as PKCS#8 base64, the same key notation `@paystage/mandate` uses. */
  signingKeyPkcs8B64?: string;
  /** In-process key seam, used by tests and by hosts that already hold a CryptoKey. */
  privateKey?: CryptoKey;
  kid?: string;
  serial?: string;
  now?: Date;
  revocable?: boolean;
}

export type SimulateAskInput = AskInput;

const PERIOD_SECONDS: Record<Period, number> = {
  day: 86_400,
  week: 604_800,
  month: 2_592_000,
};

const DECIMAL_RE = /^\d+(?:\.\d+)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomAskId(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `ask_${base64Url(bytes)}`;
}

function cleanString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new AskError(`invalid-ask`, `${field} must be a non-empty string`);
  }
  return value.trim();
}

function parseAmount(value: unknown, field: string): string {
  const amount = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!DECIMAL_RE.test(amount)) {
    throw new AskError("invalid-ask", `${field} must be a decimal string in whole units, e.g. "0.02"`);
  }
  if (!(Number(amount) > 0)) {
    throw new AskError("invalid-ask", `${field} must be greater than zero`);
  }
  return amount;
}

function parseTimestamp(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new AskError("invalid-ask", `${field} must be an ISO 8601 timestamp`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new AskError("invalid-ask", `${field} is not a parseable timestamp: ${JSON.stringify(value)}`);
  }
  return new Date(ms).toISOString();
}

function parsePeriod(value: unknown): Period {
  if (value === "day" || value === "week" || value === "month") return value;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "day" || lower === "daily" || lower === "24h") return "day";
    if (lower === "week" || lower === "weekly" || lower === "7d") return "week";
    if (lower === "month" || lower === "monthly" || lower === "30d") return "month";
  }
  throw new AskError("invalid-ask", `period must be one of day, week or month (got ${JSON.stringify(value)})`);
}

export function periodSeconds(period: Period): number {
  return PERIOD_SECONDS[period];
}

export function periodLabel(period: Period): string {
  return period === "day" ? "1 day" : period === "week" ? "1 week" : "1 month";
}

export function addPeriod(anchorIso: string, period: Period): string {
  const anchor = Date.parse(anchorIso);
  if (!Number.isFinite(anchor)) throw new AskError("invalid-ask", `cannot anchor a ${period} to ${anchorIso}`);
  return new Date(anchor + PERIOD_SECONDS[period] * 1000).toISOString();
}

function parseUrlOrThrow(value: unknown, field: string): string {
  const text = cleanString(value, field);
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("not http(s)");
    }
  } catch {
    throw new AskError("invalid-ask", `${field} must be an http(s) URL: ${JSON.stringify(text)}`);
  }
  return text;
}

function parseEndpoint(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  const text = cleanString(value, field);
  // Relative endpoints are legitimate in a browser app; absolute ones must be http(s).
  if (/^https?:\/\//i.test(text) || text.startsWith("/")) return text;
  throw new AskError("invalid-ask", `${field} must be an http(s) URL or an absolute path`);
}

function parseDenyList(value: unknown): DenyListState {
  if (value === "clear" || value === "listed" || value === "unknown") return value;
  // Fail closed: an unreadable deny-list state is unknown, never clear.
  return "unknown";
}

function parseTrust(value: unknown): AskTrust | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) throw new AskError("invalid-ask", "trust must be an object");
  const verifiedPayee =
    value.verifiedPayee === true ? true : value.verifiedPayee === false ? false : null;
  const denyList = parseDenyList(value.denyList);
  const trust: AskTrust = { verifiedPayee, denyList };
  if (typeof value.boardRow === "string" && value.boardRow.trim() !== "") trust.boardRow = value.boardRow.trim();
  if (typeof value.checkedOn === "string" && value.checkedOn.trim() !== "") trust.checkedOn = value.checkedOn.trim();
  if (typeof value.source === "string" && value.source.trim() !== "") trust.source = value.source.trim();
  return trust;
}

export class AskError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "AskError";
    this.code = code;
  }
}

/**
 * Validate and normalise an ask.
 *
 * The returned object carries both the nested fields from the draft spec (`price`, `grant`) and the
 * flat aliases from the row (`currency`, `cap`, `period`, `expiresAt`), always equal to each other.
 * A missing `expiresAt` is derived from `as_of` (or `now`) and the period, so a grant is never
 * unbounded. A missing `askId` is generated; pass one when the ask must be idempotent.
 *
 * `as_of` is the one date: the date the facts are true for, published as `YYYY-MM-DD` UTC. An
 * ISO-8601 datetime is accepted and truncated to its UTC date; non-dates are refused (#2022, R855).
 * `presentedAt` is read as a legacy alias of the same slot; `fetchedAt`/`generatedAt`/`fetched_at`/
 * `generated_at` are ignored, because a fetch or generation time is metadata and never the date the
 * data is true for (R850, #1863).
 */
export function parseAsk(input: unknown, options: { now?: Date } = {}): Ask {
  if (!isRecord(input)) throw new AskError("invalid-ask", "an ask must be a JSON object");
  const raw = input as AskInput;
  const now = options.now ?? new Date();
  const asOfSource = raw[AS_OF_FIELD] ?? raw.presentedAt;
  const asOf =
    asOfSource === undefined || asOfSource === null
      ? now.toISOString().slice(0, 10)
      : parseAsOf(asOfSource) ?? (() => { throw new AskError("invalid-ask", `${AS_OF_FIELD} must be an ISO 8601 date (YYYY-MM-DD, UTC) or an ISO-8601 datetime, not ${JSON.stringify(asOfSource)}`); })();

  const rawSeller = raw.seller;
  let seller: Ask["seller"];
  if (typeof rawSeller === "string") {
    const host = cleanString(rawSeller, "seller").toLowerCase();
    seller = { host, payee: null, name: host };
  } else if (isRecord(rawSeller)) {
    const host = cleanString(rawSeller.host, "seller.host").toLowerCase();
    const payee =
      typeof rawSeller.payee === "string" && rawSeller.payee.trim() !== ""
        ? rawSeller.payee.trim().toLowerCase()
        : null;
    const name =
      typeof rawSeller.name === "string" && rawSeller.name.trim() !== "" ? rawSeller.name.trim() : host;
    seller = { host, payee, name };
  } else {
    throw new AskError("invalid-ask", "seller must be an object with a host (or a host string)");
  }

  const rawResource = raw.resource;
  let resource: Ask["resource"];
  if (typeof rawResource === "string") {
    resource = { method: "GET", url: parseUrlOrThrow(rawResource, "resource") };
  } else if (isRecord(rawResource)) {
    resource = {
      method:
        typeof rawResource.method === "string" && rawResource.method.trim() !== ""
          ? rawResource.method.trim().toUpperCase()
          : "GET",
      url: parseUrlOrThrow(rawResource.url, "resource.url"),
    };
  } else {
    throw new AskError("invalid-ask", "resource must be an object with a url (or a URL string)");
  }

  const rawPrice = raw.price;
  let priceAmount: string;
  let priceCurrency: string | undefined;
  let priceNetwork: string | undefined;
  if (isRecord(rawPrice)) {
    priceAmount = parseAmount(rawPrice.amount, "price.amount");
    if (typeof rawPrice.currency === "string" && rawPrice.currency.trim() !== "") {
      priceCurrency = rawPrice.currency.trim();
    }
    if (typeof rawPrice.network === "string" && rawPrice.network.trim() !== "") {
      priceNetwork = rawPrice.network.trim();
    }
  } else if (typeof rawPrice === "string" || typeof rawPrice === "number") {
    priceAmount = parseAmount(rawPrice, "price");
  } else {
    throw new AskError("invalid-ask", "price must be an amount or an object with amount, currency and optional network");
  }
  const currency = priceCurrency ?? (typeof raw.currency === "string" ? raw.currency.trim() : "");
  if (currency === "") {
    throw new AskError("invalid-ask", "currency must be supplied on price.currency or the top-level currency field");
  }

  const rawGrant = isRecord(raw.grant) ? raw.grant : {};
  const capSource = rawGrant.cap !== undefined ? rawGrant.cap : raw.cap;
  const periodSource = rawGrant.period !== undefined ? rawGrant.period : raw.period;
  const expiresSource = rawGrant.expiresAt !== undefined ? rawGrant.expiresAt : raw.expiresAt;
  const cap = parseAmount(capSource, "grant.cap");
  const period = parsePeriod(periodSource);
  const expiresAt =
    expiresSource === undefined || expiresSource === null || expiresSource === ""
      ? addPeriod(asOf, period)
      : parseTimestamp(expiresSource, "grant.expiresAt");

  const rawIssuer = raw.issuer;
  let issuer: Ask["issuer"];
  if (typeof rawIssuer === "string") {
    const kind = rawIssuer.trim().toLowerCase();
    if (kind !== "stablecoin" && kind !== "card") {
      throw new AskError("invalid-ask", `issuer.kind must be "stablecoin" or "card" (got ${JSON.stringify(rawIssuer)})`);
    }
    issuer = { kind, mandateEndpoint: null, credentialFlowUrl: null, label: null };
  } else if (isRecord(rawIssuer)) {
    const kindRaw = typeof rawIssuer.kind === "string" ? rawIssuer.kind.trim().toLowerCase() : "";
    if (kindRaw !== "stablecoin" && kindRaw !== "card") {
      throw new AskError("invalid-ask", `issuer.kind must be "stablecoin" or "card" (got ${JSON.stringify(rawIssuer.kind)})`);
    }
    issuer = {
      kind: kindRaw,
      mandateEndpoint: parseEndpoint(rawIssuer.mandateEndpoint, "issuer.mandateEndpoint"),
      credentialFlowUrl: parseEndpoint(rawIssuer.credentialFlowUrl, "issuer.credentialFlowUrl"),
      label: typeof rawIssuer.label === "string" && rawIssuer.label.trim() !== "" ? rawIssuer.label.trim() : null,
    };
  } else {
    throw new AskError("invalid-ask", "issuer is required: an object with kind (stablecoin | card) or one of those strings");
  }

  let askId: string;
  if (raw.askId === undefined || raw.askId === null) {
    askId = randomAskId();
  } else {
    askId = typeof raw.askId === "string" ? raw.askId.trim() : "";
    if (askId === "") throw new AskError("invalid-ask", "askId must be a non-empty string when supplied");
  }

  const trust = parseTrust(raw.trust);
  const sellerRowUrl =
    raw.sellerRowUrl === undefined || raw.sellerRowUrl === null || raw.sellerRowUrl === ""
      ? null
      : cleanString(raw.sellerRowUrl, "sellerRowUrl");

  return {
    askId,
    seller,
    resource,
    price: { amount: priceAmount, currency, network: priceNetwork ?? null },
    currency,
    grant: { cap, period, expiresAt },
    cap,
    period,
    expiresAt,
    issuer,
    decisionEndpoint: parseEndpoint(raw.decisionEndpoint, "decisionEndpoint"),
    sellerRowUrl,
    trust,
    as_of: asOf,
  };
}

export type AskValidation =
  | { ok: true; ask: Ask }
  | { ok: false; error: string; code: string };

/** Non-throwing parse for callers that render a validation message instead of catching. */
export function validateAsk(input: unknown, options: { now?: Date } = {}): AskValidation {
  try {
    return { ok: true, ask: parseAsk(input, options) };
  } catch (error) {
    if (error instanceof AskError) return { ok: false, error: error.message, code: error.code };
    return { ok: false, error: error instanceof Error ? error.message : String(error), code: "invalid-ask" };
  }
}
