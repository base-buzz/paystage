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

/**
 * The discovery read order (#1967 / R832): the x402 manifest first, then its `.json` spelling,
 * then `/openapi.json`, then `/llms.txt`. A host is not called "no discovery" when any of the
 * later files answers 200.
 */
export const DISCOVERY_CHAIN = Object.freeze([
  Object.freeze({ id: "x402", path: "/.well-known/x402", input: "discoveryStatus" }),
  Object.freeze({ id: "x402-json", path: "/.well-known/x402.json", input: "discoveryJsonStatus" }),
  Object.freeze({ id: "openapi", path: "/openapi.json", input: "openapiStatus" }),
  Object.freeze({ id: "llms", path: "/llms.txt", input: "llmsStatus" }),
]);
export const DISCOVERY_CHAIN_PATHS = Object.freeze(DISCOVERY_CHAIN.map((entry) => entry.path));

/** The two manifest-shaped files carry resources; openapi/llms are alternate discovery presence only. */
export const MANIFEST_DISCOVERY_SOURCES = Object.freeze(["x402", "x402-json"]);
export const ALTERNATE_DISCOVERY_SOURCES = Object.freeze(["openapi", "llms"]);

export const HOST_STATES = Object.freeze({
  LIVE: "live",
  DISCOVERY_ONLY: "discovery-only",
  DISCOVERY_UNPROBED: "discovery-unprobed",
  ALTERNATE_DISCOVERY: "alternate-discovery",
  DEAD: "dead",
  UNKNOWN: "unknown",
});

/** Display order: the live class first, then the classes that are not live. */
export const HOST_STATE_ORDER = Object.freeze([
  HOST_STATES.LIVE,
  HOST_STATES.DISCOVERY_ONLY,
  HOST_STATES.DISCOVERY_UNPROBED,
  HOST_STATES.ALTERNATE_DISCOVERY,
  HOST_STATES.DEAD,
  HOST_STATES.UNKNOWN,
]);

export const HOST_STATE_DEFINITIONS = Object.freeze({
  live: "The 402 challenge answered — a listed resource (or the root, when the root is not 404) answered 402 — not the handler. The row carries the count of its 402 resources and a handler sub-state: challenge-only, or handler-broken when a free/sample path answered 5xx/410.",
  "discovery-only": "Root 404 and the discovery file answered 200, but none of its probed resources answered 402 (404/405 or other non-402 answers), or the file lists no resources. A discovery file alone is not a live seller.",
  "discovery-unprobed": "Root 404 and the discovery file answered 200 with resources listed, but none of its resources were in the dated probe sample. Not counted live and not counted dead.",
  "alternate-discovery": "Root 404 and no /.well-known/x402 manifest, but an alternate discovery file (/openapi.json, then /llms.txt, or /.well-known/x402.json) answered 200. Has a discovery surface, not counted live because no resource in it was probed for 402, and not counted as no documented paid path.",
  dead: "Root 404 and none of the discovery files answered 200: no documented paid path. Not a dead seller; the label is the absence of a documented path, not a verdict on the host.",
  unknown: "Root 404 and a discovery file answered something other than 200 or 404, or did not answer. Not counted live or dead.",
});

/** The human labels (the `dead` key is kept for row data; the label is never "dead"). */
export const HOST_STATE_LABELS = Object.freeze({
  live: "Live",
  "discovery-only": "Discovery-only",
  "discovery-unprobed": "Discovery unprobed",
  "alternate-discovery": "Alternate discovery",
  dead: "No documented paid path",
  unknown: "Unknown",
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
 * The 12-24 manifestless alternates record (#1967 / R832): of the 4,982 non-Vercel 402 sellers on the
 * 12-22 sweep, 1,393 publish no /.well-known/x402 manifest; 737 publish at least one alternate
 * discovery file (openapi.json 659, llms.txt 445, mcp.json 27, agent.json 12); 656 publish none of
 * the four and are labelled "no documented paid path", never dead.
 */
export const MANIFESTLESS_ALTERNATES_SCHEMA = "manifestless-sellers/1";

/** Re-derive the manifestless and alternate counts from the committed R832 record, never retyped. */
export function summarizeManifestlessAlternates(record) {
  if (!record || typeof record !== "object") return null;
  const population = record.population ?? {};
  const alternates = record.alternates ?? {};
  const counts = alternates.counts ?? {};
  const num = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  };
  const nonVercelSellers = num(population.non_vercel_sellers);
  const withManifest = num(population.manifest_at_well_known_x402);
  const manifestless = num(population.manifestless);
  const openapi = num(counts["/openapi.json"]);
  const llms = num(counts["/llms.txt"]);
  const mcp = num(counts["/mcp.json"]);
  const agent = num(counts["/agent.json"]);
  const anyAlternate = num(alternates.any_of_four);
  const openapiOrLlms = num(alternates.openapi_or_llms);
  const none = num(alternates.none);
  const workers = record.workers_dev ?? {};
  const sample = record.sample ?? {};
  return {
    at: record.at ?? null,
    sweep: population.sweep ?? null,
    nonVercelSellers,
    withManifest,
    manifestless,
    alternates: {
      openapi,
      llms,
      mcp,
      agent,
      any: anyAlternate,
      openapiOrLlms,
      none,
    },
    workersDev: {
      manifestless: num(workers.manifestless),
      withOpenapi: num(workers.with_openapi),
      withLlms: num(workers.with_llms),
    },
    sample: {
      n: num(sample.n),
      openapiMentionsPayment: num(sample.openapi_mentions_payment),
      llmsMentionsPayment: num(sample.llms_mentions_payment),
    },
  };
}

/** Resolve the discovery chain for one host, in read order: x402 -> x402.json -> openapi.json -> llms.txt. */
export function resolveDiscoveryChain(input = {}) {
  const host = normalizeHost(input.host);
  const statuses = {};
  for (const entry of DISCOVERY_CHAIN) {
    statuses[entry.id] = statusOf(input[entry.input]);
  }
  const found = DISCOVERY_CHAIN.find((entry) => statuses[entry.id] === 200) ?? null;
  return {
    statuses,
    source: found?.id ?? null,
    path: found?.path ?? null,
    url: found ? `https://${host}${found.path}` : null,
    manifestSource: found ? MANIFEST_DISCOVERY_SOURCES.includes(found.id) : false,
    alternateSource: found ? ALTERNATE_DISCOVERY_SOURCES.includes(found.id) : false,
  };
}

/** The sentence every page of this view repeats: the exact URLs measured, and that no payment was made. */
export const PROBED_URL_SENTENCE =
  "Each host's root was probed at https://<host>/, its discovery files at https://<host>/.well-known/x402, " +
  "https://<host>/.well-known/x402.json, https://<host>/openapi.json (then https://<host>/llms.txt when " +
  "the manifest is absent), and the resource URLs the manifest lists with GET; no payment was made.";

const RESOURCE_FIELD_NAMES = ["url", "resource", "endpoint", "path", "route", "href", "uri"];
const METHOD_FIELD_NAMES = ["method", "httpMethod", "http_method"];
const METHOD_PREFIX = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)$/i;

/**
 * The route-list keys a discovery manifest has been observed to carry (#1537). `resources[]` and
 * `items[]` were the only two read before; R512 found 89 of 342 manifests with none of the four
 * primary keys (`resources`, `endpoints`, `items`, `routes`) and 80 of those were the
 * `x402-v2-mint-*` family's one-entry `services[]`. A manifest with no primary key is not
 * route-less, so every observed shape is read here and a key that yields nothing is simply absent.
 */
export const MANIFEST_ROUTE_LIST_KEYS = Object.freeze([
  "resources[]",
  "endpoints[]",
  "items[]",
  "routes[]",
  "services[]",
  "tools[]",
  "bazaar.routes[]",
  "accepts[]",
  "resource",
  "endpoint",
]);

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
 * The route-list items a manifest carries, in a fixed key order, each tagged with the key it came
 * from so a caller can say `services[]` rather than "some route". Every observed shape is read:
 * `resources[]`, `endpoints[]` (array or object), `items[]`, `routes[]`, `services[]`, `tools[]`,
 * `bazaar.routes[]`, `accepts[]` route items, a singleton `resource`, and `endpoint` + `method`.
 * A missing key contributes nothing; it is never an error and never an empty-string route.
 */
export function manifestRouteLists(manifest) {
  const lists = [];
  const add = (key, items) => {
    if (!Array.isArray(items)) return;
    for (const item of items) lists.push({ key, item });
  };
  if (!manifest || typeof manifest !== "object") return lists;
  add("resources[]", manifest.resources);
  if (Array.isArray(manifest.endpoints)) add("endpoints[]", manifest.endpoints);
  else if (manifest.endpoints && typeof manifest.endpoints === "object") add("endpoints[]", Object.values(manifest.endpoints));
  add("items[]", manifest.items);
  add("routes[]", manifest.routes);
  add("services[]", manifest.services);
  add("tools[]", manifest.tools);
  if (manifest.bazaar && typeof manifest.bazaar === "object") add("bazaar.routes[]", manifest.bazaar.routes);
  if (Array.isArray(manifest.accepts)) {
    const routeItems = manifest.accepts.filter(
      (item) => item && typeof item === "object" && (item.resource || item.url || item.path || item.endpoint || item.route || item.href || item.uri),
    );
    add("accepts[]", routeItems);
  }
  if (manifest.resource !== undefined && manifest.resource !== null) {
    lists.push({ key: "resource", item: manifest.resource });
  }
  if (manifest.endpoint !== undefined && manifest.endpoint !== null) {
    lists.push({
      key: "endpoint",
      item: typeof manifest.endpoint === "object" ? manifest.endpoint : { url: manifest.endpoint, method: manifest.method ?? null },
    });
  }
  return lists;
}

/**
 * Read the resource URLs out of an x402 discovery manifest, resolving relative paths against the
 * origin (#1379, widened by #1537). `resources[]` and `items[]` were the only keys read before;
 * R512 found 89 of 342 manifests carrying none of the four primary keys, 80 of them the
 * `x402-v2-mint-*` family's `services[]`, so every shape in `MANIFEST_ROUTE_LIST_KEYS` is read and
 * a manifest that declares none of them yields an empty list (an empty route list, not a failure).
 * Each returned route keeps the manifest key it came from in `key`.
 */
export function extractManifestResources(manifest, host) {
  const origin = `https://${normalizeHost(host)}`;
  const byUrl = new Map();
  const out = [];
  for (const { key, item } of manifestRouteLists(manifest)) {
    let raw = null;
    let method = null;
    if (typeof item === "string") {
      const s = item.trim();
      if (s === "") continue;
      const methodMatch = METHOD_PREFIX.exec(s);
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
      for (const field of METHOD_FIELD_NAMES) {
        if (typeof item[field] === "string" && item[field].trim() !== "") {
          method = item[field].trim().toUpperCase();
          break;
        }
      }
      if (raw) {
        const methodMatch = METHOD_PREFIX.exec(raw);
        if (methodMatch) {
          method ??= methodMatch[1].toUpperCase();
          raw = methodMatch[2];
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
    const existing = byUrl.get(resolved);
    if (existing) {
      if (!existing.method && method) existing.method = method;
      continue;
    }
    const route = { url: resolved, key };
    if (method) route.method = method;
    byUrl.set(resolved, route);
    out.push(route);
  }
  return out;
}

/** The limits a rate-limited host published, for the row's reason: `(limit 120, remaining 0, reset 60)`. */
function rateLimitNote(resources) {
  const limits = resources.find((resource) => resource.rateLimit && typeof resource.rateLimit === "object")?.rateLimit;
  if (!limits) return "";
  const parts = ["limit", "remaining", "reset", "retryAfter"]
    .filter((field) => limits[field] !== null && limits[field] !== undefined)
    .map((field) => `${field} ${limits[field]}`);
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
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
  const resolution = resolveDiscoveryChain({ ...input, host });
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
          /** #1508: a 429 is kept as rate-limited (never folded into "no 402"), with the host's limits beside it. */
          if (typeof row.outcome === "string" && row.outcome !== "") record.outcome = row.outcome;
          if (row.rateLimit !== undefined && row.rateLimit !== null) record.rateLimit = row.rateLimit;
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
  const manifestUrl = resolution.url ?? discovery;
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
    discoverySource: resolution.source,
    discoveryPath: resolution.path,
    discoverySourceUrl: resolution.url,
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

  if (rootStatus === 404 && resolution.manifestSource) {
    const paid = resources.filter((resource) => resource.status === 402);
    if (paid.length > 0) {
      const probedUrls = paid.map((resource) => resource.url).filter(Boolean);
      return {
        ...base,
        ...liveHandler,
        state: HOST_STATES.LIVE,
        live: true,
        resourceCount: paid.length,
        probedUrl: probedUrls[0] ?? manifestUrl,
        probedUrls,
        reason:
          `root 404; ${resolution.path} discovery file answered 200; ${paid.length} of ${resourcesProbed} probed ` +
          `resource${resourcesProbed === 1 ? "" : "s"} answered 402${handlerReason(liveHandler)}`,
      };
    }
    if (resourcesProbed > 0) {
      const rateLimited = resources.filter((resource) => resource.status === 429 || resource.outcome === "rate-limited");
      return {
        ...base,
        state: HOST_STATES.DISCOVERY_ONLY,
        live: false,
        resourceCount: 0,
        probedUrl: resources[0]?.url || manifestUrl,
        probedUrls: [],
        reason:
          `root 404; ${resolution.path} discovery file answered 200; its ${resourcesProbed} probed ` +
          `resource${resourcesProbed === 1 ? "" : "s"} answered ${statusList(resources)} — none answered 402` +
          (rateLimited.length > 0
            ? `; ${rateLimited.length} rate-limited (HTTP 429)${rateLimitNote(rateLimited)} — the challenge sits behind the limiter, so this is not "no x402"`
            : ""),
      };
    }
    if (resourcesTotal > 0) {
      return {
        ...base,
        state: HOST_STATES.DISCOVERY_UNPROBED,
        live: false,
        resourceCount: 0,
        probedUrl: manifestUrl,
        probedUrls: [],
        reason: `root 404; ${resolution.path} discovery file lists ${resourcesTotal} resource${resourcesTotal === 1 ? "" : "s"}; none probed in this sample — not counted live`,
      };
    }
    return {
      ...base,
      state: HOST_STATES.DISCOVERY_ONLY,
      live: false,
      resourceCount: 0,
      probedUrl: manifestUrl,
      probedUrls: [],
      reason: `root 404; ${resolution.path} discovery file answered 200 and lists no resources — discovery-only, not live`,
    };
  }

  if (rootStatus === 404 && resolution.alternateSource) {
    return {
      ...base,
      state: HOST_STATES.ALTERNATE_DISCOVERY,
      live: false,
      resourceCount: 0,
      probedUrl: resolution.url,
      probedUrls: [],
      reason:
        `root 404; no /.well-known/x402 manifest; alternate discovery ${resolution.path} answered 200 — ` +
        `not counted live and not a no-documented-paid-path host`,
    };
  }

  if (rootStatus === 404) {
    const unsettled = DISCOVERY_CHAIN.filter((entry) => {
      const status = resolution.statuses[entry.id];
      return status !== null && status !== 0 && status !== 404;
    });
    if (unsettled.length === 0 && resolution.statuses.x402 === 404) {
      const checkedAlternates = DISCOVERY_CHAIN.slice(1).some((entry) => resolution.statuses[entry.id] !== null);
      const files = checkedAlternates
        ? DISCOVERY_CHAIN.map((entry) => entry.path).join(", ")
        : DISCOVERY_CHAIN[0].path;
      return {
        ...base,
        state: HOST_STATES.DEAD,
        live: false,
        resourceCount: 0,
        probedUrl: discovery,
        probedUrls: [],
        reason: `root 404 and no discovery file answered 200 (${files}) — no documented paid path, not a dead seller`,
      };
    }
    const firstUnsettled = unsettled[0];
    return {
      ...base,
      state: HOST_STATES.UNKNOWN,
      live: false,
      resourceCount: 0,
      probedUrl: resolution.url ?? discovery,
      probedUrls: [],
      reason:
        resolution.statuses.x402 === null || resolution.statuses.x402 === 0
          ? "root 404 and the discovery file did not answer — not confirmed as no documented paid path"
          : firstUnsettled
            ? `root 404 and ${firstUnsettled.path} answered ${resolution.statuses[firstUnsettled.id]} — not confirmed as no documented paid path`
            : `root 404 and the discovery file answered ${resolution.statuses.x402} — not confirmed as no documented paid path`,
    };
  }

  return {
    ...base,
    state: HOST_STATES.UNKNOWN,
    live: false,
    resourceCount: 0,
    probedUrl: discovery,
    probedUrls: [],
    reason: "root 404 state could not be classified",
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
export function buildHostLiveness(snapshot, handlerProbe = null, manifestSample = null, manifestlessAlternates = null) {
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
      "A discovery file whose resources all 404/405 is discovery-only, not live; a root-404 host with an openapi.json or llms.txt alternate is alternate-discovery, and one with none of the four discovery files is no documented paid path, not dead. Discovery is read in order: /.well-known/x402 -> /.well-known/x402.json -> /openapi.json -> /llms.txt.",
    probedUrlSentence: PROBED_URL_SENTENCE,
    payeeRule: PAYEE_RECORD_DEFINITION,
    handlerProbe: summarizeHandlerProbe(handlerProbe),
    manifestSample: sample ? sample.summary : null,
    manifestlessAlternates: summarizeManifestlessAlternates(manifestlessAlternates),
    sources: snapshot.sources ?? null,
    summary,
    rows,
  };
}
