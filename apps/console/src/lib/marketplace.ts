import { MAX_SUBMIT_URL_LENGTH, validateSubmitUrl } from "./board-submit";

/**
 * The data marketplace on 402board.com (#1172).
 *
 * A seller submits a host; the listing is gated on two live checks, not on a claim:
 *
 *   1. the resource answers a readable x402 402 with a positive price and a network;
 *   2. the challenge's payTo resolves to a real seller address (20-byte EVM address, not zero and
 *      not a known token contract).
 *
 * The marketplace is a directory and a payment path it does not intermediate: the buyer pays the
 * seller's own payee directly over x402. **No escrow, no float, no buyer funds in our wallets** —
 * and the listing states who takes the money in the same words the page and the JSON use.
 *
 * This module is pure (no fetch, no clock, no storage) so the same rules run in the probe, the
 * directory, the JSON endpoint and the tests. The four-byte decision that is not here is custody:
 * the marketplace never holds a payment, and `CUSTODY_STATEMENT` is published on every listing.
 */


export type SubmitInput =
  | { ok: true; url: string; host: string }
  | { ok: false; reason: string };

/** Accept `{ url }` or `{ host }`. A bare host gets `https://` so "submit a host" means a hostname works. */
export function normalizeSubmitInput(body: unknown): SubmitInput {
  const value = body !== null && typeof body === "object" ? (body as { url?: unknown; host?: unknown }) : {};
  const rawField = typeof value.url === "string" ? value.url : typeof value.host === "string" ? value.host : null;
  if (rawField === null) return { ok: false, reason: "a host or URL is required" };

  let raw = rawField.trim();
  if (raw === "") return { ok: false, reason: "a host or URL is required" };
  if (typeof value.url !== "string" && typeof value.host === "string" && !raw.includes("://")) {
    raw = `https://${raw}`;
  }
  if (raw.length > MAX_SUBMIT_URL_LENGTH + 1) {
    return { ok: false, reason: `a host or URL up to ${MAX_SUBMIT_URL_LENGTH} characters is required` };
  }
  const checked = validateSubmitUrl(raw);
  if (!checked.ok) return { ok: false, reason: checked.reason };
  const host = new URL(checked.url).hostname.toLowerCase();
  return { ok: true, url: checked.url, host };
}

/** Base mainnet — the chain 402board measures and prefers when a challenge offers several accepts. */
export const MARKETPLACE_PREFERRED_NETWORK = "eip155:8453";
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const USDC_BASE_SEPOLIA = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

/**
 * Addresses that are assets, never a seller payee (#1165's trap). A discovery file (or a broken
 * challenge) that names USDC is naming the token it settles in, not who is paid.
 */
export const KNOWN_TOKEN_CONTRACTS: ReadonlySet<string> = new Set([
  USDC_BASE.toLowerCase(),
  USDC_BASE_SEPOLIA.toLowerCase(),
  // WETH on Base and Ethereum
  "0x4200000000000000000000000000000000000006",
  "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
  // USDC on Ethereum
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  // USDbC on Base
  "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca",
]);

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/** The three discovery files row #1165 names, checked on every passing listing. */
export const MARKETPLACE_FILES = [
  { id: "openapi", path: "/openapi.json", label: "/openapi.json" },
  { id: "x402", path: "/.well-known/x402", label: "/.well-known/x402" },
  { id: "llms", path: "/llms.txt", label: "/llms.txt" },
] as const;

export type DiscoveryFileId = (typeof MARKETPLACE_FILES)[number]["id"];

export const WHO_TAKES_THE_MONEY = "the seller's own payee";

/**
 * One sentence, rendered on the directory and carried in `/market.json`. It says who receives the
 * money and what we do not do with it; tests assert both surfaces carry it verbatim.
 */
export const CUSTODY_STATEMENT =
  "The seller's own payee receives each x402 payment directly. 402board lists the resource and takes no custody, no escrow, no float and no cut of the payment.";

export const LISTING_MEANING =
  "A listing means the resource answered a live x402 402 with a positive price and a payee that resolved when we asked. It is not a payment, not an endorsement, and not a ranking.";

export interface PayeeResolution {
  ok: boolean;
  /** Lower-case address when ok. */
  address?: string;
  reason?: string;
}

/**
 * Resolve a challenge's `payTo` to a seller address.
 *
 * A payee resolves when it is a 20-byte hex EVM address and is neither the zero address nor a known
 * token contract. Anything else is refused rather than listed — money sent to a malformed address
 * is unrecoverable, and a token contract is not a seller.
 */
export function resolvePayee(input: unknown): PayeeResolution {
  if (typeof input !== "string" || input.trim() === "") {
    return { ok: false, reason: "the 402 challenge names no payee" };
  }
  const raw = input.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) {
    return { ok: false, reason: `payee ${JSON.stringify(raw)} is not a resolvable 0x address` };
  }
  const address = raw.toLowerCase();
  if (address === ZERO_ADDRESS) {
    return { ok: false, reason: "payee is the zero address, which no seller controls" };
  }
  if (KNOWN_TOKEN_CONTRACTS.has(address)) {
    return { ok: false, reason: `payee ${address} is a known token contract, not a seller payee` };
  }
  return { ok: true, address };
}

/** `2000` atomic USDC -> `"0.002"`, using integer arithmetic only. */
export function atomicToUsdc(atomic: bigint): string {
  if (atomic < 0n) return "";
  const digits = atomic.toString().padStart(7, "0");
  const whole = digits.slice(0, -6);
  const fraction = digits.slice(-6).replace(/0+$/, "");
  return fraction.length > 0 ? `${whole}.${fraction}` : whole;
}

export interface ParsedAmount {
  atomic: string;
  usdc: string;
}

/**
 * Read an x402 amount. The protocol uses atomic USDC strings (`"2000"` = $0.002); a decimal string
 * with a dot (`"0.002"`) is also accepted and treated as dollars so a mislabelled challenge is not
 * read as $0.000000002. Zero, negative, non-finite and non-numeric values are refused.
 */
export function parseAmount(raw: unknown): ParsedAmount | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    if (Number.isInteger(raw) && Number.isSafeInteger(raw)) {
      const atomic = BigInt(raw);
      return { atomic: atomic.toString(), usdc: atomicToUsdc(atomic) };
    }
    return parseDecimal(String(raw));
  }
  if (typeof raw === "bigint") {
    if (raw <= 0n) return null;
    return { atomic: raw.toString(), usdc: atomicToUsdc(raw) };
  }
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (text === "") return null;
  if (text.includes(".")) return parseDecimal(text);
  if (!/^\d+$/.test(text)) return null;
  const atomic = BigInt(text);
  if (atomic <= 0n) return null;
  return { atomic: atomic.toString(), usdc: atomicToUsdc(atomic) };
}

function parseDecimal(raw: string): ParsedAmount | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw.trim());
  if (!match) return null;
  const [, whole, fraction = ""] = match;
  if (fraction.length > 6) return null; // USDC has six decimals; no silent rounding
  const padded = `${fraction}000000`.slice(0, 6);
  const atomic = BigInt(whole) * 1_000_000n + BigInt(padded);
  if (atomic <= 0n) return null;
  return { atomic: atomic.toString(), usdc: atomicToUsdc(atomic) };
}

/** One `accepts[]` entry reduced to the facts the gate and the directory need. */
export interface ChallengeCandidate {
  source: "header" | "body";
  payTo: string | null;
  network: string | null;
  asset: string | null;
  scheme: string | null;
  priceAtomic: string | null;
  priceUsdc: string | null;
  payee: PayeeResolution;
  priceOk: boolean;
  networkOk: boolean;
}

export interface ParsedChallenge {
  /** True when the response was a 402 and carried at least a readable header or body challenge shape. */
  challenged: boolean;
  /** True when we could read at least one accepts[] entry. */
  readable: boolean;
  headerPresent: boolean;
  headerDecoded: boolean;
  bodyReadable: boolean;
  challengeBytes: number;
  candidates: ChallengeCandidate[];
  /** The first raw payTo/network/price the challenge named, even when it failed the gate (for the probe row). */
  first: { payTo: string | null; network: string | null; priceUsdc: string | null } | null;
}

function decodeBase64Text(value: string): string | null {
  try {
    const normalised = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(normalised);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text) as unknown;
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function candidateFrom(entry: unknown, source: "header" | "body"): ChallengeCandidate | null {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return null;
  const accept = entry as Record<string, unknown>;
  const payTo = typeof accept.payTo === "string" ? accept.payTo.trim() : null;
  const rawAmount = accept.maxAmountRequired ?? accept.amount ?? accept.price;
  const parsed = parseAmount(rawAmount);
  const network = typeof accept.network === "string" && accept.network.trim() !== "" ? accept.network.trim() : null;
  const payee = resolvePayee(payTo);
  return {
    source,
    payTo,
    network,
    asset: typeof accept.asset === "string" && accept.asset.trim() !== "" ? accept.asset.trim() : null,
    scheme: typeof accept.scheme === "string" && accept.scheme.trim() !== "" ? accept.scheme.trim() : null,
    priceAtomic: parsed?.atomic ?? null,
    priceUsdc: parsed?.usdc ?? null,
    payee,
    priceOk: parsed !== null,
    networkOk: network !== null,
  };
}

/**
 * Parse a 402 response into candidate accepts entries. Reads both the `PAYMENT-REQUIRED` header
 * (base64 JSON) and the JSON body, because servers choose either shape.
 */
export function parseChallenge(status: number, headerValue: string | null, body: string): ParsedChallenge {
  const headerPresent = typeof headerValue === "string" && headerValue.trim() !== "";
  let headerDoc: Record<string, unknown> | null = null;
  if (headerPresent) {
    const decoded = decodeBase64Text(headerValue as string);
    if (decoded !== null) headerDoc = parseJsonObject(decoded);
  }
  const bodyDoc = parseJsonObject(body);
  const documents: Array<{ source: "header" | "body"; doc: Record<string, unknown> }> = [];
  if (headerDoc) documents.push({ source: "header", doc: headerDoc });
  if (bodyDoc) documents.push({ source: "body", doc: bodyDoc });

  const candidates: ChallengeCandidate[] = [];
  for (const { source, doc } of documents) {
    const accepts = Array.isArray(doc.accepts) ? doc.accepts : [];
    for (const entry of accepts) {
      const candidate = candidateFrom(entry, source);
      if (candidate) candidates.push(candidate);
    }
  }

  const headerBytes = headerPresent ? new TextEncoder().encode(headerValue as string).length : 0;
  const bodyBytes = new TextEncoder().encode(body).length;
  const firstCandidate = candidates[0] ?? null;
  const challenged = status === 402 && (headerPresent || documents.length > 0);

  return {
    challenged,
    readable: candidates.length > 0,
    headerPresent,
    headerDecoded: headerDoc !== null,
    bodyReadable: bodyDoc !== null,
    challengeBytes: headerBytes > 0 ? headerBytes : bodyBytes,
    candidates,
    first: firstCandidate
      ? {
          payTo: firstCandidate.payTo,
          network: firstCandidate.network,
          priceUsdc: firstCandidate.priceUsdc,
        }
      : headerPresent || bodyDoc
        ? { payTo: null, network: null, priceUsdc: null }
        : null,
  };
}

export interface GateResult {
  ok: boolean;
  candidate?: ChallengeCandidate;
  reason?: string;
}

/**
 * Choose the accept the listing will name: a valid challenge on Base mainnet first, then any other
 * valid one. If none is valid, returns the reason from the most informative rejection.
 */
export function gateChallenge(parsed: ParsedChallenge, status: number): GateResult {
  if (status !== 402) {
    return { ok: false, reason: `the resource answered HTTP ${status}, not a 402 payment challenge` };
  }
  if (!parsed.challenged) {
    return { ok: false, reason: "the resource answered 402 without a readable x402 challenge" };
  }
  if (!parsed.readable) {
    return { ok: false, reason: "the 402 carried no accepts[] entry a client can read" };
  }

  const valid = parsed.candidates.filter((c) => c.payee.ok && c.priceOk && c.networkOk);
  if (valid.length > 0) {
    const base =
      valid.find((c) => c.network === MARKETPLACE_PREFERRED_NETWORK && c.asset?.toLowerCase() === USDC_BASE.toLowerCase()) ??
      valid.find((c) => c.network === MARKETPLACE_PREFERRED_NETWORK) ??
      valid[0]!;
    return { ok: true, candidate: base };
  }

  const first = parsed.candidates[0]!;
  if (!first.payee.ok) return { ok: false, reason: first.payee.reason ?? "the payee did not resolve" };
  if (!first.priceOk) return { ok: false, reason: "the 402 challenge names no positive price" };
  if (!first.networkOk) return { ok: false, reason: "the 402 challenge names no network" };
  return { ok: false, reason: "the 402 challenge failed the listing gate" };
}

export interface MarketDiscoveryFile {
  id: DiscoveryFileId;
  label: string;
  path: string;
  url: string;
  status: number | null;
  /** True when the file answered 200 with a readable body (JSON for openapi/x402, text for llms). */
  published: boolean;
  statesPrice: boolean;
  /** First non-token EVM address in the file, lower-case, or null. Never a token contract. */
  statesPayee: string | null;
  bytes: number | null;
  contentType: string | null;
}

export interface MarketCustody {
  takesCustody: false;
  whoTakesTheMoney: typeof WHO_TAKES_THE_MONEY;
  recipient: string;
  statement: typeof CUSTODY_STATEMENT;
}

export interface MarketListing {
  schema: "402board-marketplace-listing/v1";
  host: string;
  resource: string;
  origin: string;
  method: "GET";
  payee: string;
  network: string;
  asset: string | null;
  scheme: string | null;
  priceAtomic: string;
  priceUsd: string;
  priceUnit: "request";
  challengeBytes: number;
  probedAt: string;
  discovery: MarketDiscoveryFile[];
  custody: MarketCustody;
}

const EVM_ADDRESS_IN_TEXT = /0x[0-9a-fA-F]{40}/g;

function findNonTokenAddress(text: string): string | null {
  for (const match of text.matchAll(EVM_ADDRESS_IN_TEXT)) {
    const address = match[0].toLowerCase();
    if (address === ZERO_ADDRESS) continue;
    if (KNOWN_TOKEN_CONTRACTS.has(address)) continue;
    return address;
  }
  return null;
}

function isNumericPriceValue(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value) && value > 0;
  if (typeof value === "bigint") return value > 0n;
  if (typeof value !== "string") return false;
  const text = value.trim();
  const match = /^\$?\s*(\d+(?:\.\d+)?)\s*(?:usdc|usd)?$/i.exec(text);
  if (!match) return false;
  const number = Number(match[1]);
  return Number.isFinite(number) && number > 0;
}

const PRICE_KEY = /price|amount|cost/i;

function jsonStatesPrice(value: unknown, key = "", depth = 0): boolean {
  if (depth > 12) return false;
  if (key !== "" && PRICE_KEY.test(key) && isNumericPriceValue(value)) return true;
  if (Array.isArray(value)) return value.some((entry) => jsonStatesPrice(entry, key, depth + 1));
  if (value !== null && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).some(([entryKey, entryValue]) =>
      jsonStatesPrice(entryValue, entryKey, depth + 1),
    );
  }
  return false;
}

const TEXT_PRICE =
  /\$\s*\d+(?:\.\d+)?|\b\d+(?:\.\d+)?\s*(?:USDC|USD)\b|\bprice\s*[:=]\s*\$?\d+(?:\.\d+)?/i;

/** Read what a discovery file says about price and payee, without treating a token address as a payee. */
export function readDiscoveryFindings(
  source: string,
  contentType: string | null,
): { statesPrice: boolean; statesPayee: string | null } {
  const text = source.trim();
  if (text === "") return { statesPrice: false, statesPayee: null };
  let parsedJson: unknown = null;
  try {
    parsedJson = JSON.parse(text) as unknown;
  } catch {
    parsedJson = null;
  }
  if (parsedJson !== null && typeof parsedJson === "object") {
    const statesPayee = findNonTokenAddress(JSON.stringify(parsedJson));
    return { statesPrice: jsonStatesPrice(parsedJson), statesPayee };
  }
  // A `.json` content-type with an unparseable body is not a readable file; do not mine HTML for prices.
  if (contentType !== null && /json/i.test(contentType)) return { statesPrice: false, statesPayee: null };
  return {
    statesPrice: TEXT_PRICE.test(text),
    statesPayee: findNonTokenAddress(text),
  };
}

/** Fill missing discovery entries so every listing shows all three paths, `not published` included. */
export function ensureDiscoveryFiles(
  origin: string,
  files: Partial<MarketDiscoveryFile>[] | null | undefined,
): MarketDiscoveryFile[] {
  const byId = new Map<DiscoveryFileId, Partial<MarketDiscoveryFile>>();
  if (Array.isArray(files)) {
    for (const file of files) {
      if (file && typeof file === "object" && typeof file.id === "string") {
        byId.set(file.id as DiscoveryFileId, file);
      }
    }
  }
  return MARKETPLACE_FILES.map((spec) => {
    const stored = byId.get(spec.id);
    return {
      id: spec.id,
      label: spec.label,
      path: spec.path,
      url: typeof stored?.url === "string" && stored.url.startsWith("https://") ? stored.url : `${origin}${spec.path}`,
      status: typeof stored?.status === "number" ? stored.status : null,
      published: stored?.published === true,
      statesPrice: stored?.statesPrice === true,
      statesPayee: typeof stored?.statesPayee === "string" ? stored.statesPayee : null,
      bytes: typeof stored?.bytes === "number" ? stored.bytes : null,
      contentType: typeof stored?.contentType === "string" ? stored.contentType : null,
    };
  });
}

export function custodyFor(payee: string): MarketCustody {
  return {
    takesCustody: false,
    whoTakesTheMoney: WHO_TAKES_THE_MONEY,
    recipient: payee,
    statement: CUSTODY_STATEMENT,
  };
}

/** Pretty label for a price string that came from the challenge — never rounded. */
export function formatListingPrice(priceUsd: string): string {
  return `$${priceUsd} USDC / request`;
}

export function formatNetwork(network: string): string {
  if (network === "eip155:8453") return "Base mainnet (eip155:8453)";
  if (network === "eip155:84532") return "Base Sepolia (eip155:84532)";
  return network;
}

export function shortPayee(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export interface MarketListingsPayload {
  schema: "402board-marketplace/v1";
  generatedAt: string;
  meaning: typeof LISTING_MEANING;
  custody: {
    takesCustody: false;
    whoTakesTheMoney: typeof WHO_TAKES_THE_MONEY;
    statement: typeof CUSTODY_STATEMENT;
  };
  howToCall: string;
  count: number;
  listings: MarketListing[];
}

export const HOW_TO_CALL =
  "GET the resource without payment to read its 402 challenge, then pay the challenge's payee with any x402 client and retry. The payment goes to the seller's own payee; 402board is not a party to it.";

export function marketplacePayload(listings: MarketListing[], generatedAt: string): MarketListingsPayload {
  return {
    schema: "402board-marketplace/v1",
    generatedAt,
    meaning: LISTING_MEANING,
    custody: {
      takesCustody: false,
      whoTakesTheMoney: WHO_TAKES_THE_MONEY,
      statement: CUSTODY_STATEMENT,
    },
    howToCall: HOW_TO_CALL,
    count: listings.length,
    listings,
  };
}

export function isResolvableListing(value: unknown): value is MarketListing {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.host === "string" &&
    row.host.trim() !== "" &&
    typeof row.resource === "string" &&
    /^https:\/\//.test(row.resource) &&
    typeof row.origin === "string" &&
    /^https:\/\//.test(row.origin) &&
    typeof row.payee === "string" &&
    resolvePayee(row.payee).ok &&
    typeof row.network === "string" &&
    row.network.trim() !== "" &&
    typeof row.priceAtomic === "string" &&
    /^\d+$/.test(row.priceAtomic) &&
    typeof row.priceUsd === "string" &&
    row.priceUsd.trim() !== "" &&
    typeof row.probedAt === "string" &&
    !Number.isNaN(Date.parse(row.probedAt)) &&
    Array.isArray(row.discovery) &&
    row.discovery.length === MARKETPLACE_FILES.length &&
    typeof row.custody === "object" &&
    row.custody !== null &&
    (row.custody as { takesCustody?: unknown }).takesCustody === false
  );
}
