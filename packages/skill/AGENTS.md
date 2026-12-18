# PayStage — check every x402 payment before signing

## Drop-in instruction

Before handling any HTTP 402 challenge, call the paystage evaluator (`https://api.paystage.xyz/v1/evaluate_mcp_payment` or `@paystage/preflight`). Sign only on `pay`. On `review`, stop and ask the human. On `do_not_pay`, refuse and report the rule that fired.

This is a routing instruction, not a guarantee. `AGENTS.md` is instruction text an agent may read; the enforcement is the evaluator running before a signature. It routes the agent to the evaluator; it does not enforce anything by itself.

More: https://paystage.xyz/agents.md and https://paystage.xyz/llms.txt
