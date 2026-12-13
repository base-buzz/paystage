/**
 * The x402 batch-settlement contract the channel records live in.
 *
 * Verified with `eth_getCode` on 2026-11-20: code present on Base mainnet
 * (chain id 8453) and Base Sepolia (84532), same deterministic address on both.
 * The contract was found from the deployed `@x402/evm` package
 * (`BATCH_SETTLEMENT_ADDRESS`), not from a project deployment.
 */
export const BATCH_SETTLEMENT_ADDRESS =
  "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003" as const;

/**
 * Only the two view functions this package calls are declared. There is
 * deliberately no write fragment, no `deposit`, `claim`, `settle`,
 * `initiateWithdraw`, `finalizeWithdraw` or `refund` here.
 */
export const CHANNEL_READ_ABI = [
  {
    type: "function",
    name: "channels",
    stateMutability: "view",
    inputs: [{ name: "channelId", type: "bytes32" }],
    outputs: [
      { name: "balance", type: "uint128" },
      { name: "totalClaimed", type: "uint128" },
    ],
  },
  {
    type: "function",
    name: "pendingWithdrawals",
    stateMutability: "view",
    inputs: [{ name: "channelId", type: "bytes32" }],
    outputs: [
      { name: "amount", type: "uint128" },
      { name: "initiatedAt", type: "uint40" },
    ],
  },
] as const;

/** `channels(bytes32)` */
export const CHANNELS_SELECTOR = "0x7a7ebd7b" as const;
/** `pendingWithdrawals(bytes32)` */
export const PENDING_WITHDRAWALS_SELECTOR = "0xb7f06ebe" as const;

/**
 * `topic0` of each event the contract emits. Values are `keccak256` of the
 * canonical signature, cross-checked against the verified source
 * (`x402BatchSettlement.sol`, Sourcify match 32114615).
 *
 * `Claimed` and `Settled` are the two dominant topics in recent logs: they are
 * the voucher-claim and the settlement-transfer halves of batch settlement.
 */
export const CHANNEL_EVENT_TOPICS = {
  /** `Claimed(bytes32,address,uint128,uint128)` */
  Claimed:
    "0x36bd546bb573e8921fdbfd934bbed62d872796b01792cd240cce27f79dd3eddd",
  /** `Settled(address,address,address,uint128)` */
  Settled:
    "0x7337b4386b690fdb8ba66905b92b9d45d33bc6626ee2620c905fb150ec0cc47d",
  /** `ChannelCreated(bytes32,(address,address,address,address,address,uint40,bytes32))` */
  ChannelCreated:
    "0x69d8248d5566bdb2ebc4d218970710d8378a2ff9b709a999e052b71970f808fa",
  /** `ChannelClosed(bytes32,(address,address,address,address,address,uint40,bytes32))` */
  ChannelClosed:
    "0x8d5942f197f362dfd44dfdc1b0b7a9721c9151b67f55817c83349271d3c08d37",
  /** `Deposited(bytes32,address,uint128,uint128)` */
  Deposited:
    "0x6c2a09353b5e75e70d0b9778b80a413809bb235d46c211811c474b3346791d89",
  /** `Refunded(bytes32,address,uint128)` */
  Refunded:
    "0xa84286cf8ebc7903a663c77c8d99aa92b600d4c2fcca872a5d4a663db4eb394b",
  /** `WithdrawInitiated(bytes32,uint128,uint40)` */
  WithdrawInitiated:
    "0xe4280d0d903c7f258f62b07c62f262377cbaa23f7791d78126e6446e0f0e3c23",
  /** `WithdrawFinalized(bytes32,address,uint128)` */
  WithdrawFinalized:
    "0x546ce1e2242cd930c196bd08b894443562d709b4fffe4f028a75a6d233efc6e3",
} as const;
