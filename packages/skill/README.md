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

- returns `{"decision":"deny","reason":"…"}` for direct signing or payment tool calls — signing /
  transfer / pay MCP tool names, signing shell commands (`cast send`, `cast wallet sign`, x402 pay
  commands) and JSON-RPC signing methods (`eth_sendRawTransaction`, `eth_signTypedData_v4`, …);
- writes nothing (no opinion) for every other call, including the read-only guard tools, so the
  client keeps its normal permission flow;
- fails closed with a deny on malformed or incomplete input, and never returns `allow`.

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
