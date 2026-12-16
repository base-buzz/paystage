#!/usr/bin/env node
/**
 * Layer A of the PayStage conformance suite — is `packages/skill` a valid Agent Plugins plugin?
 *
 * Agent Plugins publishes schemas and a client checklist but no validator, so a manifest typo or a
 * skill whose frontmatter does not match its directory is found by whichever client loads it first.
 * This check closes that gap with a zero-dependency JSON Schema subset validator over the schemas
 * vendored in `packages/skill/schemas/` (the published schemas, copied verbatim):
 *
 *  - `plugin.json` validates against the schema its `$schema` names, keeps the required `$schema`
 *    and `name`, and the name satisfies §5.5 (1–64 chars, `a-z0-9.-`, alphanumeric ends, no `--`
 *    or `..`). It is also validated against the 1.0.0 schema with only `$schema` re-pointed, so the
 *    manifest stays compatible with the release 1.1.0 superseded (2026-12-16).
 *  - `skills/` is discovered one level deep (§6.1 / §7.1). Every immediate child `SKILL.md` is
 *    validated against the Agent Skills specification: required frontmatter, `name` constraints
 *    and name == parent directory, `description` 1–1024 chars, and optional field constraints.
 *  - `mcp.json` validates against its schema, targets the same version as `plugin.json`, and
 *    carries one supported transport (`stdio` or `streamable-http`; legacy `sse` is rejected here)
 *    with the URL / path / header rules from §7.2.1.
 *  - `hooks.json` (Agent Plugins 1.1.0) validates against the 1.1.0 hooks schema, targets the same
 *    version, and its `PreToolUse` handler is a plugin-relative executable that stays inside the
 *    plugin root.
 *  - `package.json` ships every plugin asset and its `test` script runs the conformance suite
 *    instead of the no-op it carried before #1360.
 *
 *   node scripts/check-agent-plugin.mjs
 *
 * Exit 0 conformant · 1 a schema/spec violation · 2 a schema file or package could not be read.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SKILL_PACKAGE_DIR = join(ROOT, "packages", "skill");
const SCHEMA_ROOT = join(SKILL_PACKAGE_DIR, "schemas", "agent-plugins");
export const SUPPORTED_VERSIONS = ["1.0.0", "1.1.0"];
export const SUPPORTED_MCP_TRANSPORTS = ["stdio", "streamable-http"];
const SCHEMA_KINDS = ["plugin", "mcp", "hooks"];

const schemaCache = new Map();

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ak = Object.keys(a);
    const bk = Object.keys(b);
    return ak.length === bk.length && ak.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

function schemaVersionFrom(value) {
  if (typeof value !== "string") return null;
  const match = /^https:\/\/agent-plugins\.org\/schemas\/(\d+\.\d+\.\d+)\/(plugin|mcp|hooks)\.schema\.json$/.exec(value);
  return match ? { version: match[1], kind: match[2] } : null;
}

/** Load one of the vendored official schemas and assert its canonical `$id`. */
export function loadSchema(version, kind, root = SCHEMA_ROOT) {
  const key = `${root}:${version}/${kind}`;
  if (schemaCache.has(key)) return schemaCache.get(key);
  if (!SCHEMA_KINDS.includes(kind)) throw new Error(`unknown Agent Plugins schema kind "${kind}"`);
  if (!SUPPORTED_VERSIONS.includes(version)) throw new Error(`unsupported Agent Plugins version "${version}"`);
  const path = join(root, version, `${kind}.schema.json`);
  const schema = JSON.parse(readFileSync(path, "utf8"));
  const expectedId = `https://agent-plugins.org/schemas/${version}/${kind}.schema.json`;
  if (schema.$id !== expectedId) {
    throw new Error(`${relative(root, path)} has $id ${schema.$id ?? "(absent)"}, expected ${expectedId}`);
  }
  schemaCache.set(key, schema);
  return schema;
}

/** Resolve a local JSON pointer (`#/$defs/...`) against a schema document. */
export function resolveSchemaRef(rootSchema, ref) {
  if (typeof ref !== "string" || !ref.startsWith("#/")) {
    throw new Error(`unsupported schema ref "${ref}"`);
  }
  let node = rootSchema;
  for (const raw of ref.slice(2).split("/")) {
    const part = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!isPlainObject(node) && !Array.isArray(node)) throw new Error(`schema ref "${ref}" does not resolve`);
    node = node[part];
    if (node === undefined) throw new Error(`schema ref "${ref}" does not resolve`);
  }
  return node;
}

function matchesType(type, value) {
  switch (type) {
    case "object":
      return isPlainObject(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      throw new Error(`unsupported schema type "${type}"`);
  }
}

function matchesSchema(schema, value, rootSchema, path = "$") {
  const errors = [];
  validateNode(schema, value, path, rootSchema, errors);
  return errors.length === 0;
}

function validateNode(schema, value, path, rootSchema, errors) {
  if (schema === true) return;
  if (schema === false) {
    errors.push(`${path}: schema forbids any value`);
    return;
  }
  if (!isPlainObject(schema)) return;

  if (schema.$ref !== undefined) {
    validateNode(resolveSchemaRef(rootSchema, schema.$ref), value, path, rootSchema, errors);
  }

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => matchesType(type, value))) {
      errors.push(`${path}: expected ${types.join(" | ")}, got ${Array.isArray(value) ? "array" : value === null ? "null" : typeof value}`);
      return;
    }
  }

  if (Object.hasOwn(schema, "const") && !deepEqual(value, schema.const)) {
    errors.push(`${path}: must equal ${JSON.stringify(schema.const)}`);
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((candidate) => deepEqual(value, candidate))) {
    errors.push(`${path}: must be one of ${schema.enum.map((v) => JSON.stringify(v)).join(", ")}`);
  }

  if (Array.isArray(schema.anyOf)) {
    const matches = schema.anyOf.filter((sub) => matchesSchema(sub, value, rootSchema, path)).length;
    if (matches === 0) errors.push(`${path}: matches none of anyOf`);
  }

  if (Array.isArray(schema.oneOf)) {
    const matches = schema.oneOf.filter((sub) => matchesSchema(sub, value, rootSchema, path)).length;
    if (matches !== 1) errors.push(`${path}: matches ${matches} of oneOf (exactly 1 required)`);
  }

  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf) validateNode(sub, value, path, rootSchema, errors);
  }

  if (Object.hasOwn(schema, "not")) {
    const matches = matchesSchema(schema.not, value, rootSchema, path);
    if (matches) errors.push(`${path}: must not match the "not" schema`);
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: shorter than minLength ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${path}: longer than maxLength ${schema.maxLength}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: does not match pattern ${schema.pattern}`);
    }
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: below minimum ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: above maximum ${schema.maximum}`);
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path}: fewer than minItems ${schema.minItems}`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push(`${path}: more than maxItems ${schema.maxItems}`);
    }
    if (schema.items !== undefined) {
      value.forEach((item, index) => validateNode(schema.items, item, `${path}[${index}]`, rootSchema, errors));
    }
  }

  if (isPlainObject(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.hasOwn(value, key)) errors.push(`${path}: missing required property "${key}"`);
      }
    }
    const properties = isPlainObject(schema.properties) ? schema.properties : {};
    for (const [key, sub] of Object.entries(properties)) {
      if (Object.hasOwn(value, key)) validateNode(sub, value[key], `${path}.${key}`, rootSchema, errors);
    }
    if (schema.propertyNames !== undefined) {
      for (const key of Object.keys(value)) {
        validateNode(schema.propertyNames, key, `${path}.<${key}>`, rootSchema, errors);
      }
    }
    if (schema.additionalProperties !== undefined) {
      for (const key of Object.keys(value)) {
        if (Object.hasOwn(properties, key)) continue;
        if (schema.additionalProperties === false) {
          errors.push(`${path}: unknown property "${key}"`);
        } else {
          validateNode(schema.additionalProperties, value[key], `${path}.${key}`, rootSchema, errors);
        }
      }
    }
  }
}

/**
 * Validate `value` against a schema object. `rootSchema` defaults to `schema`, pass it separately
 * when validating a fragment resolved from `$defs`.
 */
export function validateAgainstSchema(schema, value, rootSchema = schema, path = "$") {
  const errors = [];
  validateNode(schema, value, path, rootSchema, errors);
  return errors;
}

/** §5.5 plugin name constraints, independent of which supported schema version is declared. */
export function validatePluginName(name) {
  const problems = [];
  if (typeof name !== "string") return ["name must be a string"];
  if (name.length < 1 || name.length > 64) problems.push("name must be 1–64 characters");
  if (!/^[a-z0-9.-]*$/.test(name)) problems.push("name may contain only lowercase a-z, 0-9, '-' and '.'");
  if (name.length > 0 && (!/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name))) {
    problems.push("name must start and end with an alphanumeric character");
  }
  if (name.includes("--")) problems.push("name must not contain '--'");
  if (name.includes("..")) problems.push("name must not contain '..'");
  return problems;
}

/** Validate plugin.json against its declared schema and the §5.5 name constraints. */
export function validatePluginManifest(doc) {
  const problems = [];
  if (!isPlainObject(doc)) return { problems: ["plugin.json must be a JSON object"], version: null };
  const declared = schemaVersionFrom(doc.$schema);
  if (!declared || declared.kind !== "plugin") {
    problems.push(`$schema must be a canonical Agent Plugins plugin schema URL, got ${JSON.stringify(doc.$schema)}`);
  } else if (!SUPPORTED_VERSIONS.includes(declared.version)) {
    problems.push(`$schema targets unsupported Agent Plugins ${declared.version}`);
  } else {
    try {
      const schema = loadSchema(declared.version, "plugin");
      problems.push(...validateAgainstSchema(schema, doc));
    } catch (error) {
      problems.push(`cannot load plugin schema: ${error.message}`);
    }
  }
  problems.push(...validatePluginName(doc.name).map((problem) => `name: ${problem}`));
  return { problems, version: declared?.kind === "plugin" ? declared.version : null };
}

/** Validate skills/<child>/SKILL.md against the Agent Skills specification. */
export function validateSkillText(text, { directoryName = null } = {}) {
  const problems = [];
  if (typeof text !== "string") return { problems: ["SKILL.md is not readable text"], meta: null };
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines[0] !== "---") {
    return { problems: ["SKILL.md must begin with YAML frontmatter ('---' on line 1)"], meta: null };
  }
  let closing = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i] === "---") {
      closing = i;
      break;
    }
  }
  if (closing === -1) return { problems: ["SKILL.md frontmatter has no closing '---'"], meta: null };

  const frontmatterLines = lines.slice(1, closing);
  const body = lines.slice(closing + 1).join("\n");
  const fields = {};
  let currentMap = null;
  let blockKey = null;
  let blockLines = [];
  let blockStyle = null;

  const flushBlock = () => {
    if (blockKey === null) return;
    fields[blockKey] = blockStyle === "|" ? blockLines.join("\n") : blockLines.join(" ");
    blockKey = null;
    blockLines = [];
    blockStyle = null;
  };
  const flushMap = () => {
    if (currentMap !== null && fields[currentMap] === undefined) fields[currentMap] = {};
    currentMap = null;
  };
  const parseScalar = (raw, lineNumber, typed = false) => {
    const value = raw.trim();
    if (value.length === 0) return "";
    if (value.startsWith('"')) {
      try {
        return JSON.parse(value);
      } catch {
        problems.push(`line ${lineNumber}: invalid double-quoted YAML string`);
        return value;
      }
    }
    if (value.startsWith("'")) {
      if (!value.endsWith("'") || value.length < 2) problems.push(`line ${lineNumber}: invalid single-quoted YAML string`);
      return value.slice(1, -1).replace(/''/g, "'");
    }
    if (typed) {
      if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return Number(value);
      if (value === "true" || value === "false") return value === "true";
      if (value === "null" || value === "~") return null;
    }
    return value;
  };

  for (let index = 0; index < frontmatterLines.length; index += 1) {
    const line = frontmatterLines[index];
    const lineNumber = index + 2;
    if (blockKey !== null) {
      if (/^\s+/.test(line) || line.trim() === "") {
        blockLines.push(line.replace(/^\s{1,2}/, ""));
        continue;
      }
      flushBlock();
    }
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;

    const indentMatch = /^(\s+)/.exec(line);
    if (indentMatch) {
      if (currentMap === null) {
        problems.push(`line ${lineNumber}: unexpected indentation`);
        continue;
      }
      const nested = /^\s+([A-Za-z0-9_.-]+):\s*(.*)$/.exec(line);
      if (!nested) {
        problems.push(`line ${lineNumber}: expected "key: value" inside metadata`);
        continue;
      }
      fields[currentMap][nested[1]] = parseScalar(nested[2], lineNumber, currentMap === "metadata");
      continue;
    }
    flushMap();

    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!match) {
      problems.push(`line ${lineNumber}: expected "key: value" in frontmatter`);
      continue;
    }
    const [, key, rawValue] = match;
    if (Object.hasOwn(fields, key)) problems.push(`line ${lineNumber}: duplicate frontmatter field "${key}"`);
    if (rawValue === "" ) {
      if (key === "metadata") {
        currentMap = key;
        fields[key] = {};
      } else if (key === "description" || key === "license" || key === "compatibility" || key === "name") {
        fields[key] = "";
      } else {
        currentMap = key;
        fields[key] = {};
      }
      continue;
    }
    if (rawValue === "|" || rawValue === ">") {
      blockKey = key;
      blockStyle = rawValue;
      blockLines = [];
      continue;
    }
    fields[key] = parseScalar(rawValue, lineNumber);
  }
  flushBlock();
  flushMap();

  const name = fields.name;
  if (typeof name !== "string" || name.length === 0) {
    problems.push("frontmatter.name is required and must be a non-empty string");
  } else {
    if (name.length > 64) problems.push("frontmatter.name must be at most 64 characters");
    if (!/^[a-z0-9-]+$/.test(name)) problems.push("frontmatter.name may contain only lowercase a-z, 0-9 and '-'");
    if (name.startsWith("-") || name.endsWith("-")) problems.push("frontmatter.name must not start or end with '-'");
    if (name.includes("--")) problems.push("frontmatter.name must not contain '--'");
    if (directoryName !== null && name !== directoryName) {
      problems.push(`frontmatter.name "${name}" must match parent directory "${directoryName}"`);
    }
  }

  const description = fields.description;
  if (typeof description !== "string" || description.trim().length === 0) {
    problems.push("frontmatter.description is required and must be non-empty");
  } else if (description.length > 1024) {
    problems.push(`frontmatter.description is ${description.length} characters (max 1024)`);
  }

  if (fields.license !== undefined && typeof fields.license !== "string") {
    problems.push("frontmatter.license must be a string");
  }
  if (fields.compatibility !== undefined) {
    if (typeof fields.compatibility !== "string") problems.push("frontmatter.compatibility must be a string");
    else if (fields.compatibility.length > 500) problems.push("frontmatter.compatibility must be at most 500 characters");
  }
  if (fields.metadata !== undefined) {
    if (!isPlainObject(fields.metadata)) {
      problems.push("frontmatter.metadata must be a map of string keys to string values");
    } else {
      for (const [key, value] of Object.entries(fields.metadata)) {
        if (typeof value !== "string") problems.push(`frontmatter.metadata.${key} must be a string`);
      }
    }
  }
  if (fields["allowed-tools"] !== undefined && typeof fields["allowed-tools"] !== "string") {
    problems.push("frontmatter.allowed-tools must be a space-separated string");
  }
  if (body.trim().length === 0) problems.push("SKILL.md has no Markdown body after frontmatter");

  return {
    problems,
    meta: { name: typeof name === "string" ? name : null, description: typeof description === "string" ? description : null },
  };
}

/**
 * Discover skills exactly as Agent Plugins §6.1 / §7.1 requires: immediate children of `skills/`
 * that contain a regular `SKILL.md`. Deeper `SKILL.md` files are not discovered, so a nested one
 * is reported rather than silently dropped.
 */
export function discoverSkills(skillsDir) {
  const problems = [];
  const skills = [];
  if (!existsSync(skillsDir)) return { skills, problems: [`skills/ is missing at ${skillsDir}`] };
  if (!statSync(skillsDir).isDirectory()) return { skills, problems: [`skills is not a directory at ${skillsDir}`] };

  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillPath = join(skillsDir, entry.name, "SKILL.md");
    if (existsSync(skillPath) && statSync(skillPath).isFile()) {
      skills.push({ directoryName: entry.name, directory: join(skillsDir, entry.name), skillPath });
    }
  }

  const walk = (dir, depth) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs, depth + 1);
      } else if (entry.name === "SKILL.md") {
        const rel = relative(skillsDir, abs).split(sep);
        if (rel.length !== 2) problems.push(`nested SKILL.md at skills/${rel.join("/")} is not discovered (one level only)`);
      }
    }
  };
  walk(skillsDir, 0);

  skills.sort((a, b) => a.directoryName.localeCompare(b.directoryName));
  if (skills.length === 0) problems.push("skills/ has no immediate child directory with a SKILL.md");
  return { skills, problems };
}

function validateHeaders(headers) {
  const problems = [];
  if (!isPlainObject(headers)) return problems;
  const seen = new Set();
  const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
  for (const [name, value] of Object.entries(headers)) {
    if (!TOKEN.test(name)) problems.push(`header name "${name}" is not a valid HTTP token`);
    if (typeof value !== "string") {
      problems.push(`header "${name}" value must be a string`);
      continue;
    }
    if (/[\r\n]/.test(value)) problems.push(`header "${name}" value must not contain CR/LF`);
    const lower = name.toLowerCase();
    if (seen.has(lower)) problems.push(`header "${name}" duplicates an earlier header name (case-insensitive)`);
    seen.add(lower);
  }
  return problems;
}

function isLoopbackHost(hostname) {
  return hostname === "localhost" || hostname === "[::1]" || hostname === "::1" || /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

/** Validate mcp.json against its schema plus the §7.2.1 transport/URL/path rules. */
export function validateMcpConfig(doc, pluginVersion, packageDir = SKILL_PACKAGE_DIR) {
  const problems = [];
  if (!isPlainObject(doc)) return { problems: ["mcp.json must be a JSON object"], version: null, transports: [] };
  const declared = schemaVersionFrom(doc.$schema);
  if (!declared || declared.kind !== "mcp") {
    problems.push(`$schema must be a canonical Agent Plugins mcp schema URL, got ${JSON.stringify(doc.$schema)}`);
  } else if (!SUPPORTED_VERSIONS.includes(declared.version)) {
    problems.push(`$schema targets unsupported Agent Plugins ${declared.version}`);
  } else {
    try {
      problems.push(...validateAgainstSchema(loadSchema(declared.version, "mcp"), doc));
    } catch (error) {
      problems.push(`cannot load mcp schema: ${error.message}`);
    }
  }
  const version = declared?.kind === "mcp" ? declared.version : null;
  if (pluginVersion && version && pluginVersion !== version) {
    problems.push(`mcp.json targets ${version} but plugin.json targets ${pluginVersion} (§10.1 requires they match)`);
  }

  const servers = isPlainObject(doc.mcpServers) ? doc.mcpServers : {};
  const serverEntries = Object.entries(servers);
  if (serverEntries.length === 0) problems.push("mcpServers must contain at least one server");
  const transports = new Set();
  const root = resolve(packageDir);

  for (const [name, server] of serverEntries) {
    if (!isPlainObject(server)) {
      problems.push(`mcpServers.${name}: must be an object`);
      continue;
    }
    const type = server.type;
    if (typeof type !== "string") continue;
    transports.add(type);
    if (!SUPPORTED_MCP_TRANSPORTS.includes(type)) {
      problems.push(`mcpServers.${name}: transport "${type}" is not supported (expected stdio or streamable-http)`);
    }
    if (type === "stdio") {
      const command = server.command;
      if (typeof command === "string") {
        if (command.startsWith("./")) {
          const resolved = resolve(root, command);
          const rel = relative(root, resolved);
          if (rel.startsWith("..") || rel === "") problems.push(`mcpServers.${name}.command escapes the plugin root`);
          else if (!existsSync(resolved)) problems.push(`mcpServers.${name}.command ${command} does not exist`);
        } else if (command.includes("/")) {
          problems.push(`mcpServers.${name}.command must be a bare executable name or a plugin-relative path beginning with ./`);
        }
      }
      if (isPlainObject(server.env) && (Object.hasOwn(server.env, "PLUGIN_ROOT") || Object.hasOwn(server.env, "PLUGIN_DATA"))) {
        problems.push(`mcpServers.${name}.env must not define PLUGIN_ROOT or PLUGIN_DATA`);
      }
      if (typeof server.cwd === "string") {
        const cwd = server.cwd;
        const okForm = cwd.startsWith("./") || cwd === "${PLUGIN_ROOT}" || cwd.startsWith("${PLUGIN_ROOT}/") || cwd === "${PLUGIN_DATA}" || cwd.startsWith("${PLUGIN_DATA}/");
        if (!okForm) problems.push(`mcpServers.${name}.cwd has an unsupported form "${cwd}"`);
        if (cwd.startsWith("./") || cwd.startsWith("${PLUGIN_ROOT}")) {
          const expanded = cwd.replace(/^\$\{PLUGIN_ROOT\}/, ".");
          const resolved = resolve(root, expanded);
          const rel = relative(root, resolved);
          if (rel.startsWith("..")) problems.push(`mcpServers.${name}.cwd escapes the plugin root`);
        }
      }
    } else if (type === "streamable-http" || type === "sse") {
      const url = server.url;
      if (typeof url === "string") {
        let parsed;
        try {
          parsed = new URL(url);
        } catch {
          problems.push(`mcpServers.${name}.url is not a valid absolute URL`);
          parsed = null;
        }
        if (parsed) {
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            problems.push(`mcpServers.${name}.url must be http or https`);
          }
          if (parsed.username || parsed.password) problems.push(`mcpServers.${name}.url must not contain user information`);
          if (parsed.hash) problems.push(`mcpServers.${name}.url must not contain a fragment`);
          if (parsed.protocol === "http:" && !isLoopbackHost(parsed.hostname)) {
            problems.push(`mcpServers.${name}.url must use HTTPS for a non-loopback host`);
          }
        }
      }
      problems.push(...validateHeaders(server.headers).map((problem) => `mcpServers.${name}.${problem}`));
    }
  }
  if (transports.size > 1) problems.push(`mcp.json declares ${transports.size} transports (${[...transports].join(", ")}); this package carries one`);

  return { problems, version, transports: [...transports] };
}

/** Validate hooks.json (Agent Plugins 1.1.0) and resolve its plugin-relative handlers. */
export function validateHooksConfig(doc, pluginVersion, packageDir = SKILL_PACKAGE_DIR) {
  const problems = [];
  if (!isPlainObject(doc)) return { problems: ["hooks.json must be a JSON object"], version: null, handlers: [] };
  const declared = schemaVersionFrom(doc.$schema);
  if (!declared || declared.kind !== "hooks") {
    problems.push(`$schema must be a canonical Agent Plugins hooks schema URL, got ${JSON.stringify(doc.$schema)}`);
  } else if (declared.version !== "1.1.0") {
    problems.push(`hooks are defined by Agent Plugins 1.1.0; got ${declared.version}`);
  } else {
    try {
      problems.push(...validateAgainstSchema(loadSchema(declared.version, "hooks"), doc));
    } catch (error) {
      problems.push(`cannot load hooks schema: ${error.message}`);
    }
  }
  const version = declared?.kind === "hooks" ? declared.version : null;
  if (pluginVersion && version && pluginVersion !== version) {
    problems.push(`hooks.json targets ${version} but plugin.json targets ${pluginVersion}`);
  }

  const handlers = [];
  const root = resolve(packageDir);
  const hooks = isPlainObject(doc.hooks) ? doc.hooks : {};
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue;
    entries.forEach((entry, index) => {
      if (!isPlainObject(entry) || typeof entry.command !== "string") return;
      const label = `hooks.${event}[${index}]`;
      const command = entry.command;
      const isRelative = command.startsWith("./");
      if (!isRelative && (command.includes("/") || !/^[A-Za-z0-9._-]+$/.test(command))) {
        problems.push(`${label}.command must be a bare executable name or a plugin-relative path beginning with ./`);
      }
      if (command.includes("${PLUGIN_ROOT}") || command.includes("${PLUGIN_DATA}")) {
        problems.push(`${label}.command must not use placeholder expansion`);
      }
      let resolved = null;
      if (isRelative) {
        resolved = resolve(root, command);
        const rel = relative(root, resolved);
        if (rel.startsWith("..") || rel === "") {
          problems.push(`${label}.command escapes the plugin root`);
        } else if (!existsSync(resolved)) {
          problems.push(`${label}.command ${command} does not exist`);
        } else {
          const stat = statSync(resolved);
          if (!stat.isFile()) problems.push(`${label}.command ${command} is not a regular file`);
          else if ((stat.mode & 0o111) === 0) problems.push(`${label}.command ${command} is not executable`);
        }
      }
      handlers.push({ event, command, resolved });
    });
  }
  if (!Array.isArray(hooks.PreToolUse) || hooks.PreToolUse.length === 0) {
    problems.push("hooks.PreToolUse must declare at least one handler");
  }
  return { problems, version, handlers };
}

/** The npm tarball must carry every plugin asset, and `npm test` must run the conformance suite. */
export function validatePackageManifest(pkg) {
  const problems = [];
  if (!isPlainObject(pkg)) return ["package.json must be a JSON object"];
  const files = Array.isArray(pkg.files) ? pkg.files.map(String) : [];
  const required = ["plugin.json", "mcp.json", "hooks.json", "hooks", "skills", "SKILL.md", "README.md"];
  for (const asset of required) {
    if (!files.some((entry) => entry === asset || entry === `${asset}/`)) {
      problems.push(`package.json files[] does not ship ${asset}`);
    }
  }
  const testScript = pkg.scripts?.test ?? "";
  if (testScript === 'node -e "process.exit(0)"' || !testScript.includes("conformance.test.mjs")) {
    problems.push(`package.json scripts.test must run tests/conformance.test.mjs, got ${JSON.stringify(testScript)}`);
  }
  return problems;
}

/** Full Layer A evaluation of a plugin directory. */
export function evaluatePlugin(packageDir = SKILL_PACKAGE_DIR) {
  const problems = [];
  const details = {};
  const readJson = (name) => {
    const path = join(packageDir, name);
    if (!existsSync(path)) {
      problems.push(`${name}: missing`);
      return null;
    }
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      problems.push(`${name}: not valid JSON — ${String(error.message).split("\n")[0]}`);
      return null;
    }
  };

  const pkg = readJson("package.json");
  const manifest = readJson("plugin.json");
  const mcp = readJson("mcp.json");
  const hooks = readJson("hooks.json");

  let pluginVersion = null;
  if (manifest) {
    const result = validatePluginManifest(manifest);
    pluginVersion = result.version;
    problems.push(...result.problems.map((problem) => `plugin.json: ${problem}`));
    details.pluginVersion = pluginVersion;
    details.pluginName = manifest.name;
    if (pluginVersion && !result.problems.some((p) => p.startsWith("$schema"))) {
      // Compatibility check against the release 1.1.0 superseded: same fields, `$schema` re-pointed.
      try {
        const projected = {
          ...manifest,
          $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
        };
        const projectedProblems = validateAgainstSchema(loadSchema("1.0.0", "plugin"), projected);
        problems.push(...projectedProblems.map((problem) => `plugin.json (1.0.0 projection): ${problem}`));
      } catch (error) {
        problems.push(`plugin.json (1.0.0 projection): cannot load 1.0.0 schema — ${error.message}`);
      }
    }
    if (pkg && manifest.version !== undefined && manifest.version !== pkg.version) {
      problems.push(`plugin.json version ${manifest.version} does not match package.json version ${pkg.version}`);
    }
  }

  if (mcp) {
    const result = validateMcpConfig(mcp, pluginVersion, packageDir);
    problems.push(...result.problems.map((problem) => `mcp.json: ${problem}`));
    details.mcpTransports = result.transports;
  }

  if (hooks) {
    const result = validateHooksConfig(hooks, pluginVersion, packageDir);
    problems.push(...result.problems.map((problem) => `hooks.json: ${problem}`));
    details.hooksVersion = result.version;
    details.hookHandlers = result.handlers.map((handler) => `${handler.event}:${handler.command}`);
  }

  const skillsDir = join(packageDir, "skills");
  const discovered = discoverSkills(skillsDir);
  problems.push(...discovered.problems.map((problem) => `skills/: ${problem}`));
  details.skills = [];
  for (const skill of discovered.skills) {
    const text = readFileSync(skill.skillPath, "utf8");
    const result = validateSkillText(text, { directoryName: skill.directoryName });
    problems.push(...result.problems.map((problem) => `skills/${skill.directoryName}/SKILL.md: ${problem}`));
    details.skills.push(skill.directoryName);
  }

  const rootSkillPath = join(packageDir, "SKILL.md");
  if (!existsSync(rootSkillPath)) {
    problems.push("SKILL.md: missing");
  } else {
    const result = validateSkillText(readFileSync(rootSkillPath, "utf8"), { directoryName: null });
    problems.push(...result.problems.map((problem) => `SKILL.md: ${problem}`));
  }

  if (pkg) {
    problems.push(...validatePackageManifest(pkg).map((problem) => `package.json: ${problem}`));
  }

  return { ok: problems.length === 0, problems, details };
}

function main() {
  let result;
  try {
    result = evaluatePlugin(SKILL_PACKAGE_DIR);
  } catch (error) {
    console.error(`agent-plugin: UNVERIFIABLE — ${String(error.message).split("\n")[0]}`);
    return 2;
  }
  for (const problem of result.problems) console.error(`  FAIL ${problem}`);
  if (!result.ok) {
    console.log(`agent-plugin: ${result.problems.length} problem(s) — the package does not conform`);
    return 1;
  }
  const { pluginVersion, pluginName, mcpTransports, skills, hookHandlers } = result.details;
  console.log(
    `agent-plugin: plugin.json ${pluginName}@${pluginVersion} (also passes 1.0.0 schema projection), ` +
      `${skills.length} skill(s) [${skills.join(", ")}], mcp.json [${mcpTransports.join(", ")}], ` +
      `hooks.json ${result.details.hooksVersion} [${hookHandlers.join(", ")}] — 1.1.0 published`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main());
}
