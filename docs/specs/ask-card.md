# `@paystage/ask` — one card that asks a person to approve a purchase

**2026-12-14. Implemented spec. Row: #1181.** **Context: the ops plan `agent-funding.md` (private ops tree).** **Target standard: the x402 Foundation's [Card Acceptance Working Group](https://github.com/x402-foundation/wg-card-acceptance), whose goal 1 is *"Define a common way to request, authorize, and settle card payments through x402 that any facilitator or PSP can implement."* and goal 3 *"Define how card payments are represented in x402 and how the card lifecycle maps onto it."***

**Reference implementation:** [`packages/ask`](../../packages/ask/README.md) — `@paystage/ask@0.1.0`, zero runtime
dependencies, standalone browser script at `@paystage/ask/browser`, machine schema at
[`packages/ask/ask.schema.json`](../../packages/ask/ask.schema.json).

## What it is

**A tiny importable card a teammate renders when it needs a person's permission to spend.** **It asks; it does not pay.** **The permission it returns is a mandate — a cap, a period, a scope and a revocation — not a balance.**

Three properties are the whole design:

1. **Framework-free** — a web component; works from a `<script>` tag in any runtime that can render
   HTML, and has a headless JSON/text mode for a Node agent or serverless handler.
2. **API-free** — the component posts to whatever endpoint it is configured with; **it has no
   dependency on our servers**, and the mandate format is the pass, not our database.
3. **Custody-free** — **it never sees a card number, never holds a balance, never signs for the
   person.** It displays a request and returns a decision.

## The `ask` object

The canonical schema is [`packages/ask/ask.schema.json`](../../packages/ask/ask.schema.json).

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

The brief's flat shape `{ seller, resource, price, currency, cap, period, issuer, sellerRowUrl }`
normalises to the same object; `price` is then the per-purchase amount.

Field semantics that matter:

- **`price` is per purchase; `grant.cap` is per period.** **A card that shows only one of them is
  the defect this spec exists to prevent** — **"2c" and "up to $5 a day" are different promises.**
- **`trust` / `sellerRowUrl` are the board's row, not our opinion.** **`verifiedPayee` and
  `denyList` are facts we can cite; a score would be a judgement the seller cannot appeal.** A
  missing/unreadable row is `unknown`, never `clear`, and a row for a different host or payee is
  rejected before it is rendered.
- **`issuer.kind` is the extension point.** `stablecoin` today; `card` when a network credential
  arrives. **The person sees one card either way.** For `card`, the person is sent to the issuer's
  credential flow — the card never handles raw card data.
- **`as_of` is the one date**, published as an ISO-8601 date in UTC (`YYYY-MM-DD`): the date the facts
  in the ask are true for. A datetime is accepted and truncated to its UTC date before publication;
  non-dates such as `rolling_probes` or `2024` are rejected (#2022, R855). R855 measured 66 as-of
  hosts in the market: 58 usable dates, 32 datetimes and 20 date-only `YYYY-MM-DD` values.
  `fetchedAt` / `generatedAt` are optional metadata and **must not substitute** for it (R850, #1863):
  a payload carrying a fetch time alone is not counted as having a date. `presentedAt` is a legacy
  alias, normalised into `as_of`.
- **`grant.expiresAt` is required.** **An unbounded grant is a card asking for a blank cheque.** The
  renderer derives it from `as_of` + `period` when a caller omitted it, rather than leaving
  it open.
- **No endpoint owned by PayStage is assumed or contacted.** The component calls only the
  configured decision/mandate endpoint and (when trust is not inline) `sellerRowUrl`.

## The three outcomes

| outcome | what the card returns | what happens next |
| --- | --- | --- |
| **approve** | `{ decision: "approve", askId, at }` | this purchase proceeds; **no mandate is issued** |
| **approve-for-period** | `{ decision: "approve-for-period", askId, grant, mandate, at }` | a **real signed mandate** is issued against `grant`; **the agent's next identical purchase needs no person** |
| **deny** | `{ decision: "deny", askId, reason?, at }` | the purchase is not attempted, **and the agent is told so it can proceed differently** |

**`approve-for-period` is the whole point of the package** — **it is the "yes, don't ask again"
without a prepaid float.** A period approval without a signed mandate is an error, never a silent
success: the headless resolver requires either a signing key or an issuer endpoint that returns a
signed mandate, and the component refuses to show an approval when the configured endpoint fails or
returns no mandate.

The mandate is the same signed, scoped, revocable envelope as `@paystage/mandate` (ES256 over
canonical JSON, base64url `r||s`, published `kid`). `approve-for-period` maps:

- `scope.per_payment` = `price.amount`
- `scope.window_amount` = `grant.cap`
- `scope.window_seconds` = `day` 86,400 · `week` 604,800 · `month` 2,592,000
- `scope.allowed_payees` = the seller's payee when quoted
- `expires_at` = `grant.expiresAt`

## What the card must never do

- **Read, store or transmit a card number, a CVV or a full account number** — `issuer.kind: card`
  sends the person to the network's own credential flow, exactly as the WG's scope requires
  (*"without ever handling raw card data"*).
- **Hold a balance, or be the place a top-up lands.**
- **Sign anything on the person's behalf** — it returns a decision; the mandate is signed by the
  person's wallet or issuer.
- **Track the page** — no analytics, no third-party script, no cookies, no `localStorage`. **A card
  that asks for permission and phones home is a card nobody should approve.**

## The three teammate runtimes

`tests/runtimes.test.ts` packs the tarball `npm publish` would pack, extracts it into fresh
projects with no other package installed, and runs it:

1. **browser app** — a single standalone script (`dist/browser.js`, no imports) registers
   `<paystage-ask>` and loads from a script tag; the demo page is
   [`examples/ask/browser.html`](../../examples/ask/browser.html).
2. **Node agent** — `import { resolveAsk } from "@paystage/ask"` parses an ask, issues a mandate
   locally and verifies it.
3. **serverless handler** — the same import inside a Web `Request`/`Response` handler; every dist
   module is free of `node:` imports and `require()`.

## The open questions for review

1. **Does `grant` belong in the ask, or should the card propose a default and let the person edit
   it?** **Proposal: the agent proposes, the person may tighten, never widen.**
2. **Is `period: day | week | month` enough, or does the card need a rolling window** (*"$20 in any
   24 hours"*) **rather than a calendar period?** The mandate scope already carries a rolling
   `window_seconds`; the ask's `period` currently maps to fixed day/week/month windows.
3. **When the same seller is approved a second time, does the card show the existing grant or mint
   a new one?** **Proposal: show and extend the existing grant — two grants against one seller is
   how limits get doubled by accident.**
4. **Should `trust` include the seller's discovery files (R345: `openapi.json` carries a price in 11
   of 14)?** **Proposal: yes — a card that shows what the seller publishes lets a person see an
   inconsistency before they approve.**
5. **Is a web component the right container, or should this be a plain JSON schema plus three
   reference renderers?** **Proposal: both — the schema is the standard, the component is the
   reference.**

## Why propose this to the working group

**The WG has a charter, two officers and only its charter PRs (read 2026-12-14): the shapes are
unwritten.** **A worked card schema that already renders a real stablecoin request, and names where
a card-network credential slots in, is a contribution to a standard at the moment it is being
written** — **which is worth more than a private component nobody can adopt.** The draft submission
is [`docs/proposals/wg-card-acceptance-ask.md`](../proposals/wg-card-acceptance-ask.md).
