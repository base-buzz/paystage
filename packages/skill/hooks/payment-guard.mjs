#!/usr/bin/env node
/**
 * Agent Plugins 1.1.0 `PreToolUse` deny hook for the PayStage skill.
 *
 * The skill tells an agent to call `evaluate_mcp_payment` before any signature. This hook is a
 * dependency-free draft second layer for clients that support Agent Plugins hooks: it returns
 * `deny` for direct signing/payment tool calls before they execute, and expresses no opinion on
 * every other call so the client keeps its normal permission flow.
 *
 * Hook contract (Agent Plugins 1.1.0 §7.3.3 / §7.3.6):
 *  - read one PreToolUse JSON object from stdin
 *  - exit 0 with `{"decision":"deny","reason":...}` to block, or with empty stdout for no opinion
 *  - fail closed with a deny on malformed input, never an allow
 *  - ignore unrecognized properties, and treat an unrecognized `tool_profile.name` as opaque
 *
 * It makes no network calls, holds no keys and has no dependencies.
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

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asString(value) {
  return typeof value === "string" ? value : "";
}

function deny(reason) {
  process.stdout.write(`${JSON.stringify({ decision: "deny", reason })}\n`);
}

function denyMalformed(detail) {
  deny(`PayStage guard: malformed PreToolUse input (${detail}); failing closed.`);
}

function isDangerousShell(command) {
  return DANGEROUS_SHELL.some((pattern) => pattern.test(command));
}

function isDangerousMethod(input) {
  if (!isPlainObject(input)) return false;
  return [input.method, input.action, input.operation].some(
    (name) => typeof name === "string" && DANGEROUS_METHODS.has(name),
  );
}

function isDangerousCall(event) {
  const toolName = asString(event.tool_name);
  const toolInput = event.tool_input;
  const profile = isPlainObject(event.tool_profile) ? event.tool_profile : null;
  const profileName = profile ? asString(profile.name) : "";
  const profileInput = profile && isPlainObject(profile.input) ? profile.input : undefined;

  // Unknown profile names are opaque (§7.3.6): only the recognized portable profiles carry meaning.
  if (profileName === "shell") {
    const command = profileInput ? asString(profileInput.command) : "";
    if (isDangerousShell(command)) return true;
  }

  if (profileName === "mcp") {
    const mcpName = profileInput ? asString(profileInput.name) : "";
    if (DANGEROUS_TOOL_NAME.test(mcpName)) return true;
    if (profileInput && isDangerousMethod(profileInput.arguments)) return true;
  }

  if (DANGEROUS_TOOL_NAME.test(toolName)) return true;
  if (isDangerousMethod(toolInput)) return true;

  // Native shell tools may arrive without a portable profile; inspect command-shaped fields
  // rather than trusting the tool name alone.
  if (isPlainObject(toolInput)) {
    for (const key of ["command", "cmd", "script"]) {
      const value = toolInput[key];
      if (typeof value === "string" && isDangerousShell(value)) return true;
    }
  }
  return false;
}

function validateEvent(event) {
  if (!isPlainObject(event)) return "not an object";
  if (event.hook_event_name !== "PreToolUse") return "unexpected hook_event_name";
  for (const field of ["session_id", "cwd", "tool_use_id", "tool_name"]) {
    if (typeof event[field] !== "string" || event[field].length === 0) {
      return `missing or empty ${field}`;
    }
  }
  if (!Object.prototype.hasOwnProperty.call(event, "tool_input")) return "missing tool_input";
  if (Object.prototype.hasOwnProperty.call(event, "tool_profile") && !isPlainObject(event.tool_profile)) {
    return "tool_profile is not an object";
  }
  return null;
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
    denyMalformed("not JSON");
    return;
  }
  const problem = validateEvent(event);
  if (problem) {
    denyMalformed(problem);
    return;
  }
  if (isDangerousCall(event)) {
    deny(DENY_REASON);
    return;
  }
  // No opinion: empty stdout is the Agent Plugins 1.1.0 no-opinion result.
});
