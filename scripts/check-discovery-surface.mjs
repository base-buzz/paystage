#!/usr/bin/env node
/**
 * The whole discovery surface of the two PayStage hosts (#2043).
 *
 * `check-agent-discovery.mjs --live` asserts the four `.well-known` files by shape. That is not the
 * surface an agent actually meets: R911 measured seven files answering on both hosts, two of them
 * (`.well-known/x402`, `openapi.json`) byte-identical across hosts, and six plausible-but-wrong paths
 * answering 404. A shape check cannot see a host that drops `/llms.txt`, and it cannot see a guessed
 * path that starts answering 200 with a stub.
 *
 * This check is the list, not a sample:
 *
 *   - all seven real files answer 200 on both hosts (`api.paystage.xyz`, `paystage.xyz`);
 *   - `/.well-known/x402` and `/openapi.json` are byte-identical between the hosts;
 *   - `/.well-known/mcp.json` is the same document on both (bytes may differ by serialisation);
 *   - the API host's `/.well-known/paystage.json` is the thin copy: it names the apex as `canonical`
 *     and lists exactly the tools the apex manifest lists;
 *   - the six guessed paths are 404 on both hosts, with no redirect and no 200 stub.
 *
 *   node scripts/check-discovery-surface.mjs
 *
 * Exit 0 every assertion held · 1 a host dropped a file, a parity claim broke, or a guessed path answered.
 * The negative fixture is `scripts/check-discovery-surface.test.mjs`; it runs offline.
 */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

export const HOSTS = [
  { id: "api", host: "api.paystage.xyz", base: "https://api.paystage.xyz" },
  { id: "apex", host: "paystage.xyz", base: "https://paystage.xyz" },
];

/** The seven files R911 measured on both hosts. Order is the read order an agent is given. */
export const SURFACE_FILES = [
  "/.well-known/x402",
  "/openapi.json",
  "/.well-known/mcp.json",
  "/.well-known/paystage.json",
  "/.well-known/agent-registration.json",
  "/llms.txt",
  "/sitemap.xml",
];

/**
 * Paths an agent might guess from a convention. None is a real surface; each must stay 404.
 * A 200 here is worse than a 404: it is an agent reading a stub it believes.
 */
export const GUESSED_PATHS = [
  "/.well-known/agent.json",
  "/.well-known/x402.json",
  "/.well-known/ai-plugin.json",
  "/.well-known/mcp",
  "/agent.json",
  "/x402.json",
];

/** The manifest path the API host names as canonical. */
export const APEX_MANIFEST = "https://paystage.xyz/.well-known/paystage.json";

const shortSha = (body) => createHash("sha256").update(body).digest("hex").slice(0, 8);

async function read(fetchImpl, url, redirect) {
  const response = await fetchImpl(url, {
    redirect,
    headers: { accept: "*/*" },
    signal: AbortSignal.timeout(15_000),
  });
  const body = Buffer.from(await response.arrayBuffer());
  return {
    status: response.status,
    location: response.headers.get("location") ?? "",
    contentType: response.headers.get("content-type") ?? "",
    finalUrl: response.url || url,
    body,
  };
}

const parseJson = (body) => {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    return null;
  }
};

/**
 * Every assertion, pure over an injected `fetch`. Exported so the fixture can make each failure shape
 * happen without a socket.
 */
export async function evaluateDiscoverySurface(fetchImpl = fetch) {
  const assertions = [];
  const problems = [];
  const record = (name, ok, detail) => {
    assertions.push({ name, ok, detail });
    if (!ok) problems.push(`${name}: ${detail}`);
  };

  const surface = new Map();
  for (const host of HOSTS) {
    for (const path of SURFACE_FILES) {
      const name = `${host.host} ${path}`;
      let answer;
      try {
        answer = await read(fetchImpl, `${host.base}${path}`, "follow");
      } catch (error) {
        record(name, false, `unreachable - ${String(error).slice(0, 80)}`);
        continue;
      }
      /**
       * A redirect is not a drop, but it is not the host serving the file either: the final answer must
       * be 200 and must still be on the host that was asked. (`/.well-known/mcp.json` has a deliberate
       * 308 in the API host's source, so following is the honest reading of "serves".)
       */
      const finalHost = new URL(answer.finalUrl).host;
      const ok = answer.status === 200 && finalHost === host.host;
      const why = !ok
        ? answer.status !== 200
          ? `HTTP ${answer.status} at ${answer.finalUrl}, not 200`
          : `HTTP 200 but served by ${finalHost}, not ${host.host}`
        : "";
      record(
        name,
        ok,
        ok
          ? `HTTP 200 ${answer.contentType || "(no content-type)"} ${answer.body.length} B sha ${shortSha(answer.body)}${answer.finalUrl !== `${host.base}${path}` ? ` (via ${answer.finalUrl})` : ""}`
          : why,
      );
      if (ok) surface.set(name, answer);
    }
  }

  /** Parity: the two documents that are the same bytes, and the one that is the same document. */
  const pair = (path) => [
    surface.get(`${HOSTS[0].host} ${path}`),
    surface.get(`${HOSTS[1].host} ${path}`),
  ];
  for (const path of ["/.well-known/x402", "/openapi.json"]) {
    const [api, apex] = pair(path);
    if (!api || !apex) {
      record(`${HOSTS[1].host} + ${HOSTS[0].host} ${path} byte-identical`, false, "one host did not answer");
      continue;
    }
    const same = api.body.equals(apex.body);
    record(
      `${HOSTS[1].host} + ${HOSTS[0].host} ${path} byte-identical`,
      same,
      same
        ? `${api.body.length} B, sha ${shortSha(api.body)} on both`
        : `api ${api.body.length} B sha ${shortSha(api.body)} vs apex ${apex.body.length} B sha ${shortSha(apex.body)}`,
    );
  }

  {
    const [api, apex] = pair("/.well-known/mcp.json");
    if (!api || !apex) {
      record(`${HOSTS[0].host} /.well-known/mcp.json same card as the apex`, false, "one host did not answer");
    } else {
      const apiDoc = parseJson(api.body);
      const apexDoc = parseJson(apex.body);
      const same = apiDoc !== null && isDeepStrictEqual(apiDoc, apexDoc);
      record(
        `${HOSTS[0].host} /.well-known/mcp.json same card as the apex`,
        same,
        !same
          ? "the two cards are not the same document"
          : api.body.equals(apex.body)
            ? `byte-identical, ${api.body.length} B`
            : `same document; bytes differ by serialisation (api ${api.body.length} B vs apex ${apex.body.length} B)`,
      );
    }
  }

  /**
   * The API host's manifest is deliberately thin: it is a summary that points at the apex, not a second
   * hand-written copy. Both halves matter - a canonical that does not name the apex sends a crawler to a
   * summary as if it were the document, and a tool list that drifts makes the two manifests disagree.
   */
  {
    const apiBody = surface.get(`${HOSTS[0].host} /.well-known/paystage.json`);
    const apexBody = surface.get(`${HOSTS[1].host} /.well-known/paystage.json`);
    const name = `${HOSTS[0].host} /.well-known/paystage.json names the apex as canonical`;
    if (!apiBody || !apexBody) {
      record(name, false, "one host did not answer");
    } else {
      const apiDoc = parseJson(apiBody.body);
      const apexDoc = parseJson(apexBody.body);
      const problemsHere = [];
      if (apiDoc?.canonical !== APEX_MANIFEST) {
        problemsHere.push(`canonical is ${JSON.stringify(apiDoc?.canonical)}, not ${APEX_MANIFEST}`);
      }
      const names = (doc) => (Array.isArray(doc?.tools) ? doc.tools.map((tool) => (typeof tool === "string" ? tool : tool?.name)) : []);
      const apiTools = names(apiDoc);
      const apexTools = names(apexDoc);
      if (apiTools.length === 0) problemsHere.push("api tools[] is empty");
      if (!isDeepStrictEqual(apiTools, apexTools)) {
        problemsHere.push(`api tools ${apiTools.join(",") || "(none)"} vs apex ${apexTools.join(",") || "(none)"}`);
      }
      if (apiDoc?.tool_count !== apiTools.length) {
        problemsHere.push(`tool_count ${apiDoc?.tool_count} is not tools.length ${apiTools.length}`);
      }
      record(name, problemsHere.length === 0, problemsHere.length === 0 ? `${apiTools.length} tool(s), canonical ${APEX_MANIFEST}` : problemsHere.join("; "));
    }
  }

  /**
   * The guessed paths. `redirect: "manual"` on purpose: a 301 to a 200 is the stub this asserts against,
   * and following it would hide exactly that.
   */
  for (const host of HOSTS) {
    for (const path of GUESSED_PATHS) {
      const name = `${host.host} ${path} is not a surface`;
      let answer;
      try {
        answer = await read(fetchImpl, `${host.base}${path}`, "manual");
      } catch (error) {
        record(name, false, `unreachable - ${String(error).slice(0, 80)}`);
        continue;
      }
      const ok = answer.status === 404;
      record(
        name,
        ok,
        ok
          ? "HTTP 404, no redirect"
          : `HTTP ${answer.status}${answer.location ? ` -> ${answer.location}` : ""} - a guessed path answered`,
      );
    }
  }

  return { assertions, problems };
}

async function main() {
  const { assertions, problems } = await evaluateDiscoverySurface();
  const width = Math.max(...assertions.map((assertion) => assertion.name.length), 0);
  for (const assertion of assertions) {
    console.log(`  ${assertion.ok ? "ok  " : "FAIL"} ${assertion.name.padEnd(width)}  ${assertion.detail}`);
  }
  if (problems.length === 0) {
    console.log(
      `discovery-surface: ${SURFACE_FILES.length} file(s) on ${HOSTS.length} hosts, x402 and openapi byte-identical, ${GUESSED_PATHS.length} guessed path(s) still 404 on both`,
    );
    return 0;
  }
  console.error(`discovery-surface: ${problems.length} problem(s):`);
  for (const problem of problems) console.error(`  ${problem}`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code));
}
