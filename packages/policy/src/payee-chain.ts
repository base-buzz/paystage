/**
 * Chain identity for a payee address (#1734) — the pure half of the Solana and Stellar readers.
 *
 * The Base-EVM collector names its chain in every row (`base-rpc eth_getCode`), and the classifier keeps
 * a source's name as provenance. A Solana or Stellar payee therefore needs the same treatment: its own
 * source names, its own address shape, and a kind that says what the account *is* on that chain rather
 * than borrowing EVM's `code present`/`absent` boolean.
 *
 * Two rules are enforced here, both of them easy to get wrong in a collector:
 *
 *  1. **No answer is not a negative answer.** A Solana account that does not exist is not "no code": it
 *     is an address with lamports-only history or none at all, and its USDC token account can still
 *     exist and hold a balance. `classifySolanaAccount()` returns `code: false` for a missing account
 *     (there is no program there to execute) but it never returns "not found" as a whole result.
 *  2. **A kind is a fact about the account, not a reputation.** `system-program` (a plain wallet),
 *     `spl-token` (a token account), `program` (executable), `account` (any other owner) and `missing`
 *     are all one field read from one source; nothing here ranks them.
 *
 * No network access and no clock: the callers inject the reads, so every branch is testable offline.
 */

/** Solana public keys are base58 and 32–44 characters. */
export const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** Stellar public keys are a `G` followed by 55 base32 characters. */
export const STELLAR_ADDRESS_RE = /^G[A-Z2-7]{55}$/;

export type NonEvmChain = "solana" | "stellar";

/**
 * Classify a non-EVM payee address by shape. Stellar is checked first: its `G…` alphabet is a subset of
 * base58's, so a Stellar key would otherwise be read as a Solana one.
 */
export function nonEvmChainOf(address: string): NonEvmChain | null {
  const raw = String(address ?? "").trim();
  if (STELLAR_ADDRESS_RE.test(raw)) return "stellar";
  if (SOLANA_ADDRESS_RE.test(raw)) return "solana";
  return null;
}

/** Mainnet USDC mints, as published by each issuer. */
export const SOLANA_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const STELLAR_USDC_ASSET = "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

export const SOLANA_SYSTEM_PROGRAM = "11111111111111111111111111111111";
export const SOLANA_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const SOLANA_TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

/** The kind of a Solana account, read from its owner program. */
export type SolanaAccountKind = "system-program" | "spl-token" | "program" | "account" | "missing";

/** One USDC token account an owner controls. */
export interface SolanaTokenAccount {
  /** The token account's own address (the ATA or any other token account). */
  readonly ata: string;
  /** Raw amount in the mint's smallest unit, as a decimal string (u64 does not fit a JS number safely). */
  readonly amount: string;
  /** Decimals the mint reports, for a human amount. */
  readonly decimals: number;
}

/**
 * The facts one Solana payee read produced, before they are turned into observations.
 *
 * `account` is what `getAccountInfo` said about the address itself; `tokenAccounts` is what
 * `getTokenAccountsByOwner` said about USDC accounts it owns. They are separate reads on purpose:
 * an address can have no account and still own a funded USDC token account, which is exactly the
 * fixture the row requires to come back as `holds_asset: true, code: false` rather than "not found".
 */
export interface SolanaRead {
  readonly address: string;
  readonly account: { readonly owner: string | null; readonly executable: boolean; readonly lamports: number } | null;
  readonly tokenAccounts: readonly SolanaTokenAccount[];
  readonly signatureCount: number;
  readonly firstSignatureAt: string | null;
  readonly lastSignatureAt: string | null;
  /** True when the signature read was truncated by the RPC's page cap rather than reaching the start. */
  readonly signatureCountCapped: boolean;
}

export interface SolanaClassification {
  readonly kind: SolanaAccountKind;
  /** `true` when there is code (an executable program) at the address; `false` otherwise, including missing. */
  readonly code: boolean;
  readonly holdsUsdc: boolean;
  /** Summed UI amount across the owner's USDC token accounts. */
  readonly usdcAmount: number;
  readonly tokenAccountCount: number;
}

/** Classify one Solana read. Never throws and never returns a "not found" verdict for a missing account. */
export function classifySolanaAccount(read: Pick<SolanaRead, "account" | "tokenAccounts">): SolanaClassification {
  const tokenAccountCount = read.tokenAccounts.length;
  const usdcAmount = read.tokenAccounts.reduce((sum, token) => sum + Number(token.amount) / 10 ** token.decimals, 0);
  const holdsUsdc = read.tokenAccounts.some((token) => BigInt(token.amount) > 0n);
  if (read.account === null) {
    // The address itself has no account. That is a fact about the account, not about the payee: a
    // funded USDC token account can still exist for it, and the caller reports both.
    return { kind: "missing", code: false, holdsUsdc, usdcAmount, tokenAccountCount };
  }
  const kind: SolanaAccountKind = read.account.executable
    ? "program"
    : read.account.owner === SOLANA_SYSTEM_PROGRAM
      ? "system-program"
      : read.account.owner === SOLANA_TOKEN_PROGRAM || read.account.owner === SOLANA_TOKEN_2022_PROGRAM
        ? "spl-token"
        : "account";
  return { kind, code: read.account.executable, holdsUsdc, usdcAmount, tokenAccountCount };
}

/** One Stellar account's facts, before they become observations. */
export interface StellarRead {
  readonly address: string;
  readonly exists: boolean;
  readonly sequence: string | null;
  readonly usdcBalance: number;
  readonly usdcTrustline: boolean;
  readonly transactionCount: number;
  readonly firstTransactionAt: string | null;
  readonly lastTransactionAt: string | null;
  readonly transactionCountCapped: boolean;
}

export interface StellarClassification {
  readonly kind: "account" | "missing";
  readonly code: boolean;
  readonly holdsUsdc: boolean;
}

/**
 * Classify one Stellar read. Horizon answers 404 for an unfunded account, which is `missing` with
 * `code: false` — not an error, and not a reason to hide the USDC trustline question.
 */
export function classifyStellarAccount(read: Pick<StellarRead, "exists" | "usdcBalance">): StellarClassification {
  if (!read.exists) return { kind: "missing", code: false, holdsUsdc: false };
  return { kind: "account", code: true, holdsUsdc: read.usdcBalance > 0 };
}
