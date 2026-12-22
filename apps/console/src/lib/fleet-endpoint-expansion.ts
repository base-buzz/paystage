/**
 * #1606 — 402board labels the fleet's 1,513 endpoints as documented endpoint lines.
 *
 * The committed JSON mirrors `docs/state/fleet-endpoint-expansion-2026-12-18.json` from the ops
 * tree (R574): 1,513 documented endpoint lines, 355 template lines, 4 enumerable templates
 * expanding to 18 + 457 + 20 + 140 = 635 concrete paths, 351 parameterised templates counted
 * once and not expanded, giving 2,144 concrete paths at 2026-12-18 with the 457-model input.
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
  rule: string;
}

export const FLEET_ENDPOINT_EXPANSION = generated as FleetEndpointExpansion;

export function formatExpansionCount(value: number): string {
  return value.toLocaleString("en-US");
}
