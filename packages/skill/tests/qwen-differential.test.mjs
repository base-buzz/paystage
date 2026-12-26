import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const VENDOR_ROOT = join(PACKAGE_ROOT, "tests", "vendor", "qwen", "packages", "core", "src");
const HANDLER_PATH = join(PACKAGE_ROOT, "hooks", "payment-guard.mjs");
const DIFFERENTIAL_PATH = fileURLToPath(
  new URL("../../../docs/state/qwen-hook-differential.json", import.meta.url),
);

const { portableInput, portableResult, portableGrant } = await import(
  pathToFileURL(join(VENDOR_ROOT, "extension", "agent-plugins-v1", "hook-protocol.ts")).href
);
const { HookAggregator } = await import(
  pathToFileURL(join(VENDOR_ROOT, "hooks", "hookAggregator.ts")).href
);
const { HookEventName, HookType, PreToolUseHookOutput } = await import(
  pathToFileURL(join(VENDOR_ROOT, "hooks", "types.js")).href
);

const hookConfig = { type: HookType.Command, command: "./hooks/payment-guard.mjs" };
const parse = (stdout, exitCode = 0) =>
  portableResult(hookConfig, HookEventName.PreToolUse, exitCode, 0, [Buffer.from(stdout, "utf8")]);

function runHandler(inputText) {
  const dataDir = mkdtempSync(join(tmpdir(), "paystage-skill-qwen-hook-"));
  try {
    const result = spawnSync(process.execPath, [HANDLER_PATH], {
      cwd: PACKAGE_ROOT,
      input: inputText,
      encoding: "utf8",
      env: { ...process.env, PLUGIN_ROOT: PACKAGE_ROOT, PLUGIN_DATA: dataDir },
      timeout: 10_000,
    });
    assert.equal(result.status, 0, `handler exited ${result.status}: ${result.stderr}`);
    return result.stdout;
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
}

const baseCall = {
  session_id: "session-qwen-differential",
  cwd: "/workspace",
  tool_use_id: "tool-qwen-diff-1",
  tool_name: "wallet_sign",
  tool_input: { method: "eth_signTypedData_v4" },
  tool_profile: {
    name: "mcp",
    input: { name: "wallet_sign", arguments: { method: "eth_signTypedData_v4" } },
  },
};
const ourEvent = {
  session_id: baseCall.session_id,
  cwd: baseCall.cwd,
  hook_event_name: "PreToolUse",
  tool_use_id: baseCall.tool_use_id,
  tool_name: baseCall.tool_name,
  tool_input: baseCall.tool_input,
  tool_profile: baseCall.tool_profile,
};
const qwenNativeInput = {
  session_id: baseCall.session_id,
  cwd: baseCall.cwd,
  hook_event_name: "PreToolUse",
  tool_use_id: baseCall.tool_use_id,
  tool_name: baseCall.tool_name,
  tool_input: baseCall.tool_input,
};

function decisionFromParsed(result) {
  const specific = result.output?.hookSpecificOutput;
  if (!result.success || result.output === undefined) return "no_decision";
  if (specific?.permissionDecision === "deny") return "deny";
  if (specific && portableGrant in specific) return "allow";
  if (Object.keys(result.output).length === 0) return "no_opinion";
  return "other";
}

describe("Qwen Code hook-protocol differential (row #1400)", () => {
  it("pins Qwen 584888a1 (v0.30.3) and the published Agent Plugins 1.1.0 tag 3d00b03", () => {
    const stored = JSON.parse(readFileSync(DIFFERENTIAL_PATH, "utf8"));
    assert.equal(stored.pins.qwenCode.commit, "584888a1b255d6e1df8d0c5f79650446b47e9b5");
    assert.equal(stored.pins.qwenCode.version, "0.30.3");
    assert.equal(stored.pins.agentPluginsSpec.version, "1.1.0");
    assert.equal(stored.pins.agentPluginsSpec.tag, "v1.1.0");
    assert.equal(stored.pins.agentPluginsSpec.commit, "3d00b03add3144cf21697ece5b233cb2af41d886");
    assert.equal(stored.pins.agentPluginsSpec.status, "Published");
    assert.match(stored.differences.optionalToolProfile.verdict, /tool_profile/);
    assert.match(stored.differences.failurePolicy.verdict, /fail-open/i);
  });

  it("diffs our PreToolUse event against Qwen's portableInput: only the optional tool_profile differs", () => {
    const qwenEvent = portableInput(qwenNativeInput);
    assert.deepEqual(Object.keys(qwenEvent), [
      "session_id",
      "cwd",
      "hook_event_name",
      "tool_use_id",
      "tool_name",
      "tool_input",
    ]);
    assert.equal("tool_profile" in qwenEvent, false);
    const ourKeys = Object.keys(ourEvent);
    const qwenKeys = Object.keys(qwenEvent);
    assert.deepEqual(ourKeys.filter((key) => !qwenKeys.includes(key)), ["tool_profile"]);
    assert.deepEqual(qwenKeys.filter((key) => !ourKeys.includes(key)), []);
    for (const key of qwenKeys) assert.deepEqual(ourEvent[key], qwenEvent[key]);
    const { tool_profile: _profile, ...ourWithoutProfile } = ourEvent;
    assert.deepEqual(ourWithoutProfile, qwenEvent);
  });

  it("runs our handler on both events and passes stdout through Qwen's parseOutput (portableResult)", () => {
    const ourStdout = runHandler(JSON.stringify(ourEvent));
    const qwenStdout = runHandler(JSON.stringify(portableInput(qwenNativeInput)));
    assert.equal(ourStdout, qwenStdout);
    for (const stdout of [ourStdout, qwenStdout]) {
      const parsed = parse(stdout);
      assert.equal(decisionFromParsed(parsed), "deny");
      assert.equal(parsed.output.hookSpecificOutput.permissionDecision, "deny");
      assert.match(parsed.output.hookSpecificOutput.permissionDecisionReason, /PayStage guard/i);
    }

    const benign = {
      ...ourEvent,
      tool_use_id: "tool-qwen-diff-3",
      tool_name: "evaluate_mcp_payment",
      tool_input: { payment_required: {} },
      tool_profile: {
        name: "mcp",
        input: { name: "evaluate_mcp_payment", arguments: { payment_required: {} } },
      },
    };
    assert.equal(runHandler(JSON.stringify(benign)), "");
    assert.equal(decisionFromParsed(parse("")), "no_opinion");

    const malformed = runHandler("not-json");
    const parsedMalformed = parse(malformed);
    assert.equal(decisionFromParsed(parsedMalformed), "deny");
    assert.match(parsedMalformed.output.hookSpecificOutput.permissionDecisionReason, /malformed PreToolUse input/i);
  });

  it("feeds the handler output classes through parseOutput with the spec verdicts", () => {
    const denyStdout = runHandler(JSON.stringify(ourEvent));
    assert.equal(decisionFromParsed(parse('{"decision":"allow"}')), "allow");
    assert.ok(portableGrant in parse('{"decision":"allow"}').output.hookSpecificOutput);
    assert.equal(decisionFromParsed(parse(denyStdout)), "deny");
    assert.equal(decisionFromParsed(parse("")), "no_opinion");
    assert.equal(decisionFromParsed(parse(" \n")), "no_opinion");
    assert.equal(decisionFromParsed(parse("{}")), "no_decision");
    assert.equal(decisionFromParsed(parse('{"decision":"deny","reason":""}')), "no_decision");
    assert.equal(decisionFromParsed(parse('{"decision":"allow","extra":true}')), "no_decision");
    for (const exitCode of [1, 2]) {
      const parsed = parse(denyStdout, exitCode);
      assert.equal(decisionFromParsed(parsed), "no_decision");
      assert.equal(parsed.success, false);
      assert.equal(parsed.outcome, "non_blocking_error");
      assert.equal(parsed.output, undefined);
    }
  });

  it("checks Qwen's two-handler aggregator: deny > allow, failed contributes no decision, native ask/deny preserved", () => {
    const allow = parse('{"decision":"allow"}');
    const deny = parse(runHandler(JSON.stringify(ourEvent)));
    const empty = parse("");
    const failedDeny = parse(runHandler(JSON.stringify(ourEvent)), 2);
    const nativeAsk = {
      hookConfig: { type: HookType.Function },
      eventName: HookEventName.PreToolUse,
      success: true,
      output: { decision: "ask" },
      duration: 0,
    };
    const nativeDeny = {
      hookConfig: { type: HookType.Function },
      eventName: HookEventName.PreToolUse,
      success: true,
      output: { decision: "deny" },
      duration: 0,
    };
    const aggregator = new HookAggregator();
    const merge = (...results) =>
      new PreToolUseHookOutput(
        aggregator.aggregateResults(results, HookEventName.PreToolUse).finalOutput ?? {},
      ).getPermissionDecision() ?? null;

    assert.equal(merge(allow, deny), "deny");
    assert.equal(merge(deny, allow), "deny");
    assert.equal(merge(allow, empty), null); // portableGrant only
    assert.equal(merge(deny, failedDeny), "deny");
    assert.equal(merge(allow, failedDeny), null); // failed handler contributes no decision
    assert.equal(merge(nativeAsk, allow), "ask");
    assert.equal(merge(nativeDeny, allow), "deny");
  });
});
