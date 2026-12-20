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
 */
import generated from "@/lib/host-liveness.generated.json";

export type HostState =
  | "live"
  | "deployment-disabled"
  | "non-x402-402"
  | "discovery-only"
  | "discovery-unprobed"
  | "dead"
  | "unknown";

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
  /** 402 routes that answered a wall: no PAYMENT-REQUIRED and no readable accepts[]. */
  wallCount?: number;
  /** True when this live host serves no /.well-known/x402 (404/410): an x402 seller with a discovery gap. */
  manifestless?: boolean;
  /** The discovery file's state: served (200), absent (404/410) or blocked (anything else). */
  manifestState?: "served" | "absent" | "blocked";
  /** The 402 class of the row's deciding answer, when one was read. */
  challengeState?: "x402-402" | "deployment_disabled" | "non_x402_402";
  /** The Vercel error header, kept so a disabled deployment is named rather than guessed. */
  xVercelError?: string | null;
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
  /** 402 hosts that answered a wall (no challenge), split by class. */
  wallHosts?: number;
  deploymentDisabledHosts?: number;
  nonX402402Hosts?: number;
  /** Live hosts that serve no /.well-known/x402. */
  manifestlessHosts?: number;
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
  sources: Record<string, unknown> | null;
  summary: HostLivenessSummary;
  rows: HostLivenessRow[];
}

export const HOST_LIVENESS = generated as unknown as HostLivenessRecord;

export const HOST_STATE_ORDER: HostState[] = [
  "live",
  "deployment-disabled",
  "non-x402-402",
  "discovery-only",
  "discovery-unprobed",
  "dead",
  "unknown",
];

export const HOST_STATE_LABELS: Record<HostState, string> = {
  live: "Live",
  "deployment-disabled": "Deployment disabled",
  "non-x402-402": "Non-x402 402",
  "discovery-only": "Discovery-only",
  "discovery-unprobed": "Discovery unprobed",
  dead: "Dead",
  unknown: "Unknown",
};

export const HOST_STATE_DEFINITIONS: Record<HostState, string> = {
  live: "At least one probed route answered 402 with a payment challenge (a PAYMENT-REQUIRED header or a readable accepts[]). The row carries the count of those routes, and says manifestless when the host serves no discovery file.",
  "deployment-disabled": "Every 402 answered was a wall with no payment challenge, and the Vercel x-vercel-error header says DEPLOYMENT_DISABLED. A disabled deployment is not a paid seller and not a paywall.",
  "non-x402-402": "Every 402 answered was a wall with no payment challenge and no Vercel DEPLOYMENT_DISABLED marker (a quota, trial or router limit, or another bare 402). A 402 is not a challenge, so this host is not a paid seller.",
  "discovery-only": "Root 404 and the discovery file answered 200, but no probed resource answered 402 with a challenge (404/405, walls or another non-402 answer), or the file lists no resources. A discovery file alone is not a live seller.",
  "discovery-unprobed": "Root 404 and the discovery file answered 200 with resources listed, but none of those resources were in the dated probe sample. Not counted live and not counted dead.",
  dead: "Root 404 and no discovery file: https://<host>/.well-known/x402 answered 404.",
  unknown: "Root 404 and the discovery file answered something other than 200 or 404, or did not answer. Not counted live or dead.",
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

export function rowsInState(state: HostState, record: HostLivenessRecord = HOST_LIVENESS): HostLivenessRow[] {
  return record.rows.filter((row) => row.state === state);
}

/** The one sentence the page must print: what URLs were probed and that no payment was made. */
export function probedUrlSentence(record: HostLivenessRecord = HOST_LIVENESS): string {
  return record.probedUrlSentence;
}

export function livenessSummarySentence(record: HostLivenessRecord = HOST_LIVENESS): string {
  const s = record.summary;
  const hosts = (n: number) => `${formatLivenessCount(n)} host${n === 1 ? "" : "s"}`;
  const walls = (s.counts["deployment-disabled"] ?? 0) + (s.counts["non-x402-402"] ?? 0);
  return (
    `${hosts(s.hosts)} were probed in the ${record.probeDate ?? "undated"} capture: ` +
    `${hosts(s.counts.live)} live (at least one 402 with a payment challenge), ` +
    `${hosts(walls)} answering only 402 walls (no challenge), ` +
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
    `${formatLivenessCount(s.sampleHosts)} hosts answered 402 with a payment challenge, leaving ` +
    `${formatLivenessCount(s.liveHosts)} hosts live on the dated sample. ` +
    `A discovery file alone is not counted live; a resource has to answer 402 with a challenge, and a 402 with none ` +
    `(a disabled deployment, a quota wall) is counted apart as a wall, not as a seller. ` +
    `x402 is early, and this is one dated probe rather than a market verdict.`
  );
}

export function probeDateLine(record: HostLivenessRecord = HOST_LIVENESS): string {
  return `Probe date ${record.probeDate ?? "undated"}${record.at ? ` (${record.at})` : ""}`;
}
