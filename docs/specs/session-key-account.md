# The session-key account — from advisory refusal to enforced limit (#437)

**Status: design and executable refusal rules shipped; no account exists on Base Sepolia.** The row's
done-when is not met. What is delivered is the data model, the mapping onto the mandate we already
issue, a test suite that proves the three refusal paths, and a written, reproducible account of the
deployment blockers. The blockers are named in [§5](#5-reality-check-what-blocks-a-base-sepolia-deployment-today);
a read-only probe on 2026-11-30 shows the counterfactual account has no code and 0 wei.

Why this row matters: the gate in `apps/hosted` refuses *before signing*. That is a real check, but it
is **advisory** — a client that does not call it can still sign. Moving the same policy onto the
account makes an out-of-policy payment **impossible**: `validateUserOp` returns a failure and the
EntryPoint does not execute the call.

| Layer | Who enforces | Bypassable by | Status |
|---|---|---|---|
| Pre-signing gate (`packages/preflight`, mandate evaluation) | PayStage client | Any other client holding the key | Shipped, advisory |
| Account `validateUserOp` → session-key module | Smart account contract | Only by the account owner (passkey) | **Not deployed** |
| EntryPoint | ERC-4337 singleton | Nobody; it executes only after the account validates | Deployed by third parties |

---

## 1. What a session key carries

The signed wire object (`packages/session-key/src/types.ts`):

```json
{
  "v": 1,
  "account": "0xAFF8896610309d78AFcfbC94530A1Bd9225Ff2ff",
  "key": { "type": "p256", "public_key": "0x3c5c…43b2" },
  "per_purchase": "2.00",
  "per_24h": "20.00",
  "payees": ["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"],
  "expiry": "2026-12-01T00:00:00.000Z",
  "network": "eip155:84532",
  "asset": "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
}
```

| Field | Type | Meaning | Checked on-chain by |
|---|---|---|---|
| `per_purchase` | decimal string, whole units of `asset` | ceiling for one payment, inclusive | amount of the call(s) in this userOp |
| `per_24h` | decimal string, whole units of `asset` | ceiling for the rolling 24h window | ring buffer of settled amounts |
| `payees[]` | EVM addresses | allow-list; **empty denies every payee** | recipient decoded from calldata |
| `expiry` | ISO 8601 | last instant the key is usable | `block.timestamp` |
| `network` | CAIP-2 | chain the key is bound to | `block.chainid` plus the userOp hash |
| `account` | address | the only account the key installs on | `address(this)` |
| `key` | P-256 public key or EOA address | the agent's signer | signature check in `validateUserOp` |
| `asset` | address | token the caps are denominated in | the call's `to` (token) address |

`account`, `key` and `asset` are additions to the five fields the row names. Each exists so the policy
cannot be replayed elsewhere or read against the wrong token: a policy that does not name its account
and signer is a policy two accounts can install, and a "2.00" cap without an asset is not a cap.

`network` is CAIP-2 (`eip155:84532`), not a display name. The ERC-4337 specification already binds a
userOp signature to a chain and EntryPoint: *"To prevent replay attacks, either cross-chain or with
multiple EntryPoint contract versions, the signature MUST depend on `chainid` and the `EntryPoint`
address."* The field makes the binding explicit in the policy so the module can also refuse a mismatch.

---

## 2. Where it is validated — account module, not the EntryPoint

The EntryPoint is generic. It does not know `per_24h`, payees or our asset. Its job is to call the
account's `validateUserOp`, then execute only if the account returned success. So **validation lives in
the account's `validateUserOp` path**, delegated to a session-key module the account trusts:

```
             ┌──────────────────────────────────────────────────────────────┐
             │ ERC-4337 EntryPoint (singleton)                              │
             │  handleOps(ops)                                              │
             └───────────────┬──────────────────────────────────────────────┘
                             │ 1. sender exists? factory CREATE2 if not
                             │ 2. userOpHash = H(userOp, entryPoint, chainId)
                             ▼
             ┌──────────────────────────────────────────────────────────────┐
             │ Smart account (owner = passkey)                              │
             │  validateUserOp(userOp, hash, missingFunds)                  │
             │    ├─ owner path: passkey assertion over hash                │
             │    └─ session path: delegate to SessionKeyValidator ─────┐   │
             └───────────────────────────────────────────────────────────┼──┘
                                                                         ▼
             ┌──────────────────────────────────────────────────────────────┐
             │ SessionKeyValidator (account-owned module)                   │
             │  verify agent's P-256 signature over hash                    │
             │  block.chainid == policy.network                             │
             │  block.timestamp <= policy.expiry                            │
             │  decode callData → (asset, payee, amount, selector)          │
             │  payee ∈ policy.payees    amount <= per_purchase             │
             │  spent_in_24h + amount <= per_24h  → update ring buffer      │
             └──────────────────────────────────────────────────────────────┘
                             │ success → EntryPoint executes
                             ▼
             ┌──────────────────────────────────────────────────────────────┐
             │ Target contract (e.g. USDC transfer)                         │
             └──────────────────────────────────────────────────────────────┘
```

**What the module can inspect, and what it must refuse.** The payee and amount are not fields of a
userOp; they are inside `callData`. The module therefore has to decode the call it is authorising:

| Calldata shape | Asset | Payee | Amount | Decision |
|---|---|---|---|---|
| ERC-20 `transfer(address,uint256)` | the `to` contract | arg 0 | arg 1 | allowed, checked |
| Native value transfer, empty calldata | native sentinel | `callData.to` | `userOp.value` | allowed, checked |
| ERC-20 `approve`, `transferFrom`, swaps, multicall wrappers | — | hidden or indirect | hidden | **refused** (fail closed) |
| Batch/`execute` with several calls | per call | per call | summed | each call checked; sum against caps |
| Any other selector | — | — | — | **refused** |

That last row is the honest boundary: a session key that cannot see the recipient cannot enforce a
payee list. Refusing unknown selectors is what makes the guarantee real rather than nominal.

**The 24h window on-chain.** A true rolling window needs timestamps. The module stores a bounded ring
of `(timestamp, amount)` entries and evicts anything at or before `now − 86400s`; if the ring would
overflow, the userOp is refused (fail closed). A single "last reset" bucket was rejected: it permits up
to twice the cap across the reset boundary, which is a different authority from the one signed. The
ring is keyed by **account + asset + agent signer**, not by policy digest (#1180), so two mandates for
the same agent share one per-day ceiling and revoking or replacing one does not reset the day. The
counter is written during validation — if the execution later reverts, the spend is still counted, so
the error is conservative (over-counting), never permissive.

**Revocation is the owner's.** Removing the session key is a passkey-signed userOp on the same account.
The session key cannot block its own removal, because the owner path is checked before the session path.

**A third-party module is not assumed equivalent.** Coinbase Smart Wallet v1.1 is a deployed account
implementation whose factory address viem 2.57.13 uses (`0xba5ed110efdba3d005bfc882d75358acbbb85842`);
its optional spend-permission module is not our schema. Adopting it would mean mapping our policy onto
that contract's ABI and verifying its semantics, not assuming the names line up. This specification
describes the module we would deploy.

---

## 3. How it maps onto the mandate we already issue

A mandate (`packages/mandate`, `docs/specs/mandate.md`) is a seller-verifiable document signed by a
principal. A session key is an account-local permission signed by the account owner. They express the
same intent at different layers; `sessionKeyFromMandate()` maps the overlapping fields and refuses the
ones that do not overlap.

| Mandate (`v1`) | Session key | Mapping rule |
|---|---|---|
| `principal` | account owner (passkey) | outside the policy; the account proves it |
| `agent` | `key` (P-256) | the agent's signer, supplied with the account |
| `scope.per_payment` | `per_purchase` | copied verbatim |
| `scope.window_amount` + `scope.window_seconds` | `per_24h` | copied **only when `window_seconds == 86400`**; otherwise refused |
| `scope.allowed_payees` | `payees` | copied; **omitted becomes `[]` (deny all)** |
| `expires_at` | `expiry` | copied verbatim |
| `serial` | — | not in the policy; the policy digest identifies it |
| — | `network`, `asset`, `account` | supplied by the caller; the mandate has no such fields in v1 |

Two deliberate divergences, both fail-closed:

1. **Window length.** A mandate can say `window_seconds: 3600`. A session key carries one 24h window. Rescaling
   3,600s to 86,400s would silently multiply the signed authority, so the mapper throws instead.
2. **Omitted payees.** A mandate with no `allowed_payees` means "any payee". Copying that omission into a
   session key would **widen** the authority by leaving the field absent, so the mapper writes `[]` and
   the validator denies every payee. A caller that means "any payee" must say so with an explicit list.

The digest a passkey signs at issuance is SHA-256 over canonical JSON of the policy (recursively
sorted keys, no whitespace), matching the receipt/mandate canonicalisation. The account stores the
digest; a policy edited after issuance no longer verifies.

---

## 4. The refusal path is tested, not described

`packages/session-key/tests/session-key.test.ts` — 18 tests, offline, no chain, no key:

```
$ npm test -w @paystage/session-key
 ✓ tests/session-key.test.ts (18 tests) 13ms
 Test Files  1 passed (1)
      Tests  18 passed (18)
```

The three the row names, plus the bindings that make a cap real:

| Test | Refusal |
|---|---|
| `refuses a spend above per_purchase` | `per-purchase`, reason quotes `3 USDC exceeds per_purchase 2.00 USDC` |
| `refuses a payee not on the list` | `payee` |
| `refuses an expired key` | `expiry` |
| `refuses a payment that would breach the rolling 24h window` | `per-24h` |
| `refuses a payment on another network` | `network` (`eip155:8453` vs `eip155:84532`) |
| `refuses a payment in another asset` | `asset` |
| `denies every payee when the policy lists none` | `payee`, not "any payee" |
| `fails closed on an unreadable amount` | `malformed` |
| `refuses to rescale a mandate window that is not 24h` | mapping throws |
| `maps an omitted mandate allow-list to an empty list` | mapped policy refuses the same spend |

The rule names are stable strings (`malformed`, `network`, `expiry`, `asset`, `payee`, `per-purchase`,
`per-24h`), so a client can act on the refusal instead of parsing prose. The checks run malformed →
network → expiry → asset → payee → caps, matching the order the module should use.

**What a passing test does not prove.** A green suite here proves the *rule*. It does not prove the rule
is enforced: only the deployed module can do that. The test is the specification's executable copy, not
a substitute for the chain.

---

## 5. Reality check: what blocks a Base Sepolia deployment today

The four blockers are independent. Clearing one does not clear the others.

### B1 — No bundler account

A userOp reaches a chain only through a bundler: the ERC-4337 spec defines a bundler as *"a node (block
builder) that can handle UserOperations, create a valid `entryPoint.handleOps()` transaction, and add
it to the block."* We hold no bundler endpoint, and this tree contains no bundler client:

```
$ grep -rn "createBundlerClient\|BUNDLER_URL\|PAYMASTER_URL\|permissionless" \
    --include='*.ts' --include='*.mjs' --include='*.js' packages apps scripts examples
(no output)
$ env | cut -d= -f1 | grep -iE 'BUNDLER|PAYMASTER|DEPLOYER|PRIVATE_KEY|SEPOLIA'
(no output)
```

**Unblocks with:** a Base Sepolia bundler URL (a free tier is enough). That is an account/credential
decision, not code.

### B2 — No passkey

The account owner must be a WebAuthn credential, and creating one is a user ceremony. W3C WebAuthn
defines registration as *"initiated by the Relying Party invoking a `navigator.credentials.create()`
operation"*, and requires that *"Authenticators are responsible for ensuring that no operation is
performed without user consent."* This container has no authenticator and no user gesture; the repo's
browser rules route passkey and SSO challenges to an operator takeover for exactly this reason.

A P-256 key generated in-process (what the probe below uses) is **not** a passkey: it has no
authenticator, no credential id bound to an rpId, and no user-consent ceremony. It is sufficient to
derive an address and insufficient to sign an assertion.

**Unblocks with:** a real passkey created on a device for rpId `paystage.xyz`, or an explicitly labelled
virtual-authenticator test credential that is never described as a passkey.

### B3 — No gas and no sponsorship

Deploying the account (CREATE2 via the factory) and sending any userOp costs Sepolia ETH unless a
paymaster sponsors it. The probe shows the counterfactual account at `0 wei`; there is no funded
deployer key in this workspace, and the standing rules keep deployer keys with the operator. A paymaster
is the ERC-4337 helper contract that *"agrees to pay for the transaction, instead of the sender
itself"*; we hold no paymaster account either.

**Unblocks with:** a throwaway Sepolia key funded from a faucet, **or** a paymaster with a Sepolia gas
tank. Neither spends mainnet money; both are operator decisions under the funding rule.

### B4 — The module now exists, but as source, not bytecode

As of #560 the validator module is in this tree: `packages/session-key-contract` holds the Solidity
source, a Foundry suite that mirrors the TypeScript refusal cases, and the P-256 finding. It is not
deployed, audited or covered by `scripts/ci-local.mjs` (the runner has no Foundry), so it still needs
an audit and a deployment before anything can call it enforcement.

The P-256 half of this blocker is cleared, not assumed: the RIP-7212 `P256VERIFY` precompile answered a
known-good signature with `1` and a corrupted one with empty data on Base Sepolia at block `65621918`
on 2026-11-30 (`packages/session-key-contract/p256-probe.json`).

**Unblocks with:** an audit and a deployment of `SessionKeyValidator` by the account — plus B1, B2 and
B3 above, which are unchanged.

### What does work today

The read path and the offline model are real. `node scripts/session-key-sepolia-probe.mjs` is read-only
(no key, no transaction) and answers the existence question:

```json
{
  "probe": "session-key-account-437",
  "read_at": "2026-11-30T05:11:55.749Z",
  "rpc": "https://sepolia.base.org",
  "chain_id": 84532,
  "block": 65468235,
  "address": "0xAFF8896610309d78AFcfbC94530A1Bd9225Ff2ff",
  "account_kind": "counterfactual Coinbase Smart Wallet v1.1, passkey owner",
  "deployed": false,
  "code": "0x (no account code)",
  "balance_wei": "0",
  "nonce": 0,
  "interpretation": "the smart account does not exist on Base Sepolia yet; a CREATE2 deployment needs a userOperation through a bundler and gas"
}
```

The address is the CREATE2 counterfactual of a Coinbase Smart Wallet v1.1 with one P-256 owner
(`x = 0x3c5cda01…27f9`, `y = 0xd973f583…43b2`), derived once with viem 2.57.13
(`toCoinbaseSmartAccount` + `toWebAuthnAccount`) and recorded in the probe script's header. **No code at
that address is the point**: the account "exists" only as an address until a userOp deploys it.

### What is deliberately not done

No transaction was sent, no key was created or funded, no contract was deployed, no mainnet asset was
touched. The row's constraint — Sepolia only, no funding, no deploys that spend — is respected by not
deploying at all, and the blocker statement above is the honest completion of the slice.

---

## 6. Where the code is

- Types and the signed policy: `packages/session-key/src/types.ts`
- Refusal rules: `packages/session-key/src/validate.ts`
- Digest the passkey signs: `packages/session-key/src/digest.ts`
- Mandate mapping: `packages/session-key/src/mandate.ts`
- Tests: `packages/session-key/tests/session-key.test.ts`
- Enforcing module, tests and the P-256 finding: `packages/session-key-contract` (#560; compiled and
  tested with Foundry, not deployed)
- Read-only Sepolia probe: `scripts/session-key-sepolia-probe.mjs`
- Mandate (the document this maps from): `docs/specs/mandate.md`
