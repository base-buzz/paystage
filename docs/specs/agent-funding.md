# Agent funding — pass-only with no float (#1180)

**Status: decided 2026-12-15 (NZDT).**

> **Decision: pass-only, no float.** The person's money stays in the person's own wallet. A
> mandate (and its session key on the account) authorises each purchase against a per-payment cap,
> a per-day cap shared across every mandate for the same agent, an optional payee list and an
> expiry. PayStage / Vouch holds no balance and never becomes a custodian.

## The choice

| | (a) pass-only, no float — **chosen** | (b) capped prepaid wallet — rejected |
|---|---|---|
| where the money is | the person's own wallet / smart account | a balance on an agent key we or the agent hold |
| how a payment happens | the wallet or its session-key validator enforces the mandate's scope and pays the seller's payee | the agent spends down a prepaid balance |
| custody | none | custody: we hold, or the agent holds a float we funded |
| if the agent key is compromised | loss is bounded by the remaining per-day cap, per-payment cap, payee list and expiry; the rest of the wallet is untouched | the prepaid balance can be drained |
| revocation | the owner revokes the session key / mandate; the next payment refuses | revoke stops new spends, but the stored balance still has to be returned |
| wallet reachability | the person's wallet must be reachable at least once to install the session key / sign the allowance | no wallet reachability after the top-up |
| customer experience | the agent asks once; the person taps once; the agent's next purchases settle without a prompt | same, but with a top-up amount that implies a balance we must disclose and hold |

**Why pass-only:** the product's rule is no custody. A prepaid float would make the agent's key a
custodian of the person's money, create a balance to steal or strand, and require a money-transmission
and KYC review (the onramp gate below). Pass-only gives the same "yes, don't ask again" experience —
one approval, a visible cap and period — without a balance.

## Loss model — what a compromised agent can lose

- **Compromised agent signing key:** at most the **remaining per-day cap for that agent on that
  account and asset, across every mandate it holds**. The rolling-window spend is shared across
  mandates, not reset per serial: a second mandate for the same principal, agent and account, or a
  revoke-and-reissue, cannot double or reset the day. Also bounded by the per-payment cap, the
  payee allow-list, and the mandate expiry. Funds above the cap stay in the person's wallet.
  With the default ask-card terms (`price $0.02`, `cap $5.00/day`), the loss ceiling is **$5.00**
  until the person revokes or the mandate expires.
- **Compromised issuer signing key:** cannot bypass the account's installed session-key policy or
  allowance; the wallet still enforces the signed cap, payee list and expiry, and the public
  revocation feed lets a seller refuse a serial. The damage is a misleading authority document, not
  an unbounded withdrawal from the wallet.
- **Compromised person's wallet / owner key:** the whole wallet is at risk. That is the wallet's
  own security boundary, not a risk the pass adds, and the page does not claim otherwise.
- **Stranded-balance loss:** none. We hold no balance and the agent has no prepaid float to strand.
  Removing the pass does not move money; revoking the mandate/session key is immediate for new
  payments.

## Onramp — partner, fees, and whether the gate is worth it

**The launch needs no onramp and no partner.** A person who already holds USDC (or can send it from
an exchange) can fund their own wallet and approve a mandate. That path has no contract, no fee to
us, and no custody; the fiat leg is a decision to add only for a user with no wallet.

**If a fiat onramp is added later, the recommended partner is Coinbase Onramp.** Coinbase's own
documentation, read **2026-12-15 NZDT**:

- <https://docs.cdp.coinbase.com/onramp/additional-resources/faq.md>:
  *"Coinbase Onramp is free for developers to use. When end-users onramp funds, Coinbase Onramp
  charges the following fees:"* and *"**Card and ACH:** There is a 2.5% fee for debit card
  transactions, and 1% fee for ACH"*. The same page says the quote includes *"a spread in the price
  when you buy cryptocurrencies"* and a network-fee estimate, with the total disclosed before the
  user submits.
- <https://docs.cdp.coinbase.com/onramp/onramp-overview.md>: Coinbase-hosted is *"No developer
  fees"*; Headless Onramp offers Apple Pay/Google Pay, is US-only for cards (up to $2.5K weekly),
  and supports USDC on Base. New integrations start in trial mode; full access is an onboarding
  application.

**Not chosen for the first integration:** Stripe's fiat-to-crypto onramp is public preview and
application-gated, and its docs read on 2026-12-15 return per-session quotes rather than a published
consumer fee schedule; it is the better candidate if a recurring off-session card mandate becomes a
requirement. Bridge had no publicly resolvable developer/price page at that read and would be a
contract negotiation. Both stay candidates, not commitments.

**The gate is real and it is the operator's:** an onramp partner is a contract, onboarding and a
fee, and a prepaid float would be a spend decision. This decision signs neither. Since pass-only
launches without an onramp, the onramp is **deferred until a no-wallet user actually asks for one**;
if added, the USDC is delivered to the person's own wallet, never to a PayStage/Vouch wallet.

## The sentence a person sees at the tap

At the one-tap approval, the sentence is:

> **"This approves a limit, not a top-up: your money stays in your own wallet, the agent can spend up
> to {cap} per {period}, and you can revoke it at any time — we never hold a balance."**

For the default request (`cap $5.00`, period one day) the rendered sentence is:

> **"This approves a limit, not a top-up: your money stays in your own wallet, the agent can spend up
> to $5.00 per day, and you can revoke it at any time — we never hold a balance."**

It deliberately says *limit*, not *top-up* or *send $5 to the teammate wallet*: those words would
describe a prepaid float. If the design is ever changed to hold a balance, the page must say we hold
it — a non-custodial claim with a float behind it is prohibited.

## Where the cross-mandate cap is enforced and tested

- **Mandate evaluator:** `evaluateMandateGroup()` in [`packages/mandate/src/evaluate.ts`](../../packages/mandate/src/evaluate.ts)
  accepts the presented mandate, every sibling mandate for the same principal and agent, and their
  serial-tagged spend ledger. It refuses a group that mixes principals, agents or window lengths, and
  sums all in-window spend against the presented mandate's cap. Tests in
  [`packages/mandate/tests/mandate.test.ts`](../../packages/mandate/tests/mandate.test.ts) prove that
  a second mandate for the same principal/agent cannot spend past the shared $20/day cap.
- **Session key:** `validateSessionKeySpendAcrossMandates()` in
  [`packages/session-key/src/validate.ts`](../../packages/session-key/src/validate.ts), and the
  enforcing `SessionKeyValidator` contract in
  [`packages/session-key-contract/src/SessionKeyValidator.sol`](../../packages/session-key-contract/src/SessionKeyValidator.sol),
  key the rolling 24h ring by **account + asset + agent signer** rather than by policy digest.
  Revoking one mandate keeps the shared ring, so a reissue cannot reset the day. Tests cover this in
  [`packages/session-key/tests/session-key.test.ts`](../../packages/session-key/tests/session-key.test.ts)
  and [`packages/session-key-contract/test/SessionKeyValidator.t.sol`](../../packages/session-key-contract/test/SessionKeyValidator.t.sol).

**What a passing test does not prove:** the Foundry suite is source and tests, not a deployment; the
on-chain enforcement still depends on blockers recorded in
[`docs/specs/session-key-account.md`](session-key-account.md). The evaluator is advisory until the
wallet/session-key validator is deployed.

## Alternative, reversal cost and what would revisit it

**Alternative rejected:** a capped prepaid wallet (the operator's "pop a card to send $5 to the
teammate wallet" flow). It is smoother for an agent whose owner is unreachable, but it is custody,
and the loss model is the whole balance if the agent key is compromised.

**Reversal cost:** moving from pass-only to a capped float is more than a day: it needs a custody
and loss model, an onramp contract/KYC, balance accounting and refunds, a page that states we hold
the money, and a different key-compromise ceiling. Moving the cap logic from shared-across-mandates
back to per-serial is small, but would reopen the doubling defect this row closes.

**Revisit if:** the person's wallet cannot be reached for a material share of approvals, or a
card-network agent credential (the x402 Card Acceptance Working Group's direction) makes a
card-rail limit cheaper than a session key.

## See also

- [`docs/decisions.md`](../decisions.md) — the recorded decision.
- [`docs/specs/mandate.md`](mandate.md) — the mandate object and its verification.
- [`docs/specs/session-key-account.md`](session-key-account.md) — the account/session-key enforcement
  design and its deployment blockers.
