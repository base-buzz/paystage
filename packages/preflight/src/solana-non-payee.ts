/**
 * Solana program and mint addresses that are never a payee (#1726, R676).
 *
 * On Solana the only payee check was "32-byte base58" (`solana.payee`), and every EVM list check is skipped because
 * those lists hold EVM addresses. The System Program address (32 zero bytes) therefore passed shape and reached
 * `accept.payee_allowlist` like any unknown wallet — a program cannot sign as an ATA owner and no ATA exists for it,
 * so a payment there is unspendable. The wrapped-SOL and USDC mints are the asset, not a payee: the EVM side already
 * excludes token contracts from its payee set.
 *
 * Kept beside `NON_RECEIVABLE` because the fact is the same family ("not a receiver") and this list is Solana's.
 * Every entry carries its source and the date it was read; the sweep found 0 of these in the 12-19 610 non-EVM
 * payees, so the class is latent rather than observed.
 */
export type SolanaNonPayeeKind = "program" | "mint";

export interface SolanaNonPayeeEntry {
  address: string;
  name: string;
  kind: SolanaNonPayeeKind;
  /** Where the id was read. */
  source: string;
  /** The date the id was read from the source. */
  readDate: string;
  note: string;
}

/** The shipped Solana non-payee ids: the System Program, two token mints and two programs. */
export const SOLANA_NON_PAYEE: readonly SolanaNonPayeeEntry[] = Object.freeze([
  {
    address: "11111111111111111111111111111111",
    name: "System Program",
    kind: "program",
    source: "https://github.com/solana-labs/solana/blob/master/sdk/program/src/system_program.rs",
    readDate: "2026-12-20",
    note: "the all-zeros 32-byte id; not a wallet — no key can sign for it and no ATA exists",
  },
  {
    address: "So11111111111111111111111111111111111111112",
    name: "wrapped SOL mint",
    kind: "mint",
    source: "https://spl.solana.com/token",
    readDate: "2026-12-20",
    note: "the wSOL mint; the asset is not a payee",
  },
  {
    address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    name: "USDC mint",
    kind: "mint",
    source: "https://developers.circle.com/stablecoins/usdc-contract-addresses",
    readDate: "2026-12-20",
    note: "the Solana USDC mint; the asset is not a payee (the EVM side already excludes the token contract)",
  },
  {
    address: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    name: "SPL Token program",
    kind: "program",
    source: "https://spl.solana.com/token",
    readDate: "2026-12-20",
    note: "the SPL Token program id; a program, not a wallet",
  },
  {
    address: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
    name: "Associated Token Account program",
    kind: "program",
    source: "https://spl.solana.com/associated-token-account",
    readDate: "2026-12-20",
    note: "the ATA program id; a program, not a wallet",
  },
]);

const SOLANA_NON_PAYEE_BY_ADDRESS: ReadonlyMap<string, SolanaNonPayeeEntry> = new Map(
  SOLANA_NON_PAYEE.map((entry) => [entry.address, entry]),
);

/** The entry for a Solana program/mint address, or null when the address is not on the list (exact, case-sensitive). */
export function solanaNonPayeeFor(address: unknown): SolanaNonPayeeEntry | null {
  if (typeof address !== "string" || address.length === 0) return null;
  return SOLANA_NON_PAYEE_BY_ADDRESS.get(address.trim()) ?? null;
}

export function isSolanaNonPayee(address: unknown): boolean {
  return solanaNonPayeeFor(address) !== null;
}
