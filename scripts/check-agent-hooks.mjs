#!/usr/bin/env node
/**
 * Guard for the Agent Plugins 1.1.0 PreToolUse hook and its Qwen Code differential.
 *
 *   node scripts/check-agent-hooks.mjs
 *
 * Pins the published 1.1.0 status of the Agent Plugins spec (tag v1.1.0, commit 3d00b03,
 * Status: Published), the Qwen Code commit/version used as the differential second reading,
 * and the hashes of the vendored Qwen source and the guard handler. Exit 0 pass, 1 drift,
 * 2 unreadable input.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SKILL = join(ROOT, "packages", "skill");
const DIFFERENTIAL = join(ROOT, "docs", "state", "qwen-hook-differential.json");
const VENDOR = join(SKILL, "tests", "vendor", "qwen", "packages", "core", "src");

const failures = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

let plugin;
let hooks;
let differential;
try {
  plugin = existsSync(join(SKILL, "plugin.json")) ? readJson(join(SKILL, "plugin.json")) : null;
  hooks = readJson(join(SKILL, "hooks.json"));
  differential = readJson(DIFFERENTIAL);
} catch (error) {
  console.error(`check-agent-hooks: cannot read input: ${String(error.message ?? error)}`);
  process.exit(2);
}

const readme = readFileSync(join(SKILL, "README.md"), "utf8");
check(/1\.1\.0[^\n]*published/i.test(readme), "README does not mark Agent Plugins 1.1.0 as published");
check(
  /(was a working draft|no longer a? ?draft|not a draft)/i.test(readme),
  "README does not say the PreToolUse hook's draft status is historical",
);
if (plugin) {
  check(
    plugin.$schema === "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json",
    "plugin.json does not target the published 1.1.0 schema",
  );
}
check(
  hooks.$schema === "https://agent-plugins.org/schemas/1.1.0/hooks.schema.json",
  "hooks.json does not target the published 1.1.0 schema",
);
check(
  Array.isArray(hooks.hooks?.PreToolUse) && hooks.hooks.PreToolUse.length > 0,
  "hooks.json has no PreToolUse handler",
);

const pins = differential.pins ?? {};
check(pins.agentPluginsSpec?.version === "1.1.0", "differential does not pin Agent Plugins 1.1.0");
check(pins.agentPluginsSpec?.tag === "v1.1.0", "differential does not pin tag v1.1.0");
check(
  pins.agentPluginsSpec?.commit === "3d00b03add3144cf21697ece5b233cb2af41d886",
  "differential does not pin v1.1.0 commit 3d00b03",
);
check(pins.agentPluginsSpec?.status === "Published", "differential does not pin Status: Published");
check(
  pins.qwenCode?.commit === "584888a1b255d6e1df8d0c5f79650446b47e9b5",
  "differential does not pin Qwen commit 584888a1",
);
check(pins.qwenCode?.version === "0.30.3", "differential does not pin Qwen Code v0.30.3");
check(
  pins.ourGuardHandler?.commit === "54d7e924fe1fe2d1ca7a103966da123d25b54c94",
  "differential does not pin the guard handler commit",
);

const protocolPath = join(VENDOR, "extension", "agent-plugins-v1", "hook-protocol.ts");
const aggregatorPath = join(VENDOR, "hooks", "hookAggregator.ts");
const handlerPath = join(SKILL, "hooks", "payment-guard.mjs");
for (const path of [protocolPath, aggregatorPath, handlerPath, DIFFERENTIAL]) {
  check(existsSync(path), `missing ${path}`);
}
if (existsSync(protocolPath) && existsSync(aggregatorPath) && existsSync(handlerPath)) {
  check(sha256(protocolPath) === pins.vendor?.protocolSha256, "vendored Qwen hook-protocol.ts hash drifted");
  check(sha256(aggregatorPath) === pins.vendor?.aggregatorSha256, "vendored Qwen hookAggregator.ts hash drifted");
  check(sha256(handlerPath) === pins.ourGuardHandler?.fixtureSha256, "guard handler hash drifted from the pinned differential");
}

for (const entry of differential.eventComparison?.cases ?? []) {
  check(
    JSON.stringify(entry.diff?.onlyDifference) === JSON.stringify(["tool_profile"]),
    `event ${entry.id}: onlyDifference is not ["tool_profile"]`,
  );
  check(
    entry.qwenPortableInput && !("tool_profile" in entry.qwenPortableInput),
    `event ${entry.id}: Qwen portableInput included tool_profile`,
  );
}
check(
  typeof differential.differences?.optionalToolProfile?.verdict === "string" &&
    differential.differences.optionalToolProfile.verdict.length > 0,
  "optional-tool_profile difference is not recorded",
);
check(
  typeof differential.differences?.failurePolicy?.verdict === "string" &&
    differential.differences.failurePolicy.verdict.length > 0,
  "failure-policy difference is not recorded",
);

if (failures.length > 0) {
  for (const failure of failures) console.error(`check-agent-hooks: FAIL — ${failure}`);
  process.exit(1);
}

console.log(
  `check-agent-hooks: ok — Agent Plugins ${pins.agentPluginsSpec.version} ${pins.agentPluginsSpec.status} (${pins.agentPluginsSpec.tag}@${pins.agentPluginsSpec.commit.slice(0, 8)}), Qwen ${pins.qwenCode.commit.slice(0, 8)} v${pins.qwenCode.version}`,
);
