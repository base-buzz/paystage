/**
 * The payee chain vocabulary (#1739, R690), shared with the sweep's chain classifier (#1737).
 *
 * The census's non-EVM payees are not all Solana: the 12-19 host sweep carries XRPL, Algorand, Stellar,
 * Hedera, NEAR, Cardano, Concordium, Lightning, Xahau, ICP, Stacks, MultiversX, Nano, BSV, Zcash, Kadena
 * and an `urn:x402:…` aws payee beside Solana. A payee address's chain is inferred from its shape, and
 * the same function labels the payee sweep and the `GET /wallets/:address` unsupported-chain response,
 * so the two cannot drift.
 *
 * XRPL and Xahau both use `r…` addresses and Sui and Starknet both use `0x` + 64 hex: shape cannot tell
 * those pairs apart. An `r…` pays is labelled `xrp`; a `0x`+64-hex payee is `other` here and stays for a
 * follow-up that can see the network id.
 */
export const PAYEE_CHAINS = [
  "evm",
  "solana",
  "stellar",
  "algorand",
  "xrp",
  "hedera",
  "near",
  "cardano",
  "concordium",
  "lightning",
  "icp",
  "stacks",
  "multiversx",
  "nano",
  "bsv",
  "zcash",
  "kadena",
  "aws",
  "other",
] as const;

export type PayeeChain = (typeof PAYEE_CHAINS)[number];

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Decode a base58 string to bytes, or null when the string is not base58. */
export function decodeBase58(value: string): Uint8Array | null {
  if (typeof value !== "string" || value.length === 0 || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(value)) return null;
  let big = 0n;
  for (const character of value) big = big * 58n + BigInt(BASE58_ALPHABET.indexOf(character));
  let hex = big === 0n ? "" : big.toString(16);
  if (hex.length % 2 === 1) hex = `0${hex}`;
  let leadingZeros = 0;
  for (const character of value) {
    if (character !== "1") break;
    leadingZeros += 1;
  }
  const body = hex === "" ? new Uint8Array(0) : Uint8Array.from(hex.match(/../g)!.map((byte) => parseInt(byte, 16)));
  const out = new Uint8Array(leadingZeros + body.length);
  out.set(body, leadingZeros);
  return out;
}

/** The chain a payee address belongs to, from its shape alone. Never guesses beyond the documented forms. */
export function chainOfPayee(address: string): PayeeChain {
  const value = String(address ?? "").trim();
  if (value === "") return "other";
  if (/^0x[0-9a-fA-F]{40}$/.test(value)) return "evm";
  if (/^G[A-Z2-7]{55}$/.test(value)) return "stellar";
  if (/^[A-Z2-7]{58}$/.test(value)) return "algorand";
  if (/^r[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) return "xrp";
  if (/^\d+\.\d+\.\d+$/.test(value)) return "hedera";
  if (/^[a-z0-9._-]+\.near$/.test(value)) return "near";
  if (/^addr1[0-9a-z]{40,}$/.test(value)) return "cardano";
  if (/^erd1[0-9a-z]{50,}$/.test(value)) return "multiversx";
  if (/^nano_[0-9a-z]{50,}$/.test(value)) return "nano";
  if (/^[a-z0-9]{5}(?:-[a-z0-9]{1,5}){3,}$/.test(value)) return "icp";
  // Stacks uses c32check, not base58: the c32 alphabet is 0-9A-HJKMNP-TV-Z (no I, L, O, U).
  if (/^S[PM][0-9A-HJKMNP-TV-Z]{28,40}$/.test(value)) return "stacks";
  if (/^k:[0-9a-f]{32,}$/.test(value)) return "kadena";
  if (/^0[23][0-9a-f]{64}$/.test(value)) return "lightning";
  if (/^urn:x402:/.test(value)) return "aws";
  if (/^(?:u1[0-9a-z]{40,}|t1[1-9A-HJ-NP-Za-km-z]{33}|zs1[0-9a-z]{40,})$/.test(value)) return "zcash";
  const bytes = decodeBase58(value);
  if (bytes !== null && bytes.length === 32) return "solana";
  // BSV legacy addresses are a 34-char base58 string starting with 1; Solana was tested first.
  if (/^1[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) return "bsv";
  // Concordium account addresses are a 50-char base58 string (the census sample is 50).
  if (/^[1-9A-HJ-NP-Za-km-z]{50}$/.test(value)) return "concordium";
  return "other";
}

/** A chain PayStage's Base-EVM collector cannot observe — the `/wallets` unsupported-chain class. */
export function isUnsupportedPayeeChain(chain: PayeeChain): boolean {
  return chain !== "evm" && chain !== "solana" && chain !== "other";
}
