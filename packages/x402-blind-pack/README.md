# @paystage/x402-blind-pack

An x402 prepaid blind-token pack: **one x402 payment buys N Privacy Pass tokens**, and each
protected call redeems one token with **no chain call**.

Standards: RFC 9474 (RSA blind signatures), RFC 9576 (Privacy Pass architecture), RFC 9577
(`Authorization: PrivateToken`), RFC 9578 (issuance). The token type is Blind RSA (2048-bit),
public-verifiable (`0x0002`), RSABSSA-SHA384-PSSZERO-Deterministic, using
`@cloudflare/privacypass-ts` 0.9.0 token/challenge/batch codecs and its batched-token draft
format.

## What one purchase does

1. `POST /pack` without payment returns x402 v2 `402` with the standard `PAYMENT-REQUIRED`
   header and a `paystage-blind-pack` extension carrying the pack size, issuer name, token
   key and RFC 9577 `TokenChallenge`.
2. The buyer's guard policy (`@paystage/preflight`, the same evaluator as
   `@paystage/x402-guard`) is evaluated against that 402 **before** a payment payload is
   created. An over-cap pack never reaches the signing step.
3. The buyer blinds N nonces locally, encodes them as an RFC 9578 batched token request, and
   posts them in the same request as the x402 `PAYMENT-SIGNATURE` proof.
4. The seller evaluates its own policy on the purchase, verifies and settles the single
   payment through the injected facilitator, returns N blind signatures plus a pack receipt.
5. The buyer unblinds the signatures locally and stores the N tokens.
6. A protected call carries `Authorization: PrivateToken token="…"`. The middleware verifies
   the token against the issuer public key only (no chain call, no facilitator call), consumes
   it once in the replay store, and refuses a replay with `401 token_already_redeemed`.

## Who issues, and the exact privacy property

**The service provider is both issuer and verifier in the normal deployment.** That is a
design decision, not a hidden detail:

- **What holds against the issuer's stored records and the chain.** A token contains only the
  token type, a random nonce, the shared challenge digest, the issuer key id and the blind
  signature. It carries no payer address, pack id, receipt id or deposit reference. The
  issuer's redemption log records only a SHA-256 of the token itself, the timestamp, the
  outcome and the reason — never the payer, pack, transaction or request headers. The x402
  payment moves only the pack price from the buyer to `payTo`; no token material is sent
  on-chain. In the tests, buying 500 tokens creates one payment and one transfer; redeeming
  ten creates ten verified calls and zero chain calls; the issuer's own redemption log and
  Settlement ledger have no field linking a token to the deposit; and a replayed token is
  refused without reaching the handler.
- **What does not hold.** Unlinkability against the issuer's stored issuance record holds
  only when many buyers' tokens mix. An issuer that is also the verifier still sees each
  call's connection and timing as it arrives, and can correlate calls from the same network
  or session. Tokens are bearer tokens: there is **no refund for unspent tokens**.
- **The decision moves to the purchase.** There is no per-call `402`: the spend decision,
  policy cap and receipt all happen once at purchase, and the per-call surface only spends a
  bearer token.

## Usage

Seller:

```ts
import { createBlindPackServer } from "@paystage/x402-blind-pack";

const server = await createBlindPackServer({
  issuerName: "api.example.com",
  tokensPerPack: 500,
  price: {
    amount: "10000", // 0.01 USDC in atomic units for the whole pack
    asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    network: "eip155:8453",
    payTo: "0xc64a71e150cd21ebc4b12695850bed6b067743bc",
  },
  policy,
  facilitator, // a @x402/core facilitator client (verify / settle)
});

// Purchase route
const purchase = await server.handlePurchase(request);

// Protected route — verified locally against the issuer public key, no chain call
const response = await server.middleware(request, () => handler(request));
```

Buyer:

```ts
import { PackClient } from "@paystage/x402-blind-pack";

const client = new PackClient({
  baseUrl: "https://api.example.com",
  paymentClient, // an @x402/core x402Client with a payment scheme registered
  policy,
  tokenStore, // MemoryTokenStore or FileTokenStore
});

const { receipt } = await client.buyPack(); // one x402 payment for the pack
const response = await client.spend("https://api.example.com/data"); // one token
```

## Policy at purchase

Both sides use the same `@paystage/preflight` evaluator and `@paystage/policy` schema as the
guard, so the verdict is one of `pay`, `review` or `do_not_pay`. The client refuses with
`PackPolicyRefusalError` before creating a payment payload;
the seller refuses with `403 policy_refused` before calling `verify` or `settle`. A pack
whose one payment exceeds `max_amount` is refused at purchase even though the per-call cost
afterwards is zero.

## Receipt

A successful purchase returns a `PackReceipt` (`packId`, token count, price, payer,
transaction, settlement time, policy verdict) in the response body. The standard x402
`PAYMENT-RESPONSE` header carries the settlement response. The receipt contains no token
material.

## Limits

- Private workspace package (`private: true`); not published to npm in this change.
- The default replay store is in-memory. A multi-instance deployment needs a shared
  `ReplayStore` implementation keyed by token id so a token cannot be spent twice across
  instances.
- The middleware returns `401` with `WWW-Authenticate: PrivateToken` for a missing, invalid
  or replayed token; `402` is only the purchase endpoint's x402 challenge.
- The seller's default `onReview` is `"pay"`, matching the guard; set `onReview: "refuse"` to
  block policy `review` verdicts on the purchase.
