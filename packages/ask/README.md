# @paystage/ask

One importable approval card for agent spending: **no framework, no custody, no dependency on
PayStage's API.**

An agent that wants to spend asks for a **permission**, not a payment. `@paystage/ask` renders that
ask (a web component, no build step) or resolves it headlessly, and returns one of three outcomes:

| outcome | what it means |
| --- | --- |
| `approve` | this one purchase may proceed; no mandate is issued |
| `deny` | this purchase does not proceed |
| `approve-for-period` | a **real signed mandate** is issued for a cap per period — the next identical purchase needs no prompt |

The card never takes a payment, never holds a balance, never collects or transmits a card number,
CVV or account number, and never signs for the person. It asks; the issuer or the person's wallet
signs; the rail moves.

## The `ask` object

One object represents both a **stablecoin** request and a **card-network credential** request,
because both arrive at the same moment and the person should see one card.

```json
{
  "askId": "ask_01J...",
  "seller": { "host": "api.example.com", "payee": "0x...", "name": "Example API" },
  "resource": { "method": "GET", "url": "https://api.example.com/v1/price/ETH" },
  "price": { "amount": "0.02", "currency": "USDC", "network": "eip155:8453" },
  "grant": { "cap": "5.00", "period": "day", "expiresAt": "2026-12-21T00:00:00Z" },
  "trust": { "verifiedPayee": true, "denyList": "clear", "boardRow": "https://402board.com/seller/0x..." },
  "issuer": { "kind": "stablecoin", "mandateEndpoint": "https://issuer.example/api/mandates" },
  "sellerRowUrl": "https://402board.com/api/board/seller/0x...",
  "as_of": "2026-12-14"
}
```

The flat shape from the brief also parses: `{ seller, resource, price, currency, cap, period,
issuer, sellerRowUrl }` (where `price` is the per-purchase amount). Both normalise to the same
canonical object, keeping **the per-purchase price and the period cap distinct** — "2c" and "up to
$5 a day" are different promises, and a card that shows only one of them is the defect this package
exists to prevent.

- `price` is per purchase; `grant.cap` is per period. Both are decimal strings in whole units.
- **`as_of` is the one date**, published as an ISO-8601 date in UTC (`YYYY-MM-DD`): the date the facts
  in the ask are true for. A datetime is accepted and truncated to its UTC date before it is
  published; non-dates such as `rolling_probes` or `2024` are rejected (#2022, R855). R855 measured
  66 as-of hosts in the market: 58 usable dates, 32 datetimes and 20 date-only `YYYY-MM-DD` values.
  It is the anchor for a grant's expiry and the date the card shows. `fetchedAt`/`generatedAt` are
  optional metadata and **never substitute** for it: a payload carrying only a fetch or generation
  time has no date we can publish as the date the data is true for (R850). `presentedAt` is still
  accepted as a legacy alias and normalised into `as_of`.
- `grant.expiresAt` is always bounded. If omitted, it is derived from `as_of` + `period`.
- `trust` / `sellerRowUrl` / a fetched seller row show the board's facts — whether the host is a
  **verified payee** and whether the payee is on the **shipped deny list**. A missing or unreadable
  row is `unknown`, never `clear`, and a row for a different host/payee is rejected.
- `issuer.kind` is `stablecoin` or `card`. For `card`, the card sends the person to the network's
  own credential flow; it never handles raw card data.
- `issuer.mandateEndpoint` (or a `decisionEndpoint`) is the endpoint the component posts to. **No
  endpoint owned by PayStage is assumed or contacted.**

## Browser: no build step

```html
<script type="module" src="https://unpkg.com/@paystage/ask/dist/browser.js"></script>

<paystage-ask
  ask='{"askId":"ask_1","seller":{"host":"api.example.com"},"resource":"https://api.example.com/x","price":"0.02","currency":"USDC","cap":"5.00","period":"day","issuer":{"kind":"stablecoin","mandateEndpoint":"https://issuer.example/api/mandates"},"sellerRowUrl":"https://402board.com/api/board/seller/0x..."}'>
</paystage-ask>

<script type="module">
  const card = document.querySelector("paystage-ask");
  card.addEventListener("ask-decision", (event) => {
    // { decision: "approve" | "deny" | "approve-for-period", askId, grant?, mandate?, at }
    console.log(event.detail);
  });
</script>
```

Or set the property and call the methods directly:

```js
card.ask = ask;
const result = await card.approveForPeriod();
// result.mandate is the signed mandate returned by the configured endpoint
```

The component resolves `approve | deny | approve-for-period` through its buttons and dispatches
`ask-decision` (or `ask-error` when a configured endpoint fails or returns no mandate — nothing is
approved on a failure). It renders in a shadow root and makes no request except to the configured
decision/mandate endpoint and the `sellerRowUrl` when trust is not inline.

## Node agent and serverless handler

The main entry has **no runtime dependencies** and uses only Web APIs (WebCrypto, `fetch`,
`Request`/`Response`, `btoa`/`atob`), so it imports in Node 20+ and in a serverless/edge bundle.

```js
import { parseAsk, resolveAsk, verifyMandateForAsk, renderAskText } from "@paystage/ask";

console.log(renderAskText(ask));

// approve once
await resolveAsk(ask, "approve", { decisionEndpoint: "https://issuer.example/api/decisions" });

// approve for the period — issues a real signed mandate locally
const result = await resolveAsk(ask, "approve-for-period", {
  principal: "Northwind Ltd",
  agent: "shopping-agent-7",
  signingKeyPkcs8B64: process.env.ASK_SIGNING_KEY_PKCS8_B64,
  kid: "paystage-receipt-v1",
});

// or let the issuer endpoint sign and return the mandate
const remote = await resolveAsk(ask, "approve-for-period", {
  keys: publishedJwks,
  // ask.issuer.mandateEndpoint is POSTed the grant; it must return { "mandate": { ... } }
});
```

A period approval **always** produces a real mandate: either signed locally with the supplied
key, or returned by the configured endpoint and (when `keys` are supplied) verified before use. A
period approval with no signing key and no endpoint, an endpoint failure, or an endpoint response
with no signed mandate throws — it never returns something that looks approved.

## A mandate, not a balance

The mandate is the same signed, scoped, revocable envelope as
[`@paystage/mandate`](https://www.npmjs.com/package/@paystage/mandate?channel=npm): ES256 over canonical JSON,
base64url `r||s`, published `kid`. `approve-for-period` maps the ask onto its scope:

- `per_payment` = `price.amount`
- `window_amount` = `grant.cap`
- `window_seconds` = `period` (`day` 86400, `week` 604800, `month` 2592000)
- `allowed_payees` = the ask's seller payee when known
- `expires_at` = `grant.expiresAt`

A conformance test cross-checks issuance and verification against `@paystage/mandate` in both
directions (`tests/mandate.test.ts`).

## What it is not

- **Not a checkout page.** It asks for permission; it never takes a payment or holds a balance.
- **Not a wallet.** The mandate is a pass the seller verifies; no server lookup is required.
- **Not a card form.** `issuer.kind: "card"` sends the person to the card network's own credential
  flow. This card never reads, stores, renders or transmits a card number, CVV or account number.
- **Not a tracker.** No analytics, no third-party scripts, no cookies, no `localStorage`. The only
  network requests are the configured endpoint and, when trust is not inline, `sellerRowUrl`.

## Specification and the x402 card working group

The shape is proposed to the x402 Foundation's
[Card Acceptance Working Group](https://github.com/x402-foundation/wg-card-acceptance), whose goal 1
is *"Define a common way to request, authorize, and settle card payments through x402 that any
facilitator or PSP can implement."* The draft, the open questions and the proposed follow-up PR are
in [`docs/proposals/wg-card-acceptance-ask.md`](../../docs/proposals/wg-card-acceptance-ask.md) and
[`docs/specs/ask-card.md`](../../docs/specs/ask-card.md).

## Verification

```bash
npm run typecheck
npm test -w @paystage/ask
```

`tests/runtimes.test.ts` packs the same tarball `npm publish` would pack, extracts it into three
fresh projects, and runs it in a Node agent fixture, a serverless handler fixture and a
standalone-script browser fixture. The demo page is `examples/ask/browser.html` (served by
`node examples/ask/demo-server.mjs`).
