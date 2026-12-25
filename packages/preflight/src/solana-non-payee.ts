/**
 * Solana non-payee placeholders — the Solana list beside `NON_RECEIVABLE` (#1726).
 *
 * On Solana, `solana.payee` only checks that `payTo` is a 32-byte base58 address
 * (`solana.ts`). The System Program, well-known mints and token programs all pass that shape check, so
 * a challenge naming one reaches `accept.payee_allowlist` and is refused (or reviewed) only as an
 * "unknown payee" — nothing says the payee is a placeholder that cannot receive a wallet payment.
 *
 * These are **not** drainers and not EVM non-receivable sinks: they are programs and mints, addresses
 * whose account is not a payable wallet at all. The list is separate from `NON_RECEIVABLE` because the
 * fact and the message are different; a Solana challenge paying one is `do_not_pay` with
 * `accept.payee_placeholder` before the allowlist.
 *
 * Every entry carries its own `source` and `readDate`, matching `DRAINER_ENTRIES`: a reader can check
 * one address without trusting the whole list. Solana base58 is case-sensitive, so matching is exact.
 */

export type SolanaNonPayeeKind = "program" | "mint";

export interface SolanaNonPayeeEntry {
  /** The Solana base58 address, exactly as published by the source. */
  readonly address: string;
  /** Human name for the message and the list. */
  readonly label: string;
  readonly kind: SolanaNonPayeeKind;
  /** An `https://` URL that names the address. */
  readonly source: string;
  /** ISO date this source was read, not the date the program was deployed. */
  readonly readDate: string;
  /** What the source says about this address, in one line. */
  readonly note: string;
}

export const SOLANA_NON_PAYEES: readonly SolanaNonPayeeEntry[] = Object.freeze([
  {
    address: "11111111111111111111111111111111",
    label: "System Program",
    kind: "program",
    source: "https://raw.githubusercontent.com/solana-labs/solana/master/sdk/program/src/system_program.rs",
    readDate: "2026-12-24",
    note: 'declare_id!("11111111111111111111111111111111") — the native System Program ID',
  },
  {
    address: "So11111111111111111111111111111111111111112",
    label: "wrapped SOL (wSOL) mint",
    kind: "mint",
    source: "https://raw.githubusercontent.com/solana-program/token/main/interface/src/native_mint.rs",
    readDate: "2026-12-24",
    note: 'declare_id!("So11111111111111111111111111111111111111112") — the native SOL mint',
  },
  {
    address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    label: "USDC mint",
    kind: "mint",
    source: "https://developers.circle.com/stablecoins/usdc-contract-addresses",
    readDate: "2026-12-24",
    note: "Circle USDC contract addresses, Mainnet table, Solana row: EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  },
  {
    address: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    label: "SPL Token Program",
    kind: "program",
    source: "https://raw.githubusercontent.com/solana-program/token/main/interface/src/lib.rs",
    readDate: "2026-12-24",
    note: 'declare_id!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA") — the original SPL Token program',
  },
  {
    address: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
    label: "Associated Token Account (ATA) Program",
    kind: "program",
    source: "https://raw.githubusercontent.com/solana-program/associated-token-account/main/interface/src/lib.rs",
    readDate: "2026-12-24",
    note: 'declare_id!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL") — the SPL Associated Token Account program',
  },
]);

const SOLANA_NON_PAYEE_BY_ADDRESS: ReadonlyMap<string, SolanaNonPayeeEntry> = new Map(
  SOLANA_NON_PAYEES.map((entry) => [entry.address, entry]),
);

/** The entry for this Solana address, or `undefined` when it is not a known program/mint placeholder. */
export function solanaNonPayeeFor(addr: unknown): SolanaNonPayeeEntry | undefined {
  if (typeof addr !== "string" || addr.length === 0) return undefined;
  return SOLANA_NON_PAYEE_BY_ADDRESS.get(addr);
}

export function isSolanaNonPayee(addr: unknown): boolean {
  return solanaNonPayeeFor(addr) !== undefined;
}
