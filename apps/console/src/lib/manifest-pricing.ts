import generated from "@/lib/manifest-pricing.generated.json";

/** The three shapes a manifest `pricing` field is read in. */
export type PricingShape = "url" | "object" | "array";

/**
 * The manifest `pricing` field view (#1533, R508).
 *
 * A `/.well-known/x402` manifest may carry a `pricing` field in three shapes: a URL to a pricing file, an inline
 * object, or an inline array. This module reads the generated view so the page never retypes a count: the cohort
 * line, each host's display (route count with the read date, or price-map size) and every variant-only entry come
 * from `apps/console/src/lib/manifest-pricing.generated.json`, written by `scripts/gen-manifest-pricing.mjs` from
 * the committed capture in `data/manifest-pricing/`. `scripts/check-manifest-pricing.mjs` re-derives every row
 * and count from the same reader.
 *
 * The rule the page states: a pricing-file entry that names a variant of a manifest route is `variant-only` —
 * listed, never counted as a route. A price map is not a route list, and the 402 challenge stays the authority.
 */
export interface ManifestPricingEntry {
  rawKey: string;
  method: string | null;
  path: string | null;
  query?: string;
  variant: string | null;
  raw: unknown;
  priceUsd: number | null;
  routeKey: string;
  inManifest: boolean;
  classification: "manifest-route" | "variant-only" | "unlisted";
  countedAsRoute: boolean;
}

export interface ManifestPricingHost {
  host: string;
  origin: string;
  readAt: string | null;
  shape: PricingShape | null;
  present: boolean;
  pricingUrl: string | null;
  manifestRouteCount: number;
  file: { url: string | null; status: number | null; contentType: string | null; format: string; readAt: string } | null;
  entries: ManifestPricingEntry[];
  routeCount: number;
  variantOnly: ManifestPricingEntry[];
  variantOnlyCount: number;
  priceMap: Record<string, number | number[]>;
  priceMapEntries: number;
  display: string;
  detail: string;
}

export interface ManifestPricingRecord {
  schema: string;
  readAt: string | null;
  definition: string;
  cohort: { source: string | null; definition: string | null; hosts: number };
  summary: {
    scanned: number;
    withPricing: number;
    shapes: { url: number; object: number; array: number };
    urlHostsWithRoutes: number;
    variantOnlyEntries: number;
    notPricingJson: boolean;
    readAt: string;
    cohortLine: string;
  };
  hosts: ManifestPricingHost[];
}

export const MANIFEST_PRICING = generated as unknown as ManifestPricingRecord;

export const PRICING_SHAPE_ORDER: PricingShape[] = ["url", "object", "array"];

const SHAPE_LABELS: Record<PricingShape, string> = {
  url: "URL to a pricing file",
  object: "inline object",
  array: "inline array",
};

/** The label for a shape; a host with no pricing field is named as such. */
export function pricingShapeLabel(shape: PricingShape | null): string {
  return shape ? SHAPE_LABELS[shape] : "no pricing field";
}

/** Hosts that name a pricing file, in host order. */
export function pricingFileHosts(record: ManifestPricingRecord = MANIFEST_PRICING): ManifestPricingHost[] {
  return record.hosts.filter((host) => host.shape === "url");
}

/** The one sentence the page must print: 7 of 342 carry the field, 2 as a URL, and the read date. */
export function pricingCohortLine(record: ManifestPricingRecord = MANIFEST_PRICING): string {
  return record.summary.cohortLine;
}

/**
 * A host's display split at its read date: `{ summary, read }` where `read` is `· read 2026-12-25`.
 *
 * The date is one token. At 390px normal wrapping broke it after a hyphen ("2026-12-" / "25"), so the page
 * renders `read` in a nowrap span; the summary keeps the wrapping. A display with no date (a host with no
 * pricing field still has one) returns the whole string as `summary` and an empty `read`.
 */
export function pricingDisplayParts(display: string): { summary: string; read: string } {
  const at = display.indexOf("read ");
  if (at === -1) return { summary: display, read: "" };
  return { summary: display.slice(0, at).replace(/ · $/, ""), read: `· ${display.slice(at)}` };
}
