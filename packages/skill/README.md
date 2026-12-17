# @paystage/skill

A skill for agents that are about to spend money.

Drop `SKILL.md` into your agent's skills directory (Claude Code, Cursor, or anything that reads
skill files) and the agent gains one instruction it did not have before: **evaluate the 402
challenge before signing**.

The work is done by the hosted endpoint or the MCP server, both of which are free to call:

```bash
npx -y -p @paystage/mcp paystage-mcp
# or https://api.paystage.xyz/mcp  (Streamable HTTP, listed as a remote server in the MCP registry)
```

The skill ships no runtime code and no dependency. Beside it is one optional dependency-free Node
script, the Agent Plugins 1.1.0 `PreToolUse` hook.

## PreToolUse hook (Agent Plugins 1.1.0)

`hooks.json` declares one `PreToolUse` handler, `./hooks/payment-guard.mjs`. It reads one
`PreToolUse` event object from stdin and:

- returns a deny shape for direct signing or payment tool calls — signing / transfer / pay MCP tool
  names, signing shell commands (`cast send`, `cast wallet sign`, x402 pay commands) and JSON-RPC
  signing methods (`eth_sendRawTransaction`, `eth_signTypedData_v4`, …);
- writes nothing (no opinion) for every other call, including the read-only guard tools, so the
  client keeps its normal permission flow;
- fails closed with a deny on malformed or incomplete input, and never returns `allow`.

The deny shape depends on the event's fields. For an Agent Plugins 1.1.0 event it is
`{"decision":"deny","reason":"…"}`. When the event carries another client's field names the handler
emits that client's documented deny shape instead (see the adapters below).

**Hook reach is Antigravity-only for the 1.1.0 schema until another client's loader is proven.**
Of the 14 clients on `agent-plugins.org/compatible-clients`, five list hooks (Cursor, GitHub
Copilot, ChatGPT & Codex, Kiro, Google Antigravity); only Google Antigravity's docs name the 1.1.0
portable `hooks.json`. The other four run hooks in their own files and read their own permission
fields, so this package's `hooks.json` is claimed for Antigravity only. The skill and MCP server are
the layers that load across clients.

Client docs read 2026-12-16 (R501); the Copilot, Cursor and Codex hook references were re-read
2026-12-17:

| client | hooks listed | hook file its docs describe | deny shape its docs describe | what loads from this package |
|---|---|---|---|---|
| Google Antigravity | yes | **1.1.0 portable `hooks.json`** | spec `{"decision":"deny","reason":…}` | skill + MCP + `hooks.json` (only client naming the 1.1.0 schema) |
| GitHub Copilot (CLI) | yes | `com.github.copilot/hooks/hooks.json` | plugin docs: `permission` + `permissionDecisionReason`; CLI reference also names `permissionDecision` + `permissionDecisionReason` | skill + MCP; guard emits Copilot shape, loader not proven |
| Cursor / Grok Build | yes | `~/.cursor/hooks.json`, `.cursor/hooks/*.json` | `{"continue":true,"permission":"deny",…}` | skill + MCP; guard emits Cursor shape, loader not proven |
| ChatGPT & Codex | yes | `~/.codex/hooks.json`, `config.toml [hooks]` | `hookSpecificOutput.permissionDecision` + `permissionDecisionReason` (or legacy `{"decision":"block","reason":…}`) | skill + MCP; guard emits Codex shape, loader not proven |
| Kiro | yes | `.kiro/hooks/*.json` (`trigger`/`matcher`/`action`) | Kiro hook schema | skill + MCP only; no hook adapter claimed |
| VS Code + 8 others | no | — | — | skill + MCP only |

### Client-shaped deny adapters

When stdin carries the client's distinctive event fields, `payment-guard.mjs` emits the shape that
client reads:

| event fields detected | client | deny output |
|---|---|---|
| `conversation_id` / `generation_id` / `cursor_version` / `workspace_roots` | Cursor | `{"continue":true,"permission":"deny","user_message":…,"agent_message":…}` |
| camelCase `sessionId` / `toolName` / `toolArgs`, or PascalCase `PreToolUse` with `timestamp` and no `tool_use_id` | Copilot | `{"permission":"deny","permissionDecision":"deny","permissionDecisionReason":…}` |
| `turn_id` / `permission_mode` | Codex | `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":…}}` |
| none of the above (Agent Plugins 1.1.0 event) | Agent Plugins 1.1.0 | `{"decision":"deny","reason":…}` |

The tests cover each adapter's output; they do not execute a client loader. Kiro's hook schema
(`trigger`/`matcher`/`action`) has no response adapter here, so use the skill and MCP server there.
The adapters are a convenience for wiring the same script into a client's own hook file; they do
not turn `hooks.json` into a portable hook for those clients.

It makes no network calls and holds no keys. The deny list is a heuristic second layer, not a
complete signer detector: the skill's rule and the guarded client remain the primary layer.

The row that added this handler called it a draft while Agent Plugins 1.1.0 was a working draft.
Upstream 1.1.0 is now published (spec `v1.1.0`, status Published), so `hooks.json` targets the
published 1.1.0 hooks schema.


## Four scoped skills, or the one

`SKILL.md` is the whole thing in one file — correct, and the right default when you want the agent to
have the rule at all.

When context is scarce, `skills/` splits the same material by job. Each opens with the trigger that tells
an agent to load it, and none is over 60 lines:

| load this | when | by the time you finish you know |
|---|---|---|
| `skills/evaluate-payment/` | a 402 arrived and you are about to sign | never sign without `pay`, and what each reason code means |
| `skills/decode-challenge/` | you have a challenge and need to read it | payee, amount, scheme, network — and that decoding is not approving |
| `skills/verify-receipt/` | someone hands you a receipt | `invalid` vs `unverifiable`, and why `key_id` is not trust |
| `skills/author-policy/` | a verdict says "no policy", or limits are wrong | how to write refusals, and why a guessed limit is invented authority |

Load one, not all four: they are scoped so an agent doing one job does not read the other three.

## Why a skill rather than a library

The failure this prevents is not a parsing bug — it is an agent doing what it was told. A library
has to be wired in by someone; a skill is read by the agent itself, at the moment it is deciding.
The next best thing to a seatbelt is the instruction to check one.

MIT.
