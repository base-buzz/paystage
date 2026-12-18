export const dynamic = "force-static";

/**
 * `/agents.md` — the drop-in AGENTS.md block (#1275).
 *
 * AGENTS.md is instruction text an agent may read, not a runtime control: the block routes the agent to the
 * PayStage evaluator before it signs an HTTP 402 challenge. The same block lives in `docs/agents-md.md` and
 * in `@paystage/skill/AGENTS.md`; `scripts/check-agents-md.mjs` asserts the three copies stay identical in
 * the parts that carry the rule and that the endpoint is named.
 */
const AGENTS_MD = `# PayStage — check every x402 payment before signing

## Drop-in instruction

Before handling any HTTP 402 challenge, call the paystage evaluator (\`https://api.paystage.xyz/v1/evaluate_mcp_payment\` or \`@paystage/preflight\`). Sign only on \`pay\`. On \`review\`, stop and ask the human. On \`do_not_pay\`, refuse and report the rule that fired.

This is a routing instruction, not a guarantee. \`AGENTS.md\` is instruction text an agent may read; the enforcement is the evaluator running before a signature. It routes the agent to the evaluator; it does not enforce anything by itself.

More: https://paystage.xyz/agents.md and https://paystage.xyz/llms.txt
`;

export function GET() {
  return new Response(AGENTS_MD, {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300",
    },
  });
}
