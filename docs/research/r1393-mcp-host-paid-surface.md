# R1393 — An MCP host's paid surface can be POST /mcp/<tool> (402)

**2026-12-25.**

## What this records

A finding about how MCP hosts in the x402 ecosystem expose paid tools: the paid surface can be a
per-tool HTTP path (`POST /mcp/<tool>`), and the JSON-RPC reply for a free `tools/call` can name the
paid URL and its price. A sample of 11 unmatched tools showed a mix of paid, free and
argument-required tools.

## The shape

An MCP host that sells a tool over x402 can expose it two ways:

1. **The MCP endpoint itself is paid.** The server card's transport carries `payment: { protocol:
   "x402", ... }` (PayStage's `/.well-known/mcp/server-card.json` does this), and the client pays
   when it calls any tool — or a subset — through the Streamable HTTP transport.

2. **A specific tool is paid at a specific path.** The JSON-RPC call can return an error that names
   the tool, the HTTP path, the protocol and the price — e.g. error `-32002`: "timestamp is a paid
   tool: call it at `POST /mcp/timestamp` (x402, 0.01 USDC)". The 402 with a `payment-required`
   response is the gate; the agent that can pay calls `POST /mcp/timestamp` and gets the result.

Both shapes are observable in the wild. The second is the one this row records: a host's paid
surface is not always "the whole /mcp is paid" — it can be one tool at one path, with the price in
the JSON-RPC reply.

## The sample

The R469 probe (2026-12-16) called 11 unmatched MCP tools — names advertised by 8 of the 16 MCP
hosts whose tool names did not match that host's manifest/openapi path segments — as JSON-RPC
`tools/call` on `/mcp`, with arguments built from each tool's `inputSchema.required`. The 11 broke
down as:

| Category | Count |
|---|---|
| Paid | 4 |
| Free | 2 |
| Argument-required | 5 |

- **Paid ×4.** `sz2eu.hanibal-ai.com taric_measures` returned "Payment required (x402 v2)";
  `api.proofestry.dev timestamp` returned JSON-RPC error `-32002` naming `POST /mcp/timestamp`
  (x402, 0.01 USDC); `api.proofestry.dev snapshot_citation` named `POST /mcp/snapshot_citation`
  (0.02 USDC); `pagos.andreax.dev fx` returned `payment_required` $0.001 USDC.
- **Free data ×2.** `api.teppi.xyz search_capabilities` (a capability list) and
  `api.usesaferoute.com list_supported_assets` (a token list) returned data with no payment ask.
- **Argument-required ×5.** `mcp.visualcon.net issuer_profile`, `slate-quill
  compare_agent_profiles`, `api.salt19.com report-payment-capability`, `api.salt19.com
  x402-authorization-handoff` and `api.usesaferoute.com prove_safe_action` returned
  validation/argument errors for the schema-built arguments. They are neither free nor proven paid;
  they were simply not callable as-is.

`POST /mcp/timestamp` and `POST /mcp/snapshot_citation` each returned a 402 `payment_required`
(protocol x402). For those two tools the paid surface is a per-tool path, not the JSON-RPC call.

## What this means for PayStage

- PayStage's own MCP server (`/mcp`) carries `payment` on its Streamable HTTP transport in the
  server card (`apps/hosted/src/routes/well-known-mcp.ts`), while the hosted MCP tool calls are
  read-only and make no payment; the paid surface is the hosted HTTP API
  (`POST /v1/evaluate_mcp_payment` and the few other paid routes), not the MCP tools. The per-tool
  `_meta["paystage.pricing"]` metadata (from `packages/mcp/src/pricing.generated.json`) records
  which tools have a hosted price and which are free.
- The ecosystem finding is that other MCP hosts do expose per-tool paid surfaces at
  `POST /mcp/<tool>`. An agent that can pay x402 can call those tools directly; an agent that
  cannot pays nothing and gets a 402 (or a JSON-RPC error naming the paid URL) it must interpret.
- The `timestamp` example (0.01 USDC, `POST /mcp/timestamp`) is one concrete instance: a paid tool
  whose price is stated in the JSON-RPC reply, reachable at a path that ends in the tool name.

## Sources

- PayStage's own MCP server card: `apps/hosted/src/routes/well-known-mcp.ts` — the streamable-http
  transport's `payment` field, and the note that the x402 payment is on the HTTP API, not on the
  read-only MCP tool surface.
- PayStage's tool pricing metadata: `packages/mcp/src/pricing.generated.json` and
  `packages/mcp/src/pricing.ts` — per-tool `free`, `priceUsd` and `scope`.
- The probe record: R469 (2026-12-16), the ops research finding this row comes from, which lists
  the 11 sampled calls and the `POST /mcp/<tool>` 402 probes.

## Rows

added: nothing — this file records the finding; the row is the documentation
not added: a code change — this is an ecosystem observation, not a PayStage surface change
