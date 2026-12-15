# Privacy for x402 sellers: blind tokens, ecash, and the gap in x402

- **Position note (standards advocacy)** — 2026-12-15
- **Property:** mint402.xyz + paystage.xyz
- **Audience:** x402 implementers, facilitator operators, wallet authors, and sellers who want a private rail

## The position

x402 needs an optional, unlinkable payment rail. A buyer should be able to pay once (for example with USDC
on Base) and later present a bearer credential — a **Privacy Pass blind token** or **Cashu ecash** — to a seller
without the seller's own application record joining that call to the deposit. That is **unlinkability in the
seller's application tables** (no token/nullifier beside the deposit, no tx/payer beside the redemption), not
anonymity: the seller still sees the caller's IP address, timestamp and call content, the issuer still sees the
deposit, and Cloudflare/network access logs, request shape and timing can correlate unless the separations below
are kept.

We implemented the seller side for minted endpoints and published the exact properties on
`paystage.xyz/privacy`. We are advocating for x402 to standardise the missing piece instead of every seller
inventing a header.

## What already exists

### Privacy Pass (IETF)

- **RFC 9474** — RSA blind signatures (the primitive behind public-verifiable Privacy Pass tokens).
- **RFC 9576** — Privacy Pass architecture: Issuers, Origins, token types, unlinkability goals and what they do
  not cover (timing correlation, issuer-origin collusion, small-anonymity sets).
- **RFC 9577** — the HTTP authentication scheme `PrivateToken`: `WWW-Authenticate: PrivateToken challenge="…",
  token-key="…", max-age="…"` and `Authorization: PrivateToken token="…"`; challenge structure, token
  structure, and redemption verification.
- **RFC 9578** — issuance protocols, including Blind RSA (2048-bit) tokens that any Origin can verify with the
  issuer's public key, with no chain call and no issuer round trip at redemption.
- **`@cloudflare/privacypass-ts` 0.9.0** — RFC 9578-compliant implementation of Blind-RSA public-verifiable
  tokens, metadata tokens, VOPRF and batched issuance. Our mint402 issuer uses its Blind-RSA path.

### Cashu

- **Cashu NUT-00** — blind Diffie-Hellman key exchange (BDHKE) ecash. Legacy v3 tokens (`cashuA…`) are base64url
  JSON proofs with a per-denomination mint key; current v3 keysets moved to BLS12-381 and tokens to CBOR
  (`cashuB…`). A proof is a bearer secret plus an unblinded signature `C = k · hash_to_curve(secret)`; the mint
  marks `secret` spent to refuse replay.
- **`orangerabbit-io/x402-cashu`** (1 star, updated 2026-11-17) is an early experiment putting Cashu ecash into
  HTTP 402. It shows the shape, not a standard.

### What is missing from x402

x402 v2 (`@x402/evm@2.29.0`, `@x402/core@2.29.0`) advertises payment schemes in `PAYMENT-REQUIRED.accepts`:
`exact`, `upto`, `batch-settlement` and `auth-capture`. **None of them is a blind-token or ecash scheme.**

Consequences:

1. **The `PAYMENT-SIGNATURE` path is chain-bound and payer-revealing.** A signed EIP-3009/ERC-3009 payload
   names the payer and the exact deposit; the seller's record of the call and the on-chain transfer share the
   same transaction. Sub-cent USDC pricing (Circle's docs quote x402 micropayments down to $0.000001, with
   batched settlement) makes the amount small but does not unlink it.
2. **There is no standard 402 challenge for a bearer token.** RFC 9577 already defines an HTTP authentication
   scheme for Privacy Pass; an x402 seller has to bolt it on with a non-standard `WWW-Authenticate` header and a
   non-standard `X-Cashu` header, which is what our implementation does.
3. **There is no standard issuance binding.** A buyer needs a way to turn one x402 USDC payment into N blind
   tokens or Cashu proofs, and the seller needs a way to record the deposit without recording a token
   identifier. Neither the x402 payment payload nor the facilitator response carries an issuance intent.
4. **There is no standard replay/nullifier contract.** x402 papers over single-use payment headers with
   nonce/replay checks in facilitators; a bearer token has no chain nonce. The seller must keep a spent-
   nullifier set, and standardising how that set is shared (or scoped by redemption context) matters.
5. **There is no standard statement of residual observables.** x402 documentation currently has no place to say:
   "redeeming a token hides the deposit link from the seller's log, but the seller still sees IP, time and
   content; the issuer sees the deposit and may correlate by timing."

## What we built (evidence, not a claim of completeness)

- **Seller selection at mint:** mint402's wizard offers `payment_mode = exact` (USDC only) or
  `payment_mode = private`. The choice is stored on `hosted_endpoints` and `mint_requests`; old rows default to
  `exact`. The receipt prints the rail and the live 402 challenge.
- **Private rail advertised on the 402:** the same response carries the normal x402 `PAYMENT-REQUIRED` USDC
  challenge plus `WWW-Authenticate: PrivateToken …` (Blind RSA, issuer `mint402.xyz`) and a `private_rails`
  descriptor for Privacy Pass and Cashu. RFC 9577's `PrivateToken` scheme is used as written, not as a custom
  header.
- **Issuance against a deposit:** `POST /api/private-token/issue?slug=…` takes an RFC 9578
  `application/private-token-request` and an x402 `PAYMENT-SIGNATURE` deposit, returns
  `application/private-token-response`; `POST /api/private-ecash/issue?slug=…` takes Cashu blinded outputs and
  returns promises. Both write only a deposit row (tx/payer/amount/time).
- **Redemption with no chain call:** the hosted endpoint verifies the Privacy Pass token locally against the
  issuer's public key or verifies Cashu proofs against the mint keyset, marks the nullifier spent, and serves the
  handler answer. A replay is refused. A Privacy Pass challenge's redemption context is derived from the endpoint
  slug and price, so a token answers one endpoint's challenge, not another's; a cross-endpoint or re-priced token
  is refused at redemption. Cashu issuance also requires the blinded outputs to sum exactly to the deposit amount,
  so a deposit cannot mint more ecash than it paid for. The spend row has only nullifier, rail, endpoint slug and
  time; the deposit row has no token/nullifier/secret column. A replay-refusal is observable as an oracle, and two sellers
  sharing an issuer key or spend store can link redemptions across endpoints.
- **The logging boundary:** our application writes a deposit row (tx/payer/amount/time) and a spend row
  (nullifier/rail/endpoint/time) in two tables with no shared token or deposit column. The nullifier is global,
  so a token cannot be spent again at another endpoint. That is a property of these tables and this code, not of
  Cloudflare/Worker access logs, a shared facilitator backend, or an operator who adds a log line joining the
  blinded request to the tx hash.
- **What is deliberately not claimed:** not anonymity from the seller, issuer, Cloudflare or the network; not
  resistance to timing correlation when one issuer is also the only seller or the batch is one buyer; not
  resistance to traffic analysis (request/response size and shape), unique pricing, or Cashu proof-denomination
  fingerprinting; not key-rotation unlinkability (our issuer has one key, a one-hour `max-age`, a redemption
  context derived from the endpoint slug and price rather than a per-buyer secret, and rotation is a deploy); not
  issuance-time enforcement of which endpoint's challenge a blind token request answers (the issuer signs blinded
  requests and cannot inspect the challenge digest, so endpoint/price binding is checked at redemption: a buyer
  who pays a cheaper endpoint but builds a token request for a pricier endpoint's challenge is not stopped by the
  blind signature — per-endpoint issuer keys or partially-blind public metadata would close that and are not
  implemented here); not protection from a replay-refusal oracle; not quantum resistance; not support for
  third-party Cashu mints; not full modern Cashu NUT-00 v3 BLS12-381 keysets (we implement the legacy secp256k1
  `cashuA` format and say so on the page).
- **Where the exact wording lives:** `apps/console/src/app/privacy/page.tsx` ("The private payment rail for x402
  sellers") and the code comments in `apps/console/src/lib/private-rail/`.

## What we ask x402 to standardise

1. **A payment scheme for unlinkable bearer credentials** in `accepts[]` (or a standard extension beside it):
   `private-token` (RFC 9577/9578) and/or `cashu`, with a seller-verifiable proof and a deposit-free redemption
   path.
2. **Reuse RFC 9577 `PrivateToken` as the HTTP authentication scheme** for the Privacy Pass token, rather than a
   new x402-specific header. `WWW-Authenticate` and `Authorization` already carry the challenge and token.
3. **A standard issuance binding**: an x402 payment payload or facilitator response that (a) authorises a
   specific number/denomination of blind tokens or ecash proofs, and (b) does not require the seller to store a
   token identifier beside the deposit.
4. **A replay/nullifier rule**: the spent set is keyed by token nullifier, scoped by redemption context where
   one is used, and a replay returns an explicit refusal (not a second answer).
5. **A residual-observables section in the spec**: state plainly that the property is deposit-to-call
   unlinkability in the seller's log, not anonymity from the seller/issuer, and name IP, time, call content,
   timing correlation and bearer loss.
6. **A credibility note for issuer=origin deployments**: when the seller is also the issuer and has only one
   buyer, unlinkability is a cryptographic property of the blind signature, not a statistical anonymity set.
   The spec should say so and encourage larger batches or separate issuers where that matters.

## Open questions to put to the working group

- Should the private credential be a new x402 `scheme` or an extension to `exact` (pay once, redeem later)?
- How should a facilitator attest to a deposit that buys tokens without seeing the eventual token (or should
  issuance be a seller-side operation at all)?
- For Cashu, is the x402-facing token the proof set itself (bearer, seller verifies locally) or a standard
  swap/melt flow through a mint? Who pays the mint fee?
- What is the minimum redemption-context sharing required for replay prevention across a seller's Workers
  without turning the context into a cross-request identifier?
