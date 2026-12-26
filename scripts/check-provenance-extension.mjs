#!/usr/bin/env node
/**
 * The guard for #1824: every derived-data 402 challenge carries `paystage.provenance`, the value
 * is true of the committed snapshot bytes, and the JSON Schema is published from one committed
 * document on both hosts.
 *
 *   node scripts/check-provenance-extension.mjs             # live route config + committed files
 *   node scripts/check-provenance-extension.mjs --json
 *   node scripts/check-provenance-extension.mjs --self-test # in-memory negative fixtures
 *
 * What it refuses:
 *   1. a derived-data route (`/v1/intel402/seller`, `/category`, `/cost`) whose challenge has no
 *      `extensions["paystage.provenance"]`, or whose value is missing one of the four fields, has an
 *      extra field, or has a malformed field;
 *   2. a `source`, `datasetVersion`, `as_of` or `snapshotId` that does not re-derive from
 *      `apps/hosted/src/intel402-snapshot.generated.json` (sha256 of the committed bytes, the
 *      snapshot's own schema and verifiedOn, and the #669 `<slug>@<date>#sha256:<hex>` id);
 *   3. a derived-data route whose readable `description` sentence omits the provenance sentence;
 *   4. a spec (`docs/specs/provenance-extension.md`) that drops a required field from its JSON
 *      Schema, stops saying it is not an x402 standard, or stops naming R501 and the readable
 *      `description` fallback;
 *   5. the hosted copy, the console copy and the spec block of the JSON Schema disagreeing, or the
 *      public route that serves the schema going missing;
 *   6. an extension attached to a non-derived route.
 *
 * The route config is read from the live `apps/hosted/src/provenance-extension.ts` and
 * `apps/hosted/src/x402.ts` by transpiling them with the root `typescript` devDependency and
 * stubbing their external imports (the same pattern as `scripts/check-openapi-parity.mjs`).
 *
 * Exit 0 green · 1 a problem · 2 cannot read / cannot verify.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "apps/hosted/src/x402.ts");
const PROVENANCE_SOURCE = join(ROOT, "apps/hosted/src/provenance-extension.ts");
const SCHEMA_JSON = join(ROOT, "apps/hosted/src/paystage-provenance-1.schema.json");
const CONSOLE_SCHEMA = join(ROOT, "apps/console/src/lib/paystage-provenance-1.schema.json");
const CONSOLE_ROUTE = join(ROOT, "apps/console/src/app/specs/paystage-provenance-1.schema.json/route.ts");
const WELL_KNOWN = join(ROOT, "apps/hosted/src/routes/well-known.ts");
const SPEC = join(ROOT, "docs/specs/provenance-extension.md");
const SNAPSHOT = join(ROOT, "apps/hosted/src/intel402-snapshot.generated.json");
const SNAPSHOT_REL = "apps/hosted/src/intel402-snapshot.generated.json";
const KEY = "paystage.provenance";
const DERIVED_ROUTES = ["POST /v1/intel402/seller", "POST /v1/intel402/category", "POST /v1/intel402/cost"];
const FIELDS = ["as_of", "datasetVersion", "snapshotId", "source"];

/** The subset of JSON Schema Draft 2020-12 used by the spec. */
export function validateSchema(value, schema, path = "value") {
  const problems = [];
  if (!schema || typeof schema !== "object") return [`${path}: no schema`];
  if (schema.type === "object") {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return [`${path}: expected object`];
    }
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const field of required) {
      if (!(field in value)) problems.push(`${path}: missing required field ${field}`);
    }
    const properties = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    if (schema.additionalProperties === false) {
      for (const field of Object.keys(value)) {
        if (!(field in properties)) problems.push(`${path}: unexpected field ${field}`);
      }
    }
    for (const [field, child] of Object.entries(properties)) {
      if (field in value) problems.push(...validateSchema(value[field], child, `${path}.${field}`));
    }
    return problems;
  }
  if (schema.type === "string") {
    if (typeof value !== "string") return [`${path}: expected string`];
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      problems.push(`${path}: shorter than ${schema.minLength}`);
    }
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) {
      problems.push(`${path}: does not match ${schema.pattern}`);
    }
    return problems;
  }
  return problems;
}

/** Pull the JSON Schema block out of the markdown spec. */
export function specSchema(markdown) {
  const match = /##\s+JSON Schema\s*\n[\s\S]*?```json\n([\s\S]*?)```/.exec(markdown);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

/** The shape re-derived from the snapshot bytes and metadata. */
export function expectedProvenance(snapshotBytes, snapshot) {
  const hash = createHash("sha256").update(snapshotBytes).digest("hex");
  const schema = String(snapshot.schema ?? "");
  const slug = schema.split("/")[0];
  const as_of = String(snapshot.verifiedOn ?? "");
  return {
    source: SNAPSHOT_REL,
    datasetVersion: schema,
    as_of,
    snapshotId: `${slug}@${as_of}#sha256:${hash}`,
  };
}

function schemaShapeProblems(schema, impl, label = "schema") {
  const problems = [];
  if (!schema || typeof schema !== "object") {
    problems.push(`${label}: no JSON Schema object`);
    return problems;
  }
  const required = Array.isArray(schema.required) ? [...schema.required].sort() : [];
  if (required.join(",") !== FIELDS.join(",")) {
    problems.push(`${label}: schema.required is ${JSON.stringify(schema.required)}, expected exactly ${FIELDS.join(", ")}`);
  }
  const properties = schema.properties && typeof schema.properties === "object" ? Object.keys(schema.properties).sort() : [];
  if (properties.join(",") !== FIELDS.join(",")) {
    problems.push(`${label}: schema.properties is ${JSON.stringify(properties)}, expected exactly ${FIELDS.join(", ")}`);
  }
  if (schema.additionalProperties !== false) problems.push(`${label}: schema.additionalProperties must be false`);
  for (const field of FIELDS) {
    if (schema.properties?.[field]?.type !== "string") problems.push(`${label}: schema.properties.${field} is not a string`);
  }
  if (schema.$id !== "https://paystage.xyz/specs/paystage-provenance-1.schema.json") {
    problems.push(`${label}: $id is ${JSON.stringify(schema.$id)}, expected the canonical public URL`);
  }
  if (impl) {
    const requiredImpl = Array.isArray(impl.required) ? [...impl.required].sort() : [];
    const propertiesImpl = impl.properties && typeof impl.properties === "object" ? Object.keys(impl.properties).sort() : [];
    if (requiredImpl.join(",") !== FIELDS.join(",") || propertiesImpl.join(",") !== FIELDS.join(",") || impl.additionalProperties !== false) {
      problems.push(`${label}: hosted implementation schema does not match the four-field contract`);
    }
  }
  return problems;
}

/**
 * Validate the route table, spec and schema files together. Pure, so the self-test can feed it
 * broken routes and prove the failure is real.
 */
export function evaluateProvenance({
  routes,
  schema,
  specText,
  expected,
  derivedRoutes = DERIVED_ROUTES,
  hostedSchema = schema,
  consoleSchema = schema,
  publicSurface = { hosted: true, console: true, wellKnown: true },
}) {
  const problems = [];

  if (!schema) {
    problems.push("spec: no JSON Schema JSON block under `## JSON Schema`");
  } else {
    problems.push(...schemaShapeProblems(schema, hostedSchema, "spec"));
    if (JSON.stringify(consoleSchema) !== JSON.stringify(schema)) {
      problems.push("console schema copy differs from the spec JSON Schema block");
    }
    if (JSON.stringify(hostedSchema) !== JSON.stringify(schema)) {
      problems.push("hosted schema copy differs from the spec JSON Schema block");
    }
  }

  if (typeof specText === "string") {
    if (!/not an x402 standard/i.test(specText)) problems.push("spec: does not state that paystage.provenance is not an x402 standard");
    if (!/R501/.test(specText)) problems.push("spec: does not name R501 as the discovery-index question");
    if (!/x402scan/i.test(specText) || !/description/.test(specText)) {
      problems.push("spec: does not state the readable `description` fallback for x402scan/vAPI Call");
    }
    if (!specText.includes("https://paystage.xyz/specs/paystage-provenance-1.schema.json")) {
      problems.push("spec: does not name the public schema URL");
    }
  }

  if (!publicSurface.console) problems.push("console schema route is missing or does not export GET");
  if (!publicSurface.wellKnown) problems.push("API host does not register the paystage-provenance schema");

  for (const routeKey of derivedRoutes) {
    const route = routes?.[routeKey];
    if (!route) {
      problems.push(`${routeKey}: derived-data route is missing from buildRoutesConfig()`);
      continue;
    }
    const extensions = route.extensions && typeof route.extensions === "object" ? route.extensions : {};
    const value = extensions[KEY];
    if (value === undefined) {
      problems.push(`${routeKey}: challenge extensions lack "${KEY}"`);
      continue;
    }
    if (schema) {
      for (const problem of validateSchema(value, schema, `${routeKey}.${KEY}`)) problems.push(problem);
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const keys = Object.keys(value).sort();
      if (keys.join(",") !== FIELDS.join(",")) {
        problems.push(`${routeKey}: ${KEY} has fields ${JSON.stringify(keys)}, expected exactly ${FIELDS.join(", ")}`);
      }
      if (expected) {
        for (const field of FIELDS) {
          if (value[field] !== expected[field]) {
            problems.push(
              `${routeKey}: ${KEY}.${field} is ${JSON.stringify(value[field])}, expected ${JSON.stringify(expected[field])}`,
            );
          }
        }
      }
    }
    const description = typeof route.description === "string" ? route.description : "";
    if (expected) {
      if (!description.includes("Derived from PayStage intel402 snapshot")) {
        problems.push(`${routeKey}: description omits the readable provenance sentence`);
      }
      if (!description.includes(`datasetVersion ${expected.datasetVersion}`)) {
        problems.push(`${routeKey}: description omits datasetVersion ${expected.datasetVersion}`);
      }
      if (!description.includes(`as_of ${expected.as_of}`)) {
        problems.push(`${routeKey}: description omits as_of ${expected.as_of}`);
      }
      if (!description.includes(KEY)) problems.push(`${routeKey}: description does not name ${KEY}`);
    }
  }

  for (const [routeKey, route] of Object.entries(routes ?? {})) {
    if (derivedRoutes.includes(routeKey)) continue;
    const extensions = route && typeof route === "object" && route.extensions && typeof route.extensions === "object"
      ? route.extensions
      : {};
    if (KEY in extensions) problems.push(`${routeKey}: non-derived route claims ${KEY}`);
  }

  return problems;
}

function transpile(ts, file) {
  const text = readFileSync(file, "utf8");
  return ts.transpileModule(text, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      resolveJsonModule: true,
    },
    fileName: file,
  }).outputText;
}

function loadProvenanceModule(ts) {
  const output = transpile(ts, PROVENANCE_SOURCE);
  const fakeRequire = (id) => {
    if (id === "./paystage-provenance-1.schema.json") {
      return JSON.parse(readFileSync(SCHEMA_JSON, "utf8"));
    }
    throw new Error(`provenance-extension.ts imported "${id}"; this check only stubs the known imports`);
  };
  const module = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function("exports", "require", "module", output)(module.exports, fakeRequire, module);
  return module.exports;
}

/** Evaluate the live workspace: transpile the hosted sources with stubbed external imports. */
export async function loadWorkspace() {
  for (const file of [SOURCE, PROVENANCE_SOURCE, SCHEMA_JSON, CONSOLE_SCHEMA, SPEC, SNAPSHOT, CONSOLE_ROUTE, WELL_KNOWN]) {
    if (!existsSync(file)) throw new Error(`missing ${file}`);
  }
  const ts = (await import("typescript")).default ?? (await import("typescript"));
  const provenanceModule = loadProvenanceModule(ts);
  const output = transpile(ts, SOURCE);
  const fakeRequire = (id) => {
    if (id === "@x402/hono") return { paymentMiddleware: () => () => {}, x402ResourceServer: class {} };
    if (id === "mppx/x402/hono") return { mpp: () => () => {} };
    if (id === "@x402/core/server") return { HTTPFacilitatorClient: class {} };
    if (id === "@x402/evm/exact/server") return { ExactEvmScheme: class {} };
    if (id === "@x402/evm/batch-settlement/server") return { BatchSettlementEvmScheme: class {}, InMemoryChannelStorage: class {} };
    if (id === "@x402/evm") return { BATCH_SETTLEMENT_ADDRESS: "0x0000000000000000000000000000000000000000" };
    if (id === "@coinbase/x402") return { createFacilitatorConfig: () => ({}) };
    if (id === "./facilitator-cache.js") return { withStaticSupported: (client) => client, withBatchSettlementKind: (client) => client };
    if (id === "./provenance-extension.js") return provenanceModule;
    throw new Error(`x402.ts imported "${id}"; this check only stubs the known imports`);
  };
  const module = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function("exports", "require", "module", output)(module.exports, fakeRequire, module);
  if (typeof module.exports.buildRoutesConfig !== "function") {
    throw new Error("x402.ts does not export buildRoutesConfig");
  }
  const routes = module.exports.buildRoutesConfig({
    price: "$0.002",
    network: "eip155:8453",
    payTo: "0x000000000000000000000000000000000000dEaD",
    facilitatorUrl: "https://x402.org/facilitator",
  });
  const snapshotBytes = readFileSync(SNAPSHOT);
  const snapshot = JSON.parse(snapshotBytes.toString("utf8"));
  const consoleRoute = readFileSync(CONSOLE_ROUTE, "utf8");
  const wellKnown = readFileSync(WELL_KNOWN, "utf8");
  return {
    routes,
    schema: specSchema(readFileSync(SPEC, "utf8")),
    specText: readFileSync(SPEC, "utf8"),
    hostedSchema: JSON.parse(readFileSync(SCHEMA_JSON, "utf8")),
    consoleSchema: JSON.parse(readFileSync(CONSOLE_SCHEMA, "utf8")),
    expected: expectedProvenance(snapshotBytes, snapshot),
    derivedRoutes: Array.isArray(module.exports.DERIVED_DATA_ROUTES)
      ? [...module.exports.DERIVED_DATA_ROUTES]
      : DERIVED_ROUTES,
    publicSurface: {
      console: /export\s+function\s+GET/.test(consoleRoute),
      wellKnown: wellKnown.includes('"paystage-provenance-1"') && wellKnown.includes("PROVENANCE_JSON_SCHEMA"),
    },
  };
}

function selfTest() {
  const schema = {
    $id: "https://paystage.xyz/specs/paystage-provenance-1.schema.json",
    type: "object",
    additionalProperties: false,
    required: ["source", "datasetVersion", "as_of", "snapshotId"],
    properties: {
      source: { type: "string", minLength: 1 },
      datasetVersion: { type: "string", minLength: 1 },
      as_of: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      snapshotId: { type: "string", pattern: "^[a-z0-9][a-z0-9-]*@\\d{4}-\\d{2}-\\d{2}#sha256:[0-9a-f]{64}$" },
    },
  };
  const expected = {
    source: "apps/hosted/src/intel402-snapshot.generated.json",
    datasetVersion: "intel402-seller-snapshot/v2",
    as_of: "2026-12-01",
    snapshotId: `intel402-seller-snapshot@2026-12-01#sha256:${"a".repeat(64)}`,
  };
  const specText =
    "PayStage's own convention, not an x402 standard. R501: x402scan and vAPI Call read only bazaar, so the description carries the readable sentence. https://paystage.xyz/specs/paystage-provenance-1.schema.json";
  const goodRoute = {
    description: `What is this? Derived from PayStage intel402 snapshot (datasetVersion ${expected.datasetVersion}, as_of ${expected.as_of}); exact id in paystage.provenance.`,
    extensions: { [KEY]: expected },
  };
  const routes = Object.fromEntries(DERIVED_ROUTES.map((route) => [route, goodRoute]));
  const base = { routes, schema, specText, expected, hostedSchema: schema, consoleSchema: schema };
  const clean = evaluateProvenance(base);
  if (clean.length > 0) throw new Error(`self-test: clean fixture failed — ${clean.join("; ")}`);

  const withoutSeller = { ...routes, "POST /v1/intel402/seller": { ...goodRoute, extensions: {} } };
  if (!evaluateProvenance({ ...base, routes: withoutSeller }).some((p) => /seller.*lack/.test(p))) {
    throw new Error("self-test: a derived-data challenge without the extension did not fail");
  }
  const partial = {
    ...routes,
    "POST /v1/intel402/category": { ...goodRoute, extensions: { [KEY]: { ...expected, as_of: undefined } } },
  };
  if (!evaluateProvenance({ ...base, routes: partial }).some((p) => /category.*as_of/.test(p))) {
    throw new Error("self-test: a provenance value missing as_of did not fail");
  }
  // #1863/R850: the one date is as_of. A payload carrying only a fetch or generation time is NOT
  // counted as having a date, so a value whose as_of is replaced by generated_at must fail.
  for (const metadata of ["generated_at", "fetched_at", "generatedAt", "fetchedAt"]) {
    const metadataForDate = {
      ...routes,
      "POST /v1/intel402/seller": {
        ...goodRoute,
        extensions: { [KEY]: { ...expected, as_of: undefined, [metadata]: "2026-12-01T00:00:00.000Z" } },
      },
    };
    if (!evaluateProvenance({ ...base, routes: metadataForDate }).some((p) => /seller.*as_of/.test(p))) {
      throw new Error(`self-test: ${metadata} alone was counted as the as_of date`);
    }
  }
  const extra = {
    ...routes,
    "POST /v1/intel402/cost": { ...goodRoute, extensions: { [KEY]: { ...expected, extra: "x" } } },
  };
  if (!evaluateProvenance({ ...base, routes: extra }).some((p) => /cost.*unexpected field extra/.test(p))) {
    throw new Error("self-test: an extra provenance field did not fail");
  }
  const wrongHash = {
    ...routes,
    "POST /v1/intel402/seller": {
      ...goodRoute,
      extensions: { [KEY]: { ...expected, snapshotId: `intel402-seller-snapshot@2026-12-01#sha256:${"b".repeat(64)}` } },
    },
  };
  if (!evaluateProvenance({ ...base, routes: wrongHash }).some((p) => /snapshotId.*expected/.test(p))) {
    throw new Error("self-test: a drifted snapshotId did not fail");
  }
  const missingSentence = {
    ...routes,
    "POST /v1/intel402/cost": { ...goodRoute, description: "What will N calls cost?" },
  };
  if (!evaluateProvenance({ ...base, routes: missingSentence }).some((p) => /description omits/.test(p))) {
    throw new Error("self-test: a missing description sentence did not fail");
  }
  if (!evaluateProvenance({ ...base, schema: null }).some((p) => /no JSON Schema/.test(p))) {
    throw new Error("self-test: a missing schema did not fail");
  }
  // #1863: the schema itself must keep `as_of` and must not grow a substitute key. Dropping the
  // required field or adding a declared metadata key under `properties` has to fail this check.
  const withoutAsOf = {
    ...schema,
    required: schema.required.filter((field) => field !== "as_of"),
    properties: Object.fromEntries(Object.entries(schema.properties).filter(([field]) => field !== "as_of")),
  };
  if (!evaluateProvenance({ ...base, schema: withoutAsOf, hostedSchema: withoutAsOf, consoleSchema: withoutAsOf }).some((p) => /as_of/.test(p))) {
    throw new Error("self-test: a schema without as_of did not fail");
  }
  const substitutePath = {
    ...schema,
    properties: { ...schema.properties, fetched_at: { type: "string" } },
  };
  if (!evaluateProvenance({ ...base, schema: substitutePath, hostedSchema: substitutePath, consoleSchema: substitutePath }).some((p) => /fetched_at|properties/.test(p))) {
    throw new Error("self-test: a schema with a fetched_at substitute path did not fail");
  }
  if (!evaluateProvenance({ ...base, specText: "PayStage provenance extension" }).some((p) => /not an x402 standard/.test(p))) {
    throw new Error("self-test: a spec omitting 'not an x402 standard' did not fail");
  }
  if (!evaluateProvenance({ ...base, consoleSchema: { ...schema, required: ["source"] } }).some((p) => /console schema/.test(p))) {
    throw new Error("self-test: a drifted console schema copy did not fail");
  }
  const nonDerived = {
    ...routes,
    "POST /v1/evaluate_mcp_payment": { ...goodRoute, extensions: { [KEY]: expected } },
  };
  if (!evaluateProvenance({ ...base, routes: nonDerived }).some((p) => /non-derived route claims/.test(p))) {
    throw new Error("self-test: a non-derived route claiming the extension did not fail");
  }
  console.log(
    "check-provenance-extension: self-test passed — missing extension, partial value, metadata-only date (fetched_at/generated_at alone), schema without as_of, schema with a fetched_at substitute path, extra field, drifted snapshotId, missing sentence, missing schema, missing non-standard statement, drifted schema copy and non-derived claim all fail",
  );
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`usage: check-provenance-extension.mjs [--json] [--self-test]

Exit 0 the derived-data challenges carry a truthful paystage.provenance extension and the
schema is publishable · 1 a violation · 2 cannot read / cannot verify.`);
    return 0;
  }
  if (argv.includes("--self-test")) {
    try {
      selfTest();
      return 0;
    } catch (error) {
      console.error(`check-provenance-extension: ${error.message}`);
      return 1;
    }
  }

  let loaded;
  try {
    loaded = await loadWorkspace();
  } catch (error) {
    console.error(`check-provenance-extension: cannot verify — ${error.message}`);
    return 2;
  }
  const problems = evaluateProvenance(loaded);
  if (argv.includes("--json")) {
    console.log(JSON.stringify({ ok: problems.length === 0, derivedRoutes: loaded.derivedRoutes, problems }, null, 2));
  } else if (problems.length > 0) {
    console.error("provenance-extension: a derived-data challenge is missing or misstates paystage.provenance");
    for (const problem of problems) console.error(`  - ${problem}`);
  } else {
    console.log(`provenance-extension: ${loaded.derivedRoutes.length} derived-data challenges carry paystage.provenance, re-derived from ${loaded.expected.source}`);
    console.log(`  datasetVersion ${loaded.expected.datasetVersion} · as_of ${loaded.expected.as_of}`);
    console.log(`  snapshotId ${loaded.expected.snapshotId}`);
    console.log("  schema served at https://paystage.xyz/specs/paystage-provenance-1.schema.json and https://api.paystage.xyz/schema/paystage-provenance-1");
  }
  return problems.length > 0 ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}
