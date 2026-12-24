/**
 * #1699 — 402board per-model quote-identity reader: five labels and alias resolution.
 *
 * A per-model route is identity-checked in this order (R641):
 *   called id -> the seller's declared reference/alias -> same-family suffix/tier variant ->
 *   generic / no model named -> different base family (the only real `wrong model`).
 *
 * The labels are `match`, `alias`, `variant-diff`, `generic` and `different-family`.
 * Aliases are resolved only from a map the seller publishes: Taifoon's `/v1/models` catalog
 * `reference_model` (id -> reference_model) and Telnyx's documented route -> `/v1/models` id
 * map. A suffix strip never invents an alias.
 *
 * The fleet's 20 "wrong model" quotes are all same-family variant/suffix differences
 * (`:tee` -> `:batch`, `-pro` -> base, `-lite`, `-nano`, `-preview`) and are labelled
 * `variant-diff`, not `different-family`. The `/upto` resource path Telnyx quotes near a
 * model's max_tokens is a path form, normalised before comparing paths.
 *
 * Inputs are dated snapshots: the fleet's 617 model routes in
 * `fleet-endpoint-expansion.generated.json` (R592, 2026-12-18) and the non-fleet per-model
 * probes + published alias maps in `model-quote-identity.generated.json` (R623/R641,
 * 2026-12-19). Nothing here probes the live network at request time.
 */
import fleetGenerated from "@/lib/fleet-endpoint-expansion.generated.json";
import identityGenerated from "@/lib/model-quote-identity.generated.json";

export type ModelQuoteClass = "match" | "alias" | "variant-diff" | "generic" | "different-family";

export const MODEL_QUOTE_CLASSES: readonly ModelQuoteClass[] = [
  "match",
  "alias",
  "variant-diff",
  "generic",
  "different-family",
];

export type DeclaredAliasSource = "reference_model" | "route-model-map";

export interface ModelQuoteIdentityInput {
  calledId: string;
  /** The seller's declared reference/alias (Taifoon `reference_model` or Telnyx route→model map), else null. */
  declaredAlias?: string | null;
  quoteDescription?: string | null;
  /**
   * Optional already-extracted quoted model id (the fleet snapshot carries `descriptionModel`).
   * When omitted the model is extracted from `quoteDescription`. Pass `null` to force `generic`.
   */
  quotedModel?: string | null;
  calledUrl?: string | null;
  resourceUrl?: string | null;
}

export interface ModelQuoteIdentityResult {
  class: ModelQuoteClass;
  called_id: string;
  declared_alias: string | null;
  quoted_model: string | null;
  description: string | null;
  called_url: string | null;
  resource_url: string | null;
  called_path: string | null;
  resource_path: string | null;
  path_matches: boolean | null;
  /** True when the quote's `/upto` path suffix was stripped before comparing paths. */
  upto_normalized: boolean;
  path_form: "same" | "upto" | "mismatch" | "unknown";
  /** True when the quoted model is the called model or a same-family/variant of it (or of its alias). */
  same_family: boolean;
  /** Still worth flagging (variant-diff or different-family); alias/generic/match are not. */
  flagged: boolean;
  /** True only for a different base family; `variant-diff` is never called wrong-model. */
  wrong_model: boolean;
}

const VARIANT_SUFFIXES = new Set([
  "pro",
  "lite",
  "nano",
  "mini",
  "small",
  "medium",
  "large",
  "flash",
  "preview",
  "base",
  "free",
  "batch",
  "tee",
  "max",
  "long",
  "thinking",
  "turbo",
  "exp",
  "beta",
  "reasoning",
  "chat",
  "instruct",
  "it",
  "latest",
  "vision",
  "air",
  "oss",
  "coder",
]);

const GENERIC_DESCRIPTION_PATTERNS = [
  /^openai-compatible llm chat completions api by taifoon/i,
  /^single-model (price|capability) lookup/i,
  /^openai-compatible chat completions/i,
];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Lower-case alphanumeric compact form, used for prose-name detection in descriptions. */
function compact(value: string): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function tokens(value: string): string[] {
  return String(value ?? "")
    .toLowerCase()
    .trim()
    .replace(/^[~`"'([{]+/, "")
    .replace(/[`"')\]},.;:]+$/, "")
    .replace(/[._\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .filter(Boolean);
}

function collapseDuplicateTrailingNumber(parts: string[]): string[] {
  const out = [...parts];
  while (out.length >= 2 && /^\d+$/.test(out[out.length - 1]) && out[out.length - 1] === out[out.length - 2]) {
    out.pop();
  }
  return out;
}

function splitModelId(id: string): { modelPart: string; channels: string[] } {
  const raw = String(id ?? "").trim().toLowerCase();
  const colonIndex = raw.indexOf(":");
  const body = colonIndex === -1 ? raw : raw.slice(0, colonIndex);
  const channels = colonIndex === -1 ? [] : raw.slice(colonIndex + 1).split(":").map((part) => part.trim()).filter(Boolean);
  const slashIndex = body.lastIndexOf("/");
  const modelPart = slashIndex === -1 ? body : body.slice(slashIndex + 1);
  return { modelPart, channels };
}

function modelTokens(id: string): string[] {
  const { modelPart } = splitModelId(id);
  return tokens(modelPart);
}

function channelTokens(id: string): string[] {
  return splitModelId(id).channels.flatMap((channel) => tokens(channel));
}

/** Full normalised model key (model tokens + channel/tier tokens), vendor-insensitive. */
function fullModelKey(id: string): string {
  const model = modelTokens(id);
  const channels = channelTokens(id);
  return `${model.join("-")}|${channels.join(",")}`;
}

/** Base-family tokens: channel stripped, variant/tier/date suffixes stripped, vendor-insensitive. */
function familyTokens(id: string): string[] {
  let parts = collapseDuplicateTrailingNumber(modelTokens(id));
  if (parts[0] === "meta" && parts[1] === "llama") parts = parts.slice(1);
  const out = [...parts];
  while (out.length > 1) {
    const last = out[out.length - 1];
    const isVariant = VARIANT_SUFFIXES.has(last);
    const isDateCode = /^\d{3,4}$/.test(last) && last.length >= 3;
    const isVNumber = /^v\d+$/.test(last);
    if (!isVariant && !isDateCode && !isVNumber) break;
    out.pop();
  }
  return collapseDuplicateTrailingNumber(out);
}

function isPrefix(short: string[], long: string[]): boolean {
  if (short.length === 0 || short.length > long.length) return false;
  return short.every((token, index) => token === long[index]);
}

/** Same base model family (variant/tier/version suffixes ignored). */
export function sameModelFamily(left: string, right: string): boolean {
  const a = familyTokens(left);
  const b = familyTokens(right);
  if (a.length === 0 || b.length === 0) return false;
  return a.join("-") === b.join("-");
}

/** Same called/declared model id after vendor/case/separator normalisation (channels preserved). */
export function sameExactModel(left: string, right: string): boolean {
  return fullModelKey(left) === fullModelKey(right);
}

/** Does the quote name the seller's declared reference/alias? Allows a reference to omit a suffix. */
export function quoteNamesDeclaredAlias(declaredAlias: string, quotedModel: string): boolean {
  if (sameExactModel(declaredAlias, quotedModel)) return true;
  const alias = familyTokens(declaredAlias);
  const quoted = familyTokens(quotedModel);
  if (alias.length === 0 || quoted.length === 0) return false;
  if (alias.join("-") === quoted.join("-")) return true;
  return isPrefix(alias, quoted) || isPrefix(quoted, alias);
}

/**
 * Extract the model id a 402 quote's description names. Returns null for a generic description
 * ("OpenAI-compatible LLM chat completions API by Taifoon…", "Single-model price lookup…") or
 * when no model id is named. Prose names are only resolved when the seller's declared alias
 * names exactly that model; an alias whose variant suffix is missing from the prose stays
 * model-less (`generic`), not a false match.
 */
export function extractQuotedModel(
  description: string | null | undefined,
  { calledId = "", declaredAlias = null }: { calledId?: string; declaredAlias?: string | null } = {},
): string | null {
  const text = String(description ?? "").trim();
  if (text === "") return null;
  if (GENERIC_DESCRIPTION_PATTERNS.some((pattern) => pattern.test(text))) return null;

  const withoutUrls = text.replace(/https?:\/\/\S+/gi, " ");
  const canonical = withoutUrls.match(/~?[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*/);
  if (canonical) {
    const model = canonical[0].replace(/[.,;:)\]}]+$/g, "");
    if (model.includes("/")) return model;
  }

  const compactText = compact(withoutUrls);
  if (declaredAlias) {
    const { modelPart } = splitModelId(declaredAlias);
    const needle = compact(modelPart);
    if (needle.length >= 3 && compactText.includes(needle)) return declaredAlias;
  }
  if (calledId) {
    const { modelPart } = splitModelId(calledId);
    const needle = compact(modelPart);
    if (needle.length >= 3 && compactText.includes(needle)) return calledId;
  }
  return null;
}

/** Normalise a path for quote comparison: strip query/hash, trailing slash and the `/upto` suffix. */
export function normalizeModelQuotePath(value: string | null | undefined): string {
  let path = String(value ?? "");
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      /* fall through with the raw string */
    }
  }
  path = path.split(/[?#]/, 1)[0] ?? "";
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/\/+$/, "") || "/";
  if (path.endsWith("/upto")) path = path.slice(0, -"/upto".length) || "/";
  return path;
}

function parsePath(value: string | null | undefined): string | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  try {
    return new URL(String(value)).pathname;
  } catch {
    return String(value).split(/[?#]/, 1)[0] || "/";
  }
}

/** Classify one per-model route's 402 quote identity. Pure and deterministic. */
export function classifyModelQuoteIdentity(input: ModelQuoteIdentityInput): ModelQuoteIdentityResult {
  const calledId = String(input.calledId ?? "").trim();
  const declaredAlias = input.declaredAlias && input.declaredAlias.trim() !== "" ? input.declaredAlias.trim() : null;
  const description = input.quoteDescription ?? null;
  const quotedModel =
    input.quotedModel !== undefined
      ? input.quotedModel && input.quotedModel.trim() !== ""
        ? input.quotedModel.trim()
        : null
      : extractQuotedModel(description, { calledId, declaredAlias });

  let cls: ModelQuoteClass;
  let sameFamily = false;
  if (quotedModel === null) {
    cls = "generic";
  } else {
    const aliasNamed = declaredAlias !== null && quoteNamesDeclaredAlias(declaredAlias, quotedModel);
    const aliasFamily = declaredAlias !== null && sameModelFamily(declaredAlias, quotedModel);
    const calledExact = sameExactModel(calledId, quotedModel);
    const calledFamily = sameModelFamily(calledId, quotedModel);
    sameFamily = aliasNamed || aliasFamily || calledExact || calledFamily;
    if (aliasNamed || aliasFamily) {
      cls = "alias";
    } else if (calledExact) {
      cls = "match";
    } else if (calledFamily) {
      cls = "variant-diff";
    } else {
      cls = "different-family";
    }
  }

  const calledPath = parsePath(input.calledUrl);
  const resourcePath = parsePath(input.resourceUrl);
  const uptoNormalized = resourcePath !== null && resourcePath.replace(/\/+$/, "").endsWith("/upto");
  const pathMatches =
    calledPath !== null && resourcePath !== null
      ? normalizeModelQuotePath(calledPath) === normalizeModelQuotePath(resourcePath)
      : null;
  const pathForm: ModelQuoteIdentityResult["path_form"] =
    pathMatches === null ? "unknown" : pathMatches ? (uptoNormalized ? "upto" : "same") : "mismatch";

  return {
    class: cls,
    called_id: calledId,
    declared_alias: declaredAlias,
    quoted_model: quotedModel,
    description,
    called_url: input.calledUrl ?? null,
    resource_url: input.resourceUrl ?? null,
    called_path: calledPath,
    resource_path: resourcePath,
    path_matches: pathMatches,
    upto_normalized: uptoNormalized && pathMatches === true,
    path_form: pathForm,
    same_family: sameFamily,
    flagged: cls === "variant-diff" || cls === "different-family",
    wrong_model: cls === "different-family",
  };
}

interface AliasEntry {
  id?: string;
  route?: string;
  reference_model?: string;
  model?: string;
  name?: string | null;
  status?: number;
}

interface ModelQuoteIdentitySnapshot {
  schema: string;
  row: number;
  measured_on: string;
  scope: string;
  sources: Record<string, string>;
  alias_maps: {
    taifoon: { seller: "taifoon"; source: string; field: string; catalog_entries: number; entries: AliasEntry[] };
    telnyx: { seller: "telnyx"; source: string; field: string; catalog_entries: number; entries: AliasEntry[] };
  };
  routes: Array<{
    seller: "taifoon" | "telnyx" | "modelprices";
    host: string;
    method: string;
    called_id: string;
    called_url: string;
    resource_url: string | null;
    upto: boolean;
    status: number;
    description: string | null;
    probed_on: string;
    source: string;
  }>;
}

interface FleetModelRoute {
  product: string;
  endpoint: string;
  model: string;
  listedPriceUsdc: number;
  amountUsdc: number;
  priceMatchesList: boolean;
  amountDiffers: boolean;
  probeStatus: number;
  probeDate: string;
  paymentRequiredHeader: boolean;
  schema: number | null;
  scheme: string | null;
  network: string | null;
  payTo: string | null;
  resourceUrl: string;
  descriptionModel: string | null;
  descriptionMatchesRequest: boolean;
  misrouted: boolean;
  resourceDescription: string | null;
}

export const MODEL_QUOTE_IDENTITY_SNAPSHOT = identityGenerated as unknown as ModelQuoteIdentitySnapshot;

export const MODEL_ALIAS_MAPS = MODEL_QUOTE_IDENTITY_SNAPSHOT.alias_maps;

const TAIFOON_ALIASES = new Map<string, string>();
for (const entry of MODEL_ALIAS_MAPS.taifoon.entries) {
  if (entry.id && entry.reference_model) TAIFOON_ALIASES.set(entry.id, entry.reference_model);
}
const TELNYX_ALIASES = new Map<string, string>();
for (const entry of MODEL_ALIAS_MAPS.telnyx.entries) {
  if (entry.route && entry.model) TELNYX_ALIASES.set(entry.route, entry.model);
}

/** The seller's published alias map value for a called id, or null when the seller publishes no entry. */
export function declaredAliasFor(seller: string, calledId: string): string | null {
  if (seller === "taifoon") return TAIFOON_ALIASES.get(calledId) ?? null;
  if (seller === "telnyx") return TELNYX_ALIASES.get(calledId) ?? null;
  return null;
}

export function declaredAliasSourceFor(seller: string, calledId: string): DeclaredAliasSource | null {
  if (seller === "taifoon" && TAIFOON_ALIASES.has(calledId)) return "reference_model";
  if (seller === "telnyx" && TELNYX_ALIASES.has(calledId)) return "route-model-map";
  return null;
}

export interface ModelQuoteIdentityRoute extends ModelQuoteIdentityResult {
  seller: "fleet" | "taifoon" | "telnyx" | "modelprices";
  host: string;
  product: string | null;
  method: string;
  declared_alias_source: DeclaredAliasSource | null;
  status: number;
  probed_on: string;
  upto: boolean;
  /** The 402 quote's path form on its own (before normalisation): `upto` or as called. */
  quote_path_form: "same" | "upto" | "mismatch" | "unknown";
}

const FLEET_HOSTS: Record<string, string> = {
  llmmodels: "llmmodels.kopachelli.workers.dev",
  llmmedia: "llmmedia.kopachelli.workers.dev",
  venicechat: "venicechat.kopachelli.workers.dev",
};

function buildRoutes(): ModelQuoteIdentityRoute[] {
  const fleetRoutes =
    (fleetGenerated as unknown as { modelRoutes?: FleetModelRoute[] }).modelRoutes ?? [];
  const out: ModelQuoteIdentityRoute[] = [];
  for (const route of fleetRoutes) {
    const identity = classifyModelQuoteIdentity({
      calledId: route.model,
      declaredAlias: null,
      quoteDescription: route.resourceDescription,
      quotedModel: route.descriptionModel,
      calledUrl: route.resourceUrl,
      resourceUrl: route.resourceUrl,
    });
    out.push({
      ...identity,
      seller: "fleet",
      host: FLEET_HOSTS[route.product] ?? route.product,
      product: route.product,
      method: "POST",
      declared_alias_source: null,
      status: route.probeStatus,
      probed_on: route.probeDate,
      upto: false,
      quote_path_form: identity.path_form,
    });
  }
  for (const route of MODEL_QUOTE_IDENTITY_SNAPSHOT.routes) {
    const declaredAlias = declaredAliasFor(route.seller, route.called_id);
    const identity = classifyModelQuoteIdentity({
      calledId: route.called_id,
      declaredAlias,
      quoteDescription: route.description,
      calledUrl: route.called_url,
      resourceUrl: route.resource_url,
    });
    out.push({
      ...identity,
      seller: route.seller,
      host: route.host,
      product: null,
      method: route.method,
      declared_alias_source: declaredAliasSourceFor(route.seller, route.called_id),
      status: route.status,
      probed_on: route.probed_on,
      upto: route.upto,
      quote_path_form: identity.path_form,
    });
  }
  return out;
}

export const MODEL_QUOTE_IDENTITY_ROUTES: readonly ModelQuoteIdentityRoute[] = buildRoutes();

export function modelQuoteIdentityRoutes(): readonly ModelQuoteIdentityRoute[] {
  return MODEL_QUOTE_IDENTITY_ROUTES;
}

export function modelQuoteIdentityRows(seller?: ModelQuoteIdentityRoute["seller"]): readonly ModelQuoteIdentityRoute[] {
  return seller ? MODEL_QUOTE_IDENTITY_ROUTES.filter((route) => route.seller === seller) : MODEL_QUOTE_IDENTITY_ROUTES;
}

export function modelQuoteIdentityRoute(seller: string, calledId: string): ModelQuoteIdentityRoute | null {
  return (
    MODEL_QUOTE_IDENTITY_ROUTES.find((route) => route.seller === seller && route.called_id === calledId) ?? null
  );
}

function emptyClasses(): Record<ModelQuoteClass, number> {
  return { match: 0, alias: 0, "variant-diff": 0, generic: 0, "different-family": 0 };
}

export interface ModelQuoteIdentitySellerSummary {
  routes: number;
  classes: Record<ModelQuoteClass, number>;
  /** Distinct called ids the seller's published map resolves (alias route names). */
  alias_names: number;
  /** Rows that carry a declared_alias from the seller's map. */
  declared_alias_rows: number;
}

export interface ModelQuoteIdentitySummary {
  total: number;
  measured_on: string;
  classes: Record<ModelQuoteClass, number>;
  sellers: Record<"fleet" | "taifoon" | "telnyx" | "modelprices", ModelQuoteIdentitySellerSummary>;
  alias_names: { taifoon: number; telnyx: number; total: number };
  upto_normalized_rows: number;
  path_mismatches: number;
}

export function modelQuoteIdentitySummary(): ModelQuoteIdentitySummary {
  const classes = emptyClasses();
  const sellers: ModelQuoteIdentitySummary["sellers"] = {
    fleet: { routes: 0, classes: emptyClasses(), alias_names: 0, declared_alias_rows: 0 },
    taifoon: { routes: 0, classes: emptyClasses(), alias_names: 0, declared_alias_rows: 0 },
    telnyx: { routes: 0, classes: emptyClasses(), alias_names: 0, declared_alias_rows: 0 },
    modelprices: { routes: 0, classes: emptyClasses(), alias_names: 0, declared_alias_rows: 0 },
  };
  const aliasNames: Record<"fleet" | "taifoon" | "telnyx" | "modelprices", Set<string>> = {
    fleet: new Set(),
    taifoon: new Set(),
    telnyx: new Set(),
    modelprices: new Set(),
  };
  let uptoNormalized = 0;
  let pathMismatches = 0;
  for (const route of MODEL_QUOTE_IDENTITY_ROUTES) {
    classes[route.class] += 1;
    sellers[route.seller].routes += 1;
    sellers[route.seller].classes[route.class] += 1;
    if (route.declared_alias !== null) {
      sellers[route.seller].declared_alias_rows += 1;
      aliasNames[route.seller].add(route.called_id);
    }
    if (route.upto_normalized) uptoNormalized += 1;
    if (route.path_matches === false) pathMismatches += 1;
  }
  for (const seller of ["fleet", "taifoon", "telnyx", "modelprices"] as const) {
    sellers[seller].alias_names = aliasNames[seller].size;
  }
  return {
    total: MODEL_QUOTE_IDENTITY_ROUTES.length,
    measured_on: MODEL_QUOTE_IDENTITY_SNAPSHOT.measured_on,
    classes,
    sellers,
    alias_names: {
      taifoon: sellers.taifoon.alias_names,
      telnyx: sellers.telnyx.alias_names,
      total: sellers.taifoon.alias_names + sellers.telnyx.alias_names,
    },
    upto_normalized_rows: uptoNormalized,
    path_mismatches: pathMismatches,
  };
}

/** One sentence per class for a person reading the board. */
export function modelQuoteClassDescription(cls: ModelQuoteClass): string {
  switch (cls) {
    case "match":
      return "the quote names the called model id";
    case "alias":
      return "the seller's published map resolves the called id to a reference model, and the quote names it";
    case "variant-diff":
      return "the quote names a same-family variant/tier/channel of the called model — flagged, not a different model";
    case "generic":
      return "the quote description names no model (a generic API/endpoint description)";
    case "different-family":
      return "the quote names a different base model family";
  }
}
