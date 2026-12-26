/**
 * Data-resident hosted handlers (#2091).
 *
 * A `dataset:<id>` handler owns a stored snapshot and a query over it. It is the answer to shapes the upstream does
 * not serve as a small parameterised fetch: the OFAC watchlist is a 5.87 MB CSV with no `?name=` API and no copy
 * inside the 64 KB reply cap, so the handler loads the committed list and matches server-side. Every `dataset:`
 * handler is refused at registration unless its id is in this registry, and serving one never calls `fetch`.
 */
import {
  MAX_NAME_LENGTH,
  loadOfacWatchlist,
  screenOfacWatchlist,
  WATCHLIST_DATASET_ID,
} from "./datasets/ofac-watchlist";
import type { HostedHandlerResult } from "./hosted-handlers";

export const DATASET_IDS = [WATCHLIST_DATASET_ID] as const;
export type DatasetId = (typeof DATASET_IDS)[number];

export function isKnownDatasetId(value: string): value is DatasetId {
  return (DATASET_IDS as readonly string[]).includes(value);
}

export function datasetIdsLabel(): string {
  return DATASET_IDS.join(", ");
}

export type DatasetHandler = `dataset:${DatasetId}`;

/** Validate a `dataset:<id>` handler for registration. Only ids in the stored-dataset registry are accepted. */
export function parseDatasetHandler(raw: string): { ok: true; handler: DatasetHandler } | { ok: false; reason: string } {
  const text = raw.trim();
  const id = text.slice("dataset:".length);
  if (!isKnownDatasetId(id)) {
    return { ok: false, reason: `dataset: must name a stored dataset (${datasetIdsLabel()})` };
  }
  return { ok: true, handler: `dataset:${id}` };
}

/** One-line contract description for a listing; copied from the handler's own stated contract. */
export function describeDatasetHandler(handler: string): string {
  const id = handler.slice("dataset:".length);
  if (id === WATCHLIST_DATASET_ID) {
    return "matches ?name=<string> against the stored OFAC SDN list (public-domain snapshot; exact then fuzzy; aliases and programs included; no per-call fetch)";
  }
  return `serves the stored dataset ${JSON.stringify(id)}`;
}

function nameFromRequest(request: Request, body: string): { ok: true; name: string } | { ok: false; detail: string } {
  const url = new URL(request.url);
  const queryName = url.searchParams.get("name");
  if (queryName !== null) return { ok: true, name: queryName };
  if (body.trim()) {
    try {
      const parsed = JSON.parse(body) as unknown;
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        const candidate = (parsed as Record<string, unknown>).name;
        if (typeof candidate === "string") return { ok: true, name: candidate };
      }
    } catch {
      return { ok: false, detail: "the request body is not JSON" };
    }
  }
  return { ok: false, detail: "pass ?name=<person or entity name>" };
}

/** Run a registered `dataset:<id>` handler. No network call is made on this path. */
export async function runDatasetHandler(
  handler: string,
  request: Request,
  body = "",
): Promise<HostedHandlerResult> {
  const id = handler.slice("dataset:".length);
  if (!isKnownDatasetId(id)) {
    return {
      status: 500,
      body: { handler: "dataset", error: `the registered dataset ${JSON.stringify(id)} is not known` },
    };
  }

  const asked = nameFromRequest(request, body);
  if (!asked.ok) {
    return { status: 400, body: { handler: "dataset", error: "dataset_name_required", detail: asked.detail } };
  }
  const name = asked.name.trim();
  if (name.length === 0) {
    return {
      status: 400,
      body: { handler: "dataset", error: "dataset_name_required", detail: "`name` must not be empty" },
    };
  }
  if (name.length > MAX_NAME_LENGTH) {
    return {
      status: 400,
      body: {
        handler: "dataset",
        error: "dataset_name_invalid",
        detail: `\`name\` is ${name.length} characters; this dataset accepts up to ${MAX_NAME_LENGTH}`,
      },
    };
  }

  if (id === WATCHLIST_DATASET_ID) {
    let dataset;
    try {
      dataset = await loadOfacWatchlist();
    } catch (error) {
      return {
        status: 503,
        body: {
          handler: "dataset",
          error: "dataset_unavailable",
          detail: error instanceof Error ? error.message : "the stored OFAC watchlist could not be read",
        },
      };
    }
    return { status: 200, body: screenOfacWatchlist(dataset, name) };
  }

  return { status: 500, body: { handler: "dataset", error: `the registered dataset ${JSON.stringify(id)} has no runner` } };
}
