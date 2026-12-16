import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";

import {
  SKILL_PACKAGE_DIR,
  SUPPORTED_MCP_TRANSPORTS,
  discoverSkills,
  evaluatePlugin,
  loadSchema,
  resolveSchemaRef,
  validateAgainstSchema,
  validateHooksConfig,
  validateMcpConfig,
  validatePackageManifest,
  validatePluginManifest,
  validatePluginName,
  validateSkillText,
} from "../../../scripts/check-agent-plugin.mjs";
import {
  DECISIONS,
  GUARD_TOOL,
  createConformantClient,
  createHttpGuard,
  parseGuardVerdict,
} from "./conformant-client.mjs";

const readJson = (relative) => JSON.parse(readFileSync(join(SKILL_PACKAGE_DIR, relative), "utf8"));
const readText = (relative) => readFileSync(join(SKILL_PACKAGE_DIR, relative), "utf8");
const tempDirs = [];
const makeTemp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

async function withServer(handler, fn) {
  const server = createServer(handler);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}/v1/evaluate_mcp_payment`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function indexOf(events, type) {
  return events.findIndex((event) => event.type === type);
}

describe("Layer A — Agent Plugins 1.1.0 package conformance", () => {
  it("the package passes the full check (manifest, skills, mcp, hooks, package files)", () => {
    const result = evaluatePlugin(SKILL_PACKAGE_DIR);
    assert.deepEqual(result.problems, []);
    assert.equal(result.ok, true);
    assert.equal(result.details.pluginName, "paystage");
    assert.equal(result.details.pluginVersion, "1.1.0");
    assert.deepEqual(result.details.mcpTransports, ["streamable-http"]);
    assert.deepEqual(result.details.skills, [
      "paystage-author-policy",
      "paystage-decode-challenge",
      "paystage-evaluate-payment",
      "paystage-verify-receipt",
    ]);
    assert.deepEqual(result.details.hookHandlers, ["PreToolUse:./hooks/payment-guard.mjs"]);
  });

  it("plugin.json validates against 1.1.0 and is compatible with the superseded 1.0.0 schema", () => {
    const manifest = readJson("plugin.json");
    assert.equal(manifest.$schema, "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json");
    assert.equal(
      validateAgainstSchema(loadSchema("1.1.0", "plugin"), manifest).length,
      0,
      "validates against the 1.1.0 schema",
    );
    const projected = { ...manifest, $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json" };
    assert.equal(
      validateAgainstSchema(loadSchema("1.0.0", "plugin"), projected).length,
      0,
      "validates against the 1.0.0 schema when only $schema is re-pointed",
    );
    assert.deepEqual(validatePluginName(manifest.name), []);
  });

  it("rejects every invalid §5.5 plugin name and accepts the valid examples", () => {
    const invalid = [
      "",
      "My-Plugin",
      "-start",
      "end-",
      "has--double",
      "too.many..dots",
      "under_score",
      "space name",
      "a".repeat(65),
      ".leading",
      "trailing.",
    ];
    for (const name of invalid) {
      assert.notDeepEqual(validatePluginName(name), [], `expected ${JSON.stringify(name)} to fail`);
    }
    for (const name of ["a", "my-plugin", "acme.tools", "lint3r", "a".repeat(64), "a.b-c9"]) {
      assert.deepEqual(validatePluginName(name), [], `expected ${JSON.stringify(name)} to pass`);
    }
  });

  it("rejects plugin.json schema violations (missing fields, unknown fields, wrong types)", () => {
    const manifest = readJson("plugin.json");
    const cases = [
      [{ ...manifest, name: undefined }, "missing name"],
      [{ ...manifest, $schema: undefined }, "missing $schema"],
      [{ ...manifest, $schema: "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json", extra: true }, "closed schema"],
      [{ ...manifest, keywords: "not-an-array" }, "keywords type"],
      [{ ...manifest, author: { name: "PayStage", role: "owner" } }, "author closed object"],
      [{ ...manifest, name: "Has--Double" }, "name constraints"],
    ];
    for (const [doc, label] of cases) {
      assert.notDeepEqual(validatePluginManifest(doc).problems, [], label);
    }
    const unknownVersion = validatePluginManifest({
      ...manifest,
      $schema: "https://agent-plugins.org/schemas/9.9.9/plugin.schema.json",
    });
    assert.ok(unknownVersion.problems.some((problem) => problem.includes("unsupported")));
  });

  it("mcp.json has one supported transport and rejects invalid transport/URL/header/path shapes", () => {
    const mcp = readJson("mcp.json");
    assert.deepEqual(validateMcpConfig(mcp, "1.1.0", SKILL_PACKAGE_DIR).problems, []);
    assert.deepEqual([...new Set(SUPPORTED_MCP_TRANSPORTS)], ["stdio", "streamable-http"]);

    const base = { $schema: mcp.$schema };
    const badCases = [
      [{ ...base, mcpServers: {} }, "no servers"],
      [{ ...base, mcpServers: { x: { type: "sse", url: "https://example.com/sse" } } }, "legacy sse unsupported"],
      [
        {
          ...base,
          mcpServers: {
            a: { type: "streamable-http", url: "https://example.com/mcp" },
            b: { type: "stdio", command: "node" },
          },
        },
        "two transports",
      ],
      [{ ...base, mcpServers: { x: { type: "streamable-http", url: "http://example.com/mcp" } } }, "http remote"],
      [{ ...base, mcpServers: { x: { type: "streamable-http", url: "https://example.com/mcp#frag" } } }, "url fragment"],
      [
        {
          ...base,
          mcpServers: { x: { type: "streamable-http", url: "https://example.com/mcp", headers: { "X-A": "1", "x-a": "2" } } },
        },
        "duplicate header casing",
      ],
      [{ ...base, mcpServers: { x: { type: "stdio", command: "../outside" } } }, "command containment"],
      [{ ...base, mcpServers: { x: { type: "stdio", command: "node", env: { PLUGIN_ROOT: "/x" } } } }, "reserved env"],
      [{ ...base, mcpServers: { x: { type: "stdio", command: "node", cwd: "relative" } } }, "cwd form"],
    ];
    for (const [doc, label] of badCases) {
      assert.notDeepEqual(validateMcpConfig(doc, "1.1.0", SKILL_PACKAGE_DIR).problems, [], label);
    }
    const versionMismatch = validateMcpConfig(
      { ...mcp, $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json" },
      "1.1.0",
      SKILL_PACKAGE_DIR,
    );
    assert.ok(versionMismatch.problems.some((problem) => problem.includes("match")));
  });

  it("every SKILL.md conforms to the Agent Skills spec; invalid skill fixtures fail", () => {
    const valid = (name, description = "Use this when testing a conformance fixture.") =>
      `---\nname: ${name}\ndescription: ${description}\n---\n\n# Body\n`;
    assert.deepEqual(validateSkillText(valid("paystage-test"), { directoryName: "paystage-test" }).problems, []);

    const invalid = [
      ["# no frontmatter", { directoryName: "x" }],
      ["---\nname: x\n---\n\n# body\n", { directoryName: "x" }],
      ["---\nname: x\ndescription: \n---\n\n# body\n", { directoryName: "x" }],
      [`---\nname: x\ndescription: ${"a".repeat(1025)}\n---\n\n# body\n`, { directoryName: "x" }],
      [valid("X-Upper"), { directoryName: "X-Upper" }],
      [valid("-leading"), { directoryName: "-leading" }],
      [valid("double--hyphen"), { directoryName: "double--hyphen" }],
      [valid("paystage-name"), { directoryName: "different-dir" }],
      ["---\nname: x\ndescription: ok\ncompatibility: " + "b".repeat(501) + "\n---\n\n# body\n", { directoryName: "x" }],
      ["---\nname: x\ndescription: ok\nmetadata:\n  version: 1\n---\n\n# body\n", { directoryName: "x" }],
    ];
    for (const [text, options] of invalid) {
      assert.notDeepEqual(validateSkillText(text, options).problems, [], JSON.stringify(text.slice(0, 40)));
    }
    assert.deepEqual(
      validateSkillText("---\nname: x\ndescription: ok\nmetadata:\n  author: paystage\n---\n\n# body\n", {
        directoryName: "x",
      }).problems,
      [],
    );

    for (const skill of discoverSkills(join(SKILL_PACKAGE_DIR, "skills")).skills) {
      const result = validateSkillText(readFileSync(skill.skillPath, "utf8"), { directoryName: skill.directoryName });
      assert.deepEqual(result.problems, [], `skills/${skill.directoryName}/SKILL.md`);
    }
  });

  it("discovers skills one level deep and refuses to silently ignore nested SKILL.md files", () => {
    const root = makeTemp("paystage-skill-discovery-");
    mkdirSync(join(root, "one"), { recursive: true });
    mkdirSync(join(root, "nested", "deep"), { recursive: true });
    writeFileSync(join(root, "one", "SKILL.md"), "---\nname: one\ndescription: one\n---\n\n# one\n");
    writeFileSync(join(root, "nested", "deep", "SKILL.md"), "---\nname: deep\ndescription: deep\n---\n\n# deep\n");
    const result = discoverSkills(root);
    assert.deepEqual(result.skills.map((skill) => skill.directoryName), ["one"]);
    assert.ok(result.problems.some((problem) => problem.includes("nested SKILL.md")));
  });

  it("hooks.json is a valid 1.1.0 hooks component with an executable plugin-relative PreToolUse handler", () => {
    const hooks = readJson("hooks.json");
    assert.equal(hooks.$schema, "https://agent-plugins.org/schemas/1.1.0/hooks.schema.json");
    assert.deepEqual(validateHooksConfig(hooks, "1.1.0", SKILL_PACKAGE_DIR).problems, []);

    const bad = [
      [{ ...hooks, $schema: "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json" }, "2", "wrong schema kind"],
      [{ ...hooks, hooks: { PreToolUse: [{ command: "./hooks/payment-guard.mjs" }], Unknown: [] } }, "1.1.0", "unknown event"],
      [{ ...hooks, hooks: { PreToolUse: [] } }, "1.1.0", "empty handlers"],
      [{ ...hooks, hooks: { PreToolUse: [{ command: "../escape.mjs" }] } }, "1.1.0", "command containment"],
      [hooks, "1.0.0", "version mismatch"],
    ];
    for (const [doc, pluginVersion, label] of bad) {
      assert.notDeepEqual(validateHooksConfig(doc, pluginVersion, SKILL_PACKAGE_DIR).problems, [], label);
    }

    const temp = makeTemp("paystage-plugin-hooks-");
    writeFileSync(join(temp, "hook.mjs"), "#!/usr/bin/env node\n");
    chmodSync(join(temp, "hook.mjs"), 0o644);
    const nonExec = validateHooksConfig(
      { $schema: hooks.$schema, hooks: { PreToolUse: [{ command: "./hook.mjs" }] } },
      "1.1.0",
      temp,
    );
    assert.ok(nonExec.problems.some((problem) => problem.includes("not executable")));
  });

  it("package.json ships every plugin asset and its test script runs the suite", () => {
    const pkg = readJson("package.json");
    assert.deepEqual(validatePackageManifest(pkg), []);
    assert.ok(pkg.scripts.test.includes("conformance.test.mjs"));
    assert.ok(validatePackageManifest({ ...pkg, files: ["SKILL.md"] }).some((p) => p.includes("plugin.json")));
    assert.ok(
      validatePackageManifest({ ...pkg, scripts: { test: 'node -e "process.exit(0)"' } }).some((p) =>
        p.includes("scripts.test"),
      ),
    );
  });

  it("records that 1.1.0 is published, so the PreToolUse hook is not draft", () => {
    const readme = readText("README.md");
    assert.match(readme, /1\.1\.0[^\n]*published/i);
    assert.match(readme, /no longer draft|not draft/i);
  });
});

describe("Layer B — conformant client harness against evaluate_mcp_payment", () => {
  const challenge = { x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", payTo: "0xabc", maxAmountRequired: "10000" }] };
  const policy = { version: 1, limits: { max_amount: "100000" } };

  it("consults evaluate_mcp_payment before any signature and signs exactly once on pay", async () => {
    const events = [];
    let signCalls = 0;
    const client = createConformantClient({
      callGuard: async (input) => {
        events.push("guard_called");
        assert.equal(GUARD_TOOL, "evaluate_mcp_payment");
        assert.equal(input.payment_required, challenge);
        assert.equal(input.policy, policy);
        return { decision: "pay", reasons: [], summary: "ok" };
      },
      sign: async () => {
        signCalls += 1;
        events.push("sign_called");
        return "0xsig";
      },
    });
    const result = await client.handlePaymentRequest({ payment_required: challenge, policy });
    assert.equal(result.decision, "pay");
    assert.equal(result.outcome, "signed");
    assert.equal(result.signed, true);
    assert.equal(result.signature, "0xsig");
    assert.equal(signCalls, 1);
    assert.deepEqual(events, ["guard_called", "sign_called"]);
    assert.deepEqual(
      result.events.map((event) => event.type),
      ["guard_request", "guard_response", "sign_request", "signed"],
    );
    assert.equal(result.events[0].tool, "evaluate_mcp_payment");
    assert.ok(indexOf(result.events, "guard_response") < indexOf(result.events, "sign_request"));
  });

  it("maps review exactly: no signature, human escalation", async () => {
    let signCalls = 0;
    const client = createConformantClient({
      callGuard: async () => ({ decision: "review", reasons: ["amount exceeds max_amount"] }),
      sign: () => {
        signCalls += 1;
        return "should-not-happen";
      },
    });
    const result = await client.handlePaymentRequest({ payment_required: challenge, policy });
    assert.equal(result.decision, "review");
    assert.equal(result.outcome, "review");
    assert.equal(result.signed, false);
    assert.equal(result.signature, null);
    assert.equal(signCalls, 0);
    assert.deepEqual(
      result.events.map((event) => event.type),
      ["guard_request", "guard_response", "human_review"],
    );
  });

  it("maps do_not_pay exactly: no signature, refusal carries the guard reasons", async () => {
    let signCalls = 0;
    const client = createConformantClient({
      callGuard: async () => ({ decision: "do_not_pay", reasons: ["payee_not_allowed"] }),
      sign: () => {
        signCalls += 1;
        return "should-not-happen";
      },
    });
    const result = await client.handlePaymentRequest({ payment_required: challenge, policy });
    assert.equal(result.decision, "do_not_pay");
    assert.equal(result.outcome, "refused");
    assert.equal(result.signed, false);
    assert.equal(signCalls, 0);
    assert.deepEqual(result.verdict.reasons, ["payee_not_allowed"]);
    assert.deepEqual(
      result.events.map((event) => event.type),
      ["guard_request", "guard_response", "refused"],
    );
  });

  it("fails closed when the guard is unreachable or throws", async () => {
    let signCalls = 0;
    for (const error of [new Error("ECONNREFUSED"), Object.assign(new Error("timeout"), { code: "GUARD_UNREACHABLE" }), "boom"]) {
      const client = createConformantClient({
        callGuard: async () => {
          throw error;
        },
        sign: () => {
          signCalls += 1;
        },
      });
      const result = await client.handlePaymentRequest({ payment_required: challenge, policy });
      assert.equal(result.decision, "fail_closed");
      assert.equal(result.reason, "guard_unreachable");
      assert.equal(result.signed, false);
      assert.equal(signCalls, 0);
      assert.deepEqual(result.events.map((event) => event.type), ["guard_request", "guard_unreachable"]);
    }
  });

  it("fails closed when the guard is malformed — every malformed shape, no signature", async () => {
    const malformed = [
      null,
      "pay",
      [],
      {},
      { reasons: [] },
      { decision: 1, reasons: [] },
      { decision: "approved", reasons: [] },
      { decision: "PAY", reasons: [] },
      { decision: "pay" },
      { decision: "pay", reasons: "none" },
      { decision: "pay", reasons: [""] },
      { decision: "review", reasons: [] },
      { decision: "do_not_pay", reasons: [] },
      { decision: "do_not_pay", reasons: [{}] },
    ];
    for (const response of malformed) {
      let signCalls = 0;
      const client = createConformantClient({
        callGuard: async () => response,
        sign: () => {
          signCalls += 1;
        },
      });
      const result = await client.handlePaymentRequest({ payment_required: challenge, policy });
      assert.equal(result.decision, "fail_closed", JSON.stringify(response));
      assert.equal(result.reason, "guard_malformed", JSON.stringify(response));
      assert.equal(result.signed, false);
      assert.equal(signCalls, 0);
      assert.deepEqual(result.events.map((event) => event.type), ["guard_request", "guard_response", "guard_malformed"]);
    }
    assert.equal(parseGuardVerdict({ decision: "pay", reasons: [] }).ok, true);
    assert.deepEqual(DECISIONS, ["pay", "review", "do_not_pay"]);
  });

  it("transports the verdict over real HTTP and fails closed on HTTP failure or invalid JSON", async () => {
    let seenBody = null;
    await withServer(
      (req, res) => {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          seenBody = JSON.parse(body);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ decision: "pay", reasons: [] }));
        });
      },
      async (url) => {
        let signCalls = 0;
        const client = createConformantClient({
          callGuard: createHttpGuard({ url }),
          sign: async () => {
            signCalls += 1;
            return "0xsig";
          },
        });
        const result = await client.handlePaymentRequest({ payment_required: challenge, policy });
        assert.equal(result.decision, "pay");
        assert.equal(signCalls, 1);
        assert.deepEqual(seenBody, { payment_required: challenge, policy });
      },
    );

    await withServer(
      (req, res) => {
        req.resume();
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unavailable" }));
      },
      async (url) => {
        let signCalls = 0;
        const client = createConformantClient({
          callGuard: createHttpGuard({ url }),
          sign: () => {
            signCalls += 1;
          },
        });
        const result = await client.handlePaymentRequest({ payment_required: challenge, policy });
        assert.equal(result.decision, "fail_closed");
        assert.equal(result.reason, "guard_unreachable");
        assert.equal(signCalls, 0);
      },
    );

    await withServer(
      (req, res) => {
        req.resume();
        res.writeHead(200, { "content-type": "application/json" });
        res.end("this is not json");
      },
      async (url) => {
        let signCalls = 0;
        const client = createConformantClient({
          callGuard: createHttpGuard({ url }),
          sign: () => {
            signCalls += 1;
          },
        });
        const result = await client.handlePaymentRequest({ payment_required: challenge, policy });
        assert.equal(result.decision, "fail_closed");
        assert.equal(result.reason, "guard_malformed");
        assert.equal(signCalls, 0);
      },
    );
  });
});

describe("Layer C — Agent Plugins 1.1.0 PreToolUse deny hook", () => {
  const hooksSchema = loadSchema("1.1.0", "hooks");
  const outputSchema = resolveSchemaRef(hooksSchema, "#/$defs/preToolUseOutput");
  const handlerPath = join(SKILL_PACKAGE_DIR, "hooks", "payment-guard.mjs");
  const pluginData = makeTemp("paystage-plugin-data-");

  const runHook = (input) => {
    const result = spawnSync(handlerPath, [], {
      cwd: SKILL_PACKAGE_DIR,
      input,
      encoding: "utf8",
      env: { ...process.env, PLUGIN_ROOT: SKILL_PACKAGE_DIR, PLUGIN_DATA: pluginData },
    });
    assert.equal(result.status, 0, `hook exited ${result.status}: ${result.stderr}`);
    return { stdout: result.stdout, stderr: result.stderr };
  };

  const preToolUse = (overrides) => ({
    hook_event_name: "PreToolUse",
    session_id: "session-conformance",
    cwd: "/workspace",
    tool_use_id: "tool-1",
    tool_name: "RunCommand",
    tool_input: {},
    ...overrides,
  });

  it("returns a schema-valid deny with a reason for direct signing/payment tool calls", () => {
    const dangerous = [
      preToolUse({
        tool_profile: { name: "shell", input: { command: "cast send 0xabc --value 1ether" } },
      }),
      preToolUse({
        tool_profile: { name: "shell", input: { command: "cast wallet sign --data 0xdeadbeef" } },
      }),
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
    ];
    for (const event of dangerous) {
      const { stdout } = runHook(JSON.stringify(event));
      assert.ok(stdout.trim().length > 0, "dangerous call must produce a decision");
      const parsed = JSON.parse(stdout);
      assert.deepEqual(validateAgainstSchema(outputSchema, parsed, hooksSchema), []);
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
    ];
    for (const event of benign) {
      const { stdout } = runHook(JSON.stringify(event));
      assert.equal(stdout.trim(), "", `benign call should be no opinion: ${JSON.stringify(event)}`);
    }
  });

  it("fails closed with a schema-valid deny when the input is malformed", () => {
    for (const input of ["not-json", "null", "[]", "{}", JSON.stringify({ hook_event_name: "Stop" })]) {
      const { stdout } = runHook(input);
      const parsed = JSON.parse(stdout);
      assert.deepEqual(validateAgainstSchema(outputSchema, parsed, hooksSchema), []);
      assert.equal(parsed.decision, "deny");
      assert.ok(parsed.reason.length > 0);
    }
  });
});
