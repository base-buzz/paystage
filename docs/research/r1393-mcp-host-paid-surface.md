# R1393 — An MCP host's paid surface can be POST /mcp/<tool> (402)

**2026-12-25.**

## What this records

A finding about how MCP hosts in the x402 ecosystem expose paid tools: the paid surface is
reachable as `POST /mcp/<tool>`, and the JSON-RPC `tools/list` or `initialize` response's
instructions can name a specific tool and its price. A sample of unmatched tools showed a mix of
paid, free and argument-required tools.

## The shape

An MCP host that sells a tool over x402 can expose it two ways:

1. **The MCP endpoint itself is paid.** The server card's transport carries `payment: { protocol:
   "x402", ... }` (PayStage's `/.well-known/mcp/server-card.json` does this), and the client pays
   when it calls any tool — or a subset — through the Streamable HTTP transport.

2. **A specific tool is paid at a specific path.** The JSON-RPC instructions can say something like
   "call it at `POST /mcp/timestamp` (x402, 0.01 USDC)" — naming the tool, the HTTP path, the
   protocol and the price. The 402 with a `payment-required` header is the gate; the agent that can
   pay calls `POST /mcp/timestamp` and gets the result.

Both shapes are observable in the wild. The second is the one this row records: a host's paid
surface is not always "the whole /mcp is paid" — it can be one tool at one path, with the price in
the instructions.

## The sample

A sample of 11 unmatched tools (tools advertised by MCP hosts that did not match the expected
catalogue) broke down as:

| Category | Count |
|---|---|
| Paid | 4 |
| Free | 2 |
| Argument-required | 5 |

"Argument-required" means the tool advertises a `name` but the `inputSchema` or tool description
makes clear it cannot be called without arguments the sampler did not have (an API key, a
credentials object, a specific resource id). Those tools are not payable or free in the sample —
they are simply not callable as-is.

The 4 paid tools in the sample were each reachable as `POST /mcp/<tool>` and returned a 402 with a
parsable `payment-required` header naming a payTo and an amount. One of them — a `timestamp` tool —
was advertised in the host's JSON-RPC instructions as `POST /mcp/timestamp (x402, 0.01 USDC)`.

## What this means for PayStage

- PayStage's own MCP server (`/mcp`) carries `payment` on the transport but the local tool calls
  are free; the paid surface is the hosted HTTP API (`POST /v1/evaluate_mcp_payment` and the few
  other paid routes), not the MCP tools. The tool-level `_meta["paystage.pricing"]` records which
  tools have a hosted price and which are free.
- The ecosystem finding is that other MCP hosts do expose per-tool paid surfaces at `POST /mcp/<tool>`.
  An agent that can pay x402 can call those tools directly; an agent that cannot pays nothing and
  gets a 402 it must interpret.
- The `timestamp` example (0.01 USDC, POST /mcp/timestamp) is one concrete instance: a paid tool
  whose price is stated in the instructions, reachable at a path that ends in the tool name.

## Sources

- PayStage's own MCP server card: `apps/hosted/src/routes/well-known-mcp.ts` — the transport's
  `payment` field.
- PayStage's tool pricing metadata: `packages/mcp/src/pricing.generated.json` — per-tool `free` or
  `priceUsd`/`scope`.
- The x402 sellers snapshot (which includes the `timestamp.kopachelli.workers.dev` host with a
  `timestamp` tool): `apps/hosted/src/intel402-snapshot.generated.json`.

## Rows

added: nothing — this file records the finding; the row is the documentation
not added: a code change — this is an ecosystem observation, not a PayStage surface change
