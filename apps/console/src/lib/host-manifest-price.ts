/**
 * The per-resource manifest price beside a 402 (#1532 / R507).
 *
 * A no-mark doc is not price-less: three of the four no-mark 402 docs R506 read publish a
 * `/.well-known/x402` manifest, and R507 found the price in it in three shapes, each agreeing with the
 * live 402. This view reads the committed capture (`data/host-liveness/manifest-price-*.json`, read by
 * `scripts/capture-manifest-prices.mjs`) and re-derives the agreement sentence with the same functions
 * the capture used (`scripts/lib/host-manifest-price.mjs`) — the page never retypes a count.
 *
 * The 402 challenge stays the authority for pay/deny; a manifest price is a discovery figure.
 */
import generated from "@/lib/host-manifest-price.generated.json";

export interface ManifestPriceChallenge {
  status: number | null;
  amountMicroUsd: number | null;
  amountField: string | null;
  methodsProbed: string[];
  bothMethods402: boolean | null;
  bothMethodsAgree: boolean | null;
}

export interface ManifestPriceResource {
  url: string;
  path: string;
  method: string | null;
  methods: string[];
  methodEither: boolean;
  priceShape: string | null;
  rawPrice: unknown;
  priceKey: string | null;
  manifestAmountMicroUsd: number | null;
  challenge: ManifestPriceChallenge;
  challengeAmountMicroUsd: number | null;
  /** true only when both prices exist and are equal; null when one is missing. Never assumed. */
  priceAgrees: boolean | null;
}

export interface ManifestPriceHost {
  host: string;
  origin: string;
  readAt: string;
  manifestUrl: string;
  manifestStatus: number | null;
  manifestShape: string | null;
  pricingUrl: string | null;
  pricingStatus: number | null;
  notes: string[];
  resourceCount: number;
  agreeCount: number;
  disagrees: number;
  resources: ManifestPriceResource[];
}

/** One shape's share of the capture: hosts, listed resources and how many agree. */
export interface ManifestPriceShapeSummary {
  hosts: number;
  resources: number;
  agree: number;
}

/** The capture's totals, re-derived by `scripts/gen-host-manifest-price.mjs` from the rows. */
export interface ManifestPriceSummary {
  hosts: number;
  resources: number;
  measured: number;
  agree: number;
  disagree: number;
  unmeasured: number;
  eitherMethodResources: number;
  byShape: Record<string, ManifestPriceShapeSummary>;
}

export interface ManifestPriceCapture {
  schema: string;
  at: string;
  readAt: string;
  question: string;
  source: string;
  summary: ManifestPriceSummary;
  agreementLine: string;
  hosts: ManifestPriceHost[];
}

export const MANIFEST_PRICE: ManifestPriceCapture = generated as unknown as ManifestPriceCapture;
export const MANIFEST_PRICE_SUMMARY: ManifestPriceSummary = MANIFEST_PRICE.summary;
/** The dated agreement sentence, derived by the generator from the rows — never typed on a page. */
export const MANIFEST_PRICE_AGREEMENT: string = MANIFEST_PRICE.agreementLine;

/** The shape a host's manifest uses, as the page names it. */
export function manifestShapeLabel(host: ManifestPriceHost): string {
  if (host.manifestShape === "resources[].price_usd") return "resources[].price_usd";
  if (host.manifestShape === "accepts[].amount") return "accepts[].amount";
  if (host.manifestShape === "pricing -> routes[].price") return "pricing -> routes[].price";
  return "no manifest price shape";
}

/** `GET-or-POST · either method` for a two-method resource, otherwise the method or "method not stated". */
export function manifestMethodLabel(resource: ManifestPriceResource): string {
  if (resource.methodEither) return "GET-or-POST · either method";
  if (typeof resource.method === "string" && resource.method !== "") return resource.method;
  return "method not stated";
}

/** A micro-USD amount as USD, six decimals at most: 3000000000 -> "$3,000". */
export function formatMicroUsd(micro: number | null | undefined): string {
  if (typeof micro !== "number" || !Number.isFinite(micro)) return "—";
  const usd = micro / 1_000_000;
  return `$${usd.toLocaleString("en-US", { maximumFractionDigits: 6 })}`;
}

/** The three-state agreement badge: agrees, disagrees, or unmeasured. */
export function agreementLabel(resource: ManifestPriceResource): string {
  if (resource.priceAgrees === true) return "agrees";
  if (resource.priceAgrees === false) return "disagrees";
  return "unmeasured";
}
