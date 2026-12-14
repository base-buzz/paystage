# @paystage/mcp-pay

A **stdio MCP proxy** for remote MCP servers that charge for `initialize` over [x402](https://x402.org).
It reads the first challenge before paying it, pays one 402 challenge under a spend policy, then
exposes the remote server's tools to the local host — with the remote argument schemas mirrored, not
re-written by hand.

```sh
# First run: see the payee, then confirm it.
cp node_modules/@paystage/mcp-pay/policy.example.json policy.json
npx @paystage/mcp-pay inspect https://paid.example/mcp --policy policy.json
npx @paystage/mcp-pay confirm https://paid.example/mcp --policy policy.json

# Then wire the proxy into the host.
PAYSTAGE_PRIVATE_KEY=0x… npx @paystage/mcp-pay https://paid.example/mcp --policy policy.json
```

The host speaks MCP over stdio to this process. This process speaks Streamable HTTP to the remote.

## First run: inspect, then confirm

`inspect <url>` sends the **unpaid** MCP `initialize` and reads the `402 Payment Required` terms. It
prints the four facts a payment decision needs — payee, atomic amount, scheme and network — and
nothing else. It needs no private key, sends no payment header, and writes no file: no policy, no log,
no cache.

```
payee: 0xc64a71e150cd21ebc4b12695850bed6b067743bc
amount: 1000 atomic
scheme: exact
network: eip155:8453
asset: 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
offers: 1
source: header (POST 402)
```

`confirm <url> --policy policy.json` reads the same terms, **prints them**, and only then adds that
payee to `allowed_pay_to` in the policy. The order is the safety property, not a formatting choice:
if the print fails, the file is untouched; if no challenge is readable, the file is untouched; if the
payee is already listed, the file is not rewritten. Confirmation adds one address and nothing else —
it does not accept a price or raise `max_amount`.

`confirm` selects the offer the policy describes. `policy.example.json` pins Base (`eip155:8453`) and
USDC, so a multi-chain challenge confirms the Base payee, not whichever offer happened to be first. A
policy without `network` prefers Base and then falls back to the first readable offer; the printed
`offers:` line names every network the challenge carried.

The amount printed by `confirm` is the **quote at that moment, not a price lock**. The proxy re-reads
the 402 on every payment and enforces `max_amount`, `network` and `asset` again, so a seller that
raises its quote between confirmation and payment is refused if the new amount is over the cap.

**The first proxy run with the shipped example is a refusal.** `allowed_pay_to` is empty and
`unknown_payee` is `deny`, so nothing can be paid until a person has seen the payee. The refusal
prints the exact JSON line to add and the `confirm` command with the real URL and policy path. That
is the intended first run, not a misconfiguration.

## The cap is a ceiling, not a price

`"max_amount": { "value": "0.10", "decimals": 6 }` says the most one payment may authorise is
0.10 USDC. It is a **ceiling, not a price**: it does not mean the tool costs 0.10, it does not set the
seller's price, and it does not promise the seller charges that much. A 402 quoting less is paid at
the quote; one quoting more is refused. Do not read the cap as a price signal or as a budget forecast.

The velocity windows are refusals too, not a spending schedule. “10 per 60 s” is the rate above which
the next payment is refused; it is not a promise to make ten payments a minute.

## Why there is no zero-config default

The package ships a complete example policy, but it has **no zero-config default**: there is no
built-in `max_amount`, no default payee, and no fallback that pays the first 402 it sees.

The reason is the threat the allow-list exists for. The first 402 names a payee chosen by whoever
answers at that URL. The proxy cannot know whether that address is the seller the user intended; a
redirect, a DNS swap, or a hostile listing can change it between the moment a URL is copied and the
moment it is run. A zero-config default that paid or auto-allowed the challenged payee would turn
“run this URL” into “authorise whoever answers”. So the default is an empty `allowed_pay_to` with
`unknown_payee: "deny"`: refuse everything until a human has seen the payee and confirmed it.
`inspect` and `confirm` make that one command, not a schema edit — and `confirm` never raises the cap,
so a first payment over `max_amount` is still refused after the payee is added.

## Scope: tools only

The proxy forwards **tools** and nothing else. It does not proxy resources, prompts, sampling, roots,
or `tools/list_changed`. The tool set is fixed at connect time from the remote `tools/list`, and the
host-facing server advertises `tools.listChanged: false`. If you need resources or prompts, this is
the wrong tool.

## Does a paid `initialize` buy the session?

**Unverified.** The proxy pays the challenge the remote asks for on `initialize`, and the retried
handshake may or may not be the only paid exchange the remote requires. A remote server is free to
charge later requests, and some do. This package cannot know whether the session is "bought" by the
handshake — that is a property of the remote server, not of the proxy. Do not read a successful
connection as evidence that later calls are free.

The fixture in `tests/proxy.test.ts` charges only `initialize`; it proves the proxy's payment path,
not a remote server's pricing model.

## Policy

```json
{
  "max_amount": { "value": "0.10", "decimals": 6 },
  "network": "eip155:8453",
  "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  "allowed_pay_to": [],
  "unknown_payee": "deny",
  "velocity": {
    "windows": [
      { "window_seconds": 60, "max_count": 10, "max_amount": { "value": "1.00", "decimals": 6 } },
      { "window_seconds": 3600, "max_count": 120, "max_amount": { "value": "5.00", "decimals": 6 } },
      { "window_seconds": 86400, "max_count": 500, "max_amount": { "value": "10.00", "decimals": 6 } }
    ]
  }
}
```

| field | meaning |
|---|---|
| `max_amount` | **Required.** Per-payment ceiling, in the asset's decimals. An absent ceiling is not a policy. |
| `network` | **Required.** CAIP-2 network the payment must be on. |
| `asset` | **Required.** Token contract the payment must settle; `max_amount.decimals` are this asset's decimals. |
| `unknown_payee` | `allow` or `deny`; defaults to `deny` (fail closed). |
| `allowed_pay_to` | Payees known to the policy. Compared case-insensitively. Empty with `deny` refuses every payee. |
| `velocity.windows` | The `@paystage/velocity` rolling windows: `window_seconds`, optional `max_count`, `max_amount`, `per_payee_max_amount`. |

`network` and `asset` are required, not optional. A `max_amount` of `0.10` with `decimals: 6` is a
cap in one asset's units; applying those decimals to whatever asset a seller quotes is how a 0.10 cap
becomes a 100,000-token payment. Naming the asset is what makes the number mean something, and naming
the network is what makes the asset address unambiguous.

This is the proxy's own policy shape, deliberately narrower than the hosted `@paystage/policy` schema:
the first-run policy must be able to say "no payee is allowed yet", while the hosted schema requires
at least one `allowed_pay_to` entry and uses `review | deny`. Do not paste this file into the hosted
`validate_policy` tool; use the examples under `examples/policies/` there.

Unknown fields are rejected. A typo that silently disables a rule is the failure the parser exists to
prevent. An unreadable or invalid policy exits non-zero with `invalid_policy: <field>`.

Every challenge is judged in this order, and the first failure refuses:

1. `max_amount` — quoted amount over the ceiling.
2. `network` — a challenge on a network the policy does not allow.
3. `asset` — a challenge settling an asset the policy does not allow.
4. `unknown_payee` — payee not on `allowed_pay_to` while the rule is `deny`.
5. `velocity` — count or amount over a rolling window.

A refusal is a `PolicyRefusalError` naming the rule and **never reaches
`createPaymentPayload`**, so no signature is produced. An unreadable challenge (no integer amount or
no payee) refuses with `rule=unreadable_challenge`.

## The shipped default policy

`policy.example.json` is the file to copy. It is a complete, fail-closed starting point:

- **$0.10 per payment**, USDC on Base (`eip155:8453`).
- **`allowed_pay_to: []`** and **`unknown_payee: "deny"`** — nothing is payable until `confirm` adds a
  payee a person has seen.
- **10 payments / $1.00 per 60 s**, **120 / $5.00 per hour**, **500 / $10.00 per day**.

Both halves of a velocity window are checked, and the first one over refuses. With a $0.10 payment the
60 s window's count binds first (ten payments reach the $1.00 amount at the same moment the count
reaches ten); in the hour and day windows the amount binds before the count at the cap. The test file
`tests/default-policy.test.ts` proves each window refuses the (N+1)th payment, and separately proves
the amount ceiling for the two windows where the amount is the binding limit.

## Payment report

Exactly one line per signed payment goes to **stderr**:

```
paystage mcp-pay: payment amount=0.001000 payee=0xc64a…43bc network=eip155:8453 verdict=allow ceiling=0.001000 settled: 0.001000
```

- `amount` is the quoted challenge amount the signature authorises.
- `ceiling` is that same signed ceiling, repeated explicitly so a settlement can be read **beside**
  it and never in its place.
- `settled` is decoded from the `PAYMENT-RESPONSE` header (`amount`, atomic). When the header is
  absent, or carries no `amount`, the line says `settled: unknown`. The ceiling is never substituted.
- `verdict` is `allow` for a completed payment and `unsettled` when the paying fetch returned a
  non-OK response.

The private key is read once from `PAYSTAGE_PRIVATE_KEY`, passed to the signer, and scrubbed from
every error string before it reaches stderr. A test asserts the key does not appear in stdout or
stderr. `inspect` and `confirm` never need the key.

## Commands

```sh
# Read the unpaid 402. No key, no write.
npx @paystage/mcp-pay inspect <url> [--policy policy.json] [--network <caip2>] [--asset <address>]

# Print the terms, then add that payee to allowed_pay_to.
npx @paystage/mcp-pay confirm <url> --policy policy.json

# Run the stdio proxy.
PAYSTAGE_PRIVATE_KEY=0x… npx @paystage/mcp-pay <url> --policy policy.json [--network <caip2>]…
```

Exit codes: `0` success · `1` no readable 402, a network read failure, or a policy refusal · `2` bad
arguments or an invalid policy.

## How it works

- **Unpaid read:** `inspect` sends the MCP `initialize` as an ordinary POST with no payment header.
  A plain x402 resource that charges a GET instead is read through a GET fallback. The challenge is
  decoded from `PAYMENT-REQUIRED` (base64 JSON) or the response body.
- **Remote transport:** `@modelcontextprotocol/client`'s `StreamableHTTPClientTransport` with a
  custom `fetch`. The client SDK's option exists precisely to allow a wrapped fetch, and the wrapped
  response body (JSON or SSE) is passed through untouched.
- **Paying fetch:** `@x402/fetch`'s `wrapFetchWithPayment`. A `@x402/core`
  `onBeforePaymentCreation` hook runs `evaluatePolicy` against the selected requirement immediately
  before signing.
- **Mirrored tools:** each remote `inputSchema`/`outputSchema` is wrapped with
  `@modelcontextprotocol/server`'s `fromJsonSchema`, so the host's `tools/list` shows the remote
  argument shape. Calls are forwarded with `tools/call` on the remote client.
- **Velocity history:** a payment the policy allows is appended to an in-memory history **before**
  the signature is produced, so a signing or network failure still counts against the window (fail
  closed). The history is not persisted; restarting the proxy resets the windows.
- **One in-flight paid challenge is assumed.** The payment report slot is filled by the creation
  hook and consumed by the next returned response. The MCP handshake is the only paid exchange the
  fixture exercises; concurrent paid tool calls to a remote that charges beyond `initialize` are not
  covered.

## Dependency decision

`@modelcontextprotocol/client` is **added**. Running `node scripts/npm-check.mjs
@modelcontextprotocol/client` returns **REVIEW** (exit 2):

```
REVIEW @modelcontextprotocol/client
  existence      pass
  maintenance    pass
  popularity     pass
  types          pass
  footprint      warn
  downloads      25,331,099/week
  last publish   0.1 months ago
  · 8 dependencies, 7340 KB unpacked
```

The REVIEW is a footprint warning, not an existence, maintenance, popularity or types failure. The
decision is to accept it: the installed `@modelcontextprotocol/server` has no client, and
`StreamableHTTPClientTransport` is the supported way to drive a Streamable HTTP MCP server. Re-writing
the transport would mean re-implementing session IDs, SSE framing and protocol negotiation — a larger
surface than the 7.3 MB dependency. `^2.4.0` matches the installed server major/minor line; the
lockfile is the authority on the exact patch.

## Unverified: SSE transport

The proxy has been exercised against a local fixture that answers `initialize` with 402 and then
serves JSON-RPC as `application/json`. It has **not** been verified against a remote server that
holds the response open as `text/event-stream` after payment, and no real payment or remote paid
server was contacted. The transport passes the paid response through without buffering it, so SSE is
expected to work, but that expectation is untested. Treat SSE support as unverified until a fixture
(or a remote) covers it.

## Run it

```sh
# from this package, with dependencies installed
npm run build
PAYSTAGE_PRIVATE_KEY=0x… node dist/cli.js https://paid.example/mcp --policy policy.json

# or as a published command
PAYSTAGE_PRIVATE_KEY=0x… npx @paystage/mcp-pay https://paid.example/mcp --policy policy.json
```

Host wiring (one server, stdio):

```json
{
  "mcpServers": {
    "paid-remote": {
      "command": "npx",
      "args": ["@paystage/mcp-pay", "https://paid.example/mcp", "--policy", "/abs/policy.json"],
      "env": { "PAYSTAGE_PRIVATE_KEY": "0x…" }
    }
  }
}
```

## Development

```sh
npm run typecheck   # tsc --noEmit
npm test            # vitest; local HTTP fixture, fake x402 scheme, no network payment
npm run build
```

The tests use a local fixture MCP server and a fake x402 scheme that records every signature attempt,
so "refused with no signature" is asserted where a signature would be produced. `inspect` is tested
against a fixture that returns 402 on an unpaid `initialize`; the test checks that no payment header
was sent and that no file changed. No wallet is funded and no remote paid server is contacted.

## Licence

MIT.
