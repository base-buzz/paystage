/**
 * #1864 / R803 / R806 — a transfer is attributed to a seller by its **recipient** (`payTo`), and a
 * shared payee is labelled unattributable instead of being credited to one of its hosts.
 *
 * R806 measured 6,000 blocks of Base USDC `Transfer` logs to three sellers (2026-12-22): xpay
 * `0x589a2314` took 576 transfers from **3** token senders, ax1 `0x7284d41b` 1,747 from **107**, and
 * the two sender sets have **zero overlap**. Settlement addresses (`tx.from`, sampled through
 * `eth_getTransactionByHash`) were **11 distinct addresses, every one multi-seller** — e.g.
 * `0x625d8a6513` settled ax1 at nonces 2277996-2278000 and then xpay at 2278109, chronological
 * rather than grouped by seller. **116 of 1,323 blocks** in a 4,000-block window carried transfers
 * to both sellers. So none of the three tempting keys identifies a seller:
 *
 *  - **the settler address** (`tx.from`) sends to both ax1 and xpay;
 *  - **the nonce order** interleaves the sellers;
 *  - **the token sender** (USDC `Transfer` `from`, the buyer) is a disjoint set per seller at this
 *    sample, but it is the buyer's identity, not the seller's, and one buyer can call many sellers.
 *
 * Only the recipient attributes. The one exception is deliberate and is the **buyer side**: when
 * the payee is shared by hosts that never name it in their own 402, an x402scan-listed buyer that
 * names exactly one seller can attribute the transfer to that seller (R803). A sender that is not
 * a listed buyer leaves the transfer unassigned; the shared payee is never split across its hosts
 * on chain.
 *
 * The worked case is bitrefill + moonbeam sharing Base payee `0x480cd4…`: over seven days the
 * shared address took 1,482 transfers / $126,750.89 from 1,031 senders, only 46 of them listed
 * x402scan buyers, while moonbeam's own payee took 124 transfers / $0.17 from 27 senders (20
 * listed). Crediting either host with the shared total is wrong; the buyer side is the only split.
 *
 * Pure: no network, no clock, no React, no artefact. The caller supplies the payee index, the
 * shared-payee set and the buyer list.
 */

/** The only attribution key. Exported so a page can print the rule instead of paraphrasing it. */
export const ATTRIBUTION_KEY = "payTo (the USDC Transfer recipient, as named in the seller's 402)";

/** The three keys that are recorded but never attribute a seller. */
export const NON_ATTRIBUTION_KEYS = ["settler address (tx.from)", "nonce order", "token sender (Transfer from)"] as const;

/** The label a shared payee's transfer carries when no listed buyer names one host. */
export const SHARED_UNATTRIBUTED_LABEL = "shared payee — unattributed (no buyer names one host)";

/** The exact address pair behind the worked case, lower-cased. */
export const SHARED_PAYEE_BITREFILL_MOONBEAM = "0x480cd46e6fade651a0437deadda53d5c8e7d846a";

/** One decoded USDC transfer, with the three non-attribution fields recorded beside the payTo. */
export interface AttributionTransfer {
  /** Transaction hash, for the row's link and for grouping. Never an attribution key. */
  tx: string;
  block: number;
  /** `tx.from` — the settler/facilitator submitter. Recorded, never used to attribute a seller. */
  settler: string | null;
  /** The EIP-3009 nonce (or the transaction nonce). Recorded, never used to attribute a seller. */
  nonce: string | number | null;
  /** USDC `Transfer` `from` — the buyer/authoriser. Used only for the buyer-side lookup. */
  tokenSender: string | null;
  /** USDC `Transfer` `to` / the 402's `payTo`. **The only attribution key.** */
  payTo: string;
}

/** Lower-cased payee address → the sellers that advertise it. Aliases of one seller collapse first. */
export type PayeeSellerIndex = Record<string, string[]>;

/** Lower-cased buyer/sender address → the sellers x402scan says that buyer paid. */
export type BuyerSellerIndex = Record<string, string[]>;

export type AttributionKind =
  /** The payee belongs to exactly one seller. */
  | "recipient"
  /** A shared payee, and a listed buyer names exactly one of its hosts. */
  | "buyer-side"
  /** A shared payee with no buyer naming one host: no seller row. */
  | "shared-unattributed"
  /** The payee is not in the index: no seller row. */
  | "unknown-payee";

export interface TransferAttribution {
  tx: string;
  payTo: string;
  kind: AttributionKind;
  /** The seller row the transfer lands in, or `null` for an unassigned transfer. */
  seller: string | null;
  /** Every seller that advertises the payee; more than one means shared. */
  candidateSellers: string[];
  /** The buyer-side match, when one was consulted. */
  buyer: { address: string; listed: boolean; namedSellers: string[] } | null;
  /** One line a page can render under the row. */
  label: string;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** Addresses are compared lower-cased: EIP-55 checksumming is presentation, not identity. */
export function normalizeAddress(address: string | null | undefined): string | null {
  const clean = String(address ?? "").trim().toLowerCase();
  return ADDRESS.test(clean) ? clean : null;
}

function indexAddresses(index: Record<string, string[]> | undefined): Map<string, string[]> {
  const normalised = new Map<string, string[]>();
  for (const [address, sellers] of Object.entries(index ?? {})) {
    const key = normalizeAddress(address);
    if (!key) continue;
    const rows = [...new Set((sellers ?? []).map((seller) => String(seller).trim()).filter(Boolean))].sort();
    if (rows.length === 0) continue;
    normalised.set(key, rows);
  }
  return normalised;
}

/**
 * Attribute one transfer.
 *
 * The order is the rule:
 *  1. `payTo` → one seller ⇒ that seller (`recipient`);
 *  2. `payTo` → several sellers (shared): a listed buyer naming exactly one of them ⇒ that seller
 *     (`buyer-side`);
 *  3. otherwise ⇒ no seller (`shared-unattributed` / `unknown-payee`).
 *
 * `settler`, `nonce` and `tokenSender` are read only into the returned evidence; changing any of
 * them cannot change the seller except through step 2's buyer lookup.
 */
export function attributeTransfer(
  transfer: AttributionTransfer,
  payees: PayeeSellerIndex,
  buyers: BuyerSellerIndex = {},
): TransferAttribution {
  const payTo = normalizeAddress(transfer.payTo);
  const sellerIndex = indexAddresses(payees);
  const buyerIndex = indexAddresses(buyers);
  const candidateSellers = payTo ? (sellerIndex.get(payTo) ?? []) : [];

  const base = { tx: transfer.tx, payTo: payTo ?? String(transfer.payTo ?? "").trim().toLowerCase(), candidateSellers };

  if (!payTo) {
    return { ...base, kind: "unknown-payee", seller: null, buyer: null, label: "unattributed — the payTo is not an address" };
  }
  if (candidateSellers.length === 0) {
    return { ...base, kind: "unknown-payee", seller: null, buyer: null, label: "unattributed — payTo is not a seller we know" };
  }
  if (candidateSellers.length === 1) {
    const seller = candidateSellers[0];
    return { ...base, kind: "recipient", seller, buyer: null, label: `attributed by recipient → ${seller}` };
  }

  const buyerAddress = normalizeAddress(transfer.tokenSender);
  const named = buyerAddress ? (buyerIndex.get(buyerAddress) ?? []) : [];
  const namedSellers = named.filter((seller) => candidateSellers.includes(seller));
  const buyer = buyerAddress ? { address: buyerAddress, listed: named.length > 0, namedSellers } : null;

  if (namedSellers.length === 1) {
    const seller = namedSellers[0];
    return { ...base, kind: "buyer-side", seller, buyer, label: `shared payee, attributed by buyer → ${seller}` };
  }
  const why = namedSellers.length > 1 ? "the buyer names several of its hosts" : "no buyer names one host";
  return { ...base, kind: "shared-unattributed", seller: null, buyer, label: `${SHARED_UNATTRIBUTED_LABEL} (${why})` };
}

/** Attribute a batch, preserving input order. Each row is independent: no nonce or block ordering. */
export function attributeTransfers(
  transfers: readonly AttributionTransfer[],
  payees: PayeeSellerIndex,
  buyers: BuyerSellerIndex = {},
): TransferAttribution[] {
  return transfers.map((transfer) => attributeTransfer(transfer, payees, buyers));
}

/** Per-seller transfer counts over an attributed batch. Unassigned transfers are not in any seller row. */
export function countBySeller(attributed: readonly TransferAttribution[]): {
  sellers: Record<string, number>;
  unassigned: number;
  sharedUnattributed: number;
} {
  const sellers: Record<string, number> = {};
  let unassigned = 0;
  let sharedUnattributed = 0;
  for (const row of attributed) {
    if (row.seller) sellers[row.seller] = (sellers[row.seller] ?? 0) + 1;
    else {
      unassigned += 1;
      if (row.kind === "shared-unattributed") sharedUnattributed += 1;
    }
  }
  return { sellers, unassigned, sharedUnattributed };
}

/** The rule as one sentence, for a page or a report. */
export const SETTLEMENT_ATTRIBUTION_RULE =
  "A transfer is attributed to a seller by its payTo, the recipient the seller names in its 402. " +
  "The settler address (tx.from), the nonce order and the token sender never attribute a seller: one settler " +
  "pays several sellers, the nonces interleave them, and the token sender is the buyer. " +
  "When several hosts share a payee, the transfer is labelled shared/unattributed unless a listed x402scan " +
  "buyer names exactly one of them.";
