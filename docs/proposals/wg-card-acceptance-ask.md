# Draft: one `ask` object for a human approval card (stablecoin and card-network credential)

**Status: DRAFT — not submitted.** Opening the discussion and, after a maintainer responds, the PR
is the Master push identity's action; this worktree does not push, post or contact upstream. The
row's gate is identity: **the operator names the posting account before the discussion opens**, and
no account has been named in this lane.

- **Target repository:** [`x402-foundation/wg-card-acceptance`](https://github.com/x402-foundation/wg-card-acceptance) (read 2026-12-14)
- **WG goal quoted as the reason (goal 1):** *"Define a common way to request, authorize, and settle card payments through x402 that any facilitator or PSP can implement."* (from the WG README, read 2026-12-14)
- **Also relevant:** goal 3, *"Define how card payments are represented in x402 and how the card lifecycle maps onto it."*
- **Reference implementation:** [`@paystage/ask@0.1.0`](../../packages/ask/README.md) — zero runtime dependencies, standalone browser script, Node/serverless headless API, JSON Schema at [`packages/ask/ask.schema.json`](../../packages/ask/ask.schema.json).
- **Draft spec:** [`docs/specs/ask-card.md`](../specs/ask-card.md).

## Proposed discussion (ready to post when the account is named)

**Title:** Proposal: one `ask` object for a human approval card (stablecoin and card-network credential)

**Body:**

The working group's goal 1 is *"Define a common way to request, authorize, and settle card payments
through x402 that any facilitator or PSP can implement."* For goal 3, the card lifecycle needs a
shape at the moment a person is asked to approve a purchase — before any network credential is
used.

An agent acting for a buyer hits the same moment for two rails: a stablecoin x402 challenge and a
card-network credential request. The person should see **one card**, not two different prompts, and
the permission they grant should be a scoped, revocable authority — a **mandate** — not a balance
and not a checkout.

I'm proposing one JSON object, `ask`, for that moment. The reference implementation is
`@paystage/ask` (0.1.0), a small framework-free package with no API dependency:

- one object: `seller`, `resource`, `price`, `grant` (`cap`, `period`, `expiresAt`), `issuer`,
  `trust`, `sellerRowUrl` (the flat form `{ seller, resource, price, currency, cap, period, issuer,
  sellerRowUrl }` normalises to the same object);
- a web component `<paystage-ask>` that renders it and resolves `approve | deny |
  approve-for-period`, posting only to the endpoint the caller configures;
- a headless resolver for a Node agent or serverless handler;
- `issuer.kind: "stablecoin" | "card"`: the same object renders a stablecoin request or a
  card-network credential request; for `card`, the person is sent to the issuer's credential flow,
  so the card never handles raw card data (matching the WG's scope);
- `approve-for-period` issues a real signed mandate (ES256, canonical JSON, scoped to the price,
  cap, period, expiry and payee), so the next identical purchase needs no prompt;
- `trust` carries the seller's board row (verified payee, deny-list state, board link) as cited
  facts, not a score.

Proposed fields and semantics are in the attached schema (JSON Schema draft 2020-12);
`packages/ask/ask.schema.json` in the reference repo is the same document.

**Open questions for the WG:**

1. Should `grant` be proposed by the agent and tightened by the person (never widened), or should
   the card supply the default?
2. Is `period: day | week | month` enough, or should the ask carry a rolling window (for example
   "$20 in any 24 hours")? The mandate scope already has a rolling `window_seconds`; the ask could
   adopt it.
3. When the same seller is approved a second time, should the card show and extend the existing
   grant, or mint a new one? (Reference implementation proposes: show and extend — two grants
   against one seller double the limit by accident.)
4. Should `trust` also carry the seller's discovery files (for example a published `openapi.json`
   price) so a person can see an inconsistency before approving?
5. Is a web component the right reference container, or should the standard be a JSON schema plus
   reference renderers? (Reference proposal: both — schema is the standard, component is the
   reference.)

I'm happy to open a PR with the schema and a short spec section under `specs/` once the group
agrees the shape belongs in this repository.

## Follow-up PR (only after a maintainer responds; rule 34)

Per the lane brief, the discussion opens first, then a PR is opened when a maintainer responds. The
PR should be the smallest complete change that answers the response — a spec/schema file, not a
drive-by rewrite.

**Proposed branch/PR title:** `docs: add the ask object for human approval cards`

**Proposed files (to be added to `x402-foundation/wg-card-acceptance` after a response):**

1. `specs/ask-object.md` — the object, the three outcomes, the stablecoin/card issuer extension
   point, the security boundary (never collects card data, never holds a balance, never signs for
   the person) and the open questions above. Start from `docs/specs/ask-card.md` in this repo,
   trimmed to the standard rather than the PayStage implementation.
2. `schemas/ask.schema.json` — a copy of [`packages/ask/ask.schema.json`](../../packages/ask/ask.schema.json)
   with the canonical `$id` changed to the WG repository's raw URL.
3. No code from this repository is required for the PR; the reference implementation stays in
   `base-buzz/paystage` and is linked as a non-normative example.

**PR body:** quotes goal 1 and goal 3, links the discussion, states the verification run on the
reference implementation (`npm run typecheck`, `npm test -w @paystage/ask`, `node
examples/ask/node-agent.mjs`, `node examples/ask/serverless-handler.mjs`), and notes that the
schema is the proposed standard while the component is a reference renderer.

## What is not done in this lane

- The discussion is **not posted**: posting under the project's name to a third-party repo needs the
  operator-named account (row gate: identity) and the Master push identity (rule 14).
- The follow-up PR is **not opened** because (a) no maintainer has responded to a discussion that
  has not been posted, and (b) this lane does not push.
- A named account and a maintainer response are the dependencies; the draft above is ready for the
  push identity to post when both exist.
