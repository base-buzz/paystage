# Decisions and dead ends

> One entry per decision, newest first, with the alternative, the reason, and the reversal cost.
> Row #436 starts this file; older decisions live in the operations tree.

## 2026-12-20 — intel402 certificate routes are paid-only; the free door is the keyed ask (#1731)

**Decided:** `INTEL402_FREE_MODE = "0"` in `apps/hosted/wrangler.toml`, ending the 2026-12-03 free preview on the three certificate routes (`POST /v1/intel402/seller`, `/category`, `/cost`). An unpaid call answers `402` with a `PAYMENT-REQUIRED` challenge at $0.02 / $0.03 / $0.01. The free door is the keyed `POST /v1/intel402/ask` (free `psk_` API key, 1,000 calls per day per key account per Worker instance, labelled `x-intel402-mode: free`). The preview middleware stays behind the env switch so a reversal does not reconstruct a paywall, and `scripts/check-intel402-site.mjs` fails if the switch is on while the pricing page says there is no free tier. The landers say the routes are live and paid, with no stale "when live" or "0 external callers · as of 2026-11-29" lines. **Alternative:** keep a 1-per-IP/day preview on the certificate routes; rejected because the plan's first move is to stop giving the paid answer away and the keyed ask already serves the trial. **Reversal cost:** set `INTEL402_FREE_MODE = "1"` and restore the preview copy (under an hour, one env var and the site check names the mismatch). **Revisit if:** the first-paid-call review says the certificate needs a free sample to convert; the keyed ask is the first place to add it.

## 2026-12-15 — mint402 records a self-declared wallet at mint, and stops only illegal content (#1258)

**Decided:** every mint requires an explicit acceptance of the versioned mint402 terms, a 0x wallet address and the
terms SHA-256 hash the page showed; the row records wallet, source URL, acceptance time, version and hash. The wallet
is **recorded, not verified as an identity** (there is no SIWE sign-in in the mint funnel yet), and payment still goes
to the configured payout address. The listing publishes `source: seller-declared` with the URL and the policy page
states what is and is not verified. Reports, including illegal content, go to the named queue `mint402-abuse` with a
published first-response window (4 hours illegal content, 3 days other) and a named human decision; no model judges
legality. **Alternative:** require SIWE sign-in before minting so the wallet is proven. Rejected for now because the
funnel's first milestone is one source minted end to end by a stranger with no account, and a recorded self-declared
wallet is the minimum that makes the terms operative and names a wallet a later block can target. **Reversal cost:**
add an optional signed wallet proof later (under a day on the existing SIWE helpers) without invalidating old rows; a
mandatory sign-in would add a wallet-signature step to the funnel. **Revisit if:** wallet abuse appears before a
takedown or the disclosure record is challenged as unproven.

## 2026-12-15 — agent spending is pass-only with no float (#1180)

**Decided:** funding is **pass-only, no float**. The person's money stays in the person's own wallet; a signed mandate and its session key on the account authorise each purchase against the per-payment cap, a per-day cap **shared across every mandate for the same agent/account/asset**, the payee allow-list and the expiry. PayStage / Vouch holds no balance and is not a custodian. **Loss model:** a compromised agent key can lose at most the remaining per-day cap (default $5.00/day) across all its mandates, bounded by the per-payment cap, payee list and expiry; the rest of the wallet remains the person's. A compromised issuer key cannot bypass the installed account policy, and a compromised owner/wallet key is the wallet's own risk. There is no stored balance to steal or strand. **Onramp:** launch needs none; when a no-wallet user needs fiat, the partner is **Coinbase Onramp** — free for developers, with end-user fees of *"2.5% fee for debit card transactions, and 1% fee for ACH"* plus a price spread and estimated network fee (Coinbase Onramp FAQ, <https://docs.cdp.coinbase.com/onramp/additional-resources/faq.md>, read 2026-12-15 NZDT). The onramp contract/fees are a money gate and are deferred until demand; no contract is signed or enabled here, and any onramp must deliver USDC to the person's own wallet. **The sentence at the tap:** *"This approves a limit, not a top-up: your money stays in your own wallet, the agent can spend up to {cap} per {period}, and you can revoke it at any time — we never hold a balance."* Full recommendation: [`docs/specs/agent-funding.md`](specs/agent-funding.md).

**The cross-mandate cap is a test, not a promise:** `evaluateMandateGroup()` in `@paystage/mandate` sums serial-tagged spend across mandates for the same principal/agent and refuses a group that mixes principals, agents or window lengths; `validateSessionKeySpendAcrossMandates()` and `SessionKeyValidator.sol` key the rolling 24h ring by account+asset+agent signer instead of policy digest, and revoking one mandate does not reset it. Tests: `packages/mandate/tests/mandate.test.ts`, `packages/session-key/tests/session-key.test.ts`, `packages/session-key-contract/test/SessionKeyValidator.t.sol`.

**Alternative:** a capped prepaid wallet on an agent key (the "pop a card to send $5 to the teammate wallet" flow). Rejected because it is custody: the whole prepaid balance is the loss if the agent key is compromised, and it needs a money-transmission/onramp contract and a page that says we hold the money. **Reversal cost:** choosing a float later is more than a day (custody model, onramp contract/KYC, balance accounting and refunds, copy that says we hold it, a new loss model); the pass-only pieces include no dead-end. **Revisit if:** a material share of approvals cannot reach the person's wallet, or a card-network agent credential makes the card rail cheaper than a session key.

## 2026-12-13 — a count field names its window, or records why it cannot (#1118)

**Decided:** every committed artefact key named exactly `transfers`, `payers`, `income`, `uptime` or `calls` names its window (`transfers7d`, `transfers24h`, `payers10d`, `income7dUsd`, `transfers1h`), taken from the artefact's own `window`/`window.days`/`from`–`to` metadata, never guessed. A new bare key fails `scripts/check-window-fields.mjs` (exit 1). The one field that keeps a bare name — `facilitator-disclosure.json`'s `rows[].uptime`, a disclosure status (`published` / `not published` / `unknown`), not a measurement — records why in a root-level `windowless` map **inside the artefact**, keyed by path pattern (`rows[].uptime`). The block is also the machine-readable form the check reads, so the exception sits beside the field it explains.

**Alternative:** a central allowlist file next to the check, or extending `check-provider-resources.mjs`. Rejected: a central list can be appended to without the artefact's context, and no existing check reads all fourteen artefacts — extending one would have made that check red on files it does not own. `income7dUsd` was chosen over `income7d` because it matches the row's example and the existing scalar `income7dUsd` fields in the same data family.

**Reversal cost:** renaming back is a find-and-replace plus regenerating four offline artefacts (around an hour); the guard and its tests are three files to delete. Under a day, so it was decided here rather than raised.

## 2026-12-12 — a signed mandate is replaced, never edited (#436)

**Decided:** a change to the limit, the payees or the expiry is a **mint with replacement**: the issuer signs a new envelope carrying the changed terms, records it through the existing `POST /v1/mandate`, and the mint's new serial supersedes the old one. No edit route is added. The old mandate is **not** revoked automatically — revocation is a separate signed statement sent to `POST /v1/mandate/:serial/revoke`, gated by a service token and destructive, so the page says so rather than performing it.

**Alternative:** an `PATCH /v1/mandate/:serial` route that rewrites the stored `scope` and `expires_at`. Rejected because the terms are inside the ES256 signature: an edit that is not re-signed makes `verify()` answer `tampered`, and re-signing server-side would hand the record service the principal's authority. On a public page an "edit" control would therefore be a false affordance, which is the defect this row names.

**Why the page does not mint it itself:** `POST /v1/mandate` needs a signed envelope (`envelope.signature`, made with the issuer's `RECEIPT_SIGNING_KEY_PKCS8`) and `Authorization: Bearer <MANDATE_MINT_TOKEN>`. The public `/m/[serial]` page holds neither, and the read it renders omits `agent`, `kid` and `scope.allowed_payees`, so it cannot assemble the replacement envelope. The exact blocker is recorded in [`docs/BLOCKED.md`](../BLOCKED.md); the page hands the replacement to the issuer backend and says why.

**Reversal cost:** keeping replacement costs nothing. An edit route later would cost a new signing-authority design and a schema that distinguishes signed from edited state — more than a day. Showing the supersession on the page later is roughly half a day: one signed `superseded_by` field, one read-projection change and one migration.
