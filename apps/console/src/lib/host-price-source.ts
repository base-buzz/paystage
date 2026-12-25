/**
 * The price-source ladder for a host whose OpenAPI document has no `x-*` mark (#1531 / R506).
 *
 * **The finding this encodes.** In R505's sample of 11 OpenAPI docs with no `x-*` extension, 4 answered
 * 402. R506 checked those 4 for a discovery manifest and counted their charged operations: **3 of the 4
 * publish `/.well-known/x402`** (`toolguard.grindfree.net`, `latam.brunopompeo.com.br`,
 * `maraventanoindex.com`), **`importtariffcalculator.com`'s manifest is 404**, all four publish
 * `llms.txt` describing a paid/x402 API, and **22 of 33 documented operations return 402** (toolguard
 * 2/2, latam 2/6, importtariff 4/7, maraventano 14/18), read 2026-12-16.
 *
 * A missing `x-*` extension is not evidence of a free API. The ladder is explicit and ordered:
 *
 *   1. `x-payment-info` — the structured OpenAPI price mark;
 *   2. another `x-*` price key (`x-x402.price`, `x-x402-price`, `x-x402-price-usd`, `x-price`);
 *   3. `/.well-known/x402` — a manifest with resources (the label carries its read date);
 *   4. the 402 challenge — `price-only-in-challenge`, with charged/probed operation counts.
 *
 * **`llms.txt` is prose, never a parsed price.** All four hosts publish one and every `llms.txt` here
 * describes a paid/x402 API; it is recorded beside the ladder as `role: "prose"`,
 * `parsedAsPrice: false`, and never feeds the price label.
 *
 * **What it must never become:** "no `x-*` means no price". 4 of 11 no-mark docs charged and 3 of those
 * 4 had a manifest. The 402 challenge remains the authority for pay/deny.
 *
 * The capture is `data/host-liveness/no-mark-price-source-2026-12-16.json`, the same R506 read the ops
 * guard checks (`/work/ops/bin/check-price-source.mjs`); this module is the only path from it to a page.
 */
import capture from "../../../../data/host-liveness/no-mark-price-source-2026-12-16.json";

export const PRICE_SOURCE_SCHEMA = "no-mark-price-source/1";

/** The ladder, in order. A step later in this list is only read when every earlier one is empty. */
export const PRICE_SOURCE_STEPS = ["x-payment-info", "other-x-price-key", "manifest", "challenge"] as const;
export type PriceSourceStep = (typeof PRICE_SOURCE_STEPS)[number];

/** Files that are prose only: never read as a structured price source. */
export const PROSE_ONLY_SOURCES = ["/llms.txt"] as const;

/** Structured OpenAPI price keys, in ladder order after `x-payment-info` is checked first. */
export const OTHER_PRICE_KEYS = [
  { key: "x-x402", read: (value: any) => value?.price?.amount ?? value?.price },
  { key: "x-x402.price", read: (value: any) => value?.amount ?? value?.price ?? value },
  { key: "x-x402-price", read: (value: any) => value },
  { key: "x-x402-price-usd", read: (value: any) => value },
  { key: "x-price", read: (value: any) => value?.amount_usd ?? value?.amount ?? value },
] as const;

export const PRICE_SOURCE_LABELS: Record<string, string> = {
  "x-payment-info": "x-payment-info",
  "other-x-price-key": "other x-* price key",
  manifest: "manifest",
  challenge: "price-only-in-challenge",
  none: "no price observed",
};

export interface PriceSourceOpenapi {
  status?: number;
  hasAnyExtension?: boolean;
  extensionKeys?: string[];
}

export interface PriceSourceManifest {
  file?: string;
  status: number;
  bytes?: number | null;
  present: boolean;
  hasResources: boolean;
  resources: number;
  shapes?: string[];
  date?: string | null;
  statusText?: string | null;
}

export interface PriceSourceProse {
  file: string;
  status: number;
  bytes?: number | null;
  role: "prose";
  /** Always false: prose is recorded, never parsed as a price. */
  parsedAsPrice: false;
  describesPaidApi?: boolean;
  priceMentionedInProse?: boolean;
}

export interface PriceSourceOperations {
  probed: number;
  charged402: number;
}

export interface PriceSourceHost {
  host: string;
  origin?: string;
  readAt: string;
  openapi: PriceSourceOpenapi;
  manifest: PriceSourceManifest;
  proseSources: PriceSourceProse[];
  operations: PriceSourceOperations;
}

export interface PriceSourceCapture {
  schema: string;
  at: string;
  readAt: string;
  question?: string;
  source?: string;
  summary: {
    hosts: number;
    operationsProbed: number;
    operationsCharged: number;
    manifestPublished: number;
    manifestMissing: number;
    llmsProse: number;
  };
  cohortLine: string;
  hosts: PriceSourceHost[];
}

export interface PriceSourceLabel {
  label: string;
  step: PriceSourceStep | "none";
  date: string | null;
  source: string | null;
  resources: number | null;
  counts: { charged: number; probed: number } | null;
  display: string;
  detail: string;
}

const CAPTURE = capture as unknown as PriceSourceCapture;

export function priceSourceCapture(): PriceSourceCapture {
  return CAPTURE;
}

/**
 * Read the structured OpenAPI price mark, if any.
 *
 * Only structured `x-*` extension keys count. An `x402` substring in a title or a description is not a
 * price mark, and this function never looks at prose.
 */
export function readOpenapiPriceMarks(doc: Record<string, unknown> | null | undefined): {
  hasAnyExtension: boolean;
  extensionKeys: string[];
  price: { key: string; shape: string; value: unknown } | null;
} {
  const extensionKeys = doc && typeof doc === "object" ? Object.keys(doc).filter((key) => key.toLowerCase().startsWith("x-")) : [];
  const info = doc && typeof doc === "object" ? (doc.info as Record<string, unknown> | undefined) : undefined;
  const infoKeys = info && typeof info === "object" ? Object.keys(info).filter((key) => key.toLowerCase().startsWith("x-")) : [];
  const all = [...new Set([...extensionKeys, ...infoKeys])];
  if (doc && typeof doc === "object" && "x-payment-info" in doc) {
    return { hasAnyExtension: all.length > 0, extensionKeys: all, price: { key: "x-payment-info", shape: "x-payment-info", value: (doc as any)["x-payment-info"] } };
  }
  for (const entry of OTHER_PRICE_KEYS) {
    if (doc && typeof doc === "object" && entry.key in doc) {
      return { hasAnyExtension: all.length > 0, extensionKeys: all, price: { key: entry.key, shape: entry.key, value: entry.read((doc as any)[entry.key]) } };
    }
  }
  return { hasAnyExtension: all.length > 0, extensionKeys: all, price: null };
}

/** Read `/.well-known/x402` as a manifest: its status, resource count and read date. */
export function readManifestSource(manifest: Partial<PriceSourceManifest> | null | undefined, readAt: string): PriceSourceManifest {
  const status = Number(manifest?.status ?? 0);
  const resources = Number(manifest?.resources ?? 0);
  const hasResources = Boolean(manifest?.hasResources) && resources > 0;
  return {
    file: manifest?.file ?? "/.well-known/x402",
    status,
    bytes: manifest?.bytes ?? null,
    present: Boolean(manifest?.present) && status === 200,
    hasResources,
    resources: hasResources ? resources : 0,
    shapes: Array.isArray(manifest?.shapes) ? manifest.shapes : [],
    date: manifest?.date ?? readAt,
    statusText: manifest?.statusText ?? null,
  };
}

/**
 * Read `llms.txt` as prose only. It yields a role and a status, never a price: `parsedAsPrice` is the
 * literal `false`, so a caller cannot read a number out of it even by accident.
 */
export function readProseSource(prose: Partial<PriceSourceProse> | null | undefined): PriceSourceProse {
  return {
    file: prose?.file ?? PROSE_ONLY_SOURCES[0],
    status: Number(prose?.status ?? 0),
    bytes: prose?.bytes ?? null,
    role: "prose",
    parsedAsPrice: false,
    describesPaidApi: Boolean(prose?.describesPaidApi),
    priceMentionedInProse: Boolean(prose?.priceMentionedInProse),
  };
}

/**
 * Classify one host down the ladder. Pure: the same input always gives the same label, and the page and
 * the guard both call it, so a published label cannot drift from the rule that produced it.
 */
export function classifyPriceSource(input: {
  host: string;
  readAt: string;
  openapi?: Record<string, unknown> | null;
  openapiRecord?: PriceSourceOpenapi | null;
  manifest?: Partial<PriceSourceManifest> | null;
  prose?: Partial<PriceSourceProse> | null;
  operations?: Partial<PriceSourceOperations> | null;
}): PriceSourceLabel {
  const readAt = input.readAt;
  const marks = readOpenapiPriceMarks(input.openapi ?? null);
  const manifest = readManifestSource(input.manifest, readAt);
  const operations = { probed: Number(input.operations?.probed ?? 0), charged402: Number(input.operations?.charged402 ?? 0) };

  if (marks.price && marks.price.key === "x-payment-info") {
    return {
      label: "x-payment-info",
      step: "x-payment-info",
      date: readAt,
      source: "/openapi.json",
      resources: null,
      counts: operations.probed > 0 ? { charged: operations.charged402, probed: operations.probed } : null,
      display: `x-payment-info · read ${readAt}`,
      detail: `The OpenAPI document carries the structured x-payment-info mark (read ${readAt}); the 402 challenge stays the authority.`,
    };
  }
  if (marks.price) {
    return {
      label: "other-x-price-key",
      step: "other-x-price-key",
      date: readAt,
      source: "/openapi.json",
      resources: null,
      counts: operations.probed > 0 ? { charged: operations.charged402, probed: operations.probed } : null,
      display: `${marks.price.key} · read ${readAt}`,
      detail: `The OpenAPI document carries the structured ${marks.price.key} price key (read ${readAt}); the 402 challenge stays the authority.`,
    };
  }
  if (manifest.hasResources) {
    return {
      label: "manifest",
      step: "manifest",
      date: manifest.date ?? readAt,
      source: manifest.file ?? "/.well-known/x402",
      resources: manifest.resources,
      counts: operations.probed > 0 ? { charged: operations.charged402, probed: operations.probed } : null,
      display: `manifest · ${manifest.resources} resource${manifest.resources === 1 ? "" : "s"} · read ${manifest.date ?? readAt}`,
      detail: `No OpenAPI x-* price mark; ${manifest.file ?? "/.well-known/x402"} answered ${manifest.status} with ${manifest.resources} resource${manifest.resources === 1 ? "" : "s"} (read ${manifest.date ?? readAt}). The manifest is the price source; the 402 challenge stays the authority.`,
    };
  }
  if (operations.charged402 > 0) {
    return {
      label: "price-only-in-challenge",
      step: "challenge",
      date: readAt,
      source: "402 challenge",
      resources: null,
      counts: { charged: operations.charged402, probed: operations.probed },
      display: `price-only-in-challenge · ${operations.charged402} of ${operations.probed} operations 402 · read ${readAt}`,
      detail: `No OpenAPI x-* price mark and no manifest with resources (${manifest.file ?? "/.well-known/x402"} answered ${manifest.status}); ${operations.charged402} of ${operations.probed} documented operations answered 402 (read ${readAt}), so the price is only in the challenge.`,
    };
  }
  return {
    label: "none",
    step: "none",
    date: readAt,
    source: null,
    resources: null,
    counts: operations.probed > 0 ? { charged: 0, probed: operations.probed } : null,
    display: `no price observed · read ${readAt}`,
    detail: `No OpenAPI x-* price mark, no manifest with resources, and no documented operation answered 402 (read ${readAt}). That is not the same as a free API: nothing here was priced, and the 402 challenge is still the authority for pay/deny.`,
  };
}

/** One host's row from the committed capture, classified down the ladder. */
export function priceSourceRow(host: PriceSourceHost): PriceSourceHost & { priceSource: PriceSourceLabel } {
  return {
    ...host,
    proseSources: (host.proseSources ?? []).map((entry) => readProseSource(entry)),
    priceSource: classifyPriceSource({
      host: host.host,
      readAt: host.readAt,
      openapiRecord: host.openapi,
      manifest: host.manifest,
      prose: host.proseSources?.[0],
      operations: host.operations,
    }),
  };
}

export type PriceSourceRow = ReturnType<typeof priceSourceRow>;

/** The four hosts of the R506 read, in the capture's own order. */
export function priceSourceRows(): PriceSourceRow[] {
  return CAPTURE.hosts.map(priceSourceRow);
}

/** One host's row, or null when the host was not read. */
export function priceSourceForHost(host: string): PriceSourceRow | null {
  const clean = String(host ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (clean === "") return null;
  const found = CAPTURE.hosts.find((entry) => entry.host.toLowerCase() === clean);
  return found ? priceSourceRow(found) : null;
}

/** The badge a row carries: where its price was read from. */
export function priceSourceBadge(row: Pick<PriceSourceRow, "priceSource">): "openapi" | "manifest" | "challenge" | "none" {
  if (row.priceSource.label === "manifest") return "manifest";
  if (row.priceSource.label === "price-only-in-challenge") return "challenge";
  if (row.priceSource.label === "x-payment-info" || row.priceSource.label === "other-x-price-key") return "openapi";
  return "none";
}

/** The manifest line: status and resources when it answered, the status text when it did not. */
export function priceSourceManifestLine(row: Pick<PriceSourceRow, "manifest">): string {
  const manifest = row.manifest;
  if (manifest.present) {
    const shapes = (manifest.shapes ?? []).filter((shape) => shape !== "resources");
    return `${manifest.status} · ${manifest.resources} resource${manifest.resources === 1 ? "" : "s"}${shapes.length ? ` · ${shapes.join(", ")}` : ""}`;
  }
  return `${manifest.status}${manifest.statusText ? ` · ${manifest.statusText}` : ""}`;
}

/** The prose line. It prints the role and says, in words, that no price was parsed from it. */
export function priceSourceProseLine(row: Pick<PriceSourceRow, "proseSources">): string {
  const prose = row.proseSources[0] ?? null;
  if (!prose) return "no prose source recorded";
  const bytes = prose.bytes != null ? ` · ${prose.bytes} B` : "";
  return `${prose.file} · ${prose.role} · parsed as a price: ${prose.parsedAsPrice ? "yes" : "no"}${prose.status ? ` · ${prose.status}` : ""}${bytes}`;
}

/** The operations line: charged of probed, and never a percentage that hides the denominator. */
export function priceSourceOperationsLine(row: Pick<PriceSourceRow, "operations">): string {
  return `${row.operations.charged402} of ${row.operations.probed}`;
}

/** The dated cohort line: 22 of 33 operations 402 across four no-mark docs, read 2026-12-16. */
export function priceSourceCohortLine(): string {
  const summary = CAPTURE.summary;
  return `${summary.operationsCharged} of ${summary.operationsProbed} operations answer 402 across ${summary.hosts} no-x-* OpenAPI docs that charge (read ${CAPTURE.readAt}) · ${summary.manifestPublished} of ${summary.hosts} publish /.well-known/x402 · ${summary.llmsProse} of ${summary.hosts} publish llms.txt as prose, not a parsed price.`;
}

/** The ladder as one sentence, for the page's method note. */
export function priceSourceLadderLine(): string {
  return "x-payment-info → another x-* price key → /.well-known/x402 (with its read date) → the 402 challenge";
}
