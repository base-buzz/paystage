/**
 * The 402board host-liveness view (#1379).
 *
 * A root 404 is a property of the root, not a dead seller: of the 698 root-404 hosts in the 2026-12-16
 * capture, 342 publish a `/.well-known/x402` discovery file. A discovery file on its own is not a live
 * seller either — a resource in it has to answer 402. This module reads the generated view so the page
 * never retypes a count, and every row carries the exact URL that was probed.
 *
 * Everything here comes from `host-liveness.generated.json`, written by `scripts/gen-host-liveness.mjs`
 * from the committed snapshot in `data/host-liveness/`. The guard `scripts/check-host-state.mjs`
 * re-derives every row and count from the same classifier.
 *
 * Each row also carries the host-level payee record (#1404): one `payee` with its `sampleCount`,
 * `multiPayee` only on a second distinct payTo across routes, and `payToLabels` marking a route whose
 * 402 named the zero address as `payTo: zero`.
 *
 * A 402 is not automatically a challenge (#1519): the label and definition require the x402 terms
 * (a decodable PAYMENT-REQUIRED header or body naming a payTo). A platform 402 with no header and no
 * payTo is an outage, not a live seller.
 */
import generated from "@/lib/host-liveness.generated.json";

/**
 * The 402-is-not-a-challenge rule (#1519). A platform 402 with no PAYMENT-REQUIRED header and no
 * payTo is an outage, not an x402 challenge; only a 402 that carries the terms counts as a challenge.
 */
export const NOT_A_CHALLENGE_RULE =
  "A 402 is a challenge only when its PAYMENT-REQUIRED header decodes and names a payTo. " +
  "A platform 402 with no PAYMENT-REQUIRED header and no payTo is not a challenge — it is an outage or " +
  "gateway error, not a live seller.";

/** The measurement behind the rule: on 2026-12-16, 10 of 20 selected outage sellers returned a bare platform 402. */
export const NOT_A_CHALLENGE_EVIDENCE =
  "On 2026-12-16, a re-probe of 20 sellers selected from an outage list (10 previously returning 402/no payTo, 10 previously 5xx) found 10 returned a platform 402 with no PAYMENT-REQUIRED header and no payTo.";

export type HostState = "live" | "discovery-only" | "discovery-unprobed" | "mcp-only" | "dead" | "unknown";
export type HandlerState = "handler-broken" | "challenge-only";
export type HandlerKind = "strict" | "host-wide";

/** Which side of the sample set answered a host: its own manifest, the nine conventional paths, or neither. */
export type SampleSource = "manifest" | "nine";
/** R679's four classes over the 928 hosts whose manifests advertise a sample path. */
export type SampleClass = "manifest-only" | "both" | "nine-only" | "neither";

/** One manifest-advertised (or conventionally named) path and what it answered. */
export interface SampleProbeEntry {
  path: string;
  status: number | null;
  source: string;
}

/** The free/sample record on a liveness row: the best answer, where it came from, and the class. */
export interface HostSampleRecord {
  sampleClass: SampleClass;
  sampleSource: SampleSource | null;
  samplePath: string | null;
  sampleStatus: number | null;
  manifestPath: string | null;
  manifestStatus: number | null;
  ninePath: string | null;
  nineStatus: number | null;
  probedPaths: SampleProbeEntry[];
}

/** The 12-20 manifest sample (#1767/R679): the split over 928 hosts, re-derived from the committed rows. */
export interface ManifestSampleSummary {
  at: string | null;
  readAt: string | null;
  population: number;
  hosts: number;
  pathsProbed: number;
  hostsWithAnyAnswer: number;
  hostsWith200: number;
  hostsWith402: number;
  hostsWith5xxOr410: number;
  counts: Record<SampleClass, number>;
}

export interface HandlerProbeEntry {
  host: string;
  handlerKind: HandlerKind | null;
  samplePath: string | null;
  sampleStatus: number | null;
  paidStatus: number | null;
  rootStatus: number | null;
  controlStatus: number | null;
}

/** The recorded census handler probe (#1720, R657): nine paths on 4,671 402 hosts, re-probed at 23. */
export interface HandlerProbeSummary {
  id: string | null;
  at: string | null;
  measuredNzdt: string | null;
  reprobeAt: string | null;
  paths: string[];
  censusHosts: number;
  requestCount: number;
  hostsWithAnySampleResponse: number;
  hostsWithA200Sample: number;
  hostsWithA402Sample: number;
  hostsWith5xxOr410: number;
  reprobeHosts: number;
  counts: { strict: number; hostWide: number; notLive: number; recovered: number };
  strict: HandlerProbeEntry[];
  hostWide: HandlerProbeEntry[];
}

export interface HostLivenessRow {
  host: string;
  rootStatus: number | null;
  discoveryStatus: number | null;
  resourcesProbed: number;
  resourcesTotal: number;
  rootUrl: string;
  discoveryUrl: string;
  state: HostState;
  live: boolean;
  resourceCount: number;
  probedUrl: string;
  probedUrls: string[];
  reason: string;
  /** Live-row sub-state: live means the 402 challenge answered, not the handler. Null on non-live rows. */
  handlerState: HandlerState | null;
  /** Strict when a control path answered 404; host-wide when root or control also answered 5xx. */
  handlerKind: HandlerKind | null;
  /** The free/sample path that answered 5xx/410, when handler-broken. */
  handlerSamplePath: string | null;
  /** The status that free/sample path answered, when handler-broken. */
  handlerSampleStatus: number | null;
  /** The host's single valid payee, or null when it has none or more than one. */
  payee: string | null;
  /** Distinct valid non-zero payees across the host's sampled routes. */
  payees: string[];
  /** Sampled routes that answered 402 with a readable payTo field (including zero-address labels). */
  sampleCount: number;
  /** True only when a second distinct payTo was seen across at least two sampled routes. */
  multiPayee: boolean;
  /** How many sampled routes answered 402 naming the zero address. */
  zeroPayToRoutes: number;
  /** Route URLs whose 402 was labelled `payTo: zero`. */
  payToLabels: { url: string; label: string }[];
  /** MCP endpoint probe result, set when the root was 404 and `/mcp` was reachable (R1386). */
  mcp: {
    status: number | null;
    toolsCount: number | null;
    error: string | null;
    /** True when `/mcp` answered with at least one tool: a catalogue, whatever the x402 state says. */
    live?: boolean;
  } | null;
  /** The manifest's own `enabled` flag beside the MCP catalogue: false is a claim about x402, not a verdict (R1386). */
  enabled?: boolean | null;
  /** True when a live MCP catalogue is the only thing answering: the row is not counted dead (R1386). */
  mcpOnly?: boolean;
  /** The free/sample answer from the 12-20 manifest + nine probe, or null when the host is outside it. */
  sample?: HostSampleRecord | null;
}

export interface HostLivenessSummary {
  hosts: number;
  root404: number;
  counts: Record<HostState, number>;
  liveHosts: number;
  liveResources: number;
  sampleHosts: number;
  resourcesProbed: number;
  resources402: number;
  resourcesListed: number;
  hostsWithPayee: number;
  multiPayeeHosts: number;
  payeeSamples: number;
  zeroPayToRoutes: number;
  handlerBrokenHosts: number;
  handlerBrokenStrictHosts: number;
  handlerBrokenHostWideHosts: number;
  challengeOnlyHosts: number;
  /** Rows whose `/mcp` listed at least one tool (R1386). */
  mcpCatalogueHosts?: number;
  /** Rows whose only answer is a live MCP catalogue; excluded from the dead total (R1386). */
  mcpOnlyHosts?: number;
  /** Rows whose manifest says enabled: false (R1386). */
  disabledManifestHosts?: number;
  /** Rows with a manifest or nine sample answer. */
  sampleRows: number;
  /** Rows where only the manifest answered (none of the nine did). */
  manifestOnlyRows: number;
}

export interface HostLivenessRecord {
  schema: string;
  probeDate: string | null;
  at: string | null;
  rootUrlTemplate: string;
  discoveryUrlTemplate: string;
  discoveryPath: string;
  definition: string;
  probedUrlSentence: string;
  payeeRule: string;
  handlerProbe: HandlerProbeSummary | null;
  manifestSample: ManifestSampleSummary | null;
  /** The dated MCP/enabled probe the catalogue and enabled flag come from (R1386). */
  mcpProbe: {
    schema: string | null;
    at: string | null;
    readAt: string | null;
    snapshot: string | null;
    method: string | null;
    hosts: number;
    catalogueHosts: number;
  } | null;
  sources: Record<string, unknown> | null;
  summary: HostLivenessSummary;
  rows: HostLivenessRow[];
}

export const HOST_LIVENESS = generated as unknown as HostLivenessRecord;

export const HOST_STATE_ORDER: HostState[] = [
  "live",
  "discovery-only",
  "discovery-unprobed",
  "mcp-only",
  "dead",
  "unknown",
];

export const HOST_STATE_LABELS: Record<HostState, string> = {
  live: "Live",
  "discovery-only": "Discovery-only",
  "discovery-unprobed": "Discovery unprobed",
  "mcp-only": "MCP only",
  dead: "Dead",
  unknown: "Unknown",
};

export const HOST_STATE_DEFINITIONS: Record<HostState, string> = {
  live: "The 402 challenge answered — a listed resource (or the root, when the root is not 404) answered 402 — not the handler. The row carries the count of its 402 resources and a handler sub-state: challenge-only, or handler-broken when a free/sample path answered 5xx/410. A platform 402 with no PAYMENT-REQUIRED header and no payTo is not a challenge and is not counted live.",
  "discovery-only": "Root 404 and the discovery file answered 200, but no probed resource answered 402 (404/405 or another non-402 answer; a platform 402 with no PAYMENT-REQUIRED/payTo is not a challenge), or the file lists no resources. A discovery file alone is not a live seller.",
  "discovery-unprobed": "Root 404 and the discovery file answered 200 with resources listed, but none of those resources were in the dated probe sample. Not counted live and not counted dead.",
  "mcp-only": "Root 404 and no discovery file, but /mcp answered with a tools catalogue: the x402 surface is absent, the host is not. Kept out of the dead total; the manifest's enabled flag is reported beside the tool count.",
  dead: "Root 404 and no discovery file: https://<host>/.well-known/x402 answered 404, and no MCP catalogue answered at /mcp. A host whose /mcp lists tools is not counted dead.",
  unknown: "Root 404 and the discovery file answered something other than 200 or 404, or did not answer. Not counted live or dead.",
};

export const HANDLER_STATE_ORDER: HandlerState[] = ["handler-broken", "challenge-only"];

export const HANDLER_STATE_LABELS: Record<HandlerState, string> = {
  "handler-broken": "Handler-broken",
  "challenge-only": "Challenge-only",
};

export const HANDLER_STATE_DEFINITIONS: Record<HandlerState, string> = {
  "handler-broken":
    "The 402 challenge answered (the host is still live and payable), but a free/sample path answered 5xx or 410. " +
    "Strict when a random control path answered 404 — the sample path is specifically broken; host-wide when root or control also answered 5xx.",
  "challenge-only":
    "The live label rests on the 402 challenge answering, not on the handler: no free/sample path answered 5xx/410 " +
    "(a healthy 200 sample stays challenge-only — the 402 is what makes the host live).",
};

export const SAMPLE_CLASS_ORDER: SampleClass[] = ["manifest-only", "both", "nine-only", "neither"];

export const SAMPLE_CLASS_LABELS: Record<SampleClass, string> = {
  "manifest-only": "Manifest only",
  both: "Manifest and nine",
  "nine-only": "Nine only",
  neither: "Neither",
};

export const SAMPLE_CLASS_DEFINITIONS: Record<SampleClass, string> = {
  "manifest-only":
    "The host's own manifest advertises a free/sample path that answered, and none of the nine conventional paths did. " +
    "A nine-path probe cannot see this host's free surface at all.",
  both: "A manifest-advertised path and one of the nine conventional paths both answered.",
  "nine-only": "One of the nine conventional paths answered; no manifest-advertised path did.",
  neither: "Neither a manifest-advertised path nor one of the nine answered (400/404 and a transport failure are not answers).",
};

export const SAMPLE_SOURCE_LABELS: Record<SampleSource, string> = {
  manifest: "from the manifest",
  nine: "from the nine",
};

/** The exact URLs the page says were probed, with the template and the concrete discovery URL. */
export const PROBED_URL_TEMPLATE = "https://<host>/.well-known/x402";
export const ROOT_PROBED_URL_TEMPLATE = "https://<host>/";

const COUNT = new Intl.NumberFormat("en-US");

export function formatLivenessCount(value: number): string {
  return COUNT.format(value);
}

export function stateLabel(state: HostState): string {
  return HOST_STATE_LABELS[state] ?? state;
}

export function handlerLabel(state: HandlerState): string {
  return HANDLER_STATE_LABELS[state] ?? state;
}

/** The census handler probe sentence (#1720/R657): nine paths, 4,671 hosts, 23 → 5 strict + 6 host-wide. */
export function handlerProbeSentence(record: HostLivenessRecord = HOST_LIVENESS): string {
  const probe = record.handlerProbe;
  if (!probe) return "";
  const n = formatLivenessCount;
  const paths = probe.paths.join(", ");
  return (
    `Census handler probe (${probe.id ?? "R657"}, ${probe.at ?? "undated"}): nine free/sample paths (${paths}) were ` +
    `probed on ${n(probe.censusHosts)} 402 hosts (${n(probe.requestCount)} requests). ` +
    `${n(probe.hostsWith5xxOr410)} hosts answered 5xx/410 on a sample path; at re-probe, ` +
    `${n(probe.counts.strict)} were strict challenge-live · handler-broken (paid route 402, sample 5xx/410, control 404) and ` +
    `${n(probe.counts.hostWide)} were whole-host broken (root or control also 5xx); ` +
    `${n(probe.counts.notLive)} no longer answered 402 on the paid route and ${n(probe.counts.recovered)} recovered. ` +
    `Live means the 402 challenge answered, not the handler.`
  );
}

export function rowsInState(state: HostState, record: HostLivenessRecord = HOST_LIVENESS): HostLivenessRow[] {
  return record.rows.filter((row) => row.state === state);
}

/**
 * The MCP catalogue a row serves, if any (#1386): a `/mcp` that answered with at least one tool.
 * A disabled manifest does not hide it, and it never turns the row live on its own.
 */
export function mcpCatalogue(row: HostLivenessRow): { toolsCount: number; status: number | null } | null {
  const mcp = row.mcp;
  if (!mcp || mcp.toolsCount === null || mcp.toolsCount === undefined || mcp.toolsCount <= 0) return null;
  if (mcp.status === null || mcp.status === 404) return null;
  return { toolsCount: mcp.toolsCount, status: mcp.status };
}

/** `disabled · MCP <count> tools` when the manifest is disabled, `MCP <count> tools` otherwise; null with no catalogue. */
export function mcpCatalogueLabel(row: HostLivenessRow): string | null {
  const catalogue = mcpCatalogue(row);
  if (!catalogue) return null;
  const tools = `${catalogue.toolsCount} tool${catalogue.toolsCount === 1 ? "" : "s"}`;
  return row.enabled === false ? `disabled · MCP ${tools}` : `MCP ${tools}`;
}

/** The enabled flag as its own label, so it is reported beside the catalogue rather than inside it. */
export function enabledLabel(row: HostLivenessRow): string | null {
  if (row.enabled === true) return "manifest enabled";
  if (row.enabled === false) return "manifest disabled";
  return null;
}

/** Rows whose only answer is a live MCP catalogue: they keep their x402 state and are never counted dead. */
export function mcpOnlyRows(record: HostLivenessRecord = HOST_LIVENESS): HostLivenessRow[] {
  return record.rows.filter((row) => row.state === "mcp-only");
}

/** The sentence beside the dead count: MCP-serving hosts are not dead, and the manifest flag is not a verdict. */
export function mcpCatalogueSentence(record: HostLivenessRecord = HOST_LIVENESS): string {
  const s = record.summary;
  const n = formatLivenessCount;
  const catalogue = s.mcpCatalogueHosts ?? record.rows.filter((row) => mcpCatalogue(row) !== null).length;
  const mcpOnly = s.mcpOnlyHosts ?? mcpOnlyRows(record).length;
  const disabled = s.disabledManifestHosts ?? record.rows.filter((row) => row.enabled === false).length;
  const withCatalogue = record.rows.filter((row) => mcpCatalogue(row) !== null);
  const disabledWithCatalogue = withCatalogue.filter((row) => row.enabled === false).length;
  return (
    `${n(catalogue)} hosts answered /mcp with a tools catalogue: ${n(mcpOnly)} of them have no x402 root or discovery file ` +
    `(MCP only, not counted dead) and the rest keep their x402 state. ` +
    `${n(disabled)} manifest${disabled === 1 ? "" : "s"} said enabled: false` +
    (disabledWithCatalogue > 0
      ? `, and ${n(disabledWithCatalogue)} of those still served a catalogue — a disabled manifest is a claim about x402, not a verdict on the host. `
      : ". ") +
    `The enabled flag is printed beside each catalogue, and a catalogue never turns a row live.`
  );
}

/** The one sentence the page must print: what URLs were probed and that no payment was made. */
export function probedUrlSentence(record: HostLivenessRecord = HOST_LIVENESS): string {
  return record.probedUrlSentence;
}

export function livenessSummarySentence(record: HostLivenessRecord = HOST_LIVENESS): string {
  const s = record.summary;
  const hosts = (n: number) => `${formatLivenessCount(n)} host${n === 1 ? "" : "s"}`;
  return (
    `${hosts(s.hosts)} recorded a root 404 in the ${record.probeDate ?? "undated"} probe: ` +
    `${hosts(s.counts.live)} live (at least one 402 resource), ` +
    `${hosts(s.counts["discovery-only"])} discovery-only, ` +
    `${hosts(s.counts["discovery-unprobed"])} discovery-unprobed, ` +
    `${hosts(s.counts.dead)} dead (no discovery file), and ` +
    `${hosts(s.counts.unknown)} unknown.`
  );
}

export function liveResourceSentence(record: HostLivenessRecord = HOST_LIVENESS): string {
  const s = record.summary;
  return (
    `${formatLivenessCount(s.resources402)} of ${formatLivenessCount(s.resourcesProbed)} sampled resources across ` +
    `${formatLivenessCount(s.sampleHosts)} hosts answered 402, leaving ` +
    `${formatLivenessCount(s.liveHosts)} hosts live on the dated sample. ` +
    `A discovery file alone is not counted live; a resource in it has to answer 402. ` +
    `${NOT_A_CHALLENGE_RULE} ${NOT_A_CHALLENGE_EVIDENCE} ` +
    `x402 is early, and this is one dated probe rather than a market verdict.`
  );
}

export function probeDateLine(record: HostLivenessRecord = HOST_LIVENESS): string {
  return `Probe date ${record.probeDate ?? "undated"}${record.at ? ` (${record.at})` : ""}`;
}

/**
 * The sample column's sentence for one row. A host with an answer shows the path, its status and which
 * side named it; a host with none says so, and never claims "no free sample" for a host that has one.
 */
export function sampleText(row: HostLivenessRow): string {
  const sample = row.sample;
  if (!sample || sample.sampleSource === null || sample.samplePath === null) {
    return row.sample ? "no sample path answered" : "not in the 12-20 sample";
  }
  const status = sample.sampleStatus === null ? "no answer" : String(sample.sampleStatus);
  return `${sample.samplePath} · ${status} · ${SAMPLE_SOURCE_LABELS[sample.sampleSource]}`;
}

/** The sample set: the manifest's advertised paths plus the nine conventional ones (#1767). */
export function sampleSetSentence(record: HostLivenessRecord = HOST_LIVENESS): string {
  const sample = record.manifestSample;
  const nine = record.handlerProbe?.paths ?? [];
  const nineSentence = nine.length > 0 ? `the nine conventional paths (${nine.join(", ")})` : "the nine conventional paths";
  if (!sample) return `The sample set is ${nineSentence}.`;
  return (
    `The sample set is the manifest's advertised free/sample paths plus ${nineSentence}: a host's own ` +
    `/.well-known/x402, llms.txt or openapi.json names the paths it serves (a path segment try, sample, demo, sandbox, free, ` +
    `playground or trial; at most four probed per host), and the nine are probed as the fallback. ` +
    `On ${sample.readAt ?? "the sample date"}, ${formatLivenessCount(sample.hosts)} hosts advertised a sample path and ` +
    `${formatLivenessCount(sample.pathsProbed)} paths were probed; a 400 or 404 is not an answer.`
  );
}

/** The summary sentence over the 928-host sample, with the manifest-only count beside the nine-only one. */
export function manifestSampleSentence(record: HostLivenessRecord = HOST_LIVENESS): string {
  const sample = record.manifestSample;
  if (!sample) return "";
  const n = formatLivenessCount;
  return (
    `Of the ${n(sample.hosts)} hosts whose manifests advertise a sample path, ` +
    `${n(sample.counts["manifest-only"])} answer only on a manifest path and none of the nine, ` +
    `${n(sample.counts.both)} on both, ${n(sample.counts["nine-only"])} only on the nine, and ` +
    `${n(sample.counts.neither)} on neither. On the manifest paths, ${n(sample.hostsWith200)} hosts answered 200, ` +
    `${n(sample.hostsWith402)} answered 402 (a paid route advertised among free ones) and ` +
    `${n(sample.hostsWith5xxOr410)} answered 5xx/410. A nine-path probe is a lower bound on the paths, not on the hosts.`
  );
}
