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
