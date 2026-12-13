#!/usr/bin/env node
/**
 * Derive the tool facts the `/.well-known/x402` instructions state (#1015).
 *
 * The document used to say `/mcp` "exposes nine read-only tools" while `TOOL_NAMES` held more and one
 * of them (`request_testnet_funds`) is registered with `readOnlyHint: false`. The count and the writer
 * are facts about the registrations, so they are read from the registrations here and written to
 * `apps/hosted/src/generated/x402-tool-facts.generated.json`; the builder imports that file and
 * `apps/hosted/tests/x402-discovery.test.ts` re-derives it, so a new tool or a changed annotation
 * makes the test red instead of leaving a typed sentence behind.
 *
 * The recording registrar is the point: `registerAllTools` is the same function the Worker runs, so
 * the facts come from the annotations as registered, not from a second hand-maintained list.
 *
 *   node scripts/gen-x402-tool-facts.mjs          # write
 *   node scripts/gen-x402-tool-facts.mjs --check  # exit 1 when the committed copy is out of step
 *
 * Run `npm run build` first: this reads the built `packages/mcp/dist/tools.js`, the same module the
 * apps import. Exit 0 written/in step · 1 drift or no writer · 2 the build output is missing.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/hosted/src/generated/x402-tool-facts.generated.json");
const TOOLS = join(ROOT, "packages/mcp/dist/tools.js");
const CHECK = process.argv.includes("--check");

if (!existsSync(TOOLS)) {
  console.error(`x402-tool-facts: no built tools module at ${TOOLS} — run npm run build`);
  process.exit(2);
}

const { TOOL_NAMES, registerAllTools } = await import(pathToFileURL(TOOLS).href);

const annotations = new Map();
registerAllTools(
  {
    registerTool(name, config) {
      annotations.set(name, config?.annotations ?? {});
    },
  },
  {
    resolvePolicy: async () => {
      throw new Error("registration only records annotations; no handler is called");
    },
    version: "0.0.0-tool-facts",
  },
);

for (const name of TOOL_NAMES) {
  if (!annotations.has(name)) {
    console.error(`x402-tool-facts: TOOL_NAMES names "${name}" but registerAllTools did not register it`);
    process.exit(1);
  }
}
for (const name of annotations.keys()) {
  if (!TOOL_NAMES.includes(name)) {
    console.error(`x402-tool-facts: registerAllTools registered "${name}" outside TOOL_NAMES`);
    process.exit(1);
  }
}

const writerTools = TOOL_NAMES.filter((name) => annotations.get(name).readOnlyHint === false);
if (writerTools.length === 0) {
  console.error("x402-tool-facts: no tool is registered readOnlyHint: false — refusing to claim every tool is read-only");
  process.exit(1);
}

const document = {
  schema: "paystage-x402-tool-facts/v1",
  toolCount: TOOL_NAMES.length,
  writerTools,
};
const serialised = `${JSON.stringify(document, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error(`x402-tool-facts: no generated file at ${OUT} — run node scripts/gen-x402-tool-facts.mjs`);
    process.exit(1);
  }
  if (readFileSync(OUT, "utf8") !== serialised) {
    console.error("x402-tool-facts: the generated facts drifted from the registrations — regenerate them");
    console.error("  node scripts/gen-x402-tool-facts.mjs");
    process.exit(1);
  }
  console.log(
    `x402-tool-facts: ${document.toolCount} tool(s), writer(s) ${document.writerTools.join(", ")} — in step with the registrations`,
  );
  process.exit(0);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, serialised);
console.log(
  `x402-tool-facts: wrote ${document.toolCount} tool(s), writer(s) ${document.writerTools.join(", ")} to ${OUT}`,
);
