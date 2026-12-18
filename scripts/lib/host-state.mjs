/**
 * Host state from a root probe, a discovery-file probe and the resources the discovery file lists (#1379).
 *
 * A root 404 is a property of the root, not a dead seller: 342 of the 698 root-404 hosts in the
 * 2026-12-16 capture publish a `/.well-known/x402` discovery file. But a discovery file on its own is
 * not a live seller either — a resource in it has to answer 402. The states are:
 *
 *   live               root 404, discovery file 200, and at least one listed resource answered 402
 *                      (the row carries the count of its 402 resources)
 *   discovery-only     root 404, discovery file 200, resources probed and none answered 402
 *                      (all 404/405 and other non-402s), or the discovery file lists no resources
 *   discovery-unprobed root 404, discovery file 200 and resources listed, but none probed in the sample
 *   dead               root 404 and no discovery file (`/.well-known/x402` answered 404)
 *   unknown            root 404 and the discovery file answered something else or did not answer
 *
 * The row also carries the host-level payee record (#1404) folded from its 402 routes by
 * `scripts/lib/atlas-402-record.mjs`: the zero address is never a payee, one payee is recorded once
 * with its sample count, and `multiPayee` flips only on a second distinct payTo across routes.
 *
 * Pure: no I/O, no network, no clock. The probe writes the snapshot, the generator reads it, and the
 * guard re-derives every row and count from the same functions.
 */
import { aggregateHostPayee } from "./atlas-402-record.mjs";

export const HOST_LIVENESS_SCHEMA = "paystage-host-liveness-probe/v1";
export const HOST_LIVENESS_VIEW_SCHEMA = "paystage-host-liveness/v1";

export const PAYEE_RECORD_DEFINITION =
  "A 402 whose accepts[].payTo is the zero address is refused and labelled payTo: zero, never recorded as a payee. " +
  "A host's payee is recorded once with its sample count (the sampled routes that named a payTo); a second distinct payTo " +
  "across routes flips multiPayee, and one route alone never does.";

export const ROOT_PATH = "/";
export const DISCOVERY_PATH = "/.well-known/x402";
export const ROOT_URL_TEMPLATE = "https://<host>/";
export const DISCOVERY_URL_TEMPLATE = "https://<host>/.well-known/x402";

export const HOST_STATES = Object.freeze({
  LIVE: "live",
  DISCOVERY_ONLY: "discovery-only",
  DISCOVERY_UNPROBED: "discovery-unprobed",
  DEAD: "dead",
  UNKNOWN: "unknown",
});

/** Display order: the live class first, then the classes that are not live. */
export const HOST_STATE_ORDER = Object.freeze([
  HOST_STATES.LIVE,
  HOST_STATES.DISCOVERY_ONLY,
  HOST_STATES.DISCOVERY_UNPROBED,
  HOST_STATES.DEAD,
  HOST_STATES.UNKNOWN,
]);

export const HOST_STATE_DEFINITIONS = Object.freeze({
  live: "Root 404, the discovery file answered 200, and at least one listed resource answered 402. The row carries the count of its 402 resources.",
  "discovery-only": "Root 404 and the discovery file answered 200, but none of its probed resources answered 402 (404/405 or other non-402 answers), or the file lists no resources. A discovery file alone is not a live seller.",
  "discovery-unprobed": "Root 404 and the discovery file answered 200 with resources listed, but none of its resources were in the dated probe sample. Not counted live and not counted dead.",
  dead: "Root 404 and no discovery file: https://<host>/.well-known/x402 answered 404.",
  unknown: "Root 404 and the discovery file answered something other than 200 or 404, or did not answer. Not counted live or dead.",
});

/** The sentence every page of this view repeats: the exact URLs measured, and that no payment was made. */
export const PROBED_URL_SENTENCE =
  "Each host's root was probed at https://<host>/, its discovery file at https://<host>/.well-known/x402, " +
  "and the resource URLs that file lists with GET; no payment was made.";

const RESOURCE_FIELD_NAMES = ["url", "resource", "endpoint"];

/** Lower-case a hostname and tolerate a pasted URL; keep a port when the host declares one. */
export function normalizeHost(input) {
  const trimmed = String(input ?? "").trim();
  if (trimmed === "") return "";
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withScheme);
    return url.host.toLowerCase();
  } catch {
    return trimmed.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
  }
}

export function rootUrl(host) {
  return `https://${normalizeHost(host)}${ROOT_PATH}`;
}

export function discoveryUrl(host) {
  return `https://${normalizeHost(host)}${DISCOVERY_PATH}`;
}

function statusOf(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Read the resource URLs out of an x402 discovery manifest, resolving relative paths against the origin. */
export function extractManifestResources(manifest, host) {
  const origin = `https://${normalizeHost(host)}`;
  const list = Array.isArray(manifest?.resources)
    ? manifest.resources
    : Array.isArray(manifest?.items)
      ? manifest.items
      : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    let raw = null;
    let method = null;
    if (typeof item === "string") {
      const s = item.trim();
      if (s === "") continue;
      const methodMatch = /^([A-Z]+)\s+(\S+)$/.exec(s);
      if (methodMatch) {
        method = methodMatch[1].toUpperCase();
        raw = methodMatch[2];
      } else {
        raw = s;
      }
    } else if (item && typeof item === "object") {
      for (const field of RESOURCE_FIELD_NAMES) {
        if (typeof item[field] === "string" && item[field].trim() !== "") {
          raw = item[field].trim();
          break;
        }
      }
      for (const field of ["method", "httpMethod"]) {
        if (typeof item[field] === "string" && item[field].trim() !== "") {
          method = item[field].trim().toUpperCase();
          break;
        }
      }
    }
    if (!raw) continue;
    let resolved;
    try {
      resolved = new URL(raw, `${origin}/`).toString();
    } catch {
      continue;
    }
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    out.push(method ? { url: resolved, method } : { url: resolved });
  }
  return out;
}

function statusList(resources) {
  const counts = new Map();
  for (const resource of resources) {
    const label = resource.status === null ? "no answer" : String(resource.status);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([status, count]) => (count === 1 ? status : `${status} ×${count}`))
    .join(", ");
}

/**
 * Classify one host from its root status, discovery status and resource probes. The row's `live` flag is
 * true only when a 402 was observed (root or a resource in the discovery file); a discovery file alone is
 * `discovery-only`, not live.
 */
export function classifyHostState(input = {}) {
  const host = normalizeHost(input.host);
  if (host === "") throw new Error("host-state: a row needs a host");
  const rootStatus = statusOf(input.rootStatus);
  const discoveryStatus = statusOf(input.discoveryStatus);
  const resources = Array.isArray(input.resources)
    ? input.resources
        .filter((row) => row && typeof row === "object")
        .map((row) => {
          let url = "";
          for (const field of RESOURCE_FIELD_NAMES) {
            if (typeof row[field] === "string" && row[field].trim() !== "") {
              url = row[field].trim();
              break;
            }
          }
          const record = { url, status: statusOf(row.status) };
          if (typeof row.method === "string") record.method = row.method;
          if (typeof row.error === "string" || row.error === null) record.error = row.error ?? null;
          if (row.payTo !== undefined) record.payTo = row.payTo;
          if (Array.isArray(row.payees)) record.payees = [...row.payees];
          if (row.payToLabel !== undefined) record.payToLabel = row.payToLabel;
          if (row.zeroPayTo === true) record.zeroPayTo = true;
          if (row.challengeVersion !== undefined) record.challengeVersion = row.challengeVersion;
          if (row.challengeSource !== undefined) record.challengeSource = row.challengeSource;
          return record;
        })
    : [];
  const resourcesProbed = resources.length;
  const resourcesTotal = Number.isFinite(input.resourcesTotal)
    ? Math.max(0, Number(input.resourcesTotal))
    : resourcesProbed;
  const root = rootUrl(host);
  const discovery = discoveryUrl(host);
  const payeeRecord = aggregateHostPayee(resources);
  const base = {
    host,
    rootStatus,
    discoveryStatus,
    resourcesProbed,
    resourcesTotal,
    rootUrl: root,
    discoveryUrl: discovery,
    ...payeeRecord,
  };

  if (rootStatus === null) {
    return {
      ...base,
      state: HOST_STATES.UNKNOWN,
      live: false,
      resourceCount: 0,
      probedUrl: root,
      probedUrls: [],
      reason: "the root probe did not answer",
    };
  }

  if (rootStatus !== 404) {
    const rootAlive = (rootStatus >= 200 && rootStatus < 300) || rootStatus === 402;
    return {
      ...base,
      state: rootAlive ? HOST_STATES.LIVE : HOST_STATES.UNKNOWN,
      live: rootAlive,
      resourceCount: 0,
      probedUrl: root,
      probedUrls: [],
      reason: rootAlive
        ? `root answered ${rootStatus}`
        : `root answered ${rootStatus}; neither live nor a root 404`,
    };
  }

  if (rootStatus === 404 && discoveryStatus === 200) {
    const paid = resources.filter((resource) => resource.status === 402);
    if (paid.length > 0) {
      const probedUrls = paid.map((resource) => resource.url).filter(Boolean);
      return {
        ...base,
        state: HOST_STATES.LIVE,
        live: true,
        resourceCount: paid.length,
        probedUrl: probedUrls[0] ?? discovery,
        probedUrls,
        reason:
          `root 404; discovery file answered 200; ${paid.length} of ${resourcesProbed} probed ` +
          `resource${resourcesProbed === 1 ? "" : "s"} answered 402`,
      };
    }
    if (resourcesProbed > 0) {
      return {
        ...base,
        state: HOST_STATES.DISCOVERY_ONLY,
        live: false,
        resourceCount: 0,
        probedUrl: resources[0]?.url || discovery,
        probedUrls: [],
        reason:
          `root 404; discovery file answered 200; its ${resourcesProbed} probed ` +
          `resource${resourcesProbed === 1 ? "" : "s"} answered ${statusList(resources)} — none answered 402`,
      };
    }
    if (resourcesTotal > 0) {
      return {
        ...base,
        state: HOST_STATES.DISCOVERY_UNPROBED,
        live: false,
        resourceCount: 0,
        probedUrl: discovery,
        probedUrls: [],
        reason: `root 404; discovery file lists ${resourcesTotal} resource${resourcesTotal === 1 ? "" : "s"}; none probed in this sample — not counted live`,
      };
    }
    return {
      ...base,
      state: HOST_STATES.DISCOVERY_ONLY,
      live: false,
      resourceCount: 0,
      probedUrl: discovery,
      probedUrls: [],
      reason: "root 404; discovery file answered 200 and lists no resources — discovery-only, not live",
    };
  }

  if (discoveryStatus === 404) {
    return {
      ...base,
      state: HOST_STATES.DEAD,
      live: false,
      resourceCount: 0,
      probedUrl: discovery,
      probedUrls: [],
      reason: "root 404 and no discovery file: /.well-known/x402 answered 404",
    };
  }

  return {
    ...base,
    state: HOST_STATES.UNKNOWN,
    live: false,
    resourceCount: 0,
    probedUrl: discovery,
    probedUrls: [],
    reason:
      discoveryStatus === null || discoveryStatus === 0
        ? "root 404 and the discovery file did not answer — not confirmed dead"
        : `root 404 and the discovery file answered ${discoveryStatus} — not confirmed dead`,
  };
}

/** Count the states from the classified rows; one place for every published state total. */
export function summarizeHostStates(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const counts = Object.fromEntries(HOST_STATE_ORDER.map((state) => [state, 0]));
  let resourcesProbed = 0;
  let resources402 = 0;
  let resourcesListed = 0;
  let sampleHosts = 0;
  let hostsWithPayee = 0;
  let multiPayeeHosts = 0;
  let payeeSamples = 0;
  let zeroPayToRoutes = 0;
  for (const row of list) {
    if (!row || !Object.prototype.hasOwnProperty.call(counts, row.state)) {
      throw new Error(`host-state: unknown state ${JSON.stringify(row?.state)}`);
    }
    counts[row.state] += 1;
    resourcesProbed += row.resourcesProbed ?? 0;
    resources402 += row.resourceCount ?? 0;
    resourcesListed += row.resourcesTotal ?? 0;
    if ((row.resourcesProbed ?? 0) > 0) sampleHosts += 1;
    if (row.payee !== null && row.payee !== undefined) hostsWithPayee += 1;
    if (row.multiPayee === true) multiPayeeHosts += 1;
    payeeSamples += row.sampleCount ?? 0;
    zeroPayToRoutes += row.zeroPayToRoutes ?? 0;
  }
  return {
    hosts: list.length,
    root404: list.length,
    counts,
    liveHosts: counts.live,
    liveResources: resources402,
    sampleHosts,
    resourcesProbed,
    resources402,
    resourcesListed,
    hostsWithPayee,
    multiPayeeHosts,
    payeeSamples,
    zeroPayToRoutes,
  };
}

/** Build the committed view record from a probe snapshot. Pure; the generator and the guard both call this. */
export function buildHostLiveness(snapshot) {
  if (!snapshot || typeof snapshot !== "object") throw new Error("host-state: snapshot is not an object");
  if (snapshot.schema !== HOST_LIVENESS_SCHEMA) {
    throw new Error(`host-state: snapshot schema is ${JSON.stringify(snapshot.schema)}, expected ${HOST_LIVENESS_SCHEMA}`);
  }
  if (!Array.isArray(snapshot.hosts)) throw new Error("host-state: snapshot has no hosts[]");
  const rows = snapshot.hosts.map(classifyHostState);
  const stateRank = (state) => {
    const index = HOST_STATE_ORDER.indexOf(state);
    return index < 0 ? HOST_STATE_ORDER.length : index;
  };
  rows.sort(
    (a, b) =>
      stateRank(a.state) - stateRank(b.state) ||
      (a.state === HOST_STATES.LIVE ? b.resourceCount - a.resourceCount : 0) ||
      a.host.localeCompare(b.host),
  );
  const summary = summarizeHostStates(rows);
  return {
    schema: HOST_LIVENESS_VIEW_SCHEMA,
    probeDate: snapshot.probeDate ?? String(snapshot.at ?? "").slice(0, 10) ?? null,
    at: snapshot.at ?? null,
    rootUrlTemplate: ROOT_URL_TEMPLATE,
    discoveryUrlTemplate: DISCOVERY_URL_TEMPLATE,
    discoveryPath: DISCOVERY_PATH,
    definition:
      "A root-404 host is live only when its discovery file lists a resource that answered 402; " +
      "a discovery file whose resources all 404/405 is discovery-only, not live; a root-404 host with no discovery file stays dead.",
    probedUrlSentence: PROBED_URL_SENTENCE,
    payeeRule: PAYEE_RECORD_DEFINITION,
    sources: snapshot.sources ?? null,
    summary,
    rows,
  };
}
