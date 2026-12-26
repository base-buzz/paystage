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
 * Live means the 402 challenge answered, not the handler (#1720). A live row also carries a handler
 * sub-state: `challenge-only` by default, or `handler-broken` when a free/sample path answered 5xx/410.
 * The handler probe's re-probe tells strict (control path 404) from host-wide (root/control also 5xx).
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
  live: "The 402 challenge answered — a listed resource (or the root, when the root is not 404) answered 402 — not the handler. The row carries the count of its 402 resources and a handler sub-state: challenge-only, or handler-broken when a free/sample path answered 5xx/410.",
  "discovery-only": "Root 404 and the discovery file answered 200, but none of its probed resources answered 402 (404/405 or other non-402 answers), or the file lists no resources. A discovery file alone is not a live seller.",
  "discovery-unprobed": "Root 404 and the discovery file answered 200 with resources listed, but none of its resources were in the dated probe sample. Not counted live and not counted dead.",
  dead: "Root 404 and no discovery file: https://<host>/.well-known/x402 answered 404.",
  unknown: "Root 404 and the discovery file answered something other than 200 or 404, or did not answer. Not counted live or dead.",
});

/** The live-row sub-state (#1720): a host stays live on a 402, and separately says whether its handler was seen broken. */
export const HANDLER_STATES = Object.freeze({
  CHALLENGE_ONLY: "challenge-only",
  HANDLER_BROKEN: "handler-broken",
});

export const HANDLER_STATE_ORDER = Object.freeze([HANDLER_STATES.HANDLER_BROKEN, HANDLER_STATES.CHALLENGE_ONLY]);

export const HANDLER_KINDS = Object.freeze({
  STRICT: "strict",
  HOST_WIDE: "host-wide",
});

export const HANDLER_STATE_DEFINITIONS = Object.freeze({
  "handler-broken":
    "The 402 challenge answered (the host is still live and payable), but a free/sample path answered 5xx or 410. " +
    "Strict when a random control path answered 404 — the sample path is specifically broken; host-wide when root or control also answered 5xx.",
  "challenge-only":
    "The live label rests on the 402 challenge answering, not on the handler: no free/sample path answered 5xx/410 " +
    "(a healthy 200 sample stays challenge-only — the 402 is what makes the host live).",
});

/** The nine conventional free/sample paths probed across the R657 census (#1720). */
export const HANDLER_SAMPLE_PATHS = Object.freeze([
  "/try",
  "/api/try",
  "/api/try/status",
  "/sample",
  "/v1/sample",
  "/v1/try",
  "/sandbox",
  "/v1/sandbox",
  "/demo",
]);

/**
 * The 12-20 manifest sample (#1767 / R679): a host's own manifest advertises the free/sample paths it
 * serves, and the nine conventional paths are a guess that misses 506 of the 928 hosts that advertise one.
 * The nine are still probed, so the sample set is the manifest's paths plus the nine.
 */
export const MANIFEST_SAMPLE_SCHEMA = "paystage-host-liveness-manifest-sample/v1";
export const MANIFEST_SAMPLE_SOURCE = "manifest";
export const NINE_SAMPLE_SOURCE = "nine";
export const SAMPLE_SOURCES = Object.freeze({ MANIFEST: MANIFEST_SAMPLE_SOURCE, NINE: NINE_SAMPLE_SOURCE });
export const SAMPLE_CLASSES = Object.freeze({
  MANIFEST_ONLY: "manifest-only",
  BOTH: "both",
  NINE_ONLY: "nine-only",
  NEITHER: "neither",
});
export const SAMPLE_CLASS_ORDER = Object.freeze([
  SAMPLE_CLASSES.MANIFEST_ONLY,
  SAMPLE_CLASSES.BOTH,
  SAMPLE_CLASSES.NINE_ONLY,
  SAMPLE_CLASSES.NEITHER,
]);

/** 400 and 404 mean "this path is not there", so they are not an answer (R657/R679). */
export function isSampleAnswer(status) {
  const n = statusOf(status);
  return n !== null && n > 0 && n !== 400 && n !== 404;
}

/**
 * What an answer at a sample path says: `ok` 2xx, `paid` 402, `wrong-method` 405, `refused` another 4xx,
 * `broken` 5xx/410, `other` anything else (a redirect, a 0 transport failure).
 */
export function classifySampleStatus(status) {
  const n = statusOf(status);
  if (n === null || n === 0) return "other";
  if (n >= 200 && n < 300) return "ok";
  if (n === 402) return "paid";
  if (n === 405) return "wrong-method";
  if (n === 410 || is5xx(n)) return "broken";
  if (n >= 400 && n < 500) return "refused";
  return "other";
}

/** Rank an answer so the best one is shown first: 2xx, then 402, 405, 429, another 4xx, 5xx/410. */
function sampleAnswerRank(status) {
  const n = statusOf(status);
  if (n === null) return 6;
  if (n >= 200 && n < 300) return 0;
  if (n === 402) return 1;
  if (n === 405) return 2;
  if (n === 429) return 3;
  if (n >= 400 && n < 500) return 4;
  if (n === 410 || is5xx(n)) return 5;
  return 6;
}

/** The best-answered path of a list, or null when none answered (400/404 and a transport failure are not answers). */
export function chooseSampleAnswer(list) {
  const answered = (Array.isArray(list) ? list : []).filter((entry) => entry && isSampleAnswer(entry.status));
  if (answered.length === 0) return null;
  return [...answered].sort(
    (a, b) =>
      sampleAnswerRank(a.status) - sampleAnswerRank(b.status) ||
      Number(a.status) - Number(b.status) ||
      String(a.path).localeCompare(String(b.path)),
  )[0];
}

/**
 * Classify one host of the manifest sample: which side answered, the path shown, and the R679 class.
 * The manifest side is any probe recorded for the host (the manifest's own paths, plus x402pulse's two
 * known surfaces carried from R632/R657/R607 as R679 published the split); the nine side is the nine
 * conventional paths.
 */
export function classifyManifestSampleHost(entry) {
  const probes = Array.isArray(entry?.manifest) ? entry.manifest : [];
  const nine = Array.isArray(entry?.nine) ? entry.nine : [];
  const manifestAnswer = chooseSampleAnswer(probes);
  const nineAnswer = chooseSampleAnswer(nine);
  const answeredManifest = probes.some((probe) => isSampleAnswer(probe?.status));
  const answeredNine = nine.some((probe) => isSampleAnswer(probe?.status));
  const sampleClass =
    answeredManifest && answeredNine
      ? SAMPLE_CLASSES.BOTH
      : answeredManifest
        ? SAMPLE_CLASSES.MANIFEST_ONLY
        : answeredNine
          ? SAMPLE_CLASSES.NINE_ONLY
          : SAMPLE_CLASSES.NEITHER;
  const chosen = manifestAnswer ?? nineAnswer;
  return {
    sampleClass,
    sampleSource: manifestAnswer ? MANIFEST_SAMPLE_SOURCE : nineAnswer ? NINE_SAMPLE_SOURCE : null,
    samplePath: chosen?.path ?? null,
    sampleStatus: statusOf(chosen?.status),
    manifestPath: manifestAnswer?.path ?? null,
    manifestStatus: statusOf(manifestAnswer?.status),
    ninePath: nineAnswer?.path ?? null,
    nineStatus: statusOf(nineAnswer?.status),
  };
}

/** The published split of the manifest sample, re-derived from its rows and never retyped. */
export function summarizeManifestSample(record) {
  const entries = Array.isArray(record?.rows) ? record.rows : [];
  const counts = Object.fromEntries(SAMPLE_CLASS_ORDER.map((key) => [key, 0]));
  let pathsProbed = 0;
  let hostsWithAnyAnswer = 0;
  let hostsWith200 = 0;
  let hostsWith402 = 0;
  let hostsWith5xxOr410 = 0;
  for (const entry of entries) {
    const classified = classifyManifestSampleHost(entry);
    counts[classified.sampleClass] += 1;
    const statuses = (Array.isArray(entry?.manifest) ? entry.manifest : []).map((probe) => statusOf(probe?.status));
    pathsProbed += statuses.length;
    if (statuses.some(isSampleAnswer)) hostsWithAnyAnswer += 1;
    if (statuses.includes(200)) hostsWith200 += 1;
    if (statuses.includes(402)) hostsWith402 += 1;
    if (statuses.some((status) => status === 410 || is5xx(status))) hostsWith5xxOr410 += 1;
  }
  return {
    at: record?.at ?? null,
    readAt: record?.readAt ?? null,
    population: Number(record?.population ?? 0),
    hosts: entries.length,
    pathsProbed,
    hostsWithAnyAnswer,
    hostsWith200,
    hostsWith402,
    hostsWith5xxOr410,
    counts,
  };
}

/**
 * Attach the manifest sample to the liveness rows by host: a row whose manifest advertises a sample path
 * carries it (path + status + source), so the page never says "no free sample" for a host that has one.
 * The split is returned beside the rows because it is over the 928-host sample, not over this page's rows.
 */
export function annotateManifestSample(rows, record) {
  const entries = Array.isArray(record?.rows) ? record.rows : [];
  const byHost = new Map(entries.map((entry) => [normalizeHost(entry?.host), entry]));
  let sampleRows = 0;
  const annotated = (Array.isArray(rows) ? rows : []).map((row) => {
    const entry = byHost.get(normalizeHost(row?.host));
    if (!entry) return { ...row, sample: null };
    const classified = classifyManifestSampleHost(entry);
    if (classified.sampleSource !== null) sampleRows += 1;
    return {
      ...row,
      sample: {
        ...classified,
        probedPaths: (entry.manifest ?? []).map((probe) => ({
          path: probe.path,
          status: statusOf(probe.status),
          source: probe.source === MANIFEST_SAMPLE_SOURCE || probe.source === undefined ? MANIFEST_SAMPLE_SOURCE : String(probe.source),
        })),
      },
    };
  });
  return { rows: annotated, sampleRows, summary: summarizeManifestSample(record) };
}

/**
 * The committed manifest-resource capture (#1588): the resource strings the 2026-12-16 discovery
 * manifests advertised, copied from the R497 capture with no probes. It is the input the resolver is
 * checked against, so the published count is re-derived here instead of quoted from an ops volume.
 */
export const MANIFEST_RESOURCES_SCHEMA = "paystage-manifest-resources/v1";

/**
 * Resolve every advertised manifest string and count what came back (#1588).
 *
 * `advertised` counts the strings in the capture (a manifest may repeat one); `entries` counts the
 * resolver's output after it drops an exact repeat. `absolute` is a string that was already an
 * absolute http(s) URL, `relative` a path resolved against the manifest origin, `methodPrefixed` a
 * `METHOD /path` (or `METHOD https://…`) string, and `unresolved` the labelled shapes that must never
 * reach a probe as status 0. `validResourceCount` is the absolute count the atlas states, and
 * `validResourceLine` is its published form: `5,986 of 6,120`.
 */
export function summarizeManifestResources(record) {
  const manifests = Array.isArray(record?.manifests) ? record.manifests : [];
  const counts = { absolute: 0, relative: 0, methodPrefixed: 0, unresolved: 0 };
  const unresolved = [];
  const targets = new Set();
  let advertised = 0;
  for (const manifest of manifests) {
    const host = normalizeHost(manifest?.host);
    const items = Array.isArray(manifest?.resources) ? manifest.resources : [];
    for (const item of items) {
      advertised += 1;
      const [resource] = extractManifestResources({ resources: [item] }, host);
      if (!resource || isUnresolvedResource(resource)) {
        counts.unresolved += 1;
        unresolved.push({ host, raw: resource?.raw ?? String(item).trim(), method: resource?.method ?? null });
        continue;
      }
      const text = typeof item === "string" ? item.trim() : "";
      if (resource.method) counts.methodPrefixed += 1;
      else if (/^https?:\/\//i.test(text)) counts.absolute += 1;
      else counts.relative += 1;
      targets.add(resource.method ? `${resource.method} ${resource.url}` : resource.url);
    }
  }
  const distinctTargets = targets.size;
  const shaped = counts.relative + counts.methodPrefixed;
  const validResourceCount = counts.absolute;
  const format = (n) => n.toLocaleString("en-US");
  return {
    at: record?.at ?? null,
    manifests: manifests.length,
    manifestsWithResources: manifests.filter((manifest) => Array.isArray(manifest?.resources) && manifest.resources.length > 0).length,
    advertised,
    distinctTargets,
    counts,
    shaped,
    unresolved,
    validResourceCount,
    validResourceTotal: advertised,
    validResourceLine: `${format(validResourceCount)} of ${format(advertised)}`,
  };
}

/**
 * The per-host split of the same capture (#1588): each host that advertises a non-absolute string,
 * with how many of its strings are relative, method-prefixed or unresolved, and up to `limit` examples
 * of the resolved URL. A host with nothing shaped is left out, so the list is the hosts the sweep had
 * to resolve rather than every manifest host.
 */
export function manifestResourceHosts(record, limit = 3) {
  const manifests = Array.isArray(record?.manifests) ? record.manifests : [];
  const rows = [];
  for (const manifest of manifests) {
    const host = normalizeHost(manifest?.host);
    const items = Array.isArray(manifest?.resources) ? manifest.resources : [];
    const counts = { absolute: 0, relative: 0, methodPrefixed: 0, unresolved: 0 };
    const examples = [];
    for (const item of items) {
      const [resource] = extractManifestResources({ resources: [item] }, host);
      if (!resource || isUnresolvedResource(resource)) {
        counts.unresolved += 1;
        if (examples.length < limit) examples.push({ raw: String(item).trim(), url: null, method: resource?.method ?? null, label: UNRESOLVED_SHAPE_LABEL });
        continue;
      }
      const text = typeof item === "string" ? item.trim() : "";
      const shape = resource.method ? "methodPrefixed" : /^https?:\/\//i.test(text) ? "absolute" : "relative";
      counts[shape] += 1;
      if (shape !== "absolute" && examples.length < limit) {
        examples.push({ raw: text, url: resource.url, method: resource.method ?? null, label: null });
      }
    }
    const shaped = counts.relative + counts.methodPrefixed + counts.unresolved;
    if (shaped > 0) rows.push({ host, counts, shaped, examples });
  }
  rows.sort((a, b) => b.shaped - a.shaped || a.host.localeCompare(b.host));
  return rows;
}

/** The sentence every page of this view repeats: the exact URLs measured, and that no payment was made. */
export const PROBED_URL_SENTENCE =
  "Each host's root was probed at https://<host>/, its discovery file at https://<host>/.well-known/x402, " +
  "and the resource URLs that file lists with GET; no payment was made.";

const RESOURCE_FIELD_NAMES = ["url", "resource", "endpoint"];

/** The method-prefixed manifest shapes we parse: `POST /path`, `GET https://…`, `GET-or-POST /path`. */
const METHOD_PREFIX = /^(GET-or-POST|GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)(?:\s+(.*))?$/i;

/** The exact label an advertised resource carries when it cannot be resolved to an http(s) URL (#1588). */
export const UNRESOLVED_SHAPE_LABEL = "unresolved — shape";

/**
 * True when a string is a URL or a path this reader can resolve against an origin: an absolute http(s)
 * URL, or a path that starts with `/`, `?` or carries a `/`. A bare word (`POST`), a sentence, another
 * scheme (`mailto:`) and a protocol-relative `//host/x` are shapes, not paths, and are labelled.
 */
export function isResolvableShape(raw) {
  const text = String(raw ?? "").trim();
  if (text === "") return false;
  if (/^https?:\/\//i.test(text)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return false;
  if (text.startsWith("//")) return false;
  if (/\s/.test(text)) return false;
  return text.startsWith("/") || text.startsWith("?") || text.includes("/");
}

/**
 * Split a `METHOD /path` string into its method and path. A bare method (`POST`) or a method with
 * nothing usable after it is not a resource, so it returns a null path and the caller labels it.
 */
export function parseMethodPrefixed(raw) {
  const text = String(raw ?? "").trim();
  const match = METHOD_PREFIX.exec(text);
  if (!match) return { method: null, path: text };
  const path = (match[2] ?? "").trim();
  return { method: match[1].toUpperCase(), path: path === "" ? null : path };
}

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

function is5xx(status) {
  return typeof status === "number" && status >= 500 && status < 600;
}

/** A free/sample path is broken when it answers 5xx or 410; 200, 402, 404 and 4xx auth/rate limits are not. */
export function isBrokenHandlerStatus(status) {
  return status === 410 || is5xx(status);
}

const NO_HANDLER_SUBSTATE = Object.freeze({
  handlerState: null,
  handlerKind: null,
  handlerSamplePath: null,
  handlerSampleStatus: null,
});

const CHALLENGE_ONLY_SUBSTATE = Object.freeze({
  handlerState: HANDLER_STATES.CHALLENGE_ONLY,
  handlerKind: null,
  handlerSamplePath: null,
  handlerSampleStatus: null,
});

/**
 * Classify the handler sub-state from a R657-style re-probe observation: paid route status, root and
 * control statuses, and the free/sample path statuses. A live host whose paid route answered 402 gets
 * `handler-broken` when any sample path answered 5xx/410 (strict if a control path answered 404,
 * host-wide if root or control also answered 5xx), otherwise `challenge-only`. A host whose paid route
 * no longer answered 402 gets no sub-state, because the challenge is not live at re-probe.
 */
export function classifyHandlerLive(observation) {
  const obs = observation && typeof observation === "object" ? observation : {};
  const paid = statusOf(obs.paidNow ?? obs.paidStatus ?? obs.sweepStatus);
  const root = statusOf(obs.rootNow ?? obs.rootStatus);
  const control = statusOf(obs.controlPathNow ?? obs.controlStatus);
  const samples = [];
  if (obs.samplePaths && typeof obs.samplePaths === "object") {
    for (const [path, raw] of Object.entries(obs.samplePaths)) {
      const status = statusOf(raw);
      if (path !== "" && status !== null) samples.push({ path, status });
    }
  }
  if (samples.length === 0 && typeof obs.samplePath === "string" && obs.samplePath !== "") {
    const status = statusOf(obs.sampleNow ?? obs.sampleStatus);
    if (status !== null) samples.push({ path: obs.samplePath, status });
  }
  if (paid !== 402) return { ...NO_HANDLER_SUBSTATE };
  const sampleNow = statusOf(obs.sampleNow ?? obs.sampleStatus);
  let broken;
  if (sampleNow !== null) {
    // The re-probe names the sample path it re-checked (`sampleNow`). A host that recovered answers 200
    // there even if some other retired path still 410s; only a broken primary sample counts.
    if (!isBrokenHandlerStatus(sampleNow)) return { ...CHALLENGE_ONLY_SUBSTATE };
    const matching = samples.filter((sample) => sample.status === sampleNow);
    const explicitPath = typeof obs.samplePath === "string" && obs.samplePath !== "" ? obs.samplePath : null;
    const matched = matching.find((sample) => sample.path === explicitPath) ?? [...matching].sort((a, b) => a.path.localeCompare(b.path))[0];
    const path = explicitPath ?? matched?.path ?? null;
    if (!path) return { ...CHALLENGE_ONLY_SUBSTATE };
    broken = [{ path, status: sampleNow }];
  } else {
    broken = samples.filter((sample) => isBrokenHandlerStatus(sample.status)).sort((a, b) => a.path.localeCompare(b.path));
    if (broken.length === 0) return { ...CHALLENGE_ONLY_SUBSTATE };
  }
  const hostWide = is5xx(control) || is5xx(root);
  return {
    handlerState: HANDLER_STATES.HANDLER_BROKEN,
    handlerKind: hostWide ? HANDLER_KINDS.HOST_WIDE : HANDLER_KINDS.STRICT,
    handlerSamplePath: broken[0].path,
    handlerSampleStatus: broken[0].status,
  };
}

/** Fold the R657 re-probe classification into host -> observation, for annotating live rows. */
export function handlerObservationsFromProbe(probe) {
  const map = new Map();
  const groups = probe?.reprobe?.classification;
  if (!groups || typeof groups !== "object") return map;
  for (const key of [
    "strictChallengeLiveHandlerBroken",
    "challengeLiveWholeHostBroken",
    "notChallengeLiveNow",
    "recovered",
  ]) {
    const list = Array.isArray(groups[key]) ? groups[key] : [];
    for (const item of list) {
      const host = normalizeHost(item?.host);
      if (host !== "" && item && typeof item === "object") map.set(host, item);
    }
  }
  return map;
}

function handlerProbeEntry(item) {
  const classified = classifyHandlerLive(item);
  return {
    host: normalizeHost(item?.host),
    handlerKind: classified.handlerKind,
    samplePath: classified.handlerSamplePath,
    sampleStatus: classified.handlerSampleStatus,
    paidStatus: statusOf(item?.paidNow),
    rootStatus: statusOf(item?.rootNow),
    controlStatus: statusOf(item?.controlPathNow),
  };
}

/** The recorded census handler probe summary, derived from the R657 JSON, never retyped. */
export function summarizeHandlerProbe(probe) {
  if (!probe || typeof probe !== "object") return null;
  const info = probe.probe && typeof probe.probe === "object" ? probe.probe : {};
  const reprobe = probe.reprobe && typeof probe.reprobe === "object" ? probe.reprobe : {};
  const groups = reprobe.classification && typeof reprobe.classification === "object" ? reprobe.classification : {};
  const list = (key) => (Array.isArray(groups[key]) ? groups[key] : []);
  const strict = list("strictChallengeLiveHandlerBroken").map(handlerProbeEntry);
  const hostWide = list("challengeLiveWholeHostBroken").map(handlerProbeEntry);
  const notLive = list("notChallengeLiveNow");
  const recovered = list("recovered");
  const paths = Array.isArray(info.paths) ? info.paths.map(String) : [];
  const censusHosts = Number(probe.population?.hosts ?? 0);
  return {
    id: probe.id ?? null,
    at: probe.at ?? null,
    measuredNzdt: probe.measured_nzdt ?? null,
    reprobeAt: reprobe.at ?? null,
    paths,
    censusHosts,
    requestCount: paths.length * censusHosts,
    hostsWithAnySampleResponse: Number(info.hostsWithAnyPathResponse ?? 0),
    hostsWithA200Sample: Number(info.hostsWithA200Sample ?? 0),
    hostsWithA402Sample: Number(info.hostsWithA402Sample ?? 0),
    hostsWith5xxOr410: Number(info.hostsWith5xxOr410 ?? 0),
    reprobeHosts: Number(reprobe.hosts ?? 0),
    counts: {
      strict: strict.length,
      hostWide: hostWide.length,
      notLive: notLive.length,
      recovered: recovered.length,
    },
    strict,
    hostWide,
  };
}

/**
 * Read the resource URLs out of an x402 discovery manifest, resolving a relative path against the
 * manifest origin and parsing a `METHOD /path` string into its method plus path (#1588).
 *
 * Every advertised string comes back, so the manifest's own total is never silently shrunk:
 *   - `/payable` on `payable.nsgoods.org` -> `https://payable.nsgoods.org/payable`;
 *   - `POST /api/auth/forecast-requests` -> method POST, `https://<host>/api/auth/forecast-requests`;
 *   - anything that is not an http(s) URL after resolution (`POST` alone, a sentence, `mailto:`,
 *     `//host/x`) -> `{ url: null, raw, label: UNRESOLVED_SHAPE_LABEL }`, never a probe target and
 *     never a status 0.
 * `advertised` is the count of non-empty strings read; `unresolved` is the labelled subset.
 */
export function extractManifestResources(manifest, host) {
  const origin = `https://${normalizeHost(host)}`;
  const list = Array.isArray(manifest?.resources)
    ? manifest.resources
    : Array.isArray(manifest?.items)
      ? manifest.items
      : [];
  const seen = new Set();
  const out = [];
  let advertised = 0;
  for (const item of list) {
    let raw = null;
    let method = null;
    if (typeof item === "string") {
      const s = item.trim();
      if (s === "") continue;
      const prefixed = parseMethodPrefixed(s);
      method = prefixed.method;
      raw = prefixed.path;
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
      if (raw && !method) {
        // `{ url: "POST /x" }` carries its method inside the URL field, as the string shape does.
        const prefixed = parseMethodPrefixed(raw);
        if (prefixed.method) {
          method = prefixed.method;
          raw = prefixed.path;
        }
      }
    }
    advertised += 1;
    const key = raw ? `${method ?? ""} ${raw}` : `raw ${String(item).slice(0, 200)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let resolved = null;
    if (raw && isResolvableShape(raw)) {
      try {
        const url = new URL(raw, `${origin}/`);
        if (url.protocol === "http:" || url.protocol === "https:") resolved = url.toString();
      } catch {
        resolved = null;
      }
    }
    if (!resolved) {
      out.push({ url: null, raw: raw ?? String(item).trim(), method, label: UNRESOLVED_SHAPE_LABEL });
      continue;
    }
    out.push(method ? { url: resolved, method } : { url: resolved });
  }
  Object.defineProperty(out, "advertised", { value: advertised, enumerable: false });
  return out;
}

/** True when a manifest resource entry is a labelled unresolvable shape rather than a probe target. */
export function isUnresolvedResource(resource) {
  return !resource || resource.label === UNRESOLVED_SHAPE_LABEL || typeof resource.url !== "string" || resource.url === "";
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

/** The clause a row appends when some of its advertised resources could not be resolved. */
function unresolvedReason(resources) {
  const count = (Array.isArray(resources) ? resources : []).filter((resource) => resource?.label === UNRESOLVED_SHAPE_LABEL).length;
  if (count === 0) return "";
  return `; ${count} advertised resource${count === 1 ? "" : "s"} ${count === 1 ? "is" : "are"} ${UNRESOLVED_SHAPE_LABEL} and ${count === 1 ? "was" : "were"} not probed`;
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
          // A labelled unresolved shape keeps its label and its raw string, and stays out of the payee
          // fold: it was never fetched, so its status is null rather than a 0 that reads as an answer.
          if (row.label === UNRESOLVED_SHAPE_LABEL || (url === "" && row.status !== undefined)) {
            record.label = UNRESOLVED_SHAPE_LABEL;
            record.raw = typeof row.raw === "string" ? row.raw : "";
          }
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
  const observedHandler = input.handler ? classifyHandlerLive(input.handler) : null;
  const liveHandler =
    observedHandler && observedHandler.handlerState ? observedHandler : { ...CHALLENGE_ONLY_SUBSTATE };
  const handlerReason = (substate) =>
    substate.handlerState === HANDLER_STATES.HANDLER_BROKEN
      ? `; handler-broken (${substate.handlerKind}): free/sample path ${substate.handlerSamplePath ?? "?"} answered ${substate.handlerSampleStatus ?? "?"} while the 402 challenge answered`
      : "; handler sub-state challenge-only (live means the 402 challenge answered, not the handler)";
  const base = {
    host,
    rootStatus,
    discoveryStatus,
    resourcesProbed,
    resourcesTotal,
    rootUrl: root,
    discoveryUrl: discovery,
    ...NO_HANDLER_SUBSTATE,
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
      ...(rootAlive ? liveHandler : {}),
      state: rootAlive ? HOST_STATES.LIVE : HOST_STATES.UNKNOWN,
      live: rootAlive,
      resourceCount: 0,
      probedUrl: root,
      probedUrls: [],
      reason: rootAlive
        ? `root answered ${rootStatus}${handlerReason(liveHandler)}`
        : `root answered ${rootStatus}; neither live nor a root 404`,
    };
  }

  if (rootStatus === 404 && discoveryStatus === 200) {
    const paid = resources.filter((resource) => resource.status === 402);
    if (paid.length > 0) {
      const probedUrls = paid.map((resource) => resource.url).filter(Boolean);
      return {
        ...base,
        ...liveHandler,
        state: HOST_STATES.LIVE,
        live: true,
        resourceCount: paid.length,
        probedUrl: probedUrls[0] ?? discovery,
        probedUrls,
        reason:
          `root 404; discovery file answered 200; ${paid.length} of ${resourcesProbed} probed ` +
          `resource${resourcesProbed === 1 ? "" : "s"} answered 402${handlerReason(liveHandler)}`,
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
          `resource${resourcesProbed === 1 ? "" : "s"} answered ${statusList(resources)} — none answered 402` +
          unresolvedReason(resources),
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
  let handlerBrokenHosts = 0;
  let handlerBrokenStrictHosts = 0;
  let handlerBrokenHostWideHosts = 0;
  let challengeOnlyHosts = 0;
  let sampleRows = 0;
  let manifestOnlyRows = 0;
  for (const row of list) {
    if (!row || !Object.prototype.hasOwnProperty.call(counts, row.state)) {
      throw new Error(`host-state: unknown state ${JSON.stringify(row?.state)}`);
    }
    if (row.sample && row.sample.sampleSource !== null) sampleRows += 1;
    if (row.sample?.sampleClass === SAMPLE_CLASSES.MANIFEST_ONLY) manifestOnlyRows += 1;
    counts[row.state] += 1;
    resourcesProbed += row.resourcesProbed ?? 0;
    resources402 += row.resourceCount ?? 0;
    resourcesListed += row.resourcesTotal ?? 0;
    if ((row.resourcesProbed ?? 0) > 0) sampleHosts += 1;
    if (row.payee !== null && row.payee !== undefined) hostsWithPayee += 1;
    if (row.multiPayee === true) multiPayeeHosts += 1;
    payeeSamples += row.sampleCount ?? 0;
    zeroPayToRoutes += row.zeroPayToRoutes ?? 0;
    if (row.state === HOST_STATES.LIVE) {
      if (row.handlerState === HANDLER_STATES.HANDLER_BROKEN) {
        handlerBrokenHosts += 1;
        if (row.handlerKind === HANDLER_KINDS.STRICT) handlerBrokenStrictHosts += 1;
        if (row.handlerKind === HANDLER_KINDS.HOST_WIDE) handlerBrokenHostWideHosts += 1;
      } else if (row.handlerState === HANDLER_STATES.CHALLENGE_ONLY) {
        challengeOnlyHosts += 1;
      }
    }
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
    handlerBrokenHosts,
    handlerBrokenStrictHosts,
    handlerBrokenHostWideHosts,
    challengeOnlyHosts,
    sampleRows,
    manifestOnlyRows,
  };
}

/** Build the committed view record from a probe snapshot and the recorded handler probe (#1720). Pure. */
export function buildHostLiveness(snapshot, handlerProbe = null, manifestSample = null, manifestResources = null) {
  if (!snapshot || typeof snapshot !== "object") throw new Error("host-state: snapshot is not an object");
  if (snapshot.schema !== HOST_LIVENESS_SCHEMA) {
    throw new Error(`host-state: snapshot schema is ${JSON.stringify(snapshot.schema)}, expected ${HOST_LIVENESS_SCHEMA}`);
  }
  if (!Array.isArray(snapshot.hosts)) throw new Error("host-state: snapshot has no hosts[]");
  const handlerObservations = handlerProbe ? handlerObservationsFromProbe(handlerProbe) : new Map();
  const classified = snapshot.hosts.map((input) => {
    const host = normalizeHost(input?.host);
    const handler = handlerObservations.get(host);
    return classifyHostState(handler ? { ...input, handler } : input);
  });
  const sample = manifestSample ? annotateManifestSample(classified, manifestSample) : null;
  const rows = sample ? sample.rows : classified;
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
  const resourceSummary = manifestResources ? summarizeManifestResources(manifestResources) : null;
  return {
    schema: HOST_LIVENESS_VIEW_SCHEMA,
    probeDate: snapshot.probeDate ?? String(snapshot.at ?? "").slice(0, 10) ?? null,
    at: snapshot.at ?? null,
    rootUrlTemplate: ROOT_URL_TEMPLATE,
    discoveryUrlTemplate: DISCOVERY_URL_TEMPLATE,
    discoveryPath: DISCOVERY_PATH,
    definition:
      "A root-404 host is live when its discovery file lists a resource that answered 402 — live means the 402 challenge " +
      "answered, not the handler. A live row carries a handler sub-state: challenge-only by default, or handler-broken when a " +
      "free/sample path answered 5xx/410 (strict when a control path answered 404, host-wide when root/control also 5xx). " +
      "A discovery file whose resources all 404/405 is discovery-only, not live; a root-404 host with no discovery file stays dead.",
    probedUrlSentence: PROBED_URL_SENTENCE,
    payeeRule: PAYEE_RECORD_DEFINITION,
    handlerProbe: summarizeHandlerProbe(handlerProbe),
    manifestSample: sample ? sample.summary : null,
    manifestResources: resourceSummary
      ? {
          ...resourceSummary,
          hosts: manifestResourceHosts(manifestResources),
          source: manifestResources.source ?? null,
        }
      : null,
    sources: snapshot.sources ?? null,
    summary,
    rows,
  };
}
