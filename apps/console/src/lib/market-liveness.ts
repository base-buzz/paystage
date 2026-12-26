/**
 * The liveness definition behind the Market tab (#1354 / R381, #1377 / R458-R459).
 *
 * The observatory capture's liveness is a path probe at a listed path, dated by each host's own
 * check. It is not a root probe: R381's root sweep on 2026-12-16 found 945 root-dead hosts, 578 of
 * them live at their listed path and 699 hosts not live at their listed path that answer 200 at the
 * root. A root 404 is not a dead provider: R458's discovery probe of the 698 root-404 hosts found
 * 342 answer 200 and 1 answers 402 at https://<host>/.well-known/x402 (343 live, 355 unknown, 0
 * dead), the same root probe's 698/236 root-404/unreachable split is root behaviour rather than a
 * dead-provider count, and R459's paid-path sample found 355 of 400 resources on 74 of 98 hosts
 * answer 402. The
 * root sweep is kept beside the path liveness and never substituted for it; the 1,066 not-live
 * hosts are queued for a dated path re-check.
 *
 * Every figure and sentence is read from `market-liveness.generated.json`, mirrored from the ops
 * artifact `docs/state/market-liveness.json` by `bin/market-liveness.mjs`. This module types no
 * count and retypes no date, so the prose cannot drift from the capture.
 */
import generated from "@/lib/market-liveness.generated.json";

export interface MarketLivenessCrossTab {
  total: number;
  pathLive: number;
  pathNotLive: number;
  rootDead: number;
  rootAlive: number;
  liveButRootDead: number;
  liveButRootAlive: number;
  notLiveButRootAlive: number;
  notLiveButRootDead: number;
  disagreement: number;
  disagreementShare: number;
  rootDeadShare: number;
}

export interface MarketLivenessArtifact {
  schema: string;
  source: {
    r381: string;
    capture: string;
    captureDate: string;
    snapshotSha256: string;
    rows: number;
    rootSweep: string;
  };
  definition: string;
  pathProbe: {
    probe: "path";
    probeAt: string;
    datedBy: string;
    captureDate: string;
    total: number;
    live: number;
    notLive: number;
    liveShare: number;
    notLiveShare: number;
    checkedAtDistribution: Record<string, number>;
    checkedRange: { from: string; to: string } | null;
    neverChecked: number;
  };
  rootSweep: {
    probe: "root";
    probeAt: string;
    method: string;
    measuredOn: string;
    windowNz: string;
    windowUtc: string;
    hosts: number;
    statusCounts: Record<string, number>;
    rootDead: number;
    rootAlive: number;
    rootDeadShare: number;
    note: string;
  };
  crossTab: MarketLivenessCrossTab;
  discoveryProbe: {
    schema: string;
    probe: "discovery";
    probeAt: string;
    measuredOn: string;
    source: string;
    hosts: number;
    byStatus: Record<string, number>;
    manifestHosts: number;
    live: number;
    unknown: number;
    dead: number;
    rootSplit: {
      probed: number;
      root404: number;
      rootUnreachable: number;
      note: string;
    };
    rule: string;
    paidPath: {
      schema: string;
      probe: "paid-path";
      probeAt: string;
      measuredOn: string;
      source: string;
      sample: number;
      hostsInSample: number;
      hostsWithAny402: number;
      resources402: number;
      resources402Share: number;
    };
  };
  copy: {
    definition: string;
    liveness: string;
    rootSweep: string;
    queue: string;
    discovery: string;
    paidPath: string;
  };
  recheckQueue: {
    schema: string;
    file: string;
    probe: "path";
    probeAt: string;
    queuedOn: string;
    count: number;
    replacedByRootProbe: boolean;
    reason: string;
  };
}

export const MARKET_LIVENESS = generated as unknown as MarketLivenessArtifact;

/** The published sentences, in order: path liveness, root sweep, path re-check, discovery liveness and paid-path sample. */
export function marketLivenessSentences(record: MarketLivenessArtifact = MARKET_LIVENESS): string[] {
  return [record.copy.liveness, record.copy.rootSweep, record.copy.queue, record.copy.discovery, record.copy.paidPath];
}
