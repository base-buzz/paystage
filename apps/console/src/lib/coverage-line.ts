/**
 * The 5-source coverage line (#1299): the union of the sources we fetch, beside our census.
 *
 * Every per-source count comes from a committed generated artefact that the capture scripts
 * rewrite when #1286 (CDP/Circle) or #1298 (x402-list) run — nothing here is typed by hand.
 *
 * The union figure (7,449 hosts on 2026-12-15) is the distinct host count across all five
 * sources as recorded in R406 (docs/research/r406-the-union-is-7449-hosts-and-1738-of-them-are-not-in-our-census.md).
 * It is a snapshot, not a live derivation, because computing the true union requires the host
 * lists from all five sources de-duplicated, and those lists are not all in committed artefacts.
 * When they are, the union re-derives; until then it is quoted and dated.
 */
import DISCOVERY from "@/lib/discovery-index.generated.json";
import CENSUS from "@/lib/census.generated.json";
import X402_LIST from "@/lib/x402-list.generated.json";

export interface CoverageSource {
  name: string;
  url: string;
  hostCount: number;
  /** A secondary unit beside the host count, e.g. resources or services. */
  secondaryLabel: string;
  secondaryCount: number | null;
  /** Hosts in this source that are not in our census, from the source's own overlap; null when not computed. */
  outsideCensus: number | null;
  /** The date this source's count was captured. */
  capturedAt: string;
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
 * Each count is the source's own distinct-host figure from its committed artefact; the secondary
 * unit (resources, services) is what the source reports beside hosts. They are different units
 * and are never summed into one number.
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
      capturedAt: DISCOVERY.at,
    },
    {
      name: "PayAI",
      url: CENSUS.supply.source,
      hostCount: CENSUS.supply.hosts,
      secondaryLabel: "resources",
      secondaryCount: CENSUS.supply.resources,
      outsideCensus: null,
      capturedAt: CENSUS.supply.measuredAt.slice(0, 10),
    },
    {
      name: circle.name,
      url: circle.url,
      hostCount: circle.hosts,
      secondaryLabel: "resources",
      secondaryCount: circle.resources,
      outsideCensus: circle.overlap.hostsNotInCensus,
      capturedAt: DISCOVERY.at,
    },
    {
      name: "x402-list.com",
      url: X402_LIST.source.site,
      hostCount: X402_LIST.counts.hosts,
      secondaryLabel: "services",
      secondaryCount: X402_LIST.counts.services,
      outsideCensus: X402_LIST.census.hostsOutsideCensus,
      capturedAt: X402_LIST.census.at,
    },
    {
      name: "Tools atlas",
      url: "https://x402atlas.com",
      // R406 counted 1,237 distinct origins in the atlas (2,350 records, 2026-11-29). The atlas
      // file lives in ops, so this is quoted from the finding, not derived from a console artefact.
      hostCount: 1237,
      secondaryLabel: "atlas records",
      secondaryCount: 2350,
      outsideCensus: 630,
      capturedAt: "2026-11-29",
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
    `${data.sources.length} sources on ${data.unionDate} — is not the market. ` +
    `Our census holds ${count.format(data.censusHosts)} ` +
    `hostnames; ${count.format(data.outsideCensus)} of the union's are outside it.`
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
