#!/usr/bin/env node
/**
 * An agent has to be able to answer "what does this do, and what do I call" from the files we publish.
 *
 * Discovery is not a registry rank — that turned out not to be ours to influence (see backlog #151). What is ours: the
 * text an agent reads after it finds us. The original surfaces are checkable from source:
 *
 *  - `/llms.txt` and `/llms-full.txt` carry a **question → call** table, so an agent maps its task to a tool without
 *    reading prose;
 *  - the landing page carries **JSON-LD**, because an agent that arrives from a search result gets HTML, not llms.txt;
 *  - both are generated from the same manifest, so they cannot disagree about the tool count.
 *
 * #951 adds the other half: the four `.well-known` discovery files must be **served on the MCP host and on the paid
 * (x402) endpoint host**, and this one check asserts each file on each host — eight assertions.
 *
 * #957 adds the parity guard: a ninth line proves both hosts assemble the x402 document from one builder and one
 * generated seller list. The shape assertion alone passed while the apex served a stale three-resource copy; the
 * source guard now fails on a hand-typed apex route, and `--live` compares the two bodies field by field.
 *
 * ## Which four, and why (no file in the tree enumerates them as a set)
 *
 * `grep -rn "discovery file"` finds no list: the tree names the files separately, in the route headers that serve them.
 * The set below is applied from those headers, not invented, and excludes the two `.well-known` paths that are not
 * discovery documents (stated here so nothing is dropped silently):
 *
 *  1. `/.well-known/paystage.json`          — the agent manifest. `apps/console/src/lib/agent-manifest.ts:2`
 *                                             "Single source of truth for the machine-readable surface".
 *  2. `/.well-known/x402`                    — `apps/hosted/src/routes/well-known.ts:4` "the compatibility discovery
 *                                             document", whose `resources` list is the whole point.
 *  3. `/.well-known/mcp.json`                — `apps/hosted/src/routes/well-known-mcp.ts:2` "the server card an
 *                                             MCP-native crawler looks for first".
 *  4. `/.well-known/agent-registration.json` — `apps/hosted/src/routes/well-known.ts:51` "the three files an agent looks
 *                                             for", published for standards-completeness (#611).
 *
 *  Excluded, explicitly: `/.well-known/paystage-receipt-key.json` is a JWKS — its route header says it is published "so
 *  any caller can verify a receipt", i.e. verification material, not a discovery document — and `security.txt` is a
 *  security-contact convention. Serving either is fine; neither is one of the four.
 *
 * ## The two surfaces
 *
 *  - **MCP host — `api.paystage.xyz`.** `apps/hosted/wrangler.toml` route, and `apps/hosted/src/app.ts` mounts
 *    `app.all("/mcp", …)`. It is where the canonical MCP endpoint answers.
 *  - **Paid endpoint host — `paystage.xyz`.** `apps/console/src/app/api/hosted/[slug]/route.ts:16` is literally
 *    "the paid endpoint": it builds the x402 402 and settles it. The console Worker is the host that serves it.
 *
 * A source-mode assertion proves the declaration and its JSON shape in the tree (this is what `ci-local` runs, so a
 * failure is not a network outage). `--live` fetches the two hosts and asserts HTTP 200, `application/json`, and the
 * same body shape — that is the runtime half, and it is red until the change is deployed.
 *
 * #2060: the two `paystage.json` manifests must list **exactly the same tool set** (missing and extra both fail) and
 * state a true `tool_count` (its own `tools.length` and `TOOL_NAMES.length`). The `cadence` workflow runs the `--live`
 * form daily at 09:00 NZDT (`0 20 * * *`), so a deploy that drifts turns the workflow red.
 *
 *   node scripts/check-agent-discovery.mjs            # 8 declarations + tool-set/count + x402 parity + older checks
 *   node scripts/check-agent-discovery.mjs --live     # the same 8 against the live hosts, plus tool-set/count + body parity
 *
 * Exit 0 all assertions pass · 1 a file is missing, unserved or the wrong shape · 2 cannot read the tree.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LIVE = process.argv.includes("--live");

/**
 * The four, each with the JSON shape a caller may rely on. The predicate is the contract: a 200 with the wrong body is
 * the failure this row exists to make visible, not a pass.
 */
export const DISCOVERY_FILES = [
  {
    path: "/.well-known/paystage.json",
    shape: (json) =>
      typeof json?.name === "string" &&
      Array.isArray(json?.tools) &&
      json.tools.length > 0 &&
      json.tools.every((tool) => typeof tool?.name === "string"),
    describe: "name + non-empty tools[] with a name on each",
    toolNames: (json) => json.tools.map((tool) => tool.name),
  },
  {
    path: "/.well-known/x402",
    shape: (json) =>
      typeof json?.version === "number" && Array.isArray(json?.resources) && json.resources.length > 0,
    describe: "version + non-empty resources[]",
  },
  {
    path: "/.well-known/mcp.json",
    shape: (json) =>
      typeof json?.name === "string" && Array.isArray(json?.transports) && json.transports.length > 0,
    describe: "name + non-empty transports[]",
  },
  {
    path: "/.well-known/agent-registration.json",
    shape: (json) =>
      typeof json?.schema === "string" && typeof json?.name === "string" && typeof json?.url === "string",
    describe: "schema + name + url",
  },
];

/** The two hosts, and the worker/console detail that lets source mode find each declaration. */
export const SURFACES = [
  { id: "mcp", host: "api.paystage.xyz", base: "https://api.paystage.xyz", kind: "worker" },
  { id: "paid", host: "paystage.xyz", base: "https://paystage.xyz", kind: "console" },
];

/**
 * #1857: the versioned card URL, derived from the package rather than typed.
 *
 * `/.well-known/mcp.json` used to 308 to this path, so a card read was two requests and a client that did not
 * follow redirects read nothing. The canonical path now answers 200, but the pinned URL stays a real address
 * (a client may pin a version), so the counters have to count it too: a redirect that is followed is one card
 * read, not zero, and a pinned fetch is one card read on the same card.
 */
export const MCP_CARD_PATHS = ["/.well-known/mcp.json", "/.well-known/mcp/v<version>.json"];

/** Is this path the canonical card or a pinned version of it? `null` path is never a card. */
export function isMcpCardPath(path) {
  if (typeof path !== "string") return false;
  return path === "/.well-known/mcp.json" || /^\/\.well-known\/mcp\/v\d+\.\d+\.\d+(?:-[^/]+)?\.json$/.test(path);
}

/**
 * Count one card read from a request log, following at most one redirect.
 *
 * The fixture that proves it is `scripts/fixtures/discovery/card-read-redirect.json`: a client asks the canonical
 * path, gets the 308, and fetches the pinned URL. Counting only 200s scores that as one read at the pinned path and
 * zero at the canonical one; counting both scores two; counting the *session* scores one. The last is the number the
 * row is about, so a followed redirect is one read and a bare pinned fetch is also one read.
 */
export function countCardReads(requests) {
  const reads = [];
  for (let index = 0; index < requests.length; index += 1) {
    const request = requests[index];
    if (!isMcpCardPath(request?.path)) continue;
    const status = Number(request.status);
    if (status >= 300 && status < 400 && request.location) {
      // A redirect is not a read by itself; the fetch of its target is. Count the pair once, at the pinned path.
      const next = requests[index + 1];
      const followed = isMcpCardPath(next?.path) && Number(next?.status) === 200;
      reads.push({ path: followed ? next.path : request.path, status: followed ? 200 : status, followed: followed, counted: followed });
      if (followed) index += 1;
      continue;
    }
    if (status === 200) reads.push({ path: request.path, status, followed: false, counted: true });
  }
  return reads;
}

/**
 * #957: the one source of the x402 document.
 *
 * Both routes call `buildX402Discovery`; that module imports the generated seller list. The parity check
 * below asserts this in source mode, so an apex route that goes back to a hand-typed `resources` array is
 * red before it is deployed — which is exactly the state this row found.
 */
const X402_SHARED_BUILDER = "apps/hosted/src/x402-discovery.ts";
const X402_GENERATED_DOCUMENT = "apps/hosted/src/generated/x402-sellers.generated.json";
const X402_HOSTED_ROUTE = "apps/hosted/src/routes/well-known.ts";
const X402_APEX_ROUTE = "apps/console/src/app/x402/discovery/route.ts";

/** #2060: the two manifest sources whose tool lists must be the same set. */
const API_MANIFEST_SOURCE = "apps/hosted/src/routes/well-known-manifest.ts";
const APEX_MANIFEST_SOURCE = "apps/console/src/lib/agent-manifest.ts";

/** Where each file is declared on each surface. Missing entries are the assertion's failure, not a silent skip. */
const DECLARATIONS = {
  worker: {
    "/.well-known/paystage.json": { route: "apps/hosted/src/routes/well-known-manifest.ts", markers: ["TOOL_NAMES", "tools"] },
    "/.well-known/x402": {
      route: X402_HOSTED_ROUTE,
      markers: ["buildX402Discovery", "resources", "sellersSchema"],
      follow: [X402_SHARED_BUILDER],
    },
    "/.well-known/mcp.json": { route: "apps/hosted/src/routes/well-known-mcp.ts", markers: ["transports"] },
    "/.well-known/agent-registration.json": { route: "apps/hosted/src/routes/well-known.ts", markers: ["schema"] },
  },
  console: {
    "/.well-known/paystage.json": {
      rewriteTo: "/agent-manifest.json",
      route: "apps/console/src/app/agent-manifest.json/route.ts",
      markers: ["PAYSTAGE_MANIFEST"],
    },
    "/.well-known/x402": {
      rewriteTo: "/x402/discovery",
      route: X402_APEX_ROUTE,
      markers: ["buildX402Discovery", "resources", "sellersSchema"],
      follow: [X402_SHARED_BUILDER],
    },
    "/.well-known/mcp.json": { static: "apps/console/public/.well-known/mcp.json" },
    "/.well-known/agent-registration.json": {
      rewriteTo: "/agent-registration.json",
      route: "apps/console/src/app/agent-registration.json/route.ts",
      markers: ["schema"],
    },
  },
};

/** A reader that returns null rather than throwing, so a missing declaration is one failed assertion. */
function treeReader(root) {
  return (relative) => {
    try {
      return readFileSync(join(root, relative), "utf8");
    } catch {
      return null;
    }
  };
}

/**
 * The 8 source assertions, pure over a `read(relativePath) -> string|null` function.
 *
 * Exported for the negative fixture: a guard that cannot fail is a guard nobody should trust.
 */
export function evaluateDiscoverySources(read) {
  const assertions = [];
  const problems = [];

  const record = (surface, file, ok, detail) => {
    assertions.push({ name: `${surface.host} ${file.path}`, ok, detail });
    if (!ok) problems.push(`${surface.host} ${file.path}: ${detail}`);
  };

  const appSource = read("apps/hosted/src/app.ts") ?? "";

  for (const surface of SURFACES) {
    for (const file of DISCOVERY_FILES) {
      const declaration = DECLARATIONS[surface.kind]?.[file.path];
      if (!declaration) {
        record(surface, file, false, "no declaration is registered for this path");
        continue;
      }

      /** The console may serve a static public file; everything else is a route behind a middleware rewrite. */
      if (declaration.static) {
        const text = read(declaration.static);
        if (text === null) {
          record(surface, file, false, `${declaration.static} is missing`);
          continue;
        }
        let json;
        try {
          json = JSON.parse(text);
        } catch {
          record(surface, file, false, `${declaration.static} is not JSON`);
          continue;
        }
        const ok = file.shape(json);
        record(surface, file, ok, ok ? `static ${declaration.static} — ${file.describe}` : `static body is not ${file.describe}`);
        continue;
      }

      if (surface.kind === "console") {
        const middleware = read("apps/console/src/middleware.ts") ?? "";
        if (!middleware.includes(`"${file.path}"`)) {
          record(surface, file, false, `middleware.ts has no rewrite for ${file.path}`);
          continue;
        }
        if (declaration.rewriteTo && !middleware.includes(`"${declaration.rewriteTo}"`)) {
          record(surface, file, false, `middleware.ts does not rewrite to ${declaration.rewriteTo}`);
          continue;
        }
      }

      const route = read(declaration.route);
      if (route === null) {
        record(surface, file, false, `${declaration.route} is missing`);
        continue;
      }
      const answersJson =
        /NextResponse\.json\(|Response\.json\(|c\.json\(/.test(route) ||
        (/new Response\(/.test(route) && /application\/json/i.test(route));
      if (!answersJson) {
        record(surface, file, false, `${declaration.route} does not answer with a JSON response`);
        continue;
      }
      // A route may render from a lib module; follow one import so the shape markers are read where the data is.
      let text = route;
      const imported = route.match(/from "@\/(lib\/[\w./-]+)"/)?.[1];
      if (imported) text += read(`apps/console/src/${imported}.ts`) ?? "";

      // #957: follow the shared modules a declaration builds from. A missing followed file is the
      // assertion's failure too, not a silently empty string that happens to satisfy no marker.
      let followedMissing = null;
      for (const followed of declaration.follow ?? []) {
        const followedText = read(followed);
        if (followedText === null) {
          followedMissing = followed;
          break;
        }
        text += followedText;
      }
      if (followedMissing !== null) {
        record(surface, file, false, `${followedMissing} is missing`);
        continue;
      }

      const missing = declaration.markers.filter((marker) => !text.includes(marker));
      if (missing.length) {
        record(surface, file, false, `${declaration.route} has no ${missing.join(", ")}`);
        continue;
      }

      if (surface.kind === "worker") {
        /**
         * **Any exported name may be the router.** The first version took the first `export const` in the file, so a route module
         * that exports a constant before its router (`well-known-mcp.ts` exports MCP_PACKAGE_NAME first) was reported as "not
         * mounted" while it was mounted — a checker reading the wrong symbol (2026-12-10, red on `51a3d0c`).
         */
        const exported = [...route.matchAll(/export const (\w+)/g)].map((m) => m[1]);
        if (exported.length === 0) {
          record(surface, file, false, `${declaration.route} exports no router to mount`);
          continue;
        }
        // The import alone is not a mount: the router has to be attached to the app.
        const mountedBy = exported.find((name) =>
          new RegExp(`app\\.route\\(\\s*["']/["']\\s*,\\s*${name}`).test(appSource));
        if (!mountedBy) {
          record(surface, file, false, `none of ${exported.join(", ")} is mounted in apps/hosted/src/app.ts`);
          continue;
        }
        if (!route.includes(`"${file.path}"`)) {
          record(surface, file, false, `${declaration.route} does not declare ${file.path}`);
          continue;
        }
      }

      record(surface, file, true, `${declaration.route} — JSON, ${file.describe}`);
    }
  }

  /**
   * #2060: the two manifests, read from the sources that publish them.
   *
   * The API host's tools come from `TOOL_NAMES` (the route maps them); the apex's are the `name` fields of `TOOLS`.
   * Inclusion-only let an extra tool on the apex ship green; this is exact set equality plus the stated count. The
   * apex states no `tool_count` today, so its count is the length of the list it publishes — a `tool_count` added
   * there later is read and checked the same way as the API's.
   */
  const expectedTools = toolNamesFromSource(read);
  const apiManifestSource = read(API_MANIFEST_SOURCE) ?? "";
  const apexManifestSource = read(APEX_MANIFEST_SOURCE) ?? "";
  const apexTools = apexToolNamesFromSource(read);
  const apiToolCount = toolCountFromExpression(
    apiManifestSource.match(/\btool_count:\s*([^,\n]+)/)?.[1],
    { expectedTools, apexTools },
  );
  const apexCountExpression = apexManifestSource.match(/\btool_count:\s*([^,\n]+)/)?.[1];
  const apexToolCount =
    apexCountExpression === undefined
      ? apexTools.length
      : toolCountFromExpression(apexCountExpression, { expectedTools, apexTools });
  const toolSetParity = evaluateToolSetParity({
    apiTools: expectedTools,
    apexTools,
    apiToolCount,
    apexToolCount,
    expectedTools,
  });
  const toolSetName = `${SURFACES[1].host} + ${SURFACES[0].host} /.well-known/paystage.json same tool set and count`;
  assertions.push({ name: toolSetName, ok: toolSetParity.ok, detail: toolSetParity.detail });
  for (const problem of toolSetParity.problems) problems.push(`${toolSetName}: ${problem}`);

  return { assertions, problems };
}

/**
 * #957: source-mode proof that both hosts assemble the x402 document from one place.
 *
 * A shape assertion cannot tell a shared document from two copies that happen to have `version` and
 * `resources`. This one follows the imports: both routes must call `buildX402Discovery`, and the
 * builder must import the generated seller document. It also refuses an apex route that carries its
 * own `https://api.paystage.xyz/...` resource list — the exact regression this row found.
 */
export function evaluateX402SourceParity(read) {
  const problems = [];
  const builder = read(X402_SHARED_BUILDER);
  const hosted = read(X402_HOSTED_ROUTE);
  const apex = read(X402_APEX_ROUTE);

  if (builder === null) {
    problems.push(`${X402_SHARED_BUILDER} is missing — there is no shared builder`);
  } else {
    if (!builder.includes("generated/x402-sellers.generated.json")) {
      problems.push(`${X402_SHARED_BUILDER} does not import ${X402_GENERATED_DOCUMENT}`);
    }
    if (!builder.includes("buildX402Discovery")) {
      problems.push(`${X402_SHARED_BUILDER} exports no buildX402Discovery`);
    }
  }

  if (hosted === null) {
    problems.push(`${X402_HOSTED_ROUTE} is missing`);
  } else if (!hosted.includes("buildX402Discovery")) {
    problems.push(`${X402_HOSTED_ROUTE} does not call buildX402Discovery — the API host is not using the shared document`);
  }

  if (apex === null) {
    problems.push(`${X402_APEX_ROUTE} is missing — the apex has no x402 route`);
  } else {
    if (!apex.includes("buildX402Discovery")) {
      problems.push(`${X402_APEX_ROUTE} does not call buildX402Discovery — the apex is serving a second copy`);
    }
    if (!apex.includes("hosted/src/x402-discovery")) {
      problems.push(`${X402_APEX_ROUTE} does not import ${X402_SHARED_BUILDER}`);
    }
    if (/https:\/\/api\.paystage\.xyz\/v1\//.test(apex)) {
      problems.push(`${X402_APEX_ROUTE} carries its own resource list — the shared builder is the only source`);
    }
  }

  return {
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? `both hosts call ${X402_SHARED_BUILDER}, which imports ${X402_GENERATED_DOCUMENT}`
        : problems.join("; "),
    problems,
  };
}

/**
 * #1247: the discovery probe in the ops tree measures six files, while this page asserts the four our two
 * hosts declare. The two sets drifted once (R363) with only one file in common and nothing red. This guard
 * fails when `docs/discovery-files.md` and the probe disagree unless the doc states which files it asserts
 * and why the probe covers more.
 */
export const PROBE_DISCOVERY_FILES = [
  "/llms.txt",
  "/sitemap.xml",
  "/.well-known/x402",
  "/openapi.json",
  "/.well-known/mcp.json",
  "/.well-known/agent-registration.json",
];

const normalizeDiscoveryPath = (value) => {
  let s = String(value ?? "").trim().replace(/^`+|`+$/g, "");
  s = s.replace(/^https?:\/\/[^/]+/i, "");
  if (!s) return "";
  if (!s.startsWith("/")) s = `/${s}`;
  return s.replace(/\/+$/, "");
};

/** The asserted set is the first Markdown table whose first header cell is `File`; excluded paths in prose stay out. */
export function parseAssertedDiscoveryFiles(markdown) {
  const lines = String(markdown ?? "").split(/\r?\n/);
  const out = [];
  let inTable = false;
  for (const line of lines) {
    if (!inTable) {
      if (/^\s*\|\s*File\s*\|/i.test(line)) inTable = true;
      continue;
    }
    if (!/^\s*\|/.test(line)) break;
    if (/^\s*\|\s*:?-{2,}/.test(line)) continue;
    const first = (line.split("|").slice(1, -1)[0] ?? "").trim();
    const token = first.match(/`([^`]+)`/)?.[1] ?? first;
    const copy = token.trim();
    if (!copy || /^file$/i.test(copy)) continue;
    const looksPath = /^(?:\/|https?:\/\/)/.test(copy) || /^(?:llms\.txt|sitemap\.xml|openapi\.json)$/i.test(copy);
    if (!looksPath) continue;
    const norm = normalizeDiscoveryPath(copy);
    if (norm) out.push(norm);
  }
  return [...new Set(out)];
}

/** A sentence naming the asserted four and the probe's six/more is the allowed explanation for divergence. */
export function explainsProbeSuperset(markdown) {
  const text = String(markdown ?? "").replace(/\s+/g, " ");
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  return sentences.some(
    (sentence) =>
      /\basserts?\b/i.test(sentence) &&
      /\b(four|4)\b/i.test(sentence) &&
      /\bprobe[ds]?\b/i.test(sentence) &&
      /\b(six|6|more|additional|extra|all six)\b/i.test(sentence),
  );
}

/** #1247: probe set vs asserted set. Equal passes; divergent passes only with the explanatory sentence. */
export function evaluateDiscoverySetAlignment(read) {
  const markdown = read("docs/discovery-files.md");
  if (markdown === null) {
    return { ok: false, detail: "docs/discovery-files.md is missing", problems: ["docs/discovery-files.md is missing"] };
  }
  const asserted = parseAssertedDiscoveryFiles(markdown);
  if (asserted.length === 0) {
    const detail = "docs/discovery-files.md has no parseable File table";
    return { ok: false, detail, problems: [detail] };
  }
  const missing = PROBE_DISCOVERY_FILES.filter((file) => !asserted.includes(file));
  const extra = asserted.filter((file) => !PROBE_DISCOVERY_FILES.includes(file));
  if (missing.length === 0 && extra.length === 0) {
    return {
      ok: true,
      detail: `docs/discovery-files.md names the same six files the probe covers`,
      problems: [],
    };
  }
  if (explainsProbeSuperset(markdown)) {
    return {
      ok: true,
      detail: `docs/discovery-files.md asserts ${asserted.length} file(s) and states why the probe covers ${PROBE_DISCOVERY_FILES.length}`,
      problems: [],
    };
  }
  const detail = `probe set and asserted set diverge without the sentence — probe has ${PROBE_DISCOVERY_FILES.join(", ")}; docs/discovery-files.md asserts ${asserted.join(", ")}`;
  return { ok: false, detail, problems: [detail] };
}

/** The fields that make two x402 documents the same document. `ownershipProofs` is host-local. */
const X402_PARITY_FIELDS = ["version", "resources", "freeResources", "instructions", "sellersSchema", "generatedAt", "count", "cap", "sellers"];

/** Compare the API host's document with the apex's; returns one sentence per field that differs. */
export function x402DocumentMismatches(api, apex) {
  if (!api || !apex) return ["one host did not return a readable document"];
  const mismatches = [];
  for (const field of X402_PARITY_FIELDS) {
    if (JSON.stringify(api[field]) !== JSON.stringify(apex[field])) {
      const describe = (value) => {
        if (Array.isArray(value)) return `${value.length} item(s)`;
        if (value && typeof value === "object") return "an object";
        return JSON.stringify(value);
      };
      mismatches.push(`${field}: api ${describe(api[field])} vs apex ${describe(apex[field])}`);
    }
  }
  return mismatches;
}

/** The runtime half: 8 fetches, each asserting status, content type and body shape. */
export async function evaluateDiscoveryLive(fetchImpl = fetch) {
  const assertions = [];
  const problems = [];
  const expectedTools = toolNamesFromSource(treeReader(ROOT));
  const bodies = new Map();

  for (const surface of SURFACES) {
    for (const file of DISCOVERY_FILES) {
      const url = `${surface.base}${file.path}`;
      const name = `${surface.host} ${file.path}`;
      let response;
      try {
        response = await fetchImpl(url, {
          redirect: "follow",
          signal: AbortSignal.timeout(10_000),
          headers: { accept: "application/json" },
        });
      } catch (error) {
        assertions.push({ name, ok: false, detail: `unreachable — ${String(error).slice(0, 80)}` });
        problems.push(`${name}: unreachable`);
        continue;
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (response.status !== 200) {
        const detail = `HTTP ${response.status}, not 200`;
        assertions.push({ name, ok: false, detail });
        problems.push(`${name}: ${detail}`);
        continue;
      }
      if (!/application\/json/i.test(contentType)) {
        const detail = `content-type ${contentType || "(absent)"} is not application/json`;
        assertions.push({ name, ok: false, detail });
        problems.push(`${name}: ${detail}`);
        continue;
      }
      let json;
      try {
        json = await response.json();
      } catch {
        const detail = "body is not valid JSON";
        assertions.push({ name, ok: false, detail });
        problems.push(`${name}: ${detail}`);
        continue;
      }
      if (!file.shape(json)) {
        const detail = `body is not ${file.describe}`;
        assertions.push({ name, ok: false, detail });
        problems.push(`${name}: ${detail}`);
        continue;
      }
      bodies.set(name, json);
      assertions.push({ name, ok: true, detail: `HTTP 200 application/json — ${file.describe}` });
    }
  }

  /**
   * #957: the same document on both hosts, not a `version` + `resources` shape that both happen to satisfy.
   *
   * This is the live half of the row: until it is deployed, the apex still answers its old three-resource
   * copy and this assertion is red. It reuses the eight bodies above; no extra request is made.
   */
  const x402Name = (surface) => `${surface.host} /.well-known/x402`;
  const [apiSurface, apexSurface] = SURFACES;
  const apiX402 = bodies.get(x402Name(apiSurface));
  const apexX402 = bodies.get(x402Name(apexSurface));
  const x402Mismatches = x402DocumentMismatches(apiX402, apexX402);
  const x402ParityName = `${apexSurface.host} + ${apiSurface.host} /.well-known/x402 one document`;
  assertions.push({
    name: x402ParityName,
    ok: x402Mismatches.length === 0,
    detail:
      x402Mismatches.length === 0
        ? "same resources, generatedAt, count and seller[] (ownershipProofs is host-local)"
        : x402Mismatches.join("; "),
  });
  if (x402Mismatches.length > 0) {
    problems.push(`${x402ParityName}: ${x402Mismatches.join("; ")}`);
  }

  /**
   * The manifest is the one file whose body carries the product's tool list. Both copies must name the tools the server
   * registers; two manifests that disagree are worse than one manifest, because a crawler picks either.
   */
  if (expectedTools.length > 0) {
    for (const surface of SURFACES) {
      const name = `${surface.host} /.well-known/paystage.json`;
      const json = bodies.get(name);
      if (!json) continue;
      const listed = DISCOVERY_FILES[0].toolNames(json);
      const missing = expectedTools.filter((tool) => !listed.includes(tool));
      if (missing.length) {
        const detail = `tools[] is missing ${missing.join(", ")}`;
        const entry = assertions.find((assertion) => assertion.name === name);
        if (entry) {
          entry.ok = false;
          entry.detail = detail;
        }
        problems.push(`${name}: ${detail}`);
      }
    }
  }

  /**
   * #2060: exact tool-set equality between the two served manifests and a true `tool_count`, reusing the bodies fetched
   * above (no extra request). Order is not asserted — the manifests do not promise an order — but a repeated name is
   * still a failure because the set would be smaller than the list.
   */
  const manifestName = (surface) => `${surface.host} /.well-known/paystage.json`;
  const apiManifest = bodies.get(manifestName(apiSurface));
  const apexManifest = bodies.get(manifestName(apexSurface));
  const manifestParityName = `${apexSurface.host} + ${apiSurface.host} /.well-known/paystage.json same tool set and count`;
  if (!apiManifest || !apexManifest || expectedTools.length === 0) {
    const detail =
      expectedTools.length === 0
        ? "TOOL_NAMES is empty — there is no expected tool set"
        : "one host did not return a readable paystage.json";
    assertions.push({ name: manifestParityName, ok: false, detail });
    problems.push(`${manifestParityName}: ${detail}`);
  } else {
    const apiTools = DISCOVERY_FILES[0].toolNames(apiManifest);
    const apexTools = DISCOVERY_FILES[0].toolNames(apexManifest);
    const apiToolCount = typeof apiManifest.tool_count === "number" ? apiManifest.tool_count : null;
    // The apex publishes no tool_count today; its tools[] length is the count it does state.
    const apexToolCount = typeof apexManifest.tool_count === "number" ? apexManifest.tool_count : apexTools.length;
    const manifestParity = evaluateToolSetParity({
      apiTools,
      apexTools,
      apiToolCount,
      apexToolCount,
      expectedTools,
    });
    assertions.push({ name: manifestParityName, ok: manifestParity.ok, detail: manifestParity.detail });
    for (const problem of manifestParity.problems) problems.push(`${manifestParityName}: ${problem}`);
  }

  return { assertions, problems };
}

/** The registered tool names, read the same way the parity check reads them. */
export function toolNamesFromSource(read) {
  const source = read("packages/mcp/src/tools.ts");
  if (source === null) return [];
  const block = /export const TOOL_NAMES = \[([\s\S]*?)\] as const/.exec(source)?.[1] ?? "";
  return [...block.matchAll(/"([a-z0-9_]+)"/g)].map((match) => match[1]);
}

/**
 * #2060: the tool names the apex manifest publishes, read from `export const TOOLS: ToolEntry[] = [...]`.
 *
 * The array ends with `];` on its own line (and its entries are `{ name: "...", ... }`), so reading to that line
 * avoids counting a `[]` inside a summary string as a bracket.
 */
export function apexToolNamesFromSource(read) {
  const source = read(APEX_MANIFEST_SOURCE);
  if (source === null) return [];
  const start = source.indexOf("export const TOOLS");
  if (start < 0) return [];
  const end = source.indexOf("\n];", start);
  if (end < 0) return [];
  const block = source.slice(start, end);
  return [...block.matchAll(/\bname:\s*"([a-z0-9_]+)"/g)].map((match) => match[1]);
}

/**
 * #2060: read a manifest's `tool_count` expression. A numeric literal is taken as written; `TOOL_NAMES.length` and
 * `TOOLS.length` are resolved to the lists they name. Any other expression is unreadable (null) rather than guessed.
 */
export function toolCountFromExpression(expression, { expectedTools = [], apexTools = [] } = {}) {
  const value = String(expression ?? "").trim().replace(/,$/, "");
  if (/^\d+$/.test(value)) return Number(value);
  if (value === "TOOL_NAMES.length") return expectedTools.length;
  if (value === "TOOLS.length") return apexTools.length;
  return null;
}

/**
 * #2060: exact tool-set and count parity between the two `paystage.json` manifests.
 *
 * Pure over the tool lists and counts so the fixture can trip each failure without a network or a tree. Missing and
 * extra tools are both named; `tool_count` is checked against its own `tools.length` (the "stated count is true"
 * half) and against `TOOL_NAMES.length` (the "count matches the server" half). Order is not required — the manifests
 * promise a set, not a sequence — but a repeated name is a failure because then the set is smaller than the list.
 */
export function evaluateToolSetParity({ apiTools, apexTools, apiToolCount, apexToolCount, expectedTools } = {}) {
  const problems = [];
  const asList = (value) => (Array.isArray(value) ? value.map((tool) => String(tool)) : []);
  const api = asList(apiTools);
  const apex = asList(apexTools);
  const expected = asList(expectedTools);

  if (expected.length === 0) problems.push("TOOL_NAMES is empty — there is no expected tool set");

  for (const [label, list] of [
    ["api", api],
    ["apex", apex],
  ]) {
    const duplicates = [...new Set(list.filter((tool, index) => list.indexOf(tool) !== index))];
    if (duplicates.length) problems.push(`${label} tools[] repeats ${duplicates.join(", ")}`);
  }

  const apiSet = new Set(api);
  const apexSet = new Set(apex);
  const expectedSet = new Set(expected);

  // Exact set equality between the two manifests: a name on one side and not the other is both a missing and an extra.
  const apiMissing = [...apexSet].filter((tool) => !apiSet.has(tool));
  const apiExtra = [...apiSet].filter((tool) => !apexSet.has(tool));
  if (apiMissing.length) problems.push(`api tools[] is missing ${apiMissing.join(", ")} present on the apex`);
  if (apiExtra.length) problems.push(`api tools[] has extra ${apiExtra.join(", ")} not on the apex`);
  const apexMissing = [...apiSet].filter((tool) => !apexSet.has(tool));
  const apexExtra = [...apexSet].filter((tool) => !apiSet.has(tool));
  if (apexMissing.length) problems.push(`apex tools[] is missing ${apexMissing.join(", ")} present on the api`);
  if (apexExtra.length) problems.push(`apex tools[] has extra ${apexExtra.join(", ")} not on the api`);

  // Each manifest must also name exactly the registered tools, not merely agree with the other manifest.
  for (const [label, set] of [
    ["api", apiSet],
    ["apex", apexSet],
  ]) {
    const missing = [...expectedSet].filter((tool) => !set.has(tool));
    const extra = [...set].filter((tool) => !expectedSet.has(tool));
    if (missing.length) problems.push(`${label} tools[] is missing ${missing.join(", ")} from TOOL_NAMES`);
    if (extra.length) problems.push(`${label} tools[] has extra ${extra.join(", ")} not in TOOL_NAMES`);
  }

  const checkCount = (label, count, length) => {
    if (typeof count !== "number" || !Number.isFinite(count)) {
      problems.push(`${label} tool_count is ${JSON.stringify(count)} — not a readable count`);
      return;
    }
    if (count !== length) problems.push(`${label} tool_count ${count} !== tools.length ${length}`);
    if (count !== expected.length) problems.push(`${label} tool_count ${count} !== TOOL_NAMES.length ${expected.length}`);
  };
  checkCount("api", apiToolCount, api.length);
  checkCount("apex", apexToolCount, apex.length);

  return {
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? `exact ${api.length}-tool set; tool_count ${apiToolCount} = tools.length = TOOL_NAMES.length`
        : problems.join("; "),
    problems,
  };
}

/** The original three-surface assertion (llms.txt, llms-full.txt, JSON-LD) plus the question table. */
export function evaluateAgentText(read) {
  const problems = [];

  const surfaces = [
    { file: "apps/console/src/app/llms.txt/route.ts", label: "/llms.txt", needs: ["Questions an agent asks", "evaluate_mcp_payment"] },
    { file: "apps/console/src/app/llms-full.txt/route.ts", label: "/llms-full.txt", needs: ["Questions an agent asks", "request_testnet_funds"] },
    { file: "apps/console/src/app/page.tsx", label: "landing page", needs: ["application/ld+json", "SoftwareApplication", "FAQPage"] },
  ];

  for (const { file, label, needs } of surfaces) {
    const text = read(file);
    if (text === null) {
      problems.push(`${label}: file not found (${file})`);
      continue;
    }
    for (const needle of needs) {
      if (!text.includes(needle)) problems.push(`${label}: missing ${needle}`);
    }
  }

  /** The question table must name calls that exist — a table of dead tool names is worse than no table. */
  const names = toolNamesFromSource(read);
  if (names.length === 0) problems.push("cannot read TOOL_NAMES from packages/mcp/src/tools.ts");
  const table = read("apps/console/src/app/llms-full.txt/route.ts") ?? "";
  for (const match of table.matchAll(/\|\s*"[^"]+"\s*\|\s*\\`([a-z0-9_]+)\(/g)) {
    if (!names.includes(match[1])) problems.push(`the question table names ${match[1]}, which is not a registered tool`);
  }

  return { problems, toolCount: names.length };
}

async function main() {
  const read = treeReader(ROOT);
  const problems = [];
  const assertions = [];

  const text = evaluateAgentText(read);
  problems.push(...text.problems);

  const discovery = evaluateDiscoverySources(read);
  assertions.push(...discovery.assertions);
  problems.push(...discovery.problems);

  // #957: the eighth shape assertion is not enough to prove one document; this one follows the imports.
  const parity = evaluateX402SourceParity(read);
  assertions.push({
    name: `${SURFACES[1].host} + ${SURFACES[0].host} /.well-known/x402 one source`,
    ok: parity.ok,
    detail: parity.detail,
  });
  problems.push(...parity.problems.map((problem) => `x402 one source: ${problem}`));

  // #1247: the probe and the documented asserted set must agree, or the doc must say why the probe covers more.
  const alignment = evaluateDiscoverySetAlignment(read);
  assertions.push({
    name: "docs/discovery-files.md discovery set",
    ok: alignment.ok,
    detail: alignment.detail,
  });
  problems.push(...alignment.problems.map((problem) => `discovery set: ${problem}`));

  if (LIVE) {
    const live = await evaluateDiscoveryLive();
    assertions.length = 0;
    assertions.push(...live.assertions);
    problems.push(...live.problems);
  }

  const width = Math.max(...assertions.map((assertion) => assertion.name.length), 0);
  for (const assertion of assertions) {
    console.log(`  ${assertion.ok ? "ok  " : "FAIL"} ${assertion.name.padEnd(width)}  ${assertion.detail}`);
  }

  if (problems.length === 0) {
    console.log(
      LIVE
        ? `agent-discovery: ${assertions.length} live assertion(s) over 8 discovery files, question table and JSON-LD agree`
        : `agent-discovery: ${assertions.length} source assertion(s), question table, JSON-LD and ${text.toolCount} tool names all agree`,
    );
    return 0;
  }

  console.error(`agent-discovery: ${problems.length} problem(s) — an agent cannot use what is missing:`);
  for (const problem of problems) console.error(`  ${problem}`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code));
}
