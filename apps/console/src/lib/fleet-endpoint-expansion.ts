/**
 * #1606 — 402board labels the fleet's 1,513 endpoints as documented endpoint lines.
 *
 * The committed JSON mirrors `docs/state/fleet-endpoint-expansion-2026-12-18.json` from the ops
 * tree (R574): 1,513 documented endpoint lines, 355 template lines, 4 enumerable templates
 * expanding to 18 + 457 + 20 + 140 = 635 concrete paths, 351 parameterised templates counted
 * once and not expanded, giving 2,144 concrete paths at 2026-12-18 with the 457-model input.
 *
 * #1625 — the 617 per-model routes in the same snapshot carry the live 402 probe, not the
 * `/v1/models` list price: all 617 answer 402, 600 amounts equal the list, 17 differ, and 20
 * name another model in the 402 description. The model count is a dated read (`readAt`), not a
 * stored constant, because llmmodels moved 456 -> 457 within 9h. `modelRoutePrice` is the only
 * price the card may print: it returns the 402 amount, never `listedPriceUsdc`.
 *
 * Nothing here reads the live catalogue or `/v1/models` at request time. The page reads this
 * dated snapshot; `scripts/check-fleet-sellers.mjs` fails when the date or the day's model
 * count is missing or stale.
 */
import generated from "@/lib/fleet-endpoint-expansion.generated.json";

export interface FleetExpansionRule {
  product: string;
  method: string;
  line: string;
  endpointLines: number;
  concretePaths: number;
  modelCount: number | null;
  input: string;
  url: string | null;
  readAt: string | null;
  syncHours: number | null;
}

export interface FleetParameterisedExample {
  product: string;
  line: string;
  endpointLines: number;
  concretePaths: number;
  expanded: false;
}

/**
 * One per-model route's live 402 probe (#1625, R592 2026-12-18).
 *
 * `amountUsdc` is what the 402 quote says; `listedPriceUsdc` is the `/v1/models` list price.
 * The board prints the 402 amount and never the list price where the two differ.
 */
export interface FleetModelRoute {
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

export interface FleetModelProbe {
  measuredOn: string;
  probedAt: string;
  finishedAt: string;
  source: string;
  method: string;
  routes: number;
  answer402: number;
  v2Header: number;
  amountMatchesList: number;
  amountDiffersFromList: number;
  descriptionNamesRequestedModel: number;
  descriptionNamesAnotherModel: number;
  byProduct: Record<string, { routes: number; answer402: number; amountMatchesList: number; amountDiffersFromList: number; descriptionNamesAnotherModel: number }>;
  payee: string;
  payees: string[];
  network: string;
  scheme: string;
}

export interface FleetEndpointExpansion {
  schema: string;
  row: number;
  sourceRow: number;
  measuredOn: string;
  readAt: string;
  catalog: {
    url: string;
    generatedAt: string;
    products: number;
    endpointLines: number;
    templateLines: number;
    templateProducts: number;
    nonTemplateLines: number;
    enumerableTemplateLines: number;
    parameterisedTemplateLines: number;
  };
  expansion: {
    linesCountedOnce: number;
    expansionPaths: number;
    concretePaths: number;
    rules: FleetExpansionRule[];
    parameterisedTemplates: number;
    parameterisedExamples: FleetParameterisedExample[];
  };
  modelCounts: {
    llmmodels: number;
    llmmedia: number;
    venicechat: number;
  };
  modelProbe: FleetModelProbe;
  modelRoutes: FleetModelRoute[];
  rule: string;
}

export const FLEET_ENDPOINT_EXPANSION = generated as FleetEndpointExpansion;

export const FLEET_MODEL_ROUTES: readonly FleetModelRoute[] = FLEET_ENDPOINT_EXPANSION.modelRoutes;

export const FLEET_MODEL_PROBE: FleetModelProbe = FLEET_ENDPOINT_EXPANSION.modelProbe;

/** USDC in the snapshot's shortest exact decimal form ($0.102, $0.004) — never rounded to a different amount. */
export function formatUsdcAmount(value: number): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  const plain = String(n);
  if (!/e/i.test(plain)) return `$${plain}`;
  // Only tiny micro-USDC amounts reach exponent notation; expand them without rounding.
  const [mantissa, exponentPart] = plain.split(/e/i);
  const exponent = Number(exponentPart);
  const digits = mantissa.replace(".", "").replace("-", "");
  const sign = n < 0 ? "-" : "";
  const zeros = "0".repeat(Math.max(0, Math.abs(exponent) - 1));
  return exponent < 0 ? `$${sign}0.${zeros}${digits}` : `$${sign}${digits}${"0".repeat(exponent)}`;
}

/**
 * The price the board prints for a per-model route: the live 402 amount, never the list price.
 * A route that differs from the list is marked, so the reader sees both the amount and the reason.
 */
export function modelRoutePrice(route: FleetModelRoute): { amount: string; marked: boolean; label: string } {
  if (route.amountDiffers) {
    return {
      amount: formatUsdcAmount(route.amountUsdc),
      marked: true,
      label: `402 amount differs from the list price (${formatUsdcAmount(route.listedPriceUsdc)})`,
    };
  }
  return { amount: formatUsdcAmount(route.amountUsdc), marked: false, label: "matches the list price" };
}

/** The named difference for the 17: the list price, then the live 402 amount it was quoted instead. */
export function modelRouteDifference(route: FleetModelRoute): string {
  return `listed ${formatUsdcAmount(route.listedPriceUsdc)} → 402 quotes ${formatUsdcAmount(route.amountUsdc)}`;
}

export interface FleetModelRouteSummary {
  routes: number;
  answer402: number;
  amountMatchesList: number;
  amountDiffers: number;
  namesAnotherModel: number;
  probeDates: string[];
  probeStatuses: number[];
  byProduct: Record<string, { routes: number; amountDiffers: number; namesAnotherModel: number }>;
}

export function fleetModelRouteSummary(routes: readonly FleetModelRoute[] = FLEET_MODEL_ROUTES): FleetModelRouteSummary {
  const byProduct: FleetModelRouteSummary["byProduct"] = {};
  for (const route of routes) {
    const row = (byProduct[route.product] ??= { routes: 0, amountDiffers: 0, namesAnotherModel: 0 });
    row.routes += 1;
    if (route.amountDiffers) row.amountDiffers += 1;
    if (!route.descriptionMatchesRequest) row.namesAnotherModel += 1;
  }
  return {
    routes: routes.length,
    answer402: routes.filter((route) => route.probeStatus === 402).length,
    amountMatchesList: routes.filter((route) => route.priceMatchesList).length,
    amountDiffers: routes.filter((route) => route.amountDiffers).length,
    namesAnotherModel: routes.filter((route) => !route.descriptionMatchesRequest).length,
    probeDates: [...new Set(routes.map((route) => route.probeDate))].sort(),
    probeStatuses: [...new Set(routes.map((route) => route.probeStatus))].sort((a, b) => a - b),
    byProduct,
  };
}

/** The 17 routes whose 402 amount differs from the list price, named for the board. */
export function fleetAmountDifferenceRoutes(routes: readonly FleetModelRoute[] = FLEET_MODEL_ROUTES): readonly FleetModelRoute[] {
  return routes.filter((route) => route.amountDiffers);
}

/** The 20 routes whose 402 description names another model, marked for the board. */
export function fleetMisnamedModelRoutes(routes: readonly FleetModelRoute[] = FLEET_MODEL_ROUTES): readonly FleetModelRoute[] {
  return routes.filter((route) => !route.descriptionMatchesRequest);
}

export function formatExpansionCount(value: number): string {
  return value.toLocaleString("en-US");
}
