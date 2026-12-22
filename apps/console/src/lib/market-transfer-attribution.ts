/**
 * #1864 / R806 — seller attribution of a USDC transfer is keyed on the transfer's recipient.
 *
 * The evidence in the row: the settler address is not unique to a seller (the same settler sends to
 * ax1 and xpay; 116 of 1,323 blocks carry both), xpay has 3 senders against ax1's 107 with zero
 * overlap, and a shared payee (`0x480cd4…`, bitrefill + moonbeam) is not attributed to either host
 * on chain. So the key is the recipient — the `payTo` in the 402 — and never the settler address
 * (`tx.from`), the nonce order or the token sender (the USDC `Transfer` `from`).
 *
 * The buyer side is a separate observation, not the on-chain key: R803 found that a sender in
 * x402scan's buyer list usually names exactly one seller (3,777 of 4,544, 83.1%, on 2026-12-20).
 * `attributeTransfer` exposes that as `buyerSide` when a buyer list is supplied; it never replaces
 * or fills in `seller`, which is populated from the recipient alone.
 *
 * The committed shared set comes from `market-payee-source-sets.generated.json` (the bitrefill set:
 * `0x480cd4…`, `03c913…`, `5yASL…`) and the R618 shared-payee artifact. A recipient in either set
 * is `shared/unattributed`, never one host's volume.
 */
import { PAYEE_SOURCE_SETS } from "@/lib/market-payee-source-sets";
import { SHARED_PAYEE_ATTRIBUTION } from "@/lib/shared-payee-attribution";

/** The only key a seller attribution may use. */
export const SELLER_ATTRIBUTION_KEY = "recipient" as const;

/** What the key names, in the transfer's own terms. */
export const SELLER_ATTRIBUTION_KEY_LABEL = "the USDC Transfer recipient — the payTo in the 402";

/** The sentence every surface prints beside an attribution. */
export const SELLER_ATTRIBUTION_RULE =
  "A seller attribution of a transfer is keyed only on the USDC Transfer recipient — the payTo in the 402. " +
  "The settler address, the nonce order and the token sender are not attribution: the same settler sends to " +
  "more than one seller, and a seller's transfers are indexed by the recipient the buyer paid.";

/** The three things that must never become the key. */
export const SELLER_ATTRIBUTION_NOT_KEY =
  "Not attribution: the settler address (tx.from), the nonce order and the token sender (the USDC Transfer from). " +
  "The same settler sends to ax1 and xpay; 116 of 1,323 blocks carry both.";

/** The R803 buyer-side rule, shown beside the on-chain attribution and never used to replace it. */
export const BUYER_SIDE_RULE =
  "Buyer side (x402scan, R803): where a transfer's sender is a listed x402scan buyer, x402scan can name the seller " +
  "the call went to (4,544 buyers on 2026-12-20; 3,777, 83.1%, name exactly one seller). It is shown beside the " +
  "recipient attribution, never used to replace it; the shared 0x480cd4 payee's 1,031 senders include only 46 " +
  "(4.5%) listed buyers.";

export const X402SCAN_BUYERS_URL = "https://www.x402scan.com/api/trpc/public.buyers.all.list";
export const X402SCAN_BUYER_LIST_DATE = "2026-12-20";

/** The label a page prints for a shared recipient. */
export const SHARED_UNATTRIBUTED_LABEL = "shared/unattributed";

export interface SellerPayee {
  host: string;
  payee: string;
}

/** A transfer-shaped row: the fields the helper reads, plus the fields it must ignore. */
export interface TransferLike {
  hash: string | null;
  block: number | string | null;
  /** The transaction nonce / order. Ignored: it is not a seller key. */
  nonce?: number | string | null;
  /** The transaction sender (the settler). Ignored: it is not a seller key. */
  txFrom?: string | null;
  /** The USDC `Transfer` sender (the buyer). Used only for the optional buyer side. */
  from: string;
  /** The USDC `Transfer` recipient (the payTo in the 402). The only seller key. */
  to: string;
  amountUsdc?: number;
}

export type BuyerSideKind = "one-seller" | "multiple-sellers" | "not-listed" | "unavailable";

export interface BuyerSideAttribution {
  source: "x402scan";
  kind: BuyerSideKind;
  buyer: string | null;
  sellers: string[];
}

export interface RecipientClassification {
  key: typeof SELLER_ATTRIBUTION_KEY;
  recipient: string;
  kind: "seller" | "shared" | "unattributed";
  seller: string | null;
  sellerPayee: string | null;
  candidateHosts: string[];
}

export interface TransferSellerAttribution extends RecipientClassification {
  /** Buyer-side evidence, kept separate from the recipient attribution. */
  buyerSide: BuyerSideAttribution;
}

export interface TransferAttributionOptions {
  /** Host/payee pairs used as the seller set; default: the challenge payTo per host. */
  payees?: readonly SellerPayee[];
  /** Extra shared payee addresses; the committed shared set is always included. */
  sharedPayees?: Iterable<string>;
  /** x402scan buyer → sellers, keyed by lowercased buyer address. Omit when the list is not committed. */
  buyerSellers?: ReadonlyMap<string, readonly string[]>;
}

const BASE_NETWORKS = new Set(["base", "eip155:8453", "8453"]);
const EVM_ADDRESS = /^0x[0-9a-f]{40}$/i;

/** Lowercase an EVM address; keep non-EVM identifiers as written (Solana is case-sensitive). */
export function normalizePayeeAddress(value: string | null | undefined): string | null {
  const clean = String(value ?? "").trim();
  if (!clean) return null;
  return EVM_ADDRESS.test(clean) ? clean.toLowerCase() : clean;
}

/** True for an EVM address on Base's 0x form. */
export function isEvmBaseAddress(value: string | null | undefined): boolean {
  return EVM_ADDRESS.test(String(value ?? "").trim());
}

function isBase(network: string | null | undefined): boolean {
  return BASE_NETWORKS.has(String(network ?? "").trim().toLowerCase());
}

/**
 * The seller set as the 402 challenge names it: one host/payee pair per challenge entry on Base.
 * A report-only payoutAddress is deliberately absent — it is not the payTo in the 402.
 */
function challengeSellerPayees(): SellerPayee[] {
  const pairs: SellerPayee[] = [];
  const seen = new Set<string>();
  for (const host of PAYEE_SOURCE_SETS.hosts) {
    for (const entry of host.challenge) {
      if (!isBase(entry.network)) continue;
      const payee = normalizePayeeAddress(entry.address);
      if (!payee || !isEvmBaseAddress(payee)) continue;
      const key = `${host.host}|${payee}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({ host: host.host, payee });
    }
  }
  return pairs.sort((a, b) => a.payee.localeCompare(b.payee) || a.host.localeCompare(b.host));
}

/**
 * The committed Base challenge payTo set from the R788 capture (10 hosts). A caller with a wider
 * seller set passes `payees`; an unknown recipient is `unattributed`, never guessed.
 */
export const SELLER_CHALLENGE_PAYEES: readonly SellerPayee[] = challengeSellerPayees();

function defaultSharedPayees(): string[] {
  const addresses = new Set<string>();
  for (const address of PAYEE_SOURCE_SETS.sharedSet.addresses) {
    const clean = normalizePayeeAddress(address);
    if (clean) addresses.add(clean);
  }
  for (const payee of SHARED_PAYEE_ATTRIBUTION.payees) {
    const clean = normalizePayeeAddress(payee.payee);
    if (clean) addresses.add(clean);
  }
  return [...addresses].sort();
}

/** Every committed shared-payee address (the bitrefill set + the R618 Solana-first hosts). */
export const SHARED_PAYEE_ADDRESSES: readonly string[] = defaultSharedPayees();

/**
 * The shared addresses a host names in its challenge or its provider report, or whose R618
 * candidate-host list includes it. A host that names the bitrefill set is not its on-chain owner.
 */
export function sharedPayeesNamedByHost(host: string): string[] {
  const wanted = host.trim();
  if (!wanted) return [];
  const named = new Set<string>();
  const row = PAYEE_SOURCE_SETS.hosts.find((entry) => entry.host === wanted);
  if (row) {
    for (const entry of [...row.challenge, ...row.report]) {
      const clean = normalizePayeeAddress(entry.address);
      if (clean && SHARED_PAYEE_ADDRESSES.includes(clean)) named.add(clean);
    }
  }
  for (const payee of SHARED_PAYEE_ATTRIBUTION.payees) {
    if (!payee.candidate_hosts.some((candidate) => candidate.host === wanted)) continue;
    const clean = normalizePayeeAddress(payee.payee);
    if (clean) named.add(clean);
  }
  return [...named].sort();
}

/** A row label for a host that names a shared payee, or null when it names none. */
export function sharedPayeeHostLabel(host: string): string | null {
  const addresses = sharedPayeesNamedByHost(host);
  if (addresses.length === 0) return null;
  const shown = addresses
    .map((address) => (address.length > 16 ? `${address.slice(0, 8)}…${address.slice(-4)}` : address))
    .join(", ");
  return `${SHARED_UNATTRIBUTED_LABEL} on chain — shared payee ${shown}`;
}

/** The hosts that name a shared payee in either a challenge or a provider report. */
export function sharedPayeeCandidateHosts(address: string): string[] {
  const key = normalizePayeeAddress(address);
  if (!key) return [];
  const hosts = new Set<string>();
  for (const payee of SHARED_PAYEE_ATTRIBUTION.payees) {
    if (normalizePayeeAddress(payee.payee) !== key) continue;
    for (const host of payee.candidate_hosts) hosts.add(host.host);
  }
  for (const host of PAYEE_SOURCE_SETS.hosts) {
    const named = [...host.challenge, ...host.report].some((entry) => normalizePayeeAddress(entry.address) === key);
    if (named) hosts.add(host.host);
  }
  return [...hosts].sort();
}

function sharedPayeeSet(options: TransferAttributionOptions): Set<string> {
  const set = new Set<string>(SHARED_PAYEE_ADDRESSES);
  for (const address of options.sharedPayees ?? []) {
    const clean = normalizePayeeAddress(address);
    if (clean) set.add(clean);
  }
  return set;
}

/**
 * Classify a recipient. The recipient alone decides: a unique challenge payTo is its seller, a
 * shared or multi-host payee is `shared`, anything else is `unattributed`.
 */
export function classifyRecipient(
  recipientRaw: string | null | undefined,
  options: TransferAttributionOptions = {},
): RecipientClassification {
  const recipient = normalizePayeeAddress(recipientRaw) ?? "";
  if (!recipient) {
    return {
      key: SELLER_ATTRIBUTION_KEY,
      recipient: "",
      kind: "unattributed",
      seller: null,
      sellerPayee: null,
      candidateHosts: [],
    };
  }
  if (sharedPayeeSet(options).has(recipient)) {
    return {
      key: SELLER_ATTRIBUTION_KEY,
      recipient,
      kind: "shared",
      seller: null,
      sellerPayee: null,
      candidateHosts: sharedPayeeCandidateHosts(recipient),
    };
  }
  const payees = options.payees ?? SELLER_CHALLENGE_PAYEES;
  const hosts = [...new Set(payees.filter((payee) => normalizePayeeAddress(payee.payee) === recipient).map((payee) => payee.host))].sort();
  if (hosts.length === 1) {
    return {
      key: SELLER_ATTRIBUTION_KEY,
      recipient,
      kind: "seller",
      seller: hosts[0],
      sellerPayee: recipient,
      candidateHosts: hosts,
    };
  }
  return {
    key: SELLER_ATTRIBUTION_KEY,
    recipient,
    kind: hosts.length > 1 ? "shared" : "unattributed",
    seller: null,
    sellerPayee: null,
    candidateHosts: hosts,
  };
}

/** The x402scan buyer side, when a buyer list is supplied. It never sets `seller`. */
export function buyerSideForTransfer(
  transfer: Pick<TransferLike, "from">,
  buyerSellers?: ReadonlyMap<string, readonly string[]>,
): BuyerSideAttribution {
  const buyer = normalizePayeeAddress(transfer.from);
  if (!buyer) return { source: "x402scan", kind: "unavailable", buyer: null, sellers: [] };
  if (!buyerSellers) return { source: "x402scan", kind: "unavailable", buyer, sellers: [] };
  const listed = buyerSellers.get(buyer);
  if (!listed) return { source: "x402scan", kind: "not-listed", buyer, sellers: [] };
  const sellers = [...new Set(listed)].sort();
  return {
    source: "x402scan",
    kind: sellers.length === 1 ? "one-seller" : sellers.length > 1 ? "multiple-sellers" : "not-listed",
    buyer,
    sellers,
  };
}

/** Attribute one transfer to a seller by its recipient, with the buyer side carried separately. */
export function attributeTransfer(
  transfer: TransferLike,
  options: TransferAttributionOptions = {},
): TransferSellerAttribution {
  return {
    ...classifyRecipient(transfer.to, options),
    buyerSide: buyerSideForTransfer(transfer, options.buyerSellers),
  };
}

/** The short label a page prints for a classification. */
export function attributionLabel(result: Pick<RecipientClassification, "kind">): string {
  if (result.kind === "seller") return "attributed by recipient";
  if (result.kind === "shared") return SHARED_UNATTRIBUTED_LABEL;
  return "unattributed";
}

/** A long address shortened for prose; the full value stays in the element's data attribute. */
function shortPayee(address: string): string {
  return address.length > 16 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

/** The full sentence a page prints for a classification. */
export function attributionSentence(result: RecipientClassification): string {
  if (result.kind === "seller") {
    return `Attributed to ${result.seller} by the USDC Transfer recipient ${shortPayee(result.recipient)} — the payTo in the 402.`;
  }
  if (result.kind === "shared") {
    const hosts = result.candidateHosts.length > 0 ? result.candidateHosts.join(", ") : "no candidate host in the committed captures";
    return `Shared payee ${shortPayee(result.recipient)} — ${SHARED_UNATTRIBUTED_LABEL} on chain (candidate hosts: ${hosts}). It is not attributed to any one host.`;
  }
  if (!result.recipient) return "No recipient — no seller can be attributed.";
  return `Unattributed — no 402 challenge names ${shortPayee(result.recipient)} as a Base payTo.`;
}

export interface AttributionKeyProblem {
  index: number;
  message: string;
}

function flipAddress(value: string | null | undefined): string | null {
  const clean = normalizePayeeAddress(value);
  if (!clean) return "0xffffffffffffffffffffffffffffffffffffffff";
  if (EVM_ADDRESS.test(clean)) {
    const last = clean.slice(-1);
    return clean.slice(0, -1) + (last === "0" ? "1" : "0");
  }
  return `${clean}~changed`;
}

function flipNonce(value: number | string | null | undefined): number | string {
  if (typeof value === "number" && Number.isFinite(value)) return value + 1;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? String(parsed + 1) : `${value}-changed`;
  }
  return 1;
}

function sellerProjection(result: RecipientClassification): string {
  return JSON.stringify({
    key: result.key,
    kind: result.kind,
    seller: result.seller,
    sellerPayee: result.sellerPayee,
    candidateHosts: [...result.candidateHosts].sort(),
  });
}

/**
 * The #1864 invariant. For every transfer it requires:
 *
 *   1. a seller attribution carries the key `recipient` and its payee is the transfer's recipient;
 *   2. a shared or unattributed result carries no single seller;
 *   3. changing only the settler address, the nonce order or the token sender changes no part of the
 *      seller attribution (the buyer side may change; it is not the seller key);
 *   4. the recipient's committed classification is the one returned (challenge-unique → seller,
 *      shared set or multiple hosts → shared, no challenge payTo → unattributed).
 *
 * Any violation is a problem; the fixture in `tests/fixtures/transfer-attribution-fixture.json` is
 * the case that fails if the code ever keys on settler/nonce/sender.
 */
export function attributionKeyProblems(
  transfers: readonly TransferLike[],
  options: TransferAttributionOptions = {},
  attribute: (transfer: TransferLike, options?: TransferAttributionOptions) => TransferSellerAttribution = attributeTransfer,
): AttributionKeyProblem[] {
  const problems: AttributionKeyProblem[] = [];
  const payees = options.payees ?? SELLER_CHALLENGE_PAYEES;
  const payeeHosts = new Map<string, Set<string>>();
  for (const payee of payees) {
    const key = normalizePayeeAddress(payee.payee);
    if (!key) continue;
    const hosts = payeeHosts.get(key) ?? new Set<string>();
    hosts.add(payee.host);
    payeeHosts.set(key, hosts);
  }
  const shared = sharedPayeeSet(options);

  transfers.forEach((transfer, index) => {
    const base = attribute(transfer, options);
    const recipient = normalizePayeeAddress(transfer.to);

    if (base.key !== SELLER_ATTRIBUTION_KEY) {
      problems.push({ index, message: `attribution key is ${String(base.key)}, not recipient` });
    }
    if (base.kind === "seller") {
      if (!recipient || base.sellerPayee !== recipient) {
        problems.push({ index, message: `seller attribution's payee ${String(base.sellerPayee)} is not the transfer recipient ${String(recipient)}` });
      }
      if (!base.seller || !recipient || !payeeHosts.get(recipient)?.has(base.seller)) {
        problems.push({ index, message: `seller ${String(base.seller)} is not a challenge host for recipient ${String(recipient)}` });
      }
    } else if (base.seller !== null || base.sellerPayee !== null) {
      problems.push({ index, message: `a ${base.kind} result must carry no single seller` });
    }

    if (recipient && shared.has(recipient) && base.kind !== "shared") {
      problems.push({ index, message: `shared payee ${recipient} was classified ${base.kind}, not shared` });
    }
    if (recipient && !shared.has(recipient)) {
      const hosts = [...(payeeHosts.get(recipient) ?? [])].sort();
      if (hosts.length === 1 && (base.kind !== "seller" || base.seller !== hosts[0])) {
        problems.push({ index, message: `recipient ${recipient} has one challenge host ${hosts[0]}, but was classified ${base.kind}/${String(base.seller)}` });
      }
      if (hosts.length > 1 && base.kind !== "shared") {
        problems.push({ index, message: `recipient ${recipient} has ${hosts.length} challenge hosts (${hosts.join(", ")}), but was classified ${base.kind}` });
      }
      if (hosts.length === 0 && base.kind === "seller") {
        problems.push({ index, message: `recipient ${recipient} has no challenge host, but was attributed to ${String(base.seller)}` });
      }
    }

    const mutations: { label: string; changed: TransferLike }[] = [
      { label: "settler address (tx.from)", changed: { ...transfer, txFrom: flipAddress(transfer.txFrom) } },
      { label: "nonce order", changed: { ...transfer, nonce: flipNonce(transfer.nonce) } },
      { label: "token sender (Transfer from)", changed: { ...transfer, from: flipAddress(transfer.from) ?? "" } },
    ];
    for (const mutation of mutations) {
      const got = attribute(mutation.changed, options);
      if (sellerProjection(got) !== sellerProjection(base)) {
        problems.push({ index, message: `seller attribution changed when only the ${mutation.label} changed; the key must be the recipient` });
      }
    }
  });

  return problems;
}
