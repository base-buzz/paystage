/**
 * The proxy: a stdio MCP server in front of a remote, x402-charging MCP server.
 *
 * Remote transport is `StreamableHTTPClientTransport` with a paying fetch. The paying fetch is
 * `@x402/fetch`'s `wrapFetchWithPayment` with one addition: a `@x402/core` `onBeforePaymentCreation`
 * hook that runs `evaluatePolicy` against the requirement the client is about to sign. A refusal
 * returns `{ abort: true }`, so `createPaymentPayload` throws before the scheme produces a signature.
 *
 * Tools are mirrored, not re-described: every remote `inputSchema` is wrapped by `fromJsonSchema`, so
 * the host's `tools/list` sees the remote argument shape. Resources and prompts are deliberately not
 * proxied (tools-only scope).
 *
 * Settlement is read back from `PAYMENT-RESPONSE`. The signed ceiling is the challenge amount; the
 * settled amount is the decoded header's `amount`. When the header is absent the line says
 * `settled=unknown` — the ceiling is never printed in the settled slot.
 */

import {
  Client,
  StreamableHTTPClientTransport,
  type Tool,
} from "@modelcontextprotocol/client";
import {
  McpServer,
  fromJsonSchema,
  type JsonSchemaType,
  type ServerCapabilities,
} from "@modelcontextprotocol/server";
import type { VelocityAction } from "@paystage/velocity";
import {
  decodePaymentResponseHeader,
  wrapFetchWithPayment,
  type PaymentRequired,
  type x402Client,
} from "@x402/fetch";
import {
  PolicyRefusalError,
  evaluatePolicy,
  type ChallengeFacts,
  type McpPayPolicy,
  type PolicyRule,
} from "./policy.js";

/** What one allowed payment reports to stderr. */
export interface PaymentNotice {
  /** The challenge amount, i.e. the signed ceiling. */
  amountAtomic: bigint;
  maxAmountAtomic: bigint;
  payee: string;
  network: string;
  /** `allow` when the policy let it through; `unsettled` when no settle header came back. */
  verdict: "allow" | "unsettled";
  /** Decoded `PAYMENT-RESPONSE.amount`; `undefined` when the header is absent or carries no amount. */
  settledAtomic?: bigint;
  transaction?: string;
}

export interface PayingFetchOptions {
  policy: McpPayPolicy;
  /** A configured x402 client with at least one scheme registered for the challenge's network. */
  client: x402Client;
  /** The raw network fetch. Defaults to the process `fetch`. Injecting it is how tests stay offline. */
  fetch?: typeof globalThis.fetch;
  /** Decimal places used to render atomic amounts in the stderr line and policy reasons. */
  decimals?: number;
  /** Clock for velocity checks. */
  now?: () => number;
  /** Payments this process already allowed. Appended when the policy allows a signature, before it is produced. */
  history?: VelocityAction[];
  /** Sink for the one-line payment report. Defaults to `process.stderr`. */
  onPayment?: (notice: PaymentNotice) => void;
}

/** The per-payment facts captured by the creation hook. */
interface PendingPayment {
  challenge: ChallengeFacts;
  maxAmountAtomic: bigint;
}

/** Holds the one in-flight paid challenge. Methods keep TypeScript from narrowing the slots to `never`. */
class PaymentState {
  #pending?: PendingPayment;
  #refusal?: { rule: PolicyRule; reason: string };

  setPending(pending: PendingPayment): void {
    this.#pending = pending;
  }

  takePending(): PendingPayment | undefined {
    const pending = this.#pending;
    this.#pending = undefined;
    return pending;
  }

  setRefusal(refusal: { rule: PolicyRule; reason: string }): void {
    this.#refusal = refusal;
  }

  takeRefusal(): { rule: PolicyRule; reason: string } | undefined {
    return this.#refusal;
  }

  clear(): void {
    this.#pending = undefined;
    this.#refusal = undefined;
  }
}

function requirementFacts(paymentRequired: PaymentRequired, requirement: {
  scheme?: string;
  network?: string;
  amount?: string;
  maxAmountRequired?: string;
  asset?: string;
  payTo?: string;
}): ChallengeFacts {
  const amount = requirement.amount ?? requirement.maxAmountRequired;
  if (typeof amount !== "string" || !/^\d+$/.test(amount)) {
    throw new PolicyRefusalError(
      "unreadable_challenge",
      "the 402 challenge's selected requirement has no integer atomic amount",
    );
  }
  if (typeof requirement.payTo !== "string" || requirement.payTo.length === 0) {
    throw new PolicyRefusalError(
      "unreadable_challenge",
      "the 402 challenge's selected requirement names no payee",
    );
  }
  return {
    amountAtomic: BigInt(amount),
    payee: requirement.payTo,
    network: requirement.network ?? "",
    asset: requirement.asset ?? "",
    scheme: requirement.scheme ?? "",
  };
}

/** Decode the settled amount from `PAYMENT-RESPONSE`. Absent or amount-less headers are `unknown`. */
export function readSettlement(response: Response): {
  settledAtomic?: bigint;
  transaction?: string;
} {
  const header =
    response.headers.get("PAYMENT-RESPONSE") ?? response.headers.get("X-PAYMENT-RESPONSE");
  if (!header) return {};
  try {
    const decoded = decodePaymentResponseHeader(header);
    if (typeof decoded.amount === "string" && /^\d+$/.test(decoded.amount)) {
      return {
        settledAtomic: BigInt(decoded.amount),
        transaction: typeof decoded.transaction === "string" ? decoded.transaction : undefined,
      };
    }
    return { transaction: typeof decoded.transaction === "string" ? decoded.transaction : undefined };
  } catch {
    // A header we cannot decode is not evidence of an amount. Say unknown rather than echo the ceiling.
    return {};
  }
}

/** Fixed-decimal rendering, so `amount=0.001000` and `settled=0.001000` line up. */
function formatAtomic(atomic: bigint, decimals: number): string {
  if (decimals === 0) return atomic.toString();
  const factor = 10n ** BigInt(decimals);
  const whole = atomic / factor;
  const fraction = (atomic % factor).toString().padStart(decimals, "0");
  return `${whole}.${fraction}`;
}

/** Render the one stderr line. `settled` and `ceiling` are both present, and never the same slot. */
export function formatPaymentLine(notice: PaymentNotice, decimals = 6): string {
  const amount = formatAtomic(notice.amountAtomic, decimals);
  // The signed ceiling is the challenge amount the signature authorises. The policy ceiling is a
  // different number and is not what the settlement is measured against.
  const ceiling = formatAtomic(notice.amountAtomic, decimals);
  const settled =
    notice.settledAtomic === undefined ? "unknown" : formatAtomic(notice.settledAtomic, decimals);
  return (
    `paystage mcp-pay: payment amount=${amount} payee=${notice.payee} network=${notice.network} ` +
    `verdict=${notice.verdict} ceiling=${ceiling} settled: ${settled}`
  );
}

/**
 * Build the paying fetch the remote transport should use.
 *
 * The returned function never lets a policy refusal reach the x402 client: the creation hook aborts,
 * `wrapFetchWithPayment` throws, and this wrapper rethrows a `PolicyRefusalError` carrying the rule.
 */
export function createPayingFetch(options: PayingFetchOptions): typeof globalThis.fetch {
  const {
    policy,
    client,
    fetch: baseFetch = globalThis.fetch,
    decimals = policy.max_amount.decimals,
    now = () => Date.now(),
    history = [],
    onPayment,
  } = options;

  const state = new PaymentState();

  client.onBeforePaymentCreation(async (context) => {
    let challenge: ChallengeFacts;
    try {
      challenge = requirementFacts(context.paymentRequired, context.selectedRequirements);
    } catch (error) {
      const rule: PolicyRule =
        error instanceof PolicyRefusalError ? error.rule : "unreadable_challenge";
      const reason = error instanceof Error ? error.message : String(error);
      state.setRefusal({ rule, reason });
      return { abort: true as const, reason: `${rule}: ${reason}` };
    }

    const evaluation = evaluatePolicy({
      policy,
      challenge,
      history,
      now_ms: now(),
    });

    if (evaluation.decision === "deny") {
      const rule = evaluation.rule ?? "unreadable_challenge";
      state.setRefusal({ rule, reason: evaluation.reason });
      return { abort: true as const, reason: `${rule}: ${evaluation.reason}` };
    }

    // One in-flight paid challenge is assumed: the MCP handshake is the only paid exchange this proxy
    // makes. A second concurrent 402 would overwrite this slot, which is why the line is emitted
    // immediately after the paying fetch returns.
    state.setPending({ challenge, maxAmountAtomic: evaluation.maxAmountAtomic });
    history.push({
      timestamp_ms: now(),
      amount_atomic: challenge.amountAtomic,
      payee: challenge.payee,
    });
    return undefined;
  });

  const payingFetch = wrapFetchWithPayment(baseFetch, client);

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    state.clear();
    try {
      const response = await payingFetch(input, init);
      const settledPayment = state.takePending();
      if (settledPayment !== undefined) {
        const settlement = readSettlement(response);
        const notice: PaymentNotice = {
          amountAtomic: settledPayment.challenge.amountAtomic,
          maxAmountAtomic: settledPayment.maxAmountAtomic,
          payee: settledPayment.challenge.payee,
          network: settledPayment.challenge.network,
          verdict: response.ok ? "allow" : "unsettled",
          settledAtomic: settlement.settledAtomic,
          transaction: settlement.transaction,
        };
        if (onPayment) onPayment(notice);
        else process.stderr.write(`${formatPaymentLine(notice, decimals)}\n`);
      }
      return response;
    } catch (error) {
      const refusal = state.takeRefusal();
      if (refusal !== undefined) {
        throw new PolicyRefusalError(refusal.rule, refusal.reason);
      }
      throw error;
    }
  }) as typeof globalThis.fetch;
}

/**
 * Register one remote tool on the host-side server. `fromJsonSchema` is the mirror: the host's
 * `tools/list` emits the schema the remote server declared, not a hand-written approximation.
 */
export function registerMirroredTool(
  server: McpServer,
  remote: Client,
  tool: Tool,
): void {
  const inputSchema = fromJsonSchema(
    (tool.inputSchema ?? { type: "object", properties: {} }) as JsonSchemaType,
  );
  const outputSchema = tool.outputSchema
    ? fromJsonSchema(tool.outputSchema as JsonSchemaType)
    : undefined;

  server.registerTool(
    tool.name,
    {
      ...(tool.title !== undefined ? { title: tool.title } : {}),
      ...(tool.description !== undefined ? { description: tool.description } : {}),
      ...(tool.annotations !== undefined ? { annotations: tool.annotations } : {}),
      inputSchema,
      ...(outputSchema !== undefined ? { outputSchema } : {}),
    },
    async (args: unknown) => {
      const input = (args ?? {}) as Record<string, unknown>;
      const result = await remote.callTool({ name: tool.name, arguments: input });
      return result;
    },
  );
}

export interface ProxyServerOptions {
  remote: Client;
  tools: Tool[];
  name?: string;
  version?: string;
}

/** The host-facing MCP server. Tools only: no resources, no prompts, no list-changed subscriptions. */
export function createProxyServer(options: ProxyServerOptions): McpServer {
  const server = new McpServer(
    {
      name: options.name ?? "paystage-mcp-pay",
      version: options.version ?? "0.1.0",
    },
    // Tools only, and no `tools/list_changed`: the tool set is fixed at connect time from the remote
    // list. Passing `false` here stops McpServer's default from advertising a notification we never send.
    { capabilities: { tools: { listChanged: false } } },
  );
  for (const tool of options.tools) registerMirroredTool(server, options.remote, tool);
  return server;
}

export interface ConnectRemoteOptions {
  url: string | URL;
  fetch: typeof globalThis.fetch;
  name?: string;
  version?: string;
}

export interface ConnectedRemote {
  client: Client;
  tools: Tool[];
  capabilities: ServerCapabilities;
}

/**
 * Connect the MCP client to the remote over Streamable HTTP with the paying fetch.
 *
 * This is where the paid `initialize` happens: the remote answers 402, the paying fetch signs under
 * the policy, and the retried request completes the handshake. Whether that payment buys the rest of
 * the session is a property of the remote server, not something this proxy can verify.
 */
export async function connectRemote(options: ConnectRemoteOptions): Promise<ConnectedRemote> {
  const client = new Client({
    name: options.name ?? "paystage-mcp-pay",
    version: options.version ?? "0.1.0",
  });
  const transport = new StreamableHTTPClientTransport(new URL(options.url), {
    fetch: options.fetch as never,
  });
  await client.connect(transport);
  const { tools } = await client.listTools();
  return {
    client,
    tools,
    capabilities: client.getServerCapabilities() ?? {},
  };
}

