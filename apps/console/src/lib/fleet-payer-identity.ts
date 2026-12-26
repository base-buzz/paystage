/**
 * The fleet's payer identity, as three figures rather than one (#1839, R790).
 *
 * A "unique buyers" count answers three different questions with one number:
 *
 *   - **authorising wallets** — the sending wallets that sign / send the payments (192);
 *   - **funding clusters** — the first-hop funders behind those wallets (109, largest 45 = 23.4%);
 *   - **relay submitters** — the wallets that broadcast the transactions and pay the gas (21, 20 of
 *     them funded from one address).
 *
 * The last one is the trap: the relay group is **infrastructure**, not a buyer identity. A count that
 * merges it with the authorising wallets turns one funded group into "21 buyers" or, worse, subtracts it
 * from 192 and invents an owner. So the three figures are printed together, each with its definition, and
 * the relay figure always carries the sentence that it is not a buyer.
 *
 * The measured figures are committed, not typed: `fleet-payer-identity.generated.json` is written by
 * `bin/fleet-payer-identity.mjs` in the ops tree from the R790 artefacts, and this module only reads and
 * validates it. `identityFromClusterSet` is the same division over an arbitrary set, so a fixture can prove
 * a fleet-like cluster set renders 192 / 109 / 21 and never collapses to one number.
 */

import IDENTITY_JSON from "@/lib/fleet-payer-identity.generated.json";

export const NOT_MEASURED = "not measured";

/** One figure of the identity, with the definition a reader needs to tell it from the other two. */
export type IdentityFigure = {
  value: number | null;
  definition: string;
};

export type FleetPayerIdentity = {
  schema: string;
  row: number;
  subject: string;
  measured_on: string;
  method_url: string;
  method_file: string;
  figures: {
    authorising_wallets: IdentityFigure;
    funding_clusters: { clusters: number | null; largest: number | null; largest_share: number | null; definition: string };
    relay_submitters: {
      count: number | null;
      funded_from_one_address: number | null;
      funder: string | null;
      definition: string;
      not_a_buyer: string;
    };
  };
};

/** The sentence that must travel with the relay figure wherever it is printed. */
export const RELAY_IS_NOT_A_BUYER =
  "the relay submitters are a funded group that broadcasts the calls, not the buyers: they pay gas, the 192 wallets authorise the payments";

/** The retired shape: one count standing for all three questions. */
const RETIRED_SINGLE_NUMBER = /(\b\d[\d,]*\s+(?:unique\s+)?buyers?\b)/i;

function positiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

/**
 * Read and validate the committed artifact. A figure that is missing, or a relay figure without its
 * not-a-buyer sentence, throws rather than rendering a number we cannot stand behind.
 */
export function readFleetPayerIdentity(json: unknown): FleetPayerIdentity {
  const identity = json as FleetPayerIdentity;
  const figures = identity?.figures;
  if (!figures) throw new Error("fleet payer identity: the artifact has no figures");
  if (!positiveInteger(figures.authorising_wallets?.value)) throw new Error("fleet payer identity: authorising wallets is not a positive integer");
  if (!positiveInteger(figures.funding_clusters?.clusters)) throw new Error("fleet payer identity: funding clusters is not a positive integer");
  if (!positiveInteger(figures.relay_submitters?.count)) throw new Error("fleet payer identity: relay submitters is not a positive integer");
  if (figures.relay_submitters?.not_a_buyer !== RELAY_IS_NOT_A_BUYER) {
    throw new Error("fleet payer identity: the relay figure does not carry the not-a-buyer sentence");
  }
  if (!identity.measured_on) throw new Error("fleet payer identity: the artifact has no measurement date");
  if (!identity.method_url) throw new Error("fleet payer identity: the artifact has no method link");
  return identity;
}

/** A count, or "not measured" — never 0 for a missing figure. */
/** The committed artifact, validated on read. A figure missing from it throws at import, not at render. */
export const FLEET_PAYER_IDENTITY: FleetPayerIdentity = readFleetPayerIdentity(IDENTITY_JSON);

export function formatIdentityCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_MEASURED;
  return value.toLocaleString("en-US");
}

/** A share, one decimal. Null is "not measured", never 0.0%. */
export function formatIdentityShare(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_MEASURED;
  return `${(value * 100).toFixed(1)}%`;
}

/** The three figures as the one line the market surface prints, the relay clause included. */
export function identitySentence(identity: FleetPayerIdentity): string {
  const { authorising_wallets: wallets, funding_clusters: clusters, relay_submitters: relay } = identity.figures;
  return (
    `${formatIdentityCount(wallets.value)} authorising wallets · ` +
    `${formatIdentityCount(clusters.clusters)} funding clusters (largest ${formatIdentityShare(clusters.largest_share)}) · ` +
    `${formatIdentityCount(relay.count)} relay submitters (${formatIdentityCount(relay.funded_from_one_address)} funded from one address)`
  );
}

/**
 * The same division over an arbitrary cluster set, so a fixture can prove the three figures stay three.
 * Each wallet names its funder and its relay submitter; an unknown funder is that wallet's own cluster
 * (counted, never dropped) and an unknown submitter is not merged into another.
 */
export function identityFromClusterSet(set: {
  wallets: Array<{ wallet: string; funder?: string | null; submitter?: string | null; submitterFunder?: string | null }>;
}): { authorisingWallets: number; fundingClusters: number; largestCluster: number; relaySubmitters: number; relayFundedFromOneAddress: number } {
  const wallets = Array.isArray(set?.wallets) ? set.wallets : [];
  if (wallets.length === 0) throw new Error("fleet payer identity: an empty wallet set has no identity to report");
  const funders = new Map<string, number>();
  const submitters = new Map<string, string | null>();
  for (const wallet of wallets) {
    const funder = wallet.funder ?? `unknown:${wallet.wallet}`;
    funders.set(funder, (funders.get(funder) ?? 0) + 1);
    submitters.set(wallet.submitter ?? `unknown:${wallet.wallet}`, wallet.submitterFunder ?? null);
  }
  const relayFunders = new Map<string, number>();
  for (const funder of submitters.values()) relayFunders.set(funder ?? "unknown", (relayFunders.get(funder ?? "unknown") ?? 0) + 1);
  const largest = Math.max(...funders.values());
  return {
    authorisingWallets: wallets.length,
    fundingClusters: funders.size,
    largestCluster: largest,
    relaySubmitters: submitters.size,
    relayFundedFromOneAddress: Math.max(...relayFunders.values()),
  };
}

/**
 * What is wrong with a published sentence that carries the identity. Empty is good. It must carry all
 * three figures, the measurement date and the method link, and it must never call the fleet "N buyers".
 */
export function identityTextProblems(text: string, identity: FleetPayerIdentity): string[] {
  const problems: string[] = [];
  const s = String(text ?? "");
  const needs: Array<[string, string]> = [
    [String(identity.figures.authorising_wallets.value), "the authorising-wallet figure"],
    [String(identity.figures.funding_clusters.clusters), "the funding-cluster figure"],
    [String(identity.figures.relay_submitters.count), "the relay-submitter figure"],
    [identity.measured_on, "the measurement date"],
    [identity.method_url, "the method link"],
    [RELAY_IS_NOT_A_BUYER, "the relay-is-not-a-buyer sentence"],
  ];
  for (const [needle, what] of needs) if (!s.includes(needle)) problems.push(`omits ${what} (${needle})`);
  const retired = s.match(RETIRED_SINGLE_NUMBER);
  if (retired) problems.push(`calls the fleet "${retired[1]}" — one number for three questions, and a relayer group is not a buyer`);
  return problems;
}
