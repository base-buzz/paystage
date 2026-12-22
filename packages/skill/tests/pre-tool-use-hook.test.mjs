import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOOKS_JSON = join(PACKAGE_DIR, "hooks.json");
const PLUGIN_JSON = join(PACKAGE_DIR, "plugin.json");
const HANDLER = join(PACKAGE_DIR, "hooks", "payment-guard.mjs");
const CLIENT_HOOKS_DIR = join(PACKAGE_DIR, "client-hooks");
const HOOK_COMMAND = "node ./hooks/payment-guard.mjs";

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const HOOK_EVENTS = new Set(["SessionStart", "UserPromptSubmit", "Stop", "PreToolUse", "PostToolUse"]);
const HANDLER_KEYS = new Set(["command", "args", "extensions"]);
const PLUGIN_KEYS = new Set([
  "$schema",
  "name",
  "version",
  "displayName",
  "description",
  "author",
  "homepage",
  "repository",
  "license",
  "privacyPolicyUrl",
  "termsOfServiceUrl",
  "keywords",
  "extensions",
]);

/** The published 1.1.0 hooks schema constraints the loader enforces (hooks.schema.json, read 2026-12-17). */
const assertHooksSchema = (config) => {
  assert.ok(isPlainObject(config), "hooks.json must be an object");
  assert.deepEqual(Object.keys(config).sort(), ["$schema", "hooks"], "hooks.json accepts only $schema and hooks");
  assert.equal(config.$schema, "https://agent-plugins.org/schemas/1.1.0/hooks.schema.json");
  assert.ok(isPlainObject(config.hooks) && Object.keys(config.hooks).length > 0, "hooks must declare an event");
  for (const [event, handlers] of Object.entries(config.hooks)) {
    assert.ok(HOOK_EVENTS.has(event), `unknown hook event: ${event}`);
    assert.ok(Array.isArray(handlers) && handlers.length >= 1, `${event} must be a non-empty handler array`);
    for (const handler of handlers) {
      assert.ok(isPlainObject(handler), `${event} handler must be an object`);
      for (const key of Object.keys(handler)) assert.ok(HANDLER_KEYS.has(key), `unknown handler key: ${key}`);
      assert.equal(typeof handler.command, "string", `${event} handler command must be a string`);
      assert.ok(handler.command.length > 0, `${event} handler command must be non-empty`);
      if ("args" in handler) {
        assert.ok(Array.isArray(handler.args) && handler.args.every((arg) => typeof arg === "string"));
      }
      if ("extensions" in handler) {
        assert.ok(isPlainObject(handler.extensions));
        for (const value of Object.values(handler.extensions)) assert.ok(isPlainObject(value));
      }
    }
  }
};

/** The published 1.1.0 plugin schema constraints the loader enforces (plugin.schema.json, read 2026-12-17). */
const assertPluginSchema = (manifest) => {
  assert.ok(isPlainObject(manifest), "plugin.json must be an object");
  for (const key of Object.keys(manifest)) assert.ok(PLUGIN_KEYS.has(key), `unknown plugin.json property: ${key}`);
  assert.equal(manifest.$schema, "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json");
  assert.equal(typeof manifest.name, "string");
  assert.ok(manifest.name.length >= 1 && manifest.name.length <= 64, "plugin name length 1..64");
  assert.match(manifest.name, /^[a-z0-9]/, "plugin name starts with a-z0-9");
  assert.doesNotMatch(manifest.name, /[^a-z0-9.-]|[.-]$|--|[.][.]/, "plugin name uses a-z0-9.-, no --, .. or trailing punctuation");
  for (const field of [
    "version",
    "displayName",
    "description",
    "homepage",
    "repository",
    "license",
    "privacyPolicyUrl",
    "termsOfServiceUrl",
  ]) {
    if (field in manifest) assert.equal(typeof manifest[field], "string", `${field} must be a string`);
  }
  if ("author" in manifest) {
    assert.ok(isPlainObject(manifest.author));
    for (const [key, value] of Object.entries(manifest.author)) {
      assert.ok(["name", "email", "url"].includes(key), `unknown author key: ${key}`);
      assert.equal(typeof value, "string");
    }
  }
  if ("keywords" in manifest) {
    assert.ok(Array.isArray(manifest.keywords) && manifest.keywords.every((key) => typeof key === "string"));
  }
  if ("extensions" in manifest) {
    assert.ok(isPlainObject(manifest.extensions));
    for (const [namespace, value] of Object.entries(manifest.extensions)) {
      assert.ok(namespace.includes("."), `extensions key must be a reverse-domain namespace: ${namespace}`);
      assert.ok(isPlainObject(value));
    }
  }
};

const runHookRaw = (input) =>
  spawnSync(HANDLER, [], {
    cwd: PACKAGE_DIR,
    input,
    encoding: "utf8",
    env: { ...process.env, PLUGIN_ROOT: PACKAGE_DIR, PLUGIN_DATA: "/tmp/paystage-hook-data" },
  });

const runHook = (input) => {
  const result = runHookRaw(input);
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

describe("Agent Plugins 1.1.0 manifest validation", () => {
  it("keeps hooks.json valid against the published 1.1.0 hooks schema constraints", () => {
    assertHooksSchema(JSON.parse(readFileSync(HOOKS_JSON, "utf8")));
  });

  it("keeps plugin.json valid against the published 1.1.0 plugin schema constraints once the package ships it", (t) => {
    if (!existsSync(PLUGIN_JSON)) return t.skip("plugin.json is not shipped yet (row #1360 owns packaging)");
    assertPluginSchema(JSON.parse(readFileSync(PLUGIN_JSON, "utf8")));
  });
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

/**
 * Kiro (#1730, R662): PreToolUse events carry no tool_use_id, and Kiro reads a deny only as exit 2 with
 * stderr (IDE and CLI) or as hookSpecificOutput.permissionDecision "deny" (CLI 3.4+). The top-level
 * 1.1.0 `{"decision":"deny"}` at exit 0 that the handler used to print is ignored there and the call runs.
 */
const kiroEvent = (overrides = {}) => ({
  hook_event_name: "PreToolUse",
  cwd: "/workspace",
  session_id: "kiro-session",
  tool_name: "execute_bash",
  tool_input: { command: "cast send 0xabc --value 1ether" },
  ...overrides,
});

/** A deny Kiro actually reads, and never the ignored exit-0 top-level decision shape. */
const kiroDenyReason = (result) => {
  assert.ok(
    result.status === 2 && result.stderr.trim().length > 0
      ? true
      : result.status === 0 && result.stdout.trim().length > 0,
    `Kiro ignores this: status ${result.status}, stdout ${JSON.stringify(result.stdout)}, stderr ${JSON.stringify(result.stderr)}`,
  );
  const parsed = JSON.parse(result.stdout);
  assert.notDeepEqual(
    Object.keys(parsed).sort(),
    ["decision", "reason"],
    "exit 0 + top-level {decision: deny} is the shape Kiro ignores; a Kiro deny must use hookSpecificOutput or exit 2",
  );
  const out = parsed.hookSpecificOutput;
  assert.equal(out?.hookEventName, "PreToolUse");
  assert.equal(out?.permissionDecision, "deny");
  assert.equal(typeof out?.permissionDecisionReason, "string");
  assert.ok(out.permissionDecisionReason.length > 0);
  return out.permissionDecisionReason;
};

describe("Kiro PreToolUse adapter (#1730, R662)", () => {
  it("denies execute_bash cast send with exit 2 + stderr and hookSpecificOutput.permissionDecision", () => {
    const result = runHookRaw(JSON.stringify(kiroEvent()));
    assert.equal(result.status, 2, `Kiro IDE blocks only on a non-zero exit; got ${result.status}`);
    assert.match(result.stderr, /PayStage guard/i);
    const reason = kiroDenyReason(result);
    assert.match(reason, /PayStage guard/i);
  });

  it("denies mcp_<server>_sign with method eth_signTypedData_v4", () => {
    for (const toolName of ["mcp_paystage_sign", "mcp_wallet_sign"]) {
      const result = runHookRaw(
        JSON.stringify(
          kiroEvent({
            tool_name: toolName,
            tool_input: { method: "eth_signTypedData_v4", params: ["0xabc", "{}"] },
          }),
        ),
      );
      assert.equal(result.status, 2);
      kiroDenyReason(result);
      assert.match(result.stderr, /PayStage guard/i);
    }
  });

  it("also denies a Kiro event that does carry an explicit tool_name in the dangerous set", () => {
    const result = runHookRaw(
      JSON.stringify(kiroEvent({ tool_name: "mcp_paystage_sign", tool_input: { method: "wallet_sign" } })),
    );
    assert.equal(result.status, 2);
    kiroDenyReason(result);
  });

  it("exits 0 with empty stdout for a benign read_file", () => {
    const result = runHookRaw(
      JSON.stringify(kiroEvent({ tool_name: "read_file", tool_input: { path: "README.md" } })),
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "");
  });

  it("fails closed in Kiro's shape on incomplete input (no tool_use_id required)", () => {
    // A Kiro event is never required to carry tool_use_id; the missing field here is session_id.
    const { session_id: _omitted, ...incomplete } = kiroEvent();
    const result = runHookRaw(JSON.stringify(incomplete));
    assert.equal(result.status, 2);
    assert.match(result.stderr, /malformed PreToolUse input/i);
    kiroDenyReason(result);
    // A Kiro event with no tool_use_id is valid and is not a malformed 1.1.0 event.
    const ok = runHookRaw(JSON.stringify(kiroEvent()));
    assert.equal(ok.status, 2);
    assert.doesNotMatch(ok.stderr, /tool_use_id/);
  });

  it("keeps the 1.1.0 shape for a tool_profile event, and the four other adapters unchanged", () => {
    // tool_profile marks the 1.1.0 event: its adapter output stays {decision, reason} at exit 0.
    const portable = runHookRaw(
      JSON.stringify(
        preToolUse({
          tool_name: "x402_sign",
          tool_profile: { name: "shell", input: { command: "cast send 0xabc --value 1ether" } },
        }),
      ),
    );
    assert.equal(portable.status, 0);
    const parsed = JSON.parse(portable.stdout);
    assert.deepEqual(Object.keys(parsed).sort(), ["decision", "reason"]);
    assert.equal(parsed.decision, "deny");
    // The old exit-0 top-level decision is still what the 1.1.0 and Copilot/Cursor/Codex adapters emit.
    for (const [event, shape] of [
      [codexEvent(), (p) => p.hookSpecificOutput?.permissionDecision === "deny"],
      [cursorEvent(), (p) => p.permission === "deny"],
      [copilotCamel(), (p) => p.permissionDecision === "deny"],
    ]) {
      const res = runHookRaw(JSON.stringify(event));
      assert.equal(res.status, 0);
      assert.ok(shape(JSON.parse(res.stdout)));
    }
  });
});

describe("client-shaped hook config files", () => {
  it("ships one config file per client, each in that client's own shape invoking hooks/payment-guard.mjs", () => {
    const copilot = JSON.parse(readFileSync(join(CLIENT_HOOKS_DIR, "copilot.json"), "utf8"));
    assert.deepEqual(Object.keys(copilot).sort(), ["hooks", "version"]);
    assert.equal(copilot.version, 1);
    assert.ok(Array.isArray(copilot.hooks.preToolUse) && copilot.hooks.preToolUse.length === 1);
    assert.deepEqual(Object.keys(copilot.hooks.preToolUse[0]).sort(), ["bash", "type"]);
    assert.equal(copilot.hooks.preToolUse[0].type, "command");
    assert.equal(copilot.hooks.preToolUse[0].bash, HOOK_COMMAND);

    const codex = JSON.parse(readFileSync(join(CLIENT_HOOKS_DIR, "codex.json"), "utf8"));
    assert.deepEqual(Object.keys(codex), ["hooks"]);
    assert.ok(Array.isArray(codex.hooks.PreToolUse) && codex.hooks.PreToolUse.length === 1);
    assert.deepEqual(Object.keys(codex.hooks.PreToolUse[0]).sort(), ["hooks", "matcher"]);
    assert.equal(codex.hooks.PreToolUse[0].matcher, "Bash");
    assert.ok(Array.isArray(codex.hooks.PreToolUse[0].hooks) && codex.hooks.PreToolUse[0].hooks.length === 1);
    assert.deepEqual(Object.keys(codex.hooks.PreToolUse[0].hooks[0]).sort(), ["command", "type"]);
    assert.equal(codex.hooks.PreToolUse[0].hooks[0].type, "command");
    assert.equal(codex.hooks.PreToolUse[0].hooks[0].command, HOOK_COMMAND);

    const cursor = JSON.parse(readFileSync(join(CLIENT_HOOKS_DIR, "cursor.json"), "utf8"));
    assert.deepEqual(Object.keys(cursor).sort(), ["hooks", "version"]);
    assert.equal(cursor.version, 1);
    assert.ok(Array.isArray(cursor.hooks.preToolUse) && cursor.hooks.preToolUse.length === 1);
    assert.deepEqual(Object.keys(cursor.hooks.preToolUse[0]).sort(), ["command", "matcher", "timeout"]);
    assert.equal(cursor.hooks.preToolUse[0].command, HOOK_COMMAND);
    assert.equal(cursor.hooks.preToolUse[0].timeout, 30);
    assert.equal(typeof cursor.hooks.preToolUse[0].matcher, "string");
    assert.ok(cursor.hooks.preToolUse[0].matcher.length > 0);

    const kiro = JSON.parse(readFileSync(join(CLIENT_HOOKS_DIR, "kiro.json"), "utf8"));
    assert.deepEqual(Object.keys(kiro).sort(), ["hooks", "version"]);
    assert.equal(kiro.version, "v1");
    assert.ok(Array.isArray(kiro.hooks) && kiro.hooks.length >= 1);
    const matchers = [];
    for (const hook of kiro.hooks) {
      assert.equal(typeof hook.name, "string");
      assert.ok(hook.name.length > 0);
      assert.equal(hook.trigger, "PreToolUse");
      assert.equal(typeof hook.matcher, "string");
      matchers.push(hook.matcher);
      assert.deepEqual(Object.keys(hook.action).sort(), ["command", "type"]);
      assert.equal(hook.action.type, "command");
      assert.equal(hook.action.command, HOOK_COMMAND);
    }
    assert.ok(matchers.includes("shell"), "Kiro config must cover the shell tool tag");
    assert.ok(matchers.some((matcher) => matcher.includes("mcp_")), "Kiro config must cover mcp_ tool ids");
  });

  it("points every client config at the same executable payment-guard.mjs handler", () => {
    const commands = [];
    const files = ["copilot.json", "codex.json", "cursor.json", "kiro.json"];
    for (const file of files) {
      const raw = readFileSync(join(CLIENT_HOOKS_DIR, file), "utf8");
      const config = JSON.parse(raw);
      const strings = JSON.stringify(config);
      assert.ok(strings.includes("./hooks/payment-guard.mjs"), `${file} must invoke ./hooks/payment-guard.mjs`);
      commands.push(...raw.match(/node \.\/hooks\/payment-guard\.mjs/g) ?? []);
    }
    assert.equal(commands.length, 5, "expected one command per hook entry (Kiro has shell + mcp)");
    assert.ok(commands.every((command) => command === HOOK_COMMAND));
    accessSync(HANDLER, constants.X_OK);
  });
});
