/**
 * Recorded `eth_call` responses, captured on 2026-11-20 at Base mainnet block
 * 59,972,547 from contract 0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003.
 *
 * The channel id is a real one seen in the contract's `Settled` / claim logs;
 * it is not invented. Values are token base units (USDC has 6 decimals):
 *   20001600 = 20.0016, 19958880 = 19.95888.
 *
 * These bytes are immutable test inputs. The package decodes them through the
 * same path it uses for a live RPC response.
 */
export const RECORDED_CHANNEL_ID =
  "0x1dc6371a716991c8eb1cd8fdff2c21ad56a3c2ca835c0a83b480c7cf7f88da93" as const;

export const RECORDED_BLOCK = 59_972_547;

/** `channels(channelId)` → (uint128 balance, uint128 totalClaimed) */
export const RECORDED_CHANNELS_HEX =
  "0x00000000000000000000000000000000000000000000000000000000013133400000000000000000000000000000000000000000000000000000000001308c60" as const;

/** `pendingWithdrawals(channelId)` → (uint128 amount, uint40 initiatedAt) */
export const RECORDED_PENDING_WITHDRAWALS_HEX =
  "0x00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000" as const;

/**
 * SYNTHETIC — not chain data. This exercises the uint40 decode and the expiry
 * arithmetic; it is not presented as a live reading, and no live fixture is
 * faked from it. `initiatedAt = 1_700_000_000` and `amount = 5_000_000`.
 */
export const SYNTHETIC_PENDING_WITHDRAWALS_HEX =
  "0x00000000000000000000000000000000000000000000000000000000004c4b40000000000000000000000000000000000000000000000000000000006553f100" as const;

/**
 * A voucher field, also not an `eth_call`: `signedMaxClaimable` lives in the
 * payer/server's signed cumulative voucher, not in contract storage.
 */
export const VOUCHER_SIGNED_MAX_CLAIMABLE = "25000000" as const;

/**
 * RECORDED — a real `ChannelCreated` from Base, block 67,033,349, tx
 * `0xf6015e53499066dc8cbec949d387c2ef010ca29a4bd35dec658b20f34e1e7184`.
 * The config is `api.onesource.io`'s batch channel: `receiver` is the host's
 * live 402 `payTo`, `receiverAuthorizer` its advertised `extra.receiverAuthorizer`,
 * and `withdrawDelay` its `extra.withdrawDelay`. Recomputed on-chain with
 * `getChannelId(config)` → the `channelId` below.
 */
export const RECORDED_CHANNEL_CREATED_LOG = {
  address: "0x4020074e9df2ce1dee5a9c1b5c3f541d02a10003",
  topics: [
    "0x69d8248d5566bdb2ebc4d218970710d8378a2ff9b709a999e052b71970f808fa",
    "0xc55b3c2707fc7459048b6296b6f967aed7e9c3a7ec5e975ea47cbf64809150a3",
  ],
  data: "0x0000000000000000000000005b51d6b48c157b2c8697e0fdef8908e6c98509690000000000000000000000005b51d6b48c157b2c8697e0fdef8908e6c985096900000000000000000000000052e29e0d2aa49bfbfc548c0a9f2196f4aa51f3ea00000000000000000000000011df9f6280632ab8f12926b3f569e493eaecf81b000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda0291300000000000000000000000000000000000000000000000000000000000151800000000000000000000000000000000000000000000000000000000000000000",
  blockNumber: "0x3fed905",
  transactionHash:
    "0xf6015e53499066dc8cbec949d387c2ef010ca29a4bd35dec658b20f34e1e7184",
  logIndex: "0x16",
} as const;

/**
 * RECORDED — the `Claimed` log for the channel above, block 67,033,359, tx
 * `0x6573c9e722e0a8e80ff20028291d8d209762b95223a53bd0e218423403f123b0`
 * (`claimWithSignature`). 1000 base units = 0.001 USDC, the price of
 * `api.onesource.io/api/chain/block-number`.
 *
 * The log names `channelId` and the cumulative total; it does **not** carry
 * the voucher hash. `getVoucherDigest(channelId, 1000)` on the contract is
 * `0xcecd304f608485d618371a713cae06fd23932a77f3d5d0e35b72b10245bc460c`.
 */
export const RECORDED_CLAIMED_LOG = {
  address: "0x4020074e9df2ce1dee5a9c1b5c3f541d02a10003",
  topics: [
    "0x36bd546bb573e8921fdbfd934bbed62d872796b01792cd240cce27f79dd3eddd",
    "0xc55b3c2707fc7459048b6296b6f967aed7e9c3a7ec5e975ea47cbf64809150a3",
    "0x000000000000000000000000ca5e87f82b3fa093800e6ad67d621a427d79c70d",
  ],
  data: "0x00000000000000000000000000000000000000000000000000000000000003e800000000000000000000000000000000000000000000000000000000000003e8",
  blockNumber: "0x3fed90f",
  transactionHash:
    "0x6573c9e722e0a8e80ff20028291d8d209762b95223a53bd0e218423403f123b0",
  logIndex: "0xc",
} as const;

/**
 * RECORDED — the `Settled` log that transferred 1000 base units to
 * `api.onesource.io`'s payee, block 67,033,362, tx
 * `0x19cead24ce2c062396343ccb971be8b882020906aa038c990eca52b9215a00bc`.
 * This transaction emits only ERC-20 `Transfer` and this `Settled` event; it
 * names no `channelId`, which is the link the proposal adds.
 */
export const RECORDED_SETTLED_LOG = {
  address: "0x4020074e9df2ce1dee5a9c1b5c3f541d02a10003",
  topics: [
    "0x7337b4386b690fdb8ba66905b92b9d45d33bc6626ee2620c905fb150ec0cc47d",
    "0x00000000000000000000000052e29e0d2aa49bfbfc548c0a9f2196f4aa51f3ea",
    "0x000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    "0x000000000000000000000000772003a2e9c2ccc8af956870a37a66f64f8cec38",
  ],
  data: "0x00000000000000000000000000000000000000000000000000000000000003e8",
  blockNumber: "0x3fed912",
  transactionHash:
    "0x19cead24ce2c062396343ccb971be8b882020906aa038c990eca52b9215a00bc",
  logIndex: "0x1",
} as const;
