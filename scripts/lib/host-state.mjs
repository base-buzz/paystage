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
  DEPLOYMENT_DISABLED: "deployment-disabled",
  NON_X402_402: "non-x402-402",
  DISCOVERY_ONLY: "discovery-only",
  DISCOVERY_UNPROBED: "discovery-unprobed",
  DEAD: "dead",
  UNKNOWN: "unknown",
});

/** Display order: the live class first, then the 402 lookalikes, then the classes that are not live. */
export const HOST_STATE_ORDER = Object.freeze([
  HOST_STATES.LIVE,
  HOST_STATES.DEPLOYMENT_DISABLED,
  HOST_STATES.NON_X402_402,
  HOST_STATES.DISCOVERY_ONLY,
  HOST_STATES.DISCOVERY_UNPROBED,
  HOST_STATES.DEAD,
  HOST_STATES.UNKNOWN,
]);

export const HOST_STATE_DEFINITIONS = Object.freeze({
  live: "At least one probed route answered 402 with a payment challenge (a PAYMENT-REQUIRED header or a readable accepts[]). The row carries the count of those routes, and says manifestless when the host serves no discovery file.",
  "deployment-disabled": "Every 402 answered was a wall with no payment challenge, and the Vercel x-vercel-error header says DEPLOYMENT_DISABLED. A disabled deployment is not a paid seller and not a paywall.",
  "non-x402-402": "Every 402 answered was a wall with no payment challenge and no Vercel DEPLOYMENT_DISABLED marker (a quota, trial or router limit, or another bare 402). A 402 is not a challenge, so this host is not a paid seller.",
  "discovery-only": "Root 404 and the discovery file answered 200, but none of its probed resources answered 402 with a challenge (404/405, walls or other non-402 answers), or the file lists no resources. A discovery file alone is not a live seller.",
  "discovery-unprobed": "Root 404 and the discovery file answered 200 with resources listed, but none of its resources were in the dated probe sample. Not counted live and not counted dead.",
  dead: "Root 404 and no discovery file: https://<host>/.well-known/x402 answered 404.",
  unknown: "Root 404 and the discovery file answered something other than 200 or 404, or did not answer. Not counted live or dead.",
});

/**
 * The three states a 402 response can be in (2026-12-20, R672). A 402 is only a paid seller's
 * challenge when it carries one; the other two are walls that look like a price.
 *
 *   x402-402              a PAYMENT-REQUIRED/X-PAYMENT-REQUIRED header or a readable accepts[]
 *   deployment_disabled   no challenge, and x-vercel-error: DEPLOYMENT_DISABLED (34 of 197 in R672)
 *   non_x402_402          no challenge and no Vercel marker (5 quota/trial walls in R672)
 */
export const CHALLENGE_STATES = Object.freeze({
  X402: "x402-402",
  DEPLOYMENT_DISABLED: "deployment_disabled",
  NON_X402_402: "non_x402_402",
});

/** The host-level sentence for a 402 that carried no challenge: a wall, not a seller. */
export const NON_X402_402_RULE =
  "A 402 is a challenge only when it carries a PAYMENT-REQUIRED header or a readable accepts[]. " +
  "A 402 with neither is a wall (a disabled deployment, a quota or trial limit) and is never counted as a paid seller.";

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
 * What one 402 response actually is (2026-12-20, R672). Evidence is read in this order:
 *
 *   1. an explicit `paymentChallenge` boolean, or a `paymentRequired` boolean, from the probe;
 *   2. a readable challenge: `challengeSource`/`challengeVersion` set, a non-empty `accepts`, a
 *      `payTo`/`payees`, or a `payment-required` header;
 *   3. otherwise the wall's own marker: `x-vercel-error: DEPLOYMENT_DISABLED` is
 *      `deployment_disabled`, anything else is `non_x402_402`.
 *
 * A row with **no evidence at all** is not downgraded: it stays an x402 402, because the oldest
 * snapshots recorded only the status and a missing field is not a missing challenge. Only a
 * response that was read and carried no challenge becomes a wall.
 */
export function classify402Response(evidence = {}) {
  const status = statusOf(evidence.status);
  const xVercelError =
    typeof evidence.xVercelError === "string" && evidence.xVercelError.trim() !== "" ? evidence.xVercelError.trim() : null;
  if (status !== 402) {
    return { state: null, challenge: false, deploymentDisabled: false, xVercelError, reason: null };
  }
  const accepts = Array.isArray(evidence.accepts) ? evidence.accepts : [];
  const payees = Array.isArray(evidence.payees) ? evidence.payees.filter((v) => typeof v === "string" && v.trim() !== "") : [];
  const explicit =
    typeof evidence.paymentChallenge === "boolean"
      ? evidence.paymentChallenge
      : typeof evidence.paymentRequired === "boolean"
        ? evidence.paymentRequired
        : null;
  /**
   * Evidence a challenge was readable: a non-empty accepts[], a payee, or a header the reader could
   * decode. `challengeSource: "body"` alone is NOT evidence — a Vercel wall's JSON error body also
   * parses, which is exactly the false positive this row exists to remove.
   */
  const observedChallenge =
    accepts.length > 0 ||
    payees.length > 0 ||
    (typeof evidence.payTo === "string" && evidence.payTo.trim() !== "") ||
    (evidence.challengeSource === "header" && evidence.challengeVersion !== null && evidence.challengeVersion !== undefined);
  const hasEvidence = explicit !== null || observedChallenge || xVercelError !== null;
  const challenge = explicit ?? (observedChallenge || !hasEvidence);
  const deploymentDisabled = !challenge && xVercelError !== null && /^DEPLOYMENT_DISABLED$/i.test(xVercelError);
  if (challenge) {
    return {
      state: CHALLENGE_STATES.X402,
      challenge: true,
      deploymentDisabled: false,
      xVercelError,
      reason: explicit === true && !observedChallenge
        ? "402 with a PAYMENT-REQUIRED header"
        : "402 with a payment challenge",
    };
  }
  return {
    state: deploymentDisabled ? CHALLENGE_STATES.DEPLOYMENT_DISABLED : CHALLENGE_STATES.NON_X402_402,
    challenge: false,
    deploymentDisabled,
    xVercelError,
    reason: deploymentDisabled
      ? "402 with x-vercel-error: DEPLOYMENT_DISABLED and no payment challenge — a disabled deployment, not a paid seller"
      : "402 with no payment challenge and no Vercel DEPLOYMENT_DISABLED marker — a wall, not a paid seller",
  };
}

/** The manifest a live host publishes: `served` (200), `absent` (404/410) or `blocked` (anything else). */
export function manifestStateOf(discoveryStatus) {
  const status = statusOf(discoveryStatus);
  if (status === 200) return "served";
  if (status === 404 || status === 410) return "absent";
  return "blocked";
}

/**
 * Classify one host from its root status, discovery status and resource probes. The row's `live` flag is
 * true only when a 402 **with a challenge** was observed (root or a resource in the discovery file);
 * a discovery file alone is `discovery-only`, and a host whose only 402s are walls is
 * `deployment-disabled` or `non-x402-402`, never live.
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
          if (row.paymentChallenge !== undefined) record.paymentChallenge = row.paymentChallenge;
          if (row.paymentRequired !== undefined) record.paymentRequired = row.paymentRequired;
          if (row.xVercelError !== undefined) record.xVercelError = row.xVercelError;
          if (Array.isArray(row.accepts)) record.accepts = [...row.accepts];
          record.challengeState = classify402Response(record).state;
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
    /**
     * A root 402 is only live when it is a challenge (2026-12-20, R672): a Vercel disabled deployment
     * answers 402 at every path, and counting that root as a seller was the defect the row filed.
     */
    const rootClassification = classify402Response({
      status: rootStatus,
      paymentChallenge: input.rootPaymentChallenge,
      paymentRequired: input.rootPaymentRequired,
      challengeSource: input.rootChallengeSource,
      challengeVersion: input.rootChallengeVersion,
      accepts: input.rootAccepts,
      payTo: input.rootPayTo,
      xVercelError: input.xVercelError,
      headers: input.headers,
    });
    if (rootClassification.state !== null && !rootClassification.challenge) {
      return {
        ...base,
        state:
          rootClassification.state === CHALLENGE_STATES.DEPLOYMENT_DISABLED
            ? HOST_STATES.DEPLOYMENT_DISABLED
            : HOST_STATES.NON_X402_402,
        live: false,
        resourceCount: 0,
        probedUrl: root,
        probedUrls: [],
        challengeState: rootClassification.state,
        xVercelError: rootClassification.xVercelError,
        reason: `root ${rootClassification.reason}`,
      };
    }
    const rootAlive = ((rootStatus >= 200 && rootStatus < 300) || rootStatus === 402) && rootClassification.challenge;
    return {
      ...base,
      state: rootAlive ? HOST_STATES.LIVE : HOST_STATES.UNKNOWN,
      live: rootAlive,
      resourceCount: 0,
      probedUrl: root,
      probedUrls: [],
      ...(rootClassification.state !== null ? { challengeState: rootClassification.state } : {}),
      reason: rootAlive
        ? `root answered ${rootStatus}${rootClassification.state !== null ? ` (${rootClassification.state})` : ""}`
        : `root answered ${rootStatus}; neither live nor a root 404`,
    };
  }

  if (rootStatus === 404) {
    /**
     * The 402 class comes before the manifest branches (2026-12-20, R672). A host that answered a 402
     * **with** a challenge is a paid seller whether or not it publishes `/.well-known/x402`; a host
     * whose 402s carried **no** challenge is a wall and is never counted as one. The manifest state
     * then only decides the discovery classes for a host with neither.
     */
    const manifestState = manifestStateOf(discoveryStatus);
    const answered402 = resources.filter((resource) => resource.status === 402);
    const challenged = answered402.filter((resource) => resource.challengeState === CHALLENGE_STATES.X402);
    const walls = answered402.filter((resource) => resource.challengeState !== CHALLENGE_STATES.X402);

    if (challenged.length > 0) {
      const probedUrls = challenged.map((resource) => resource.url).filter(Boolean);
      const manifestless = manifestState !== "served";
      return {
        ...base,
        state: HOST_STATES.LIVE,
        live: true,
        resourceCount: challenged.length,
        wallCount: walls.length,
        manifestless,
        manifestState,
        probedUrl: probedUrls[0] ?? discovery,
        probedUrls,
        reason:
          `root 404; ${challenged.length} of ${resourcesProbed} probed ` +
          `resource${resourcesProbed === 1 ? "" : "s"} answered 402 with a payment challenge` +
          (manifestless ? `; the discovery file answered ${discoveryStatus ?? "nothing"} — a seller without a manifest` : "; discovery file answered 200") +
          (walls.length > 0 ? ` (${walls.length} more answered 402 without one)` : ""),
      };
    }

    if (walls.length > 0) {
      const disabled = walls.filter((resource) => resource.challengeState === CHALLENGE_STATES.DEPLOYMENT_DISABLED);
      return {
        ...base,
        state: disabled.length > 0 ? HOST_STATES.DEPLOYMENT_DISABLED : HOST_STATES.NON_X402_402,
        live: false,
        resourceCount: 0,
        wallCount: walls.length,
        manifestState,
        probedUrl: walls[0]?.url ?? discovery,
        probedUrls: [],
        challengeState: disabled.length > 0 ? CHALLENGE_STATES.DEPLOYMENT_DISABLED : CHALLENGE_STATES.NON_X402_402,
        reason:
          `root 404; ${walls.length} 402 answer${walls.length === 1 ? "" : "s"} carried no payment challenge` +
          (disabled.length > 0 ? ` (${disabled.length} Vercel DEPLOYMENT_DISABLED)` : "") +
          " — not a paid seller",
      };
    }
  }

  if (rootStatus === 404 && discoveryStatus === 200) {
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
  /**
   * The 402 class split (2026-12-20, R672): a paid host is one whose live flag is true, and the walls
   * are counted beside it so a 402 total can never read as a seller total. The manifestless count is
   * over the paid hosts only: a host that serves no `/.well-known/x402` but answers a challenge is an
   * x402 seller with a discovery gap, which is a different finding from a dead host.
   */
  const paidRows = list.filter((row) => row?.live === true);
  const manifestlessRows = paidRows.filter((row) => row?.manifestless === true);
  const wallRows = list.filter(
    (row) => row?.state === HOST_STATES.DEPLOYMENT_DISABLED || row?.state === HOST_STATES.NON_X402_402,
  );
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
    /** Hosts that answered a 402 wall: a disabled deployment and any other non-x402 402, counted apart. */
    wallHosts: wallRows.length,
    deploymentDisabledHosts: wallRows.filter((row) => row.state === HOST_STATES.DEPLOYMENT_DISABLED).length,
    nonX402402Hosts: wallRows.filter((row) => row.state === HOST_STATES.NON_X402_402).length,
    /** Paid hosts that serve no `/.well-known/x402` (404/410) and still answered a challenge. */
    manifestlessHosts: manifestlessRows.length,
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
      "A 402 is a challenge only when it carries a PAYMENT-REQUIRED header or a readable accepts[]; " +
      "a 402 with neither is a wall (deployment-disabled when Vercel says DEPLOYMENT_DISABLED, " +
      "non-x402-402 otherwise) and is never a paid seller. A host is live only when a probed route " +
      "answered such a challenge; a discovery file whose resources all 404/405 is discovery-only, not live; " +
      "a root-404 host with no discovery file stays dead unless a probed route challenged.",
    nonX402402Rule: NON_X402_402_RULE,
    probedUrlSentence: PROBED_URL_SENTENCE,
    payeeRule: PAYEE_RECORD_DEFINITION,
    sources: snapshot.sources ?? null,
    summary,
    rows,
  };
}
