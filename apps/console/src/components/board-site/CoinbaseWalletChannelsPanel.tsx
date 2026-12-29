import {
  COINBASE_WALLET_CHANNELS,
  WALLET_CHANNEL_LIMITS,
  catalogLine,
  channelGateLine,
  settlementLine,
  walletChannels,
} from "@/lib/coinbase-wallet-channels";

/**
 * Where Coinbase Wallet sits for x402 buyers: the placement is not a seller, and the wallet's three channels
 * each have their own gate (#1589).
 *
 * Base App is now Coinbase Wallet and mini apps are sunset. The two AX1 Console partner apps (sport.fun,
 * Upshot) are **Coinbase Wallet app links**, not Base App mini apps and not x402 sellers. A buyer in the wallet
 * reaches x402 through Wallet MCP (a Bazaar listing), Coinbase MCP (the curated catalog) or a web app's
 * `useX402` (any 402 URL) — never through a mini app. In-wallet settlements are already in the on-chain counts.
 */
export function CoinbaseWalletChannelsPanel() {
  const record = COINBASE_WALLET_CHANNELS;
  return (
    <section className="bs-section" aria-labelledby="coinbase-wallet-channels" data-coinbase-wallet-channels>
      <h2 id="coinbase-wallet-channels">Coinbase Wallet: a placement, not a seller, and three x402 buyer channels</h2>
      <p className="bs-prose" data-wallet-naming>
        <strong>Base App is now Coinbase Wallet</strong>, and Base&apos;s docs mark MiniKit and mini apps{" "}
        <strong>{record.naming.miniKitAndMiniAppsStatus}</strong>. The AX1 Console partner apps sport.fun and Upshot are
        therefore <strong data-wallet-partner-label>{record.partnerLabel}</strong>{" "}
        (<a href="https://base.app/app/sport.fun">sport.fun</a>,{" "}
        <a href="https://base.app/app/upshot.cards">Upshot</a>) — deep links into the wallet, not Base App mini apps and
        not x402 sellers.
      </p>
      <div className="board-table-wrap">
        <table className="board-table bs-wallet-channel-table">
          <colgroup>
            <col style={{ width: "20%" }} />
            <col style={{ width: "26%" }} />
            <col style={{ width: "24%" }} />
            <col style={{ width: "30%" }} />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Channel</th>
              <th scope="col">Who pays, from what</th>
              <th scope="col">Gate</th>
              <th scope="col">Discovery</th>
            </tr>
          </thead>
          <tbody>
            {walletChannels.map((channel) => {
              const catalog = catalogLine(channel);
              return (
                <tr key={channel.key} data-wallet-channel={channel.key} data-wallet-gate={channel.gateShort}>
                  <td data-label="Channel">
                    <strong>{channel.name}</strong>
                  </td>
                  <td data-label="Who pays, from what">{channel.paysFrom}</td>
                  <td data-label="Gate">{channel.gate === "none" ? "none" : channel.gate}</td>
                  <td data-label="Discovery">
                    {channel.discovery}
                    {catalog ? <span className="bs-unit-figure">{catalog}</span> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="bs-prose bs-wallet-channel-lines">
        {walletChannels.map((channel) => (
          <li key={channel.key} data-wallet-gate-line={channel.key}>
            {channelGateLine(channel)}
          </li>
        ))}
      </ul>
      <p className="bs-prose" data-wallet-settlement>
        <strong>No mini-app x402 rail.</strong> {settlementLine()}
      </p>
      <ul className="bs-prose bs-wallet-channel-limits" data-wallet-limits>
        {WALLET_CHANNEL_LIMITS.map((limit) => (
          <li key={limit}>{limit}</li>
        ))}
      </ul>
      <p className="bs-prose" data-wallet-source>
        Quoted from Base&apos;s{" "}
        <a href={record.naming.baseAppDocsUrl} target="_blank" rel="noopener noreferrer">
          migrated-products page
        </a>{" "}
        (read {record.naming.baseAppDocsReadAt.slice(0, 10)}) and Coinbase&apos;s x402 docs for each channel: &ldquo;
        {record.naming.quote}&rdquo; The channels are the {record.at} R562 read; a catalog or hook can change, and the
        docs are Coinbase&apos;s.
      </p>
    </section>
  );
}
