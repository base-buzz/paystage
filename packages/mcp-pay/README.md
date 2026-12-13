# @paystage/mcp-pay

A **stdio MCP proxy** for remote MCP servers that charge for `initialize` over [x402](https://x402.org).
It pays one 402 challenge under a spend policy, then exposes the remote server's tools to the local
host — with the remote argument schemas mirrored, not re-written by hand.

```sh
PAYSTAGE_PRIVATE_KEY=0x… npx @paystage/mcp-pay https://paid.example/mcp --policy policy.json
```

The host speaks MCP over stdio to this process. This process speaks Streamable HTTP to the remote.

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
  "max_amount": { "value": "0.01", "decimals": 6 },
  "unknown_payee": "deny",
  "payees": ["0xc64a71e150cd21ebc4b12695850bed6b067743bc"],
  "velocity": {
    "windows": [
      { "window_seconds": 3600, "max_count": 3, "max_amount": { "value": "0.03", "decimals": 6 } }
    ]
  }
}
```

| field | meaning |
|---|---|
| `max_amount` | **Required.** Per-payment ceiling. An absent ceiling is not a policy. |
| `unknown_payee` | `allow` or `deny`; defaults to `deny` (fail closed). |
| `payees` | Payees known to the policy. Compared case-insensitively. |
| `velocity.windows` | The `@paystage/velocity` rolling windows: `window_seconds`, optional `max_count`, `max_amount`, `per_payee_max_amount`. |

Unknown fields are rejected. A typo that silently disables a rule is the failure the parser exists to
prevent. An unreadable or invalid policy exits non-zero with `invalid_policy: <field>`.

Every challenge is judged in this order, and the first failure refuses:

1. `max_amount` — quoted amount over the ceiling.
2. `unknown_payee` — payee not on `payees` while the rule is `deny`.
3. `velocity` — count or amount over a rolling window.

A refusal is a `PolicyRefusalError` naming the rule and **never reaches
`createPaymentPayload`**, so no signature is produced. An unreadable challenge (no integer amount or
no payee) refuses with `rule=unreadable_challenge`.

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
stderr.

## How it works

- **Remote transport:** `@modelcontextprotocol/client`'s `StreamableHTTPClientTransport` with a
  custom `fetch`. The client SDK's option exists precisely to allow a wrapped fetch, and the wrapped
  response body (JSON or SSE) is passed through untouched.
- **Paying fetch:** `@x402/fetch`'s `wrapFetchWithPayment`. A `@x402/core`
  `onBeforePaymentCreation` hook runs `evaluatePolicy` against the selected requirement immediately
  before signing.
- **Mirrored tools:** each remote `inputSchema`/`outputSchema` is wrapped with
  `@modelcontextprotocol/server`'s `fromJsonSchema`, so the host's `tools/list` shows the remote
  argument shape. Calls are forwarded with `tools/call` on the remote client.
- **Velocity history:** payments signed by this process are appended to an in-memory history. The
  history is not persisted; restarting the proxy resets the windows.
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

Options: `--policy <path>` (required), `--network <caip2>` (repeatable; defaults `eip155:8453` and
`eip155:84532`), `--help`, `--version`.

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
so "refused with no signature" is asserted where a signature would be produced. No wallet is funded
and no remote paid server is contacted.

## Licence

MIT.
