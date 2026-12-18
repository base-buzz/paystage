# Drop-in AGENTS.md block for x402 agents

An `AGENTS.md` file is instruction text an agent may read. Paste this block into the
`AGENTS.md` at the root of a repo (or an agent workspace) so that, before signing any
HTTP 402 challenge, the agent is routed to the PayStage evaluator.

The same block ships in the [`@paystage/skill`](../packages/skill/AGENTS.md) package as
`AGENTS.md`, and at <https://paystage.xyz/agents.md>.

```markdown
## Before signing any x402 payment

Before handling any HTTP 402 challenge, call the paystage evaluator (`https://api.paystage.xyz/v1/evaluate_mcp_payment` or `@paystage/preflight`). Sign only on `pay`. On `review`, stop and ask the human. On `do_not_pay`, refuse and report the rule that fired.
```

**This is a routing instruction, not a guarantee.** `AGENTS.md` is instruction text an
agent may read; the enforcement is the evaluator running before a signature. The block
routes the agent to the evaluator; it does not enforce anything by itself.

## What the rule means

- The hosted evaluator is `POST https://api.paystage.xyz/v1/evaluate_mcp_payment`. It
  answers `pay`, `review` or `do_not_pay` with the rule that fired. The local
  `@paystage/preflight` package and the MCP tool `evaluate_mcp_payment` apply the same
  verdict vocabulary.
- `pay` — within the policy: the agent may sign and send.
- `review` — stop and ask the human.
- `do_not_pay` — refuse and report the rule that fired, quoting its reason code.

A missing policy is not permission; ask for one rather than inventing limits. See
[`packages/skill/SKILL.md`](../packages/skill/SKILL.md) for the full agent skill and
<https://paystage.xyz/llms.txt> for the machine-readable map.
