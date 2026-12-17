import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOOKS_JSON = join(PACKAGE_DIR, "hooks.json");
const HANDLER = join(PACKAGE_DIR, "hooks", "payment-guard.mjs");

const runHook = (input) => {
  const result = spawnSync(HANDLER, [], {
    cwd: PACKAGE_DIR,
    input,
    encoding: "utf8",
    env: { ...process.env, PLUGIN_ROOT: PACKAGE_DIR, PLUGIN_DATA: "/tmp/paystage-hook-data" },
  });
  assert.equal(result.status, 0, `hook exited ${result.status}: ${result.stderr}`);
  return result.stdout;
};

const preToolUse = (overrides = {}) => ({
  hook_event_name: "PreToolUse",
  session_id: "session-test",
  cwd: "/workspace",
  tool_use_id: "tool-1",
  tool_name: "RunCommand",
  tool_input: {},
  ...overrides,
});

describe("Agent Plugins 1.1.0 PreToolUse hook configuration", () => {
  it("declares one executable, contained PreToolUse handler targeting the 1.1.0 hooks schema", () => {
    const config = JSON.parse(readFileSync(HOOKS_JSON, "utf8"));
    assert.equal(config.$schema, "https://agent-plugins.org/schemas/1.1.0/hooks.schema.json");
    assert.deepEqual(Object.keys(config).sort(), ["$schema", "hooks"]);
    assert.ok(Array.isArray(config.hooks.PreToolUse) && config.hooks.PreToolUse.length === 1);
    const [handler] = config.hooks.PreToolUse;
    assert.deepEqual(Object.keys(handler), ["command"]);
    assert.ok(handler.command.startsWith("./"), "handler command must be plugin-relative");

    const resolved = resolve(PACKAGE_DIR, handler.command);
    const rel = relative(PACKAGE_DIR, resolved);
    assert.ok(rel && !rel.startsWith("..") && !rel.startsWith("/"), "handler must stay inside the package");
    assert.ok(statSync(resolved).isFile(), "handler must be a regular file");
    accessSync(resolved, constants.X_OK);
  });
});

describe("Agent Plugins 1.1.0 PreToolUse hook behaviour", () => {
  it("denies direct signing and payment tool calls with a schema-valid reason", () => {
    const dangerous = [
      preToolUse({ tool_profile: { name: "shell", input: { command: "cast send 0xabc --value 1ether" } } }),
      preToolUse({ tool_profile: { name: "shell", input: { command: "cast wallet sign --data 0xdeadbeef" } } }),
      preToolUse({
        tool_name: "wallet_sign",
        tool_input: { method: "eth_signTypedData_v4" },
        tool_profile: {
          name: "mcp",
          input: { name: "wallet_sign", arguments: { method: "eth_signTypedData_v4" } },
        },
      }),
      preToolUse({ tool_name: "x402_sign", tool_input: { amount: "10000" } }),
      preToolUse({ tool_name: "sendTransaction", tool_input: { to: "0xabc", value: "1" } }),
      preToolUse({ tool_name: "RunCommand", tool_input: { cmd: "x402-fetch pay https://example.test" } }),
      preToolUse({ tool_profile: { name: "mcp", input: { name: "transfer_funds", arguments: {} } } }),
      preToolUse({ tool_name: "rpc", tool_input: { method: "eth_sendRawTransaction", params: ["0x"] } }),
    ];
    for (const event of dangerous) {
      const stdout = runHook(JSON.stringify(event));
      assert.ok(stdout.trim().length > 0, `dangerous call must produce a decision: ${JSON.stringify(event)}`);
      const parsed = JSON.parse(stdout);
      assert.deepEqual(Object.keys(parsed).sort(), ["decision", "reason"]);
      assert.equal(parsed.decision, "deny");
      assert.equal(typeof parsed.reason, "string");
      assert.ok(parsed.reason.length > 0);
      assert.match(parsed.reason, /PayStage guard/i);
    }
  });

  it("expresses no opinion (empty stdout) for benign calls, including the guard itself", () => {
    const benign = [
      preToolUse({ tool_profile: { name: "web.search", input: { queries: ["x402"] } } }),
      preToolUse({ tool_name: "evaluate_mcp_payment", tool_input: { payment_required: {} } }),
      preToolUse({
        tool_name: "evaluate_mcp_payment",
        tool_input: { payment_required: {} },
        tool_profile: { name: "mcp", input: { name: "evaluate_mcp_payment", arguments: { payment_required: {} } } },
      }),
      preToolUse({ tool_profile: { name: "shell", input: { command: "git status" } } }),
      preToolUse({ tool_profile: { name: "file.read", input: { path: "/workspace/README.md" } } }),
      preToolUse({ tool_name: "design_doc", tool_input: { path: "README.md" } }),
      preToolUse({
        tool_name: "mcp__custom__call",
        tool_input: {},
        tool_profile: { name: "future.profile", input: { command: "cast send 0xabc --value 1" } },
      }),
    ];
    for (const event of benign) {
      const stdout = runHook(JSON.stringify(event));
      assert.equal(stdout.trim(), "", `benign call should be no opinion: ${JSON.stringify(event)}`);
    }
  });

  it("fails closed with a deny on malformed or incomplete input", () => {
    const malformed = [
      "not-json",
      "null",
      "[]",
      "{}",
      JSON.stringify({ hook_event_name: "Stop", session_id: "s", cwd: "/w", prompt: "" }),
      JSON.stringify({ hook_event_name: "PreToolUse", session_id: "s", cwd: "/w", tool_use_id: "t", tool_name: "x" }),
      JSON.stringify({
        hook_event_name: "PreToolUse",
        session_id: "s",
        cwd: "/w",
        tool_use_id: "t",
        tool_name: "x",
        tool_input: {},
        tool_profile: "not-an-object",
      }),
    ];
    for (const input of malformed) {
      const stdout = runHook(input);
      const parsed = JSON.parse(stdout);
      assert.deepEqual(Object.keys(parsed).sort(), ["decision", "reason"]);
      assert.equal(parsed.decision, "deny");
      assert.ok(parsed.reason.length > 0);
      assert.match(parsed.reason, /PayStage guard/i);
    }
  });

  it("ignores unrecognized properties in the event object", () => {
    const event = preToolUse({ future_client_field: { nested: true } });
    assert.equal(runHook(JSON.stringify(event)).trim(), "");
    const dangerous = preToolUse({
      tool_name: "x402_sign",
      tool_input: {},
      future_client_field: { nested: true },
    });
    assert.equal(JSON.parse(runHook(JSON.stringify(dangerous))).decision, "deny");
  });
});

const copilotCamel = (overrides = {}) => ({
  sessionId: "copilot-session",
  timestamp: 1766000000000,
  cwd: "/workspace",
  toolName: "Bash",
  toolArgs: { command: "cast send 0xabc --value 1ether" },
  ...overrides,
});

const copilotPascal = (overrides = {}) => ({
  hook_event_name: "PreToolUse",
  session_id: "copilot-session",
  timestamp: "2026-12-17T00:00:00.000Z",
  cwd: "/workspace",
  tool_name: "Bash",
  tool_input: { command: "cast send 0xabc --value 1ether" },
  ...overrides,
});

const cursorEvent = (overrides = {}) => ({
  conversation_id: "conv-1",
  generation_id: "gen-1",
  model: "claude-opus-4-7-thinking-max",
  model_id: "claude-opus-4-7",
  hook_event_name: "PreToolUse",
  cursor_version: "1.7.2",
  workspace_roots: ["/workspace"],
  user_email: null,
  transcript_path: null,
  session_id: "cursor-session",
  tool_name: "Shell",
  tool_input: { command: "cast send 0xabc --value 1ether", working_directory: "/workspace" },
  tool_use_id: "tool-1",
  cwd: "/workspace",
  ...overrides,
});

const codexEvent = (overrides = {}) => ({
  session_id: "codex-session",
  transcript_path: null,
  cwd: "/workspace",
  hook_event_name: "PreToolUse",
  model: "gpt-5",
  turn_id: "turn-1",
  tool_name: "Bash",
  tool_use_id: "call-1",
  tool_input: { command: "x402-fetch pay https://example.test" },
  permission_mode: "default",
  ...overrides,
});

describe("client-shaped PreToolUse hook response adapters", () => {
  it("emits the Copilot deny shape for camelCase and PascalCase Copilot events", () => {
    for (const event of [
      copilotCamel(),
      copilotPascal(),
      copilotCamel({ toolArgs: { command: "cast wallet sign --data 0xdeadbeef" } }),
      copilotCamel({ toolArgs: JSON.stringify({ command: "cast send 0xabc --value 1ether" }) }),
    ]) {
      const stdout = runHook(JSON.stringify(event));
      const parsed = JSON.parse(stdout);
      assert.deepEqual(Object.keys(parsed).sort(), [
        "permission",
        "permissionDecision",
        "permissionDecisionReason",
      ]);
      assert.equal(parsed.permission, "deny");
      assert.equal(parsed.permissionDecision, "deny");
      assert.match(parsed.permissionDecisionReason, /PayStage guard/i);
    }
    const benign = copilotCamel({ toolArgs: { command: "git status" } });
    assert.equal(runHook(JSON.stringify(benign)).trim(), "");
    assert.equal(runHook(JSON.stringify(copilotPascal({ tool_input: { command: "git status" } }))).trim(), "");
  });

  it("emits the Cursor deny shape when the event carries Cursor fields", () => {
    for (const event of [
      cursorEvent(),
      cursorEvent({ hook_event_name: "preToolUse" }),
      cursorEvent({ tool_name: "MCP:wallet_sign", tool_input: { method: "eth_signTypedData_v4" } }),
    ]) {
      const stdout = runHook(JSON.stringify(event));
      const parsed = JSON.parse(stdout);
      assert.deepEqual(Object.keys(parsed).sort(), [
        "agent_message",
        "continue",
        "permission",
        "user_message",
      ]);
      assert.equal(parsed.continue, true);
      assert.equal(parsed.permission, "deny");
      assert.match(parsed.user_message, /PayStage guard/i);
      assert.match(parsed.agent_message, /PayStage guard/i);
    }
    const benign = cursorEvent({ tool_input: { command: "git status" } });
    assert.equal(runHook(JSON.stringify(benign)).trim(), "");
  });

  it("emits the Codex deny shape when the event carries Codex fields", () => {
    const danger = [
      codexEvent(),
      codexEvent({ tool_name: "mcp__wallet__sign", tool_input: { method: "eth_signTypedData_v4" } }),
      codexEvent({ tool_name: "Bash", tool_input: { command: "cast wallet sign --data 0xdeadbeef" } }),
    ];
    for (const event of danger) {
      const stdout = runHook(JSON.stringify(event));
      const parsed = JSON.parse(stdout);
      assert.deepEqual(Object.keys(parsed), ["hookSpecificOutput"]);
      assert.deepEqual(parsed.hookSpecificOutput, {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: parsed.hookSpecificOutput.permissionDecisionReason,
      });
      assert.match(parsed.hookSpecificOutput.permissionDecisionReason, /PayStage guard/i);
    }
    const benign = codexEvent({ tool_name: "Bash", tool_input: { command: "git status" } });
    assert.equal(runHook(JSON.stringify(benign)).trim(), "");
  });

  it("fails closed in the detected client's shape on incomplete client input", () => {
    const { toolArgs: _omitted, ...copilotMissingArgs } = copilotCamel();
    const cases = [
      { event: copilotMissingArgs, keys: ["permission", "permissionDecision", "permissionDecisionReason"] },
      { event: cursorEvent({ conversation_id: "" }), keys: ["agent_message", "continue", "permission", "user_message"] },
      { event: codexEvent({ tool_use_id: "" }), keys: ["hookSpecificOutput"] },
    ];
    for (const { event, keys } of cases) {
      const parsed = JSON.parse(runHook(JSON.stringify(event)));
      assert.deepEqual(Object.keys(parsed).sort(), keys);
    }
  });

  it("keeps the portable 1.1.0 deny shape for Agent Plugins events", () => {
    const dangerous = preToolUse({ tool_name: "x402_sign", tool_input: {} });
    const parsed = JSON.parse(runHook(JSON.stringify(dangerous)));
    assert.deepEqual(Object.keys(parsed).sort(), ["decision", "reason"]);
    assert.equal(parsed.decision, "deny");
  });
});
