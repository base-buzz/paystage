import raw from "@/lib/orthogonal-supply.json";

/**
 * Orthogonal's live x402 shape (#1530), read from `orthogonal-supply.json`.
 *
 * `scripts/orthogonal-supply.mjs` fetched `https://api.orthogonal.com/openapi.json`, counted
 * what it offers, and probed one x402/Base offer per provider prefix for a live HTTP 402. Every
 * number the member page prints about Orthogonal comes from this snapshot, never from the TSX:
 * the page shows 72 provider prefixes, 71 answering 402, 59 distinct gateway payees, and the
 * dated spec read.
 *
 * The distinction the copy must keep: the OpenAPI carries price and offers but **no payTo**; the
 * live 402 carries the payee in the base64 `payment-required` header (`accepts[0].payTo`). The
 * payee is Orthogonal's gateway address, not the upstream provider's.
 */
export interface OrthogonalOfferCounts {
  x402Base: number;
  x402Monad: number;
  mpp: number;
  np: number;
}

export interface OrthogonalSpecRead {
  url: string;
  readAt: string;
  readOn: string;
  bytes: number;
  sha256: string;
  openapi: string | null;
  title: string | null;
  version: string | null;
  paths: number;
  paymentInfoOperations: number;
  paymentInfoPaths: number;
  providerPrefixes: number;
  offers: OrthogonalOfferCounts;
  payToStrings: { payTo: number; pay_to: number; payee: number };
}

export interface OrthogonalProbeRow {
  prefix: string;
  method: string;
  path: string;
  offerUrl: string;
  priceUsd: number | null;
  status: number;
  header: string | null;
  payTo: string | null;
  amount: string | null;
  network: string | null;
  error: string | null;
  attempts: { method: string; path: string; status: number; payTo: string | null }[];
}

export interface OrthogonalPrefixProbe {
  probedAt: string;
  probedOn: string;
  prefixes: number;
  statuses: Record<string, number>;
  answered402: number;
  distinctPayees: number;
  sharedPayeeGroups: string[][];
  challengeHeaders: Record<string, number>;
  example: { prefix: string; priceUsd: number | null; amount: string | null; network: string | null; payTo: string | null } | null;
  rows: OrthogonalProbeRow[];
}

export interface OrthogonalSupply {
  schema: string;
  spec: OrthogonalSpecRead;
  challenge: {
    transport: string;
    header: string;
    encoding: string;
    payToLocation: string;
    note: string;
  };
  prefixProbe: OrthogonalPrefixProbe;
}

const snapshot = raw as OrthogonalSupply;

export const ORTHOGONAL_SUPPLY = snapshot;
export const ORTHOGONAL_SPEC = snapshot.spec;
export const ORTHOGONAL_CHALLENGE = snapshot.challenge;
export const ORTHOGONAL_PROBE = snapshot.prefixProbe;

const count = (value: number): string => value.toLocaleString("en-US");

export const ORTHOGONAL_COUNTS = {
  specPaths: ORTHOGONAL_SPEC.paths,
  paymentOperations: ORTHOGONAL_SPEC.paymentInfoOperations,
  prefixes: ORTHOGONAL_PROBE.prefixes,
  answered402: ORTHOGONAL_PROBE.answered402,
  not402: ORTHOGONAL_PROBE.prefixes - ORTHOGONAL_PROBE.answered402,
  distinctPayees: ORTHOGONAL_PROBE.distinctPayees,
  prefixesSharingAPayee: ORTHOGONAL_PROBE.prefixes - ORTHOGONAL_PROBE.distinctPayees,
  specPayToStrings: ORTHOGONAL_SPEC.payToStrings.payTo + ORTHOGONAL_SPEC.payToStrings.pay_to,
};

/** `72 provider prefixes → 71 answering 402 → 59 gateway payees`, derived from the snapshot. */
export function orthogonalShapeLine(): string {
  const c = ORTHOGONAL_COUNTS;
  return `${c.prefixes} provider prefixes → ${c.answered402} answering HTTP 402 → ${c.distinctPayees} gateway payees`;
}

/** The spec-read sentence: counts, date and file size, all from the snapshot. */
export function orthogonalSpecLine(): string {
  const c = ORTHOGONAL_COUNTS;
  return (
    `Spec read ${ORTHOGONAL_SPEC.readOn}: ${count(c.specPaths)} paths, ${count(c.paymentOperations)} operations carrying ` +
    `\`x-payment-info\`, ${count(ORTHOGONAL_SPEC.bytes)} bytes.`
  );
}

/** The payTo sentence: where it is, and where it is not. The page wraps the two code words. */
export function orthogonalPayToLine(): string {
  const c = ORTHOGONAL_COUNTS;
  return (
    `The OpenAPI carries price and offers but ${c.specPayToStrings} payTo strings; the payee is in the live 402's ` +
    `base64 payment-required header, at accepts[0].payTo.`
  );
}
