/**
 * #1653 — 402board per-endpoint quote identity: what the 402's `resource.url` says next to the URL we called.
 *
 * A 402 challenge quotes the resource it is charging for. When that quote names a different path than the
 * one the caller asked for, a client that pays is paying for something other than what it requested;
 * when it names the same path on another host, that is usually a canonical deployment name, not a
 * mismatch. So the classes separate the cases a host-equality check would collapse:
 *
 *   same             the quote names the called URL (host, scheme and path agree after normalisation)
 *   canonical-host   the path agrees, the host does not (railway/vercel/workers alias → canonical domain)
 *   scheme           path and host agree, the scheme does not (http quoted for an https call, or the reverse)
 *   path-diff        the path does not agree (a subhost→API mapping, a proxy, a rewritten prefix)
 *   relative         the quote is a relative path or a bare identifier, so there is no host to compare
 *   no-resource-url  the 402 carried no `resource.url` at all (mostly v1-body challenges)
 *   identifier       the quote is a service name, not a URL or a path
 *
 * The input is R609's dated probe of 559 census 402 envelopes (`data/resource-quotes/r609-2026-12-18.capture.json`,
 * probed 2026-12-18, one path per host). Nothing here probes the live network at request time. The classes are
 * labels, not a score: `canonical-host` is not a mismatch, and `no-resource-url` is "cannot be checked", never
 * "wrong".
 *
 * The description model is checked by `descriptionModel`, which only names a model when the description carries a
 * model-like token; it never guesses one from a sentence. The fleet's 20/457 per-model description mismatches
 * (R592) are per-route work (#1625), not this census sample's.
 */
import CAPTURE from "../../../../data/resource-quotes/r609-2026-12-18.capture.json";

export type ResourceQuoteClass =
  | "same"
  | "canonical-host"
  | "scheme"
  | "path-diff"
  | "relative"
  | "no-resource-url"
  | "identifier";

export const RESOURCE_QUOTE_CLASSES: readonly ResourceQuoteClass[] = [
  "same",
  "canonical-host",
  "scheme",
  "path-diff",
  "relative",
  "no-resource-url",
  "identifier",
];

/** The classes that are a real quote problem worth a flag on a row. */
export const RESOURCE_QUOTE_FLAGGED: readonly ResourceQuoteClass[] = ["path-diff", "relative"];

export interface ResourceQuoteInput {
  calledUrl: string;
  resourceUrl?: string | null;
  description?: string | null;
}

export interface ResourceQuoteResult {
  class: ResourceQuoteClass;
  called_url: string;
  resource_url: string | null;
  description: string | null;
  called_host: string | null;
  resource_host: string | null;
  called_path: string | null;
  resource_path: string | null;
  same_host: boolean | null;
  same_path: boolean | null;
  same_scheme: boolean | null;
  /** The model the description names, if it names one at all; never inferred from a generic sentence. */
  description_model: string | null;
  /** True for path-diff and relative; canonical-host and scheme are notes, not mismatches. */
  flagged: boolean;
}

interface CaptureRow {
  host: string;
  method: string;
  called_url: string;
  resource_url: string | null;
  description: string | null;
  class: ResourceQuoteClass;
  header: boolean;
  version: number | null;
}

export interface ResourceQuoteCapture {
  schema: string;
  row: number;
  subject: string;
  measured_at: string;
  measured_on: string;
  source: string;
  source_sha256: string;
  sample: number;
  still_402: number;
  scope: string;
  classes: Record<string, number>;
  summary: {
    same: number;
    canonical_host: number;
    scheme: number;
    path_diff: number;
    relative: number;
    no_resource_url: number;
    identifier: number;
    canonical_mapping_hosts: string[];
    path_diff_other_hosts: string[];
    placeholder_hosts: string[];
    relative_same_path_hosts: string[];
    relative_diff_path_hosts: string[];
    identifier_hosts: string[];
    canonical_host_hosts: string[];
    scheme_hosts: string[];
    no_resource_url_hosts: string[];
    no_resource_url_v1_body: number;
    description_model_mismatches_in_sample: number;
  };
  rows: CaptureRow[];
}

const SCHEMA = "402board-resource-quotes/v1";

export const RESOURCE_QUOTE_CAPTURE = CAPTURE as unknown as ResourceQuoteCapture;

/** Validate the committed capture; a malformed row fails here rather than rendering a wrong class. */
export function readResourceQuoteCapture(record: unknown = CAPTURE): ResourceQuoteCapture {
  const candidate = record as Partial<ResourceQuoteCapture> | null;
  if (!candidate || typeof candidate !== "object") throw new Error("resource-quote: the capture is not an object");
  if (candidate.schema !== SCHEMA) throw new Error(`resource-quote: schema is "${String(candidate.schema)}", expected ${SCHEMA}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(candidate.measured_on ?? ""))) {
    throw new Error("resource-quote: the capture has no YYYY-MM-DD date");
  }
  if (!Array.isArray(candidate.rows) || candidate.rows.length === 0) throw new Error("resource-quote: rows[] is missing or empty");
  const counts: Record<string, number> = {};
  for (const row of candidate.rows) {
    if (!row || typeof row.host !== "string" || row.host.trim() === "") throw new Error("resource-quote: a row has no host");
    if (typeof row.called_url !== "string") throw new Error(`resource-quote: ${row.host} has no called_url`);
    if (!RESOURCE_QUOTE_CLASSES.includes(row.class)) throw new Error(`resource-quote: ${row.host} has an unknown class "${row.class}"`);
    counts[row.class] = (counts[row.class] ?? 0) + 1;
  }
  for (const cls of RESOURCE_QUOTE_CLASSES) {
    if ((candidate.classes?.[cls] ?? 0) !== (counts[cls] ?? 0)) {
      throw new Error(`resource-quote: classes.${cls} is ${String(candidate.classes?.[cls])}, rows say ${counts[cls] ?? 0}`);
    }
  }
  return candidate as ResourceQuoteCapture;
}

/** Lower-case host + path with the trailing slash removed; query and hash are not identity. */
function parseUrl(value: string | null | undefined): URL | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  try {
    return new URL(String(value));
  } catch {
    return null;
  }
}

/** A path with query/hash stripped and a trailing slash removed (the R609 comparison). */
function normalizePath(path: string): string {
  const clean = path.split(/[?#]/, 1)[0] ?? "";
  const withSlash = clean.startsWith("/") ? clean : `/${clean}`;
  return withSlash.replace(/\/+$/, "") || "/";
}

/**
 * A vendor/model pair: both sides carry a letter and the model side carries a digit or a known family word, so a
 * prose slash like "input/output" or "pricing/limits" is not a model.
 */
const VENDOR_MODEL = /(?:^|[^a-z0-9])([a-z][a-z0-9._-]*)\/([a-z][a-z0-9._:-]*)(?=$|[^a-z0-9])/gi;
/** A bare model id: a family name with a numeric version (`gemini-2.0-flash`, `gpt-5`, `claude-sonnet-5`). */
const BARE_MODEL = /(?:^|[^a-z0-9])([a-z]+-[a-z0-9]+(?:-[a-z0-9.]+)*-\d+(?:\.\d+)?(?:-[a-z0-9.]+)*)(?=$|[^a-z0-9])/gi;
const MODEL_FAMILY_WORD = /(?:^|[-_.:])(gpt|claude|gemini|llama|deepseek|qwen|mistral|kimi|glm|grok|flux|whisper|embed|sonnet|opus|haiku|flash|pro|mini|nano|turbo)(?:$|[-_.:])/i;

/**
 * The model id a description names, or null. Only a model-shaped token counts, so a sentence like "Current AI model
 * pricing lookup: input/output price" names no model rather than a guessed one.
 */
export function descriptionModel(description: string | null | undefined): string | null {
  const text = String(description ?? "").replace(/https?:\/\/\S+/gi, " ");
  if (text.trim() === "") return null;
  for (const match of text.matchAll(VENDOR_MODEL)) {
    const model = match[2].replace(/[.,;:)\]}]+$/g, "");
    if (/\d/.test(model) || MODEL_FAMILY_WORD.test(model)) return `${match[1]}/${model}`;
  }
  for (const match of text.matchAll(BARE_MODEL)) {
    const model = match[1].replace(/[.,;:)\]}]+$/g, "");
    if (MODEL_FAMILY_WORD.test(model) || /\d/.test(model)) return model;
  }
  return null;
}

/** Classify one endpoint's 402 quote identity. Pure and deterministic. */
export function classifyResourceQuote(input: ResourceQuoteInput): ResourceQuoteResult {
  const called = parseUrl(input.calledUrl);
  const resourceRaw = input.resourceUrl === null || input.resourceUrl === undefined ? "" : String(input.resourceUrl).trim();
  const description = input.description ?? null;
  let cls: ResourceQuoteClass;
  let resource: URL | null = null;
  if (resourceRaw === "") {
    cls = "no-resource-url";
  } else {
    resource = parseUrl(resourceRaw);
    if (resource === null) {
      // Not an absolute URL: a path, or a bare service name.
      cls = resourceRaw.startsWith("/") ? "relative" : "identifier";
    } else if (called === null) {
      cls = "relative";
    } else if (normalizePath(called.pathname) !== normalizePath(resource.pathname)) {
      cls = "path-diff";
    } else if (called.host.toLowerCase() !== resource.host.toLowerCase()) {
      cls = "canonical-host";
    } else if (called.protocol !== resource.protocol) {
      cls = "scheme";
    } else {
      cls = "same";
    }
  }
  const sameHost = called && resource ? called.host.toLowerCase() === resource.host.toLowerCase() : null;
  const samePath = called && resource ? normalizePath(called.pathname) === normalizePath(resource.pathname) : null;
  const sameScheme = called && resource ? called.protocol === resource.protocol : null;
  return {
    class: cls,
    called_url: input.calledUrl,
    resource_url: resourceRaw === "" ? null : resourceRaw,
    description,
    called_host: called?.host ?? null,
    resource_host: resource?.host ?? null,
    called_path: called?.pathname ?? null,
    resource_path: resource?.pathname ?? (resourceRaw.startsWith("/") ? resourceRaw : null),
    same_host: sameHost,
    same_path: samePath,
    same_scheme: sameScheme,
    description_model: descriptionModel(description),
    flagged: RESOURCE_QUOTE_FLAGGED.includes(cls),
  };
}

export interface ResourceQuoteRoute extends ResourceQuoteResult {
  host: string;
  method: string;
  header: boolean;
  version: number | null;
}

/** The 559 captured envelopes, classified again from their URLs rather than trusted from the file's label. */
export const RESOURCE_QUOTE_ROUTES: readonly ResourceQuoteRoute[] = RESOURCE_QUOTE_CAPTURE.rows.map((row) => ({
  ...classifyResourceQuote({ calledUrl: row.called_url, resourceUrl: row.resource_url, description: row.description }),
  host: row.host,
  method: row.method,
  header: row.header,
  version: row.version,
}));

export function resourceQuoteRoutes(cls?: ResourceQuoteClass): readonly ResourceQuoteRoute[] {
  return cls ? RESOURCE_QUOTE_ROUTES.filter((route) => route.class === cls) : RESOURCE_QUOTE_ROUTES;
}

export function resourceQuoteRoute(host: string): ResourceQuoteRoute | null {
  return RESOURCE_QUOTE_ROUTES.find((route) => route.host === host) ?? null;
}

export interface ResourceQuoteSummary {
  total: number;
  measured_on: string;
  classes: Record<ResourceQuoteClass, number>;
  /** path-diff + relative: the rows a reader should look at. */
  flagged: number;
  /** canonical-host + scheme: same path, different spelling of the same deployment. */
  notes: number;
  canonical_mapping_hosts: number;
  placeholder_hosts: number;
  no_resource_url_v1_body: number;
}

export function resourceQuoteSummary(): ResourceQuoteSummary {
  const classes = Object.fromEntries(RESOURCE_QUOTE_CLASSES.map((cls) => [cls, 0])) as Record<ResourceQuoteClass, number>;
  for (const route of RESOURCE_QUOTE_ROUTES) classes[route.class] += 1;
  const { summary } = RESOURCE_QUOTE_CAPTURE;
  return {
    total: RESOURCE_QUOTE_ROUTES.length,
    measured_on: RESOURCE_QUOTE_CAPTURE.measured_on,
    classes,
    flagged: classes["path-diff"] + classes.relative,
    notes: classes["canonical-host"] + classes.scheme,
    canonical_mapping_hosts: summary.canonical_mapping_hosts.length,
    placeholder_hosts: summary.placeholder_hosts.length,
    no_resource_url_v1_body: summary.no_resource_url_v1_body,
  };
}

/** One sentence per class for a person reading the board. */
export function resourceQuoteClassDescription(cls: ResourceQuoteClass): string {
  switch (cls) {
    case "same":
      return "the 402 quote names the URL we called";
    case "canonical-host":
      return "the same path on another host — the canonical deployment name, not a mismatch";
    case "scheme":
      return "the same host and path, quoted as http when we called https (or the reverse)";
    case "path-diff":
      return "the quote names a different path than the one we called";
    case "relative":
      return "the quote is a relative path, so there is no host to compare";
    case "no-resource-url":
      return "the 402 carried no resource.url (mostly v1-body challenges) — cannot be checked";
    case "identifier":
      return "the quote is a service name, not a URL or a path";
  }
}
