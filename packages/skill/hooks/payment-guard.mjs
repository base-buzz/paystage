#!/usr/bin/env node
/**
 * Agent Plugins 1.1.0 `PreToolUse` deny hook — the second layer of the PayStage guard.
 *
 * The conformant client harness in `tests/conformant-client.mjs` is layer one: it calls
 * `evaluate_mcp_payment` before any signature and signs only on a `pay` verdict. This hook is
 * layer two, for clients that support portable hooks: it denies direct signing or payment tool
 * calls BEFORE the client executes them, so an agent cannot route around the guarded client by
 * calling a wallet/signer/transfer tool directly.
 *
 * Hook contract (Agent Plugins 1.1.0 §7.3.3 / §7.3.6):
 *  - read one PreToolUse JSON object from stdin
 *  - exit 0 with `{"decision":"deny","reason":...}` to block, or with no output for no opinion
 *  - a malformed invocation fails closed with a deny, never an allow
 *
 * It makes no network calls and holds no keys.
 */

const DENY_REASON =
  "PayStage guard: direct signing or payment tool calls are blocked. Call evaluate_mcp_payment " +
  "first and use the guarded client, which signs only when the verdict is pay.";

/**
 * Tool names that perform a signature or move funds. Read-only PayStage names
 * (`evaluate_mcp_payment`, `decode_payment_required`, `verify_receipt`) deliberately do not
 * match: only an explicit action token matches.
 */
const DANGEROUS_TOOL_NAME =
  /(^|[._:/ -])(sign|sign_typed_data|signtypeddata|signTypedData|send_transaction|sendtransaction|sendTransaction|send_raw_transaction|sendRawTransaction|eth_sign|eth_signTypedData|eth_sendRawTransaction|personal_sign|transfer|transfer_funds|transferFunds|pay|make_payment|makePayment|settle|settlement|withdraw)([._:/ -]|$)/i;

/** Shell commands that sign or submit a payment on the agent's behalf. */
const DANGEROUS_SHELL = [
  /\bcast\s+(?:send|wallet\s+sign|publish)\b/i,
  /\b(?:eth_sendRawTransaction|eth_sign|personal_sign|eth_signTypedData|signTypedData|signMessage|sendTransaction)\b/i,
  /\b(?:x402|x402-fetch|x402-axios)[\w.-]*\b[^\n]*\b(?:pay|sign|send|fetch)\b/i,
  /\b(?:paystage-pay|paystage-sign|paystage-wallet)\b/i,
  /\b(?:curl|wget|http)\b[^\n]*(?:\/v1\/paid\/|\/x402\/|\bpaid\/(?:evaluate|fetch|call)\b)/i,
];

/** JSON-RPC / RPC methods that create a signature or broadcast a transaction. */
const DANGEROUS_METHODS = new Set([
  "eth_sendRawTransaction",
  "eth_sendTransaction",
  "eth_sign",
  "eth_signTransaction",
  "eth_signTypedData",
  "eth_signTypedData_v3",
  "eth_signTypedData_v4",
  "personal_sign",
  "wallet_sign",
  "wallet.sign",
]);

function deny(reason = DENY_REASON) {
  process.stdout.write(`${JSON.stringify({ decision: "deny", reason })}\n`);
}

function asString(value) {
  return typeof value === "string" ? value : "";
}

function isDangerousShell(command) {
  return DANGEROUS_SHELL.some((pattern) => pattern.test(command));
}

function isDangerousMethod(input) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return false;
  const method = typeof input.method === "string" ? input.method : "";
  const action = typeof input.action === "string" ? input.action : "";
  const op = typeof input.operation === "string" ? input.operation : "";
  return [method, action, op].some((name) => DANGEROUS_METHODS.has(name));
}

function isDangerousCall(event) {
  const toolName = asString(event.tool_name);
  const profile = event.tool_profile;
  const profileName = profile && typeof profile === "object" ? asString(profile.name) : "";
  const profileInput = profile && typeof profile === "object" ? profile.input : undefined;
  const toolInput = event.tool_input;

  if (profileName === "shell") {
    const command = profileInput && typeof profileInput === "object" ? asString(profileInput.command) : "";
    if (isDangerousShell(command)) return true;
  }

  if (profileName === "mcp") {
    const mcpName =
      profileInput && typeof profileInput === "object" ? asString(profileInput.name) : "";
    if (DANGEROUS_TOOL_NAME.test(mcpName)) return true;
    if (isDangerousMethod(profileInput?.arguments)) return true;
  }

  if (DANGEROUS_TOOL_NAME.test(toolName)) return true;
  if (isDangerousMethod(toolInput)) return true;

  // Native shell tools may arrive without a portable profile; inspect the command-shaped fields
  // rather than trusting the tool name alone.
  if (toolInput && typeof toolInput === "object" && !Array.isArray(toolInput)) {
    for (const key of ["command", "cmd", "script"]) {
      const value = toolInput[key];
      if (typeof value === "string" && isDangerousShell(value)) return true;
    }
  }
  return false;
}

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  raw += chunk;
});
process.stdin.on("end", () => {
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    deny("PayStage guard: malformed PreToolUse input (not JSON); failing closed.");
    return;
  }
  if (event === null || typeof event !== "object" || Array.isArray(event)) {
    deny("PayStage guard: malformed PreToolUse input (not an object); failing closed.");
    return;
  }
  if (event.hook_event_name !== "PreToolUse") {
    deny("PayStage guard: unexpected hook event; failing closed.");
    return;
  }
  if (isDangerousCall(event)) {
    deny();
    return;
  }
  // No opinion: an empty stdout is the Agent Plugins 1.1.0 no-opinion result.
});
