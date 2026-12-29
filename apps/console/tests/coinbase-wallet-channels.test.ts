/**
 * #1589 — the Coinbase Wallet panel renders the placement as a placement and the three channels with their gates.
 *
 * The figures are read back out of the markup rather than trusted from the copy's own strings: the panel is
 * rendered with react-dom/server and each channel row is asserted by its data attribute and its gate.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CoinbaseWalletChannelsPanel } from "@/components/board-site/CoinbaseWalletChannelsPanel";
import {
  COINBASE_WALLET_CHANNELS,
  catalogLine,
  channelGateLine,
  walletChannels,
} from "@/lib/coinbase-wallet-channels";

const html = renderToStaticMarkup(createElement(CoinbaseWalletChannelsPanel));

describe("#1589 the Coinbase Wallet placement and channels", () => {
  it("labels sport.fun and Upshot as Coinbase Wallet app links, with mini apps sunset", () => {
    expect(html).toContain('data-wallet-partner-label');
    expect(html).toContain("Coinbase Wallet app links (Base App; mini apps sunset)");
    // The only "Base App mini app" left is the negation: the placement is not one.
    expect(html).toContain("not Base App mini apps and not x402 sellers");
  });

  it("names the three channels and their gates", () => {
    expect(walletChannels.map((channel) => channel.key)).toEqual(["walletMcp", "coinbaseMcp", "webAppUseX402"]);
    expect(html).toContain('data-wallet-channel="walletMcp" data-wallet-gate="Bazaar listing"');
    expect(html).toContain('data-wallet-channel="coinbaseMcp" data-wallet-gate="curated catalog"');
    expect(html).toContain('data-wallet-channel="webAppUseX402" data-wallet-gate="none"');
    expect(html).toContain("Wallet MCP");
    expect(html).toContain("Coinbase MCP");
    expect(html).toContain("useX402");
  });

  it("lists the 7 curated providers by name", () => {
    const coinbaseMcp = walletChannels.find((channel) => channel.key === "coinbaseMcp")!;
    expect(catalogLine(coinbaseMcp)).toBe("7 curated providers: Arkham, Dripstack, Exa, Glassnode, Massive, Nansen, You.com");
    expect(html).toContain("7 curated providers");
  });

  it("says there is no mini-app x402 rail and that in-wallet settlements are already counted", () => {
    expect(html).toContain("No mini-app x402 rail.");
    expect(html).toContain("already in the on-chain counts");
    expect(COINBASE_WALLET_CHANNELS.settlement.miniAppX402Rail).toBe(false);
    expect(COINBASE_WALLET_CHANNELS.settlement.inWalletSettlementsInOnchainCounts).toBe(true);
  });

  it("states what the placement is not: not a seller, not 'no x402', not a hidden demand pool", () => {
    expect(html).toContain("not an x402 seller");
    expect(html).toContain("not a claim that Coinbase Wallet has no x402");
    expect(html).toContain("not missing from the on-chain counts");
    // A hidden demand pool is only ever mentioned as absent.
    expect(html).toContain("no separate hidden in-wallet demand pool");
  });

  it("gives a gate line per channel with the gate in it", () => {
    for (const channel of walletChannels) expect(channelGateLine(channel)).toContain(channel.name);
    expect(channelGateLine(walletChannels[0])).toContain("gate: a Bazaar listing");
    expect(channelGateLine(walletChannels[2])).toContain("no gate");
  });
});
