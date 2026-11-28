/**
 * A tiny JSON Schema validator for `brand/brand.schema.json`.
 *
 * The repo may not add a dependency for this, and the schema only needs a handful of assertion
 * keywords. Two rules keep the small validator honest:
 *
 *   1. it implements **every** assertion keyword the schema uses — `schemaProblems()` fails on any
 *      keyword it does not understand, so a later `oneOf` cannot be silently ignored;
 *   2. the check also feeds it known-bad brand objects, so "it passed" cannot mean "it checked
 *      nothing" (that is the failure mode a fork-edited file deserves to be protected from).
 *
 * Supported: type, required, properties, additionalProperties (false), enum, pattern, minLength,
 * items, minItems, uniqueItems. Annotations ($schema, $id, title, description) are ignored.
 */

/** Assertion keywords this validator implements. Anything else in a schema is red. */
const ASSERTIONS = new Set([
  "type",
  "required",
  "properties",
  "additionalProperties",
  "enum",
  "pattern",
  "minLength",
  "items",
  "minItems",
  "uniqueItems",
]);

/** Keywords that make no assertion and may sit in the schema. */
const ANNOTATIONS = new Set(["$schema", "$id", "title", "description", "default", "examples"]);

/** Keywords whose value is a map of schemas rather than an instance value. */
const SUBSCHEMAS = new Set(["properties", "items"]);

/**
 * Walk a schema and report every keyword it uses, so the check can refuse one this validator
 * would ignore.
 *
 * @param {unknown} schema
 * @param {string} [path]
 * @returns {string[]}
 */
export function schemaProblems(schema, path = "#") {
  if (schema === null || typeof schema !== "object" || Array.isArray(schema)) {
    return [`${path}: a schema must be an object`];
  }
  const node = /** @type {Record<string, unknown>} */ (schema);
  const problems = [];
  for (const [keyword, value] of Object.entries(node)) {
    if (ANNOTATIONS.has(keyword)) continue;
    if (!ASSERTIONS.has(keyword)) {
      problems.push(`${path}: keyword ${JSON.stringify(keyword)} is not implemented by scripts/lib/brand-schema.mjs`);
      continue;
    }
    if (SUBSCHEMAS.has(keyword)) {
      if (keyword === "properties") {
        if (value === null || typeof value !== "object" || Array.isArray(value)) {
          problems.push(`${path}.properties must be an object of schemas`);
          continue;
        }
        for (const [name, child] of Object.entries(/** @type {Record<string, unknown>} */ (value))) {
          problems.push(...schemaProblems(child, `${path}.properties.${name}`));
        }
      } else {
        problems.push(...schemaProblems(value, `${path}.items`));
      }
    }
    if (keyword === "additionalProperties" && value !== false && (value === null || typeof value !== "object")) {
      problems.push(`${path}.additionalProperties must be false or a schema`);
    }
  }
  return problems;
}

const typeOf = (value) => {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
};

/**
 * Validate an instance. Returns a list of human-readable failures, empty when valid.
 *
 * @param {unknown} instance
 * @param {unknown} schema
 * @param {string} [path]
 * @returns {string[]}
 */
export function validate(instance, schema, path = "$") {
  if (schema === null || typeof schema !== "object" || Array.isArray(schema)) {
    return [`${path}: the schema is not an object`];
  }
  const node = /** @type {Record<string, unknown>} */ (schema);
  const problems = [];

  if (typeof node.type === "string") {
    const actual = typeOf(instance);
    const allowed = node.type === "integer" ? ["number"] : [node.type];
    if (!allowed.includes(actual) || (node.type === "integer" && !Number.isInteger(instance))) {
      return [`${path}: expected ${node.type}, got ${actual}`];
    }
  }
  if (Array.isArray(node.enum) && !node.enum.some((value) => Object.is(value, instance))) {
    problems.push(`${path}: ${JSON.stringify(instance)} is not one of ${node.enum.map((v) => JSON.stringify(v)).join(", ")}`);
  }
  if (typeof node.pattern === "string" && typeof instance === "string") {
    let regex;
    try {
      regex = new RegExp(node.pattern);
    } catch (error) {
      return [`${path}: schema pattern ${JSON.stringify(node.pattern)} does not compile (${error instanceof Error ? error.message : String(error)})`];
    }
    if (!regex.test(instance)) problems.push(`${path}: ${JSON.stringify(instance)} does not match ${node.pattern}`);
  }
  if (Number.isFinite(node.minLength) && typeof instance === "string" && instance.length < Number(node.minLength)) {
    problems.push(`${path}: is ${instance.length} characters, the minimum is ${node.minLength}`);
  }

  if (typeOf(instance) === "object") {
    const object = /** @type {Record<string, unknown>} */ (instance);
    const properties = node.properties ?? {};
    for (const required of Array.isArray(node.required) ? node.required : []) {
      if (!(required in object)) problems.push(`${path}: missing required key ${JSON.stringify(required)}`);
    }
    for (const [key, value] of Object.entries(object)) {
      if (key in properties) {
        problems.push(...validate(value, properties[key], `${path}.${key}`));
      } else if (node.additionalProperties === false) {
        problems.push(`${path}: unknown key ${JSON.stringify(key)} (additionalProperties is false)`);
      }
    }
  }

  if (typeOf(instance) === "array") {
    const array = /** @type {unknown[]} */ (instance);
    if (Number.isFinite(node.minItems) && array.length < Number(node.minItems)) {
      problems.push(`${path}: has ${array.length} item(s), the minimum is ${node.minItems}`);
    }
    if (node.uniqueItems === true) {
      const seen = new Set();
      for (const item of array) {
        const key = JSON.stringify(item);
        if (seen.has(key)) problems.push(`${path}: duplicate item ${key}`);
        seen.add(key);
      }
    }
    if (node.items !== undefined) {
      array.forEach((item, index) => problems.push(...validate(item, node.items, `${path}[${index}]`)));
    }
  }

  return problems;
}
