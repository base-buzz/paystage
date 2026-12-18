/**
 * Per-seller discovery files on 402board (#1165, from R345).
 *
 * The committed snapshot `seller-discovery.generated.json` is written by `scripts/probe-seller-discovery.mjs`; this
 * module is the only path from that artefact to the seller rows. It deliberately publishes **three separate facts
 * per file** — published, numeric price, real payee — and carries **which source produced each payee**. It never
 * computes a combined payability score.
 *
 * The payee trap from R345 lives in the generator and its fixture: an address in a discovery file is not a payee until
 * it is not a known token contract. The page says which sources named each payee because the 402 challenge and the
 * metadata can name different addresses.
 */
import snapshot from "@/lib/seller-discovery.generated.json";

export const DISCOVERY_FILE_IDS = ["openapi", "x402", "llms"] as const;
export type DiscoveryFileId = (typeof DISCOVERY_FILE_IDS)[number];

export interface DiscoveryFileFact {
  status: number;
  published: boolean;
  numericPrice: boolean;
  payee: boolean;
  payees: string[];
}

export type SellerDiscoveryHost = Record<DiscoveryFileId, DiscoveryFileFact>;

export interface SellerDiscoverySnapshot {
  schema: string;
  measuredOn: string;
  measuredAt: string;
  population: string;
  method: string;
  files: { id: DiscoveryFileId; label: string; path: string }[];
  tokenContractsExcluded: { address: string; label: string }[];
  hosts: Record<string, SellerDiscoveryHost>;
}

export interface SellerDiscoveryFileView {
  id: DiscoveryFileId;
  label: string;
  path: string;
  published: boolean;
  numericPrice: boolean;
  payee: boolean;
}

export interface SellerPayeeSource {
  address: string;
  sources: string[];
}

export interface SellerDiscoveryView {
  host: string;
  probed: boolean;
  measuredOn: string;
  files: SellerDiscoveryFileView[];
  payees: SellerPayeeSource[];
}

export const NOT_PUBLISHED_LABEL = "not published";
export const CHALLENGE_SOURCE_LABEL = "402 challenge";

const FILE_LABELS: Record<DiscoveryFileId, { label: string; path: string }> = {
  openapi: { label: "openapi.json", path: "/openapi.json" },
  x402: { label: ".well-known/x402", path: "/.well-known/x402" },
  llms: { label: "llms.txt", path: "/llms.txt" },
};

const SNAPSHOT = snapshot as unknown as SellerDiscoverySnapshot;

const EMPTY_FACT: DiscoveryFileFact = {
  status: 0,
  published: false,
  numericPrice: false,
  payee: false,
  payees: [],
};

function normaliseAddress(address: string): string {
  return address.trim().toLowerCase();
}

/**
 * Every file for one host, in the fixed order openapi → .well-known/x402 → llms.txt.
 *
 * A host missing from the snapshot is explicitly `probed: false` rather than painted as "not published"; the seller
 * list's guard test asserts the committed snapshot covers every directory host.
 */
export function sellerDiscovery(
  host: string,
  challengePayees: readonly string[] = [],
  data: SellerDiscoverySnapshot = SNAPSHOT,
): SellerDiscoveryView {
  const record = data.hosts[host];
  const files = DISCOVERY_FILE_IDS.map((id) => {
    const fact = record?.[id] ?? EMPTY_FACT;
    const labels = data.files.find((entry) => entry.id === id) ?? FILE_LABELS[id];
    return {
      id,
      label: labels.label,
      path: labels.path,
      published: fact.published,
      numericPrice: fact.published && fact.numericPrice,
      payee: fact.published && fact.payee,
    };
  });
  return {
    host,
    probed: Boolean(record),
    measuredOn: data.measuredOn,
    files,
    payees: payeeSources(host, challengePayees, data),
  };
}

/**
 * The payee column: one entry per distinct address, carrying every source that named it.
 *
 * The order is deterministic — the 402 challenge first, then the three files in display order — so the page reads
 * the same on every request. A metadata payee that differs from the challenge payee is listed separately with its
 * own source rather than overwriting the challenge payee.
 */
export function payeeSources(
  host: string,
  challengePayees: readonly string[],
  data: SellerDiscoverySnapshot = SNAPSHOT,
): SellerPayeeSource[] {
  const record = data.hosts[host];
  const grouped = new Map<string, string[]>();
  const add = (address: string, source: string) => {
    const key = normaliseAddress(address);
    if (!key) return;
    const sources = grouped.get(key) ?? [];
    if (!sources.includes(source)) sources.push(source);
    grouped.set(key, sources);
  };

  for (const payee of challengePayees) add(payee, CHALLENGE_SOURCE_LABEL);

  for (const id of DISCOVERY_FILE_IDS) {
    const fact = record?.[id];
    if (!fact?.published || !fact.payee) continue;
    const label = data.files.find((entry) => entry.id === id)?.label ?? FILE_LABELS[id].label;
    for (const address of fact.payees ?? []) add(address, label);
  }

  return [...grouped.entries()].map(([address, sources]) => ({ address, sources }));
}

/** The display label for one file cell — `not published` is explicit, never blank. */
export function discoveryFileStatusLabel(file: SellerDiscoveryFileView): string {
  if (!file.published) return NOT_PUBLISHED_LABEL;
  return `published · price ${file.numericPrice ? "yes" : "no"} · payee ${file.payee ? "yes" : "no"}`;
}

export function discoverySnapshot(data: SellerDiscoverySnapshot = SNAPSHOT): SellerDiscoverySnapshot {
  return data;
}
