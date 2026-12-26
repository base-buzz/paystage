/**
 * Base App is Coinbase Wallet now, mini apps are sunset, and the wallet's x402 buyer channels are three (#1589).
 *
 * Base's own docs (`https://docs.base.org/sdks/migrated-products`, read 2026-12-18) rename **Base App** to
 * **Coinbase Wallet** and mark **MiniKit and mini apps** "Sunset". The `base.app/app/...` pages still answer 200,
 * but they are deep links into the wallet, not an x402 integration, and the wallet's public config kills mini apps.
 *
 * The wallet buys x402 in exactly three ways, each with its own gate (R562):
 *
 *  - **Wallet MCP** pays onchain from a wallet and discovers through `search_x402_services`, which filters
 *    **Bazaar listings** — the gate is a Bazaar listing;
 *  - **Coinbase MCP** pays from a retail Coinbase USDC balance against a **curated catalog** of seven providers
 *    (Arkham, Dripstack, Exa, Glassnode, Massive, Nansen, You.com) — the gate is that catalog, not the Bazaar;
 *  - a **web app's `useX402`** hook (`fetchWithPayment`) pays **any 402 URL** from a CDP wallet — no gate.
 *
 * There is **no mini-app x402 rail**, and in-wallet settlements are ordinary Base USDC transfers already in the
 * on-chain counts: nothing tags them by wallet app, so an "in-wallet" split is not measurable and there is no
 * separate hidden demand pool. Every sentence here reads from `coinbase-wallet-channels.generated.json`, which is
 * copied from the ops evidence `docs/research/r562-base-app-x402-2026-12-18.json`;
 * `scripts/check-coinbase-wallet-channels.mjs` re-derives it and refuses the retired "Base App mini app" label.
 */
import CHANNELS_JSON from "@/lib/coinbase-wallet-channels.generated.json";

export type WalletChannel = {
  key: string;
  name: string;
  paysFrom: string;
  discovery: string;
  gate: string;
  gateShort: string;
  catalogProviders?: string[];
  source: string;
  quote: string;
};

export type CoinbaseWalletChannelsRecord = {
  schema: string;
  at: string;
  subject: string;
  naming: {
    baseAppRenamedTo: string;
    miniKitAndMiniAppsStatus: string;
    baseAppDocsUrl: string;
    baseAppDocsReadAt: string;
    quote: string;
  };
  partnerLabel: string;
  channels: WalletChannel[];
  settlement: {
    miniAppX402Rail: boolean;
    inWalletSettlementsInOnchainCounts: boolean;
    walletAppTagOnchain: boolean;
    hiddenInWalletDemandPool: boolean;
    statement: string;
  };
};

export const COINBASE_WALLET_CHANNELS = CHANNELS_JSON as unknown as CoinbaseWalletChannelsRecord;

/** The three buyer channels in the order the wallet docs present them. */
export const walletChannels: readonly WalletChannel[] = COINBASE_WALLET_CHANNELS.channels;

/**
 * What this copy is not, stated so a reader cannot turn a placement into a seller (#1589's must-not-become).
 */
export const WALLET_CHANNEL_LIMITS: readonly string[] = [
  "A Coinbase Wallet app link is a placement, not an x402 seller: sport.fun and Upshot have no x402 host, payee or Bazaar listing in the census or the board.",
  "This is not a claim that Coinbase Wallet has no x402: it has the three channels above.",
  "This is not a claim that a standard web app cannot pay an x402 URL in the wallet: a web app with the useX402 hook can pay any 402 URL.",
  "An in-wallet settlement is not missing from the on-chain counts: it is an ordinary Base USDC transfer, counted like any other and untagged by wallet app.",
];

/** One line per channel, naming its gate: the sentence the method page prints. */
export function channelGateLine(channel: WalletChannel): string {
  const gate = channel.gate === "none" ? "no gate — any 402 URL" : `gate: ${channel.gate}`;
  return `${channel.name} (${channel.discovery}) — ${gate}`;
}

/** The settlement sentence, read from the record rather than retyped. */
export function settlementLine(record: CoinbaseWalletChannelsRecord = COINBASE_WALLET_CHANNELS): string {
  return record.settlement.statement;
}

/** The catalog line: how many, and which providers, from the record's own list. */
export function catalogLine(channel: WalletChannel): string | null {
  if (!channel.catalogProviders) return null;
  return `${channel.catalogProviders.length} curated providers: ${channel.catalogProviders.join(", ")}`;
}
