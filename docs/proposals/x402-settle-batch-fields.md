# Draft: name the channel and voucher on `batch-settlement` receipts

**Status: DRAFT — not submitted.** This file is the proposal for `x402-foundation/x402`. Opening the pull request is the Master push identity's action; this worktree does not push, open a PR or contact upstream.

- **Read date:** 2026-12-13 (NZDT)
- **Contract:** `0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003` on Base (`eip155:8453`)
- **Measurement (quoted):** 2,893 events in 200,000 blocks, measured 2026-12-12 (R275).
- **Measurement (this read):** 3,041 events in blocks 69,624,009–69,824,008 (200,000 blocks), tip 69,824,008; `Claimed` 2,589, `Settled` 438, `Deposited` 10, `Refunded` 4.

The quoted and re-measured totals differ because the chain advanced between the two windows; both are stated rather than substituted.

## The two dominant topics, decoded

`eth_getLogs` over the window above, `topic0` tallied, then decoded with the ABI from the verified source (`x402BatchSettlement.sol`, Sourcify match `32114615`, runtime match, verified 2026-06-11; read 2026-12-13).

| topic0 | event | count | decoded fields |
|---|---|---|---|
| `0x36bd546bb573e8921fdbfd934bbed62d872796b01792cd240cce27f79dd3eddd` | `Claimed(bytes32,address,uint128,uint128)` | **2,589** | `channelId` (indexed), `sender` (indexed), `claimAmount`, `newTotalClaimed` |
| `0x7337b4386b690fdb8ba66905b92b9d45d33bc6626ee2620c905fb150ec0cc47d` | `Settled(address,address,address,uint128)` | **438** | `receiver` (indexed), `token` (indexed), `sender` (indexed), `amount` |

The remaining events were `Deposited` (10) and `Refunded` (4). Both dominant topics decode cleanly; nothing was left unidentified.

The contract splits the scheme in two:

- `Claimed` applies a payer-signed voucher to a `channelId`. **The voucher itself is not emitted** — only the channel, the delta and the new cumulative total.
- `Settled` moves already-claimed funds to the `receiver` for a `(receiver, token)` pair. **It names no `channelId` at all.**

`Claimed` and `Settled` are separate transactions, and `settle` is permissionless. That is the gap: a settlement can be real, name the seller's payee, and still not identify the call's channel or voucher.

## The match: `api.onesource.io`

Both hosts named by the row were checked against the contract. `api.onesource.io` matches; the proof is a field, not timing or an amount coincidence.

**Live 402 challenge, read 2026-12-13:** `scheme: batch-settlement`, `network: eip155:8453`, `asset` USDC, `amount: "1000"`, `payTo: 0x52E29e0d2Aa49bfBfC548C0A9F2196F4aa51f3ea`, `extra.receiverAuthorizer: 0x11dF9F6280632aB8F12926b3f569E493EaEcf81b`, `extra.withdrawDelay: 86400`.

**Decoded `ChannelCreated`**, block 67,033,349, tx `0xf6015e53499066dc8cbec949d387c2ef010ca29a4bd35dec658b20f34e1e7184`:

| field | value |
|---|---|
| `channelId` | `0xc55b3c2707fc7459048b6296b6f967aed7e9c3a7ec5e975ea47cbf64809150a3` |
| `payer` | `0x5b51d6b48c157b2c8697e0fdef8908e6c9850969` |
| `receiver` | `0x52e29e0d2aa49bfbfc548c0a9f2196f4aa51f3ea` — the live 402 `payTo` |
| `receiverAuthorizer` | `0x11df9f6280632ab8f12926b3f569e493eaecf81b` — the live 402 `extra.receiverAuthorizer` |
| `token` | `0x833589fcd6edb6e08f4c7c32d4f71b54bda02913` — the live 402 asset |
| `withdrawDelay` | `86400` — the live 402 `extra.withdrawDelay` |
| `salt` | `0x000…000` |

**The proving field:** calling `getChannelId(config)` on the contract with exactly the decoded config returns `0xc55b3c2707fc7459048b6296b6f967aed7e9c3a7ec5e975ea47cbf64809150a3` (read 2026-12-13). Three independent config fields equal the live 402 challenge, and the contract recomputes the same `channelId`. That is the host's channel.

**The voucher claim**, block 67,033,359, tx `0x6573c9e722e0a8e80ff20028291d8d209762b95223a53bd0e218423403f123b0` (`claimWithSignature`, selector `0xe43ce1f2`):

- `Claimed(channelId = 0xc55b…, sender = 0xca5e87f82b3fa093800e6ad67d621a427d79c70d, claimAmount = 1000, newTotalClaimed = 1000)`
- calldata carries `maxClaimableAmount = 1000`, `totalClaimed = 1000`, and the same channel config
- `getVoucherDigest(channelId, 1000)` = `0xcecd304f608485d618371a713cae06fd23932a77f3d5d0e35b72b10245bc460c` — the EIP-712 digest the payer signed

**The settlement**, block 67,033,362, tx `0x19cead24ce2c062396343ccb971be8b882020906aa038c990eca52b9215a00bc` (`settle`, selector `0x9db32a8f`):

- logs: ERC-20 `Transfer` (contract → `0x52e2…`, value `1000`) and `Settled(receiver = 0x52e29e0d2aa49bfbfc548c0a9f2196f4aa51f3ea, token = USDC, sender = 0x772003a2e9c2ccc8af956870a37a66f64f8cec38, amount = 1000)`
- `1000` base units = 0.001 USDC, the price of `api.onesource.io/api/chain/block-number`
- **no `channelId` and no voucher hash in this transaction**

Contract state confirms the payee's history: `receivers(0x52e2…, USDC)` = `(totalClaimed 91,000, totalSettled 91,000)` (read 2026-12-13). That aggregate spans more than the one channel above; it is cited as payee-level state, not attributed to a single call.

## `api.magentlab.com`: a batch payee, with no batch accept observed

`api.magentlab.com`'s payee is in the contract, but the routes probed do not currently advertise `batch-settlement`:

- Live 402, read 2026-12-13 on four routes (`/api/calc/4at`, `/2helps2b`, `/4c`, `/a1c-eag`): `scheme: exact` only (`extra.assetTransferMethod: eip3009`), `payTo 0x836Be278f1739fB4308091cD1852F7971Bc19Ee2`. No `batch-settlement` accept was observed; the other routes were not probed.
- Four decoded `ChannelCreated` events carry `receiver = 0x836be278f1739fb4308091cd1852f7971bc19ee2` (its live `payTo`), with `receiverAuthorizer 0x3721824a31197dcdd2984cf43b92b6cc8a87c0fb` and `withdrawDelay 86400`: channelIds `0xd74b7a29…`, `0x536973c2…`, `0x25ca30fb…`, `0x6ffee32c…`.
- Three `Claimed` events across three of the four channels (1,000,000 base units = 1 USDC each): `0x2d737e8b…` at block 63,102,193, `0x70ab6475…` at block 64,314,695 and `0x1882f365…` at block 67,338,385.
- `receivers(0x836b…, USDC)` = `(totalClaimed 8,000,000, totalSettled 0)`; no `Settled` event to this receiver was found in the reachable log window (see below). The aggregate is higher than the three claims above, so the payee's earlier claims sit outside that window.

So its payee is in the contract's state, but no live batch offer was observed. It supplies context, not the proposal's live case.

## What the proposal asks

For `scheme: "batch-settlement"` only, add three fields to `SettleResponse` (v2, `specs/x402-specification-v2.md`):

| field | type | meaning |
|---|---|---|
| `channelId` | bytes32 | the channel whose voucher this call settled |
| `authorizationHash` | bytes32 | the EIP-712 voucher digest the payer signed: `getVoucherDigest(channelId, maxClaimableAmount)` |
| `transaction` | existing field | **redefined for `batch-settlement` as the claim transaction** (`claim`/`claimWithSignature`) that applied the voucher, not the separate settlement sweep |

All three are unsigned. No key is added, nothing is attested that the chain does not already hold. For `exact`/`upto` the fields stay absent: the chain already proves those calls, and a generic `{tx, payer, amount, network}` signature would be redundant.

Example response for the real onesource call above:

```json
{
  "success": true,
  "transaction": "0x6573c9e722e0a8e80ff20028291d8d209762b95223a53bd0e218423403f123b0",
  "network": "eip155:8453",
  "payer": "0x5b51d6b48c157b2c8697e0fdef8908e6c9850969",
  "amount": "1000",
  "channelId": "0xc55b3c2707fc7459048b6296b6f967aed7e9c3a7ec5e975ea47cbf64809150a3",
  "authorizationHash": "0xcecd304f608485d618371a713cae06fd23932a77f3d5d0e35b72b10245bc460c"
}
```

### The real batch call that cannot be linked without them

`0x19cead24ce2c062396343ccb971be8b882020906aa038c990eca52b9215a00bc` paid `api.onesource.io` 0.001 USDC through the batch contract. Its entire log set is an ERC-20 `Transfer` and `Settled(receiver, token, sender, amount)`. A `SettleResponse` naming this transaction says the seller was paid, but **it does not say which channel or which voucher** — and the claim that authorized the transfer is a different transaction (`0x6573c9e7…`). Even naming the claim transaction is not enough from logs alone: `Claimed` emits the `channelId` but not the voucher digest, which exists only in the claim calldata. With `channelId` + `authorizationHash` + the claim tx, a third party can:

1. read `Claimed` for that `channelId` in that tx,
2. recompute `getVoucherDigest(channelId, maxClaimableAmount)` and compare it to `authorizationHash`,
3. compare `claimAmount`/`newTotalClaimed` to the response's `amount`.

None of that requires the facilitator's key or cooperation.

### Why not `extra`

`SettleResponse.extensions` is an open map, so this could ship as `extensions["x402.batch"]` without a spec change. That is the fallback if upstream prefers no new top-level fields. It is weaker: an extension is opt-in and each verifier must learn the key, while these three fields are the difference between a checkable and an uncheckable receipt.

### What would make this unnecessary

- If `Claimed` emitted the voucher digest, a verifier-only read of the existing event would suffice and no spec change would be needed. It does not.
- If the scheme were unused, there would be no case. It is not: 3,041 events in the measured window, and one host's live channel is proven above.
- If upstream chooses to emit the digest on chain in a contract revision, the response need only carry `channelId` + that event.

## Upstream target

- **Repository:** `x402-foundation/x402`
- **Proposed PR title:** `spec: add channelId and authorizationHash to batch-settlement SettleResponse`
- **Not opened.** The Master push identity opens it; this worktree stops at the draft.

## Reproduction

- `eth_getLogs` on `0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003`, 50,000-block chunks, public Base RPC `https://base-rpc.publicnode.com` (the default `https://mainnet.base.org` returned `request limit reached` for `eth_getLogs`).
- **Reachable window:** blocks 56,000,000–69,826,000. `eth_getLogs` below 56,000,000 is refused with `Archive requests require a personal token`, so no claim is made about earlier logs. Contract state (`receivers`) is independent of that window and is what shows the payees' larger history.
- Decoder: `decodeChannelLog` in `@paystage/channel` (`packages/channel/src/channel.ts`), tested against the recorded logs above.
- ABI/source: Sourcify v2 `GET /v2/contract/8453/0x4020…?fields=all` (match `32114615`, verified 2026-06-11T12:20:25Z).
