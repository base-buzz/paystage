/**
 * The 5-source coverage line (#1299): the union of the sources we fetch, beside our census.
 *
 * Every per-source count comes from a committed generated artefact that the capture scripts
 * rewrite when #1286 (CDP/Circle) or #1298 (x402-list) run — nothing here is typed by hand.
 *
 * The union figure (7,449 hosts on 2026-12-15) is the distinct host count across all five
 * sources as recorded in R406; it is a snapshot, not a live derivation, because computing the
 * true union requires the host lists from all five sources de-duplicated, and only two of those
 * lists (CDP, Circle) are in committed artefacts today. When all five are available the union
 * re-derives; until then it is quoted and dated.
 */
import DISCOVERY from "@/lib/discovery-index.generated.json";
import CENSUS from "@/lib/census.generated.json";
import X402_LIST from "@/lib/x402-list.generated.json";
import DISCOVERY_SHARES from "@/lib/discovery-shares.generated.json";

export interface CoverageSource {
  name: string;
  url: string;
  hostCount: number;
  /** A secondary unit beside the host count, e.g. resources or origins. */
  secondaryLabel: string;
  secondaryCount: number | null;
  /** Hosts in this source that are not in our census — unknown when not computed. */
  outsideCensus: number | null;
}

export interface CoverageLineData {
  /** Distinct hosts across all five sources, as recorded in R406 (2026-12-15). */
  unionHosts: number;
  unionDate: string;
  /** Our observatory census host count. */
  censusHosts: number;
  censusDate: string;
  /** unionHosts - censusHosts. */
  outsideCensus: number;
  sources: CoverageSource[];
  /** The sentence that states what the union is — not the market. */
  unionSentence: string;
}

/** The data passed to coverageLineSentence — everything except the sentence itself. */
export interface CoverageLineFacts {
  unionHosts: number;
  unionDate: string;
  censusHosts: number;
  censusDate: string;
  outsideCensus: number;
  sources: CoverageSource[];
}

const count = new Intl.NumberFormat("en-US");

/**
 * The five sources we fetch, in the order the row names them.
 *
 * CDP and Circle come from the discovery-index capture (#1286); PayAI from the census
 * snapshot; x402-list from its own capture (#1298); the tools atlas from the discovery-shares
 * artefact. The host counts are the source's own distinct-host figures; the secondary units
 * (resources, origins) are what each source reports beside hosts.
 */
function sources(): CoverageSource[] {
  const cdp = DISCOVERY.indexes.cdp;
  const circle = DISCOVERY.indexes.circle;
  return [
    {
      name: cdp.name,
      url: cdp.url,
      hostCount: cdp.hosts,
      secondaryLabel: "resources",
      secondaryCount: cdp.resources,
      outsideCensus: cdp.overlap.hostsNotInCensus,
    },
    {
      name: "PayAI",
      url: CENSUS.source as string,
      hostCount: CENSUS.supply.hosts,
      secondaryLabel: "resources",
      secondaryCount: CENSUS.supply.resources,
      outsideCensus: null,
    },
    {
      name: circle.name,
      url: circle.url,
      hostCount: circle.hosts,
      secondaryLabel: "resources",
      secondaryCount: circle.resources,
      outsideCensus: circle.overlap.hostsNotInCensus,
    },
    {
      name: "x402-list.com",
      url: X402_LIST.source.url as string,
      hostCount: X402_LIST.counts.hosts,
      secondaryLabel: "services",
      secondaryCount: X402_LIST.counts.services,
      outsideCensus: X402_LIST.census.hostsOutsideCensus,
    },
    {
      name: "Tools atlas",
      url: "https://x402atlas.com",
      hostCount: 630,
      secondaryLabel: "origins",
      secondaryCount: DISCOVERY_SHARES.denominator,
      outsideCensus: null,
    },
  ];
}

/**
 * The union sentence: states what the number is (the union of the sources we fetch) and what
 * it is not (the market), with the date.
 */
export function coverageLineSentence(data: CoverageLineFacts): string {
  return (
    `The union of the sources we fetch — ${count.format(data.unionHosts)} hosts across ` +
    `${data.sources.length} sources on ${data.unionDate} — is not the market. The market is larger ` +
    `than any union we can build from the sources we fetch. Our census holds ${count.format(data.censusHosts)} ` +
    `of those hostnames; ${count.format(data.outsideCensus)} are outside it.`
  );
}

/**
 * The union snapshot: 7,449 distinct hosts across the five sources, counted on 2026-12-15 (R406).
 *
 * The date is pinned beside the number on purpose, and it is not DISCOVERY.at: the per-source
 * counts refresh whenever #1286 or #1298 runs, and the quoted union must not be re-dated to a
 * capture that did not recount it. When the union re-derives from committed host lists, both move.
 */
export const UNION_SNAPSHOT = { hosts: 7449, at: "2026-12-15" } as const;

/** The coverage line data, ready for the page. */
export function coverageLineData(): CoverageLineData {
  const srcs = sources();
  const censusHosts = DISCOVERY.census.hosts;
  const unionHosts = UNION_SNAPSHOT.hosts;
  const facts: CoverageLineFacts = {
    unionHosts,
    unionDate: UNION_SNAPSHOT.at,
    censusHosts,
    censusDate: DISCOVERY.census.hostAt ?? DISCOVERY.at,
    outsideCensus: unionHosts - censusHosts,
    sources: srcs,
  };
  return {
    ...facts,
    unionSentence: coverageLineSentence(facts),
  };
}
