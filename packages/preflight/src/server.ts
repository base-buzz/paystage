import { realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { McpServer } from "@modelcontextprotocol/server";
import { loadPolicy, parsePolicy } from "@paystage/policy";
import type { Policy } from "@paystage/policy";
import { normalizePaymentRequired } from "./normalize.js";
import type { EvaluateResult } from "./evaluate.js";
import {
  createMemoryChallengeVerdictStore,
  evaluateWithChallengeIdempotency,
} from "./challenge-idempotency.js";
import { evaluateToolInput } from "./tool-schema.js";

/**
 * The stdio server is a long-running process, so it is a legitimate owner of the #444 repeat store.
 *
 * In memory and per process, like the payment-identifier cache: a restart forgets and a rebuy after
 * the TTL is a new decision. The salt is generated per process rather than committed, so the keys
 * on disk (none here) or in a future durable store never match a value in the repo. A future
 * durable host substitutes its own `ChallengeVerdictStore` and deployment salt.
 */
const challengeSalt = (() => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
})();
const challengeStore = createMemoryChallengeVerdictStore();

export function createServer(): McpServer {
  const server = new McpServer({
    name: "paystage-preflight",
    version: "0.2.0",
  });

  server.registerTool(
    "evaluate_mcp_payment",
    {
      description:
        "Evaluate an x402 PaymentRequired payload against a PayStage spending policy before paying",
      // Hand-written Standard Schema: the input contract is a public surface, and #181 removed
      // the last zod import from this package. See `tool-schema.ts`.
      inputSchema: evaluateToolInput,
    },
    async (input: {
      payment_required: unknown;
      policy_path?: string;
      policy?: unknown;
    }): Promise<{
      content: Array<{ type: "text"; text: string }>;
      isError?: boolean;
    }> => {
      try {
        const policy = await resolvePolicy(input);
        const pr = normalizePaymentRequired(input.payment_required);
        const result: EvaluateResult = await evaluateWithChallengeIdempotency(pr, policy, {
          challengeStore,
          challengeSalt,
        });
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          isError: true,
          content: [{ type: "text", text: `Error: ${message}` }],
        };
      }
    },
  );

  return server;
}

/**
 * Resolve the policy the caller asked for, refusing any path that leaves the working directory.
 *
 * A `policy_path` is caller input, and untrusted input on a file read is a traversal primitive: `../../etc/passwd` reached
 * `loadPolicy()` and the parser's own error text returned a preview of the file's contents (CWE-22, reported 2026-12-10
 * against 0.2.3 and 0.6.1). The fix is two independent halves — **contain the path**, and **never return a parser message to
 * the caller** — because either one alone leaves the other open.
 */
export function containedPolicyPath(requested: string): string {
  const root = realpathSync(process.cwd());
  const outside = (candidate: string) => candidate !== root && !candidate.startsWith(root + sep);
  const resolved = resolve(root, requested);
  // Contain the *resolved* path first: a path that does not exist still must not leave the tree, or the ENOENT case becomes the
  // bypass (the first version of this check returned early there, which the test caught).
  if (outside(resolved)) {
    throw new Error("policy_path must name a file inside the working directory; the path resolves outside it");
  }
  let real: string;
  try {
    real = realpathSync(resolved);
  } catch {
    return resolved;
  }
  // Then the *real* path, so a symlink inside the tree cannot point out of it.
  if (outside(real)) {
    throw new Error("policy_path must name a file inside the working directory; the path resolves outside it");
  }
  return real;
}

/** Read and parse the policy file, replacing any parser message with one that carries no file content. */
export async function readPolicyContained(path: string): Promise<Policy> {
  try {
    return await loadPolicy(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EACCES" || code === "EISDIR") {
      throw new Error("policy_path could not be read");
    }
    throw new Error("policy_path is not a valid policy file");
  }
}

async function resolvePolicy(input: {
  policy?: unknown;
  policy_path?: string;
}): Promise<Policy> {
  if (input.policy !== undefined) {
    return parsePolicy(input.policy);
  }
  const requested =
    input.policy_path ?? process.env.PAYSTAGE_POLICY_PATH ?? "./policy.json";
  return await readPolicyContained(containedPolicyPath(requested));
}

export async function startServer(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
