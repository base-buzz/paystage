/**
 * The payee chain vocabulary (#1739, R690), shared by the hosted `/wallets/:address` route and the
 * payee sweep's chain classifier (#1737).
 *
 * The 12-19 host sweep's non-EVM payees are not only Solana. Shape alone identifies most of the
 * chains the census carries: XRPL (`r…`, 33-34 chars), Algorand (58 base32), Stellar (`G…` + 55),
 * Hedera (`0.0.x`), NEAR (`.near`), Cardano (`addr1…`), Concordium (50-char base58), Lightning
 * (`02`/`03` + 64 hex), ICP principals, Stacks `SP…`/`SM…`, MultiversX (`erd1…`), Nano (`nano_…`),
 * BSV legacy (`1…`, 34 chars), Zcash (`u1…`/`t1…`/`t3…`/`zs1…`), Kadena (`k:…`) and `urn:x402:…`
 * payees. The same function labels the sweep and the route, so the two cannot drift.
 *
 * Two pairs are indistinguishable by shape alone and are labelled as the larger family:
 *   - XRPL and Xahau both use `r…` → `xrp`;
 *   - `0x` + 64 hex is Sui or Starknet → `other` (not a confirmed chain here).
 *
 * Plain JS on purpose: Node scripts import it directly (before any TypeScript build) and the hosted
 * TypeScript route imports it through the checked-in `.d.mts` declaration.
 */

export const PAYEE_CHAINS = Object.freeze([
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
]);

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Decode a base58 string to its bytes, or null when the string is not base58. */
export function decodeBase58(value) {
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
  const body = hex === "" ? new Uint8Array(0) : Uint8Array.from(hex.match(/../g).map((byte) => parseInt(byte, 16)));
  const out = new Uint8Array(leadingZeros + body.length);
  out.set(body, leadingZeros);
  return out;
}

/** The chain a payee address belongs to, from its shape alone. Never guesses beyond documented forms. */
export function chainOfPayee(address) {
  const value = String(address ?? "").trim();
  if (value === "") return "other";
  if (/^0x[0-9a-fA-F]{40}$/.test(value)) return "evm";
  if (/^G[A-Z2-7]{55}$/.test(value)) return "stellar";
  if (/^[A-Z2-7]{58}$/.test(value)) return "algorand";
  // XRPL classic addresses are 33-34 characters; the census carries both lengths (and Xahau shares the form).
  if (/^r[1-9A-HJ-NP-Za-km-z]{32,33}$/.test(value)) return "xrp";
  if (/^\d+\.\d+\.\d+$/.test(value)) return "hedera";
  if (/^[a-z0-9._-]+\.near$/.test(value)) return "near";
  if (/^addr1[0-9a-z]{40,}$/.test(value)) return "cardano";
  if (/^erd1[0-9a-z]{40,}$/.test(value)) return "multiversx";
  if (/^nano_[0-9a-z]{50,64}$/.test(value)) return "nano";
  // ICP principals are base32 groups of at most five characters joined by hyphens.
  if (/^[a-z2-7]{5}(?:-[a-z2-7]{1,5}){2,}$/.test(value)) return "icp";
  // Stacks uses c32check, not base58: the c32 alphabet omits I, L, O and U.
  if (/^S[PM][0-9A-HJKMNP-TV-Z]{28,40}(?:\.[a-zA-Z0-9_-]+)?$/.test(value)) return "stacks";
  if (/^k:[0-9a-fA-F]{32,}$/.test(value)) return "kadena";
  if (/^0[23][0-9a-fA-F]{64}$/.test(value)) return "lightning";
  if (/^urn:x402:/.test(value)) return "aws";
  if (/^(?:u1[0-9a-z]{40,}|t1[1-9A-HJ-NP-Za-km-z]{33}|t3[1-9A-HJ-NP-Za-km-z]{33}|zs1[0-9a-z]{40,})$/.test(value)) {
    return "zcash";
  }
  // A Solana public key is 32 bytes of base58. Tested before BSV/Concordium because those are also base58.
  const bytes = decodeBase58(value);
  if (bytes !== null && bytes.length === 32) return "solana";
  // BSV legacy addresses are a 34-char base58check string starting with 1 (or 3 for P2SH).
  if (/^[13][1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) return "bsv";
  // Concordium account addresses are a 50-char base58 string (the census sample is 50).
  if (/^[1-9A-HJ-NP-Za-km-z]{50}$/.test(value)) return "concordium";
  return "other";
}

/** A chain PayStage's collectors cannot observe — the `/wallets` unsupported-chain class. */
export function isUnsupportedPayeeChain(chain) {
  return chain !== "evm" && chain !== "solana" && chain !== "stellar" && chain !== "other";
}
