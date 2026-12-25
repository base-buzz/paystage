#!/usr/bin/env node
/**
 * Agent Plugins 1.1.0 `PreToolUse` deny hook for the PayStage skill.
 *
 * The skill tells an agent to call `evaluate_mcp_payment` before any signature. This hook is a
 * dependency-free second layer for the Agent Plugins 1.1.0 `PreToolUse` contract: it returns
 * `deny` for direct signing/payment tool calls before they execute, and expresses no opinion on
 * every other call so the client keeps its normal permission flow.
 *
 * Hook contract (Agent Plugins 1.1.0 §7.3.3 / §7.3.6):
 *  - read one PreToolUse JSON object from stdin
 *  - exit 0 with `{"decision":"deny","reason":...}` to block, or with empty stdout for no opinion
 *  - fail closed with a deny on malformed input, never an allow
 *  - ignore unrecognized properties, and treat an unrecognized `tool_profile.name` as opaque
 *
 * Client reach: only Google Antigravity's docs name the 1.1.0 portable `hooks.json`, so that
 * schema is claimed for Antigravity only until another client's loader is proven. The other
 * clients that list hooks run them in their own files and read their own response fields, so
 * this handler adapts its deny shape when the event carries that client's field names:
 *  - Cursor: `{"continue":true,"permission":"deny","user_message":...,"agent_message":...}`
 *  - Copilot: `{"permission":"deny","permissionDecision":"deny","permissionDecisionReason":...}`
 *  - Codex: `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny",
 *    "permissionDecisionReason":...}}`
 *  - Kiro: `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny",
 *    "permissionDecisionReason":...}}` on stdout, the reason on stderr, and exit 2. Kiro's PreToolUse
 *    event has no `tool_use_id` and its IDE blocks on any non-zero exit while the CLI blocks on exit 2
 *    (and 3.4+ reads hookSpecificOutput.permissionDecision); a top-level `{"decision":"deny"}` at exit 0
 *    is ignored, so this adapter never emits only that shape (#1730, R662).
 * Kiro's hook *file* schema is still its own (trigger/matcher/action): this is a response adapter, not
 * a claim that the 1.1.0 hooks.json is portable to Kiro.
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

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function hasAny(value, keys) {
  return keys.some((key) => hasOwn(value, key));
}

/**
 * Identify which client sent the event from its field names. Agent Plugins 1.1.0 events carry
 * `session_id`, `tool_use_id`, `tool_profile` (optional) and PascalCase `PreToolUse`; the client
 * formats add their own distinctive fields.
 */
function detectClient(event) {
  if (!isPlainObject(event)) return "agent-plugins";

  // Cursor: conversation/generation ids and Cursor's own version/workspace fields.
  if (hasAny(event, ["conversation_id", "generation_id", "cursor_version", "workspace_roots"])) {
    return "cursor";
  }
  // Copilot camelCase `preToolUse` input: sessionId / toolName / toolArgs.
  if (hasAny(event, ["sessionId", "toolName", "toolArgs"])) {
    return "copilot";
  }
  // Codex: turn_id and permission_mode are Codex-specific PreToolUse fields.
  if (hasAny(event, ["turn_id", "permission_mode"])) {
    return "codex";
  }
  // Copilot PascalCase `PreToolUse` input carries an ISO timestamp and no tool_use_id.
  if (hasOwn(event, "timestamp") && !hasOwn(event, "tool_use_id") && !hasOwn(event, "tool_profile")) {
    return "copilot";
  }
  // Kiro (#1730, R662): a PreToolUse event with Kiro's fields and no tool_use_id (the 1.1.0 event
  // always carries one). Copilot's timestamp case is handled above; a tool_profile marks the 1.1.0 shape.
  if (
    typeof event.hook_event_name === "string" &&
    event.hook_event_name.toLowerCase() === "pretooluse" &&
    !hasOwn(event, "tool_use_id") &&
    !hasOwn(event, "tool_profile")
  ) {
    return "kiro";
  }
  return "agent-plugins";
}

function deny(reason, client = "agent-plugins") {
  let response;
  if (client === "cursor") {
    response = {
      continue: true,
      permission: "deny",
      user_message: reason,
      agent_message: reason,
    };
  } else if (client === "copilot") {
    // The plugin hooks docs name `permission`; the CLI hooks reference also names
    // `permissionDecision`. Emit both so either loader reads the same deny.
    response = {
      permission: "deny",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    };
  } else if (client === "codex") {
    response = {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      },
    };
  } else if (client === "kiro") {
    // Kiro reads exit 2 + stderr in the IDE and CLI, and (CLI 3.4+) hookSpecificOutput.permissionDecision.
    // Emit all three: the JSON on stdout, the reason on stderr, and exit 2. A top-level 1.1.0 decision at
    // exit 0 is not a decision to Kiro and would let the call run.
    response = {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      },
    };
    process.stdout.write(`${JSON.stringify(response)}\n`);
    process.stderr.write(`${reason}\n`);
    process.exitCode = 2;
    return;
  } else {
    response = { decision: "deny", reason };
  }
  process.stdout.write(`${JSON.stringify(response)}\n`);
}

function denyMalformed(detail, client = "agent-plugins") {
  deny(`PayStage guard: malformed PreToolUse input (${detail}); failing closed.`, client);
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

/** Map a client event onto the portable `tool_name` / `tool_input` fields. */
function callFields(event, client) {
  if (client === "copilot" && (hasOwn(event, "toolName") || hasOwn(event, "toolArgs"))) {
    let toolInput = event.toolArgs;
    if (typeof toolInput === "string") {
      const trimmed = toolInput.trim();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          toolInput = JSON.parse(trimmed);
        } catch {
          // Leave it as a string; the string path below still checks shell commands.
        }
      }
    }
    return { toolName: asString(event.toolName), toolInput };
  }
  return { toolName: asString(event.tool_name), toolInput: event.tool_input };
}

function isDangerousCall(event, client) {
  const { toolName, toolInput } = callFields(event, client);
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
  if (typeof toolInput === "string") {
    if (isDangerousShell(toolInput)) return true;
  } else if (isPlainObject(toolInput)) {
    for (const key of ["command", "cmd", "script"]) {
      const value = toolInput[key];
      if (typeof value === "string" && isDangerousShell(value)) return true;
    }
  }
  return false;
}

function validateEvent(event, client) {
  if (!isPlainObject(event)) return "not an object";
  const nonEmptyString = (value) => typeof value === "string" && value.length > 0;

  if (client === "copilot") {
    if (hasAny(event, ["sessionId", "toolName", "toolArgs"])) {
      if (!nonEmptyString(event.sessionId)) return "missing or empty sessionId";
      if (!nonEmptyString(event.cwd)) return "missing or empty cwd";
      if (!nonEmptyString(event.toolName)) return "missing or empty toolName";
      if (!hasOwn(event, "toolArgs")) return "missing toolArgs";
      return null;
    }
    if (typeof event.hook_event_name !== "string" || event.hook_event_name.toLowerCase() !== "pretooluse") {
      return "unexpected hook_event_name";
    }
    for (const field of ["session_id", "cwd", "tool_name"]) {
      if (!nonEmptyString(event[field])) return `missing or empty ${field}`;
    }
    if (!hasOwn(event, "tool_input")) return "missing tool_input";
    return null;
  }

  if (client === "cursor") {
    if (typeof event.hook_event_name !== "string" || event.hook_event_name.toLowerCase() !== "pretooluse") {
      return "unexpected hook_event_name";
    }
    for (const field of ["conversation_id", "cwd", "tool_name"]) {
      if (!nonEmptyString(event[field])) return `missing or empty ${field}`;
    }
    if (!hasOwn(event, "tool_input")) return "missing tool_input";
    return null;
  }

  if (client === "kiro") {
    if (event.hook_event_name !== "PreToolUse") return "unexpected hook_event_name";
    // Kiro's event carries no tool_use_id; requiring one would fail-closed every Kiro call.
    for (const field of ["session_id", "cwd", "tool_name"]) {
      if (!nonEmptyString(event[field])) return `missing or empty ${field}`;
    }
    if (!hasOwn(event, "tool_input")) return "missing tool_input";
    return null;
  }

  if (client === "codex") {
    if (event.hook_event_name !== "PreToolUse") return "unexpected hook_event_name";
    for (const field of ["session_id", "cwd", "tool_use_id", "tool_name"]) {
      if (!nonEmptyString(event[field])) return `missing or empty ${field}`;
    }
    if (!hasOwn(event, "tool_input")) return "missing tool_input";
    return null;
  }

  if (event.hook_event_name !== "PreToolUse") return "unexpected hook_event_name";
  for (const field of ["session_id", "cwd", "tool_use_id", "tool_name"]) {
    if (!nonEmptyString(event[field])) return `missing or empty ${field}`;
  }
  if (!hasOwn(event, "tool_input")) return "missing tool_input";
  if (hasOwn(event, "tool_profile") && !isPlainObject(event.tool_profile)) {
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
  const client = detectClient(event);
  const problem = validateEvent(event, client);
  if (problem) {
    denyMalformed(problem, client);
    return;
  }
  if (isDangerousCall(event, client)) {
    deny(DENY_REASON, client);
    return;
  }
  // No opinion: empty stdout is the no-opinion result for every adapter.
});
