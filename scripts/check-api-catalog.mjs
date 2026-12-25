#!/usr/bin/env node
/**
 * `/.well-known/api-catalog` (RFC 9727) on 402board.com and mint402.xyz, and the free
 * searchable `/directory.json` (#1268).
 *
 * The row compares us with x402scan: it publishes the standard catalog but charges $0.01
 * before an agent can read its directory. We had the free directory and no catalog, on any
 * host. This guard has two halves:
 *
 *   source mode (default, offline, the one CI runs):
 *     - 402board.com and mint402.0(2).xyz have a host-scoped rewrite for the well-known path;
 *     - each host's route calls the shared builder with its own host id;
 *     - the builder emits an `application/linkset+json` document with the RFC 9727 profile
 *       and `service-desc`, `service-doc` and `status` links;
 *     - `/directory.json` reads query parameters (free HTTP search) and the uptime probe
 *       still watches both catalogs and a search query for a 404 regression.
 *
 *   `--live` (network):
 *     - fetches each host's catalog, asserts 200 / application/linkset+json / linkset shape and
 *       that the spec, docs and health links answer 200;
 *     - HEAD must carry the `api-catalog` Link header;
 *     - `/directory.json?q=weather` answers 200 (never 402) with a filtered row set on the
 *       board, mint and paystage hosts.
 *
 *   node scripts/check-api-catalog.mjs            # source assertions (CI)
 *   node scripts/check-api-catalog.mjs --live     # live hosts, links and directory search
 *
 * Exit 0 every assertion passed · 1 a failure · 2 unreadable tree.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LIVE = process.argv.includes("--live");

export const CATALOG_HOSTS = [
  {
    id: "board",
    host: "402board.com",
    base: "https://402board.com",
    route: "apps/console/src/app/board-site/.well-known/api-catalog/route.ts",
    rewrite: { fn: "boardRewrite", prefix: "BOARD_PREFIX" },
  },
  {
    id: "mint",
    host: "mint402.xyz",
    base: "https://mint402.xyz",
    route: "apps/console/src/app/mint/.well-known/api-catalog/route.ts",
    rewrite: { fn: "mintRewrite", prefix: "MINT_PREFIX" },
  },
  {
    id: "paystage",
    host: "paystage.xyz",
    base: "https://paystage.xyz",
    route: "apps/console/src/app/.well-known/api-catalog/route.ts",
    rewrite: null,
  },
];

const BUILDER = "apps/console/src/lib/api-catalog.ts";
const CONFIG = "apps/console/next.config.ts";
const HEALTH_ROUTE = "apps/console/src/app/api/health/route.ts";
const DIRECTORY_ROUTE = "apps/console/src/app/directory.json/route.ts";
const DIRECTORY_LIB = "apps/console/src/lib/directory.ts";
const UPTIME = "scripts/uptime-probe.mjs";

function treeRead(relative) {
  try {
    return readFileSync(resolve(ROOT, relative), "utf8");
  } catch {
    return null;
  }
}

/** Pure source assertions, exported for the negative fixture. */
export function evaluateApiCatalogSources(read) {
  const assertions = [];
  const problems = [];
  const record = (name, ok, detail) => {
    assertions.push({ name, ok, detail });
    if (!ok) problems.push(`${name}: ${detail}`);
  };

  const builder = read(BUILDER);
  if (builder === null) {
    record("shared catalog builder", false, `${BUILDER} is missing`);
  } else {
    for (const marker of [
      "linkset",
      "service-desc",
      "service-doc",
      "status",
      "https://www.rfc-editor.org/info/rfc9727",
      "application/linkset+json",
    ]) {
      record(`builder carries ${marker}`, builder.includes(marker), `${BUILDER} does not contain ${marker}`);
    }
  }

  const config = read(CONFIG);
  if (config === null) {
    record("next.config.ts", false, `${CONFIG} is missing`);
  }
  const middleware = read("apps/console/src/middleware.ts");

  for (const host of CATALOG_HOSTS) {
    const route = read(host.route);
    if (route === null) {
      record(`${host.host} route`, false, `${host.route} is missing`);
    } else {
      record(
        `${host.host} route uses the shared builder`,
        route.includes(`apiCatalogResponse("${host.id}")`) && route.includes(`apiCatalogHeadResponse("${host.id}")`),
        `${host.route} does not call apiCatalogResponse/apiCatalogHeadResponse with "${host.id}"`,
      );
    }

    if (host.rewrite) {
      const pattern = new RegExp(
        `${host.rewrite.fn}\\(\\s*"/\\.well-known/api-catalog"\\s*,\\s*\`\\$\\{${host.rewrite.prefix}\\}/\\.well-known/api-catalog\`\\s*\\)`,
      );
      record(
        `${host.host} host rewrite`,
        config !== null && pattern.test(config),
        `${CONFIG} has no ${host.rewrite.fn} for /.well-known/api-catalog → /\${${host.rewrite.prefix}}/.well-known/api-catalog`,
      );
    } else {
      record(
        `${host.host} route is not shadowed by middleware`,
        middleware !== null && !middleware.includes("/.well-known/api-catalog"),
        middleware === null
          ? "apps/console/src/middleware.ts is missing"
          : "middleware intercepts the paystage /.well-known/api-catalog path instead of leaving it to the app route",
      );
    }
  }

  if (middleware !== null) {
    record(
      "middleware leaves board hosts untouched",
      /BOARD_HOSTS\.has\(host\)/.test(middleware),
      "middleware no longer lets board hosts fall through to their host-scoped rewrites",
    );
  }

  const health = read(HEALTH_ROUTE);
  record("health route exists", health !== null, `${HEALTH_ROUTE} is missing`);

  const directoryRoute = read(DIRECTORY_ROUTE);
  const directoryLib = read(DIRECTORY_LIB);
  record(
    "/directory.json accepts query parameters",
    directoryRoute !== null && /searchParams/.test(directoryRoute) && /directorySearchPayload/.test(directoryRoute),
    `${DIRECTORY_ROUTE} does not read searchParams through directorySearchPayload`,
  );
  record(
    "directory search helper exists",
    directoryLib !== null && /export function directorySearchPayload/.test(directoryLib) && /parseDirectoryQuery/.test(directoryLib),
    `${DIRECTORY_LIB} has no directorySearchPayload/parseDirectoryQuery`,
  );
  record(
    "/directory.json search is not paywalled",
    directoryRoute !== null && !/\b402\b/.test(directoryRoute),
    `${DIRECTORY_ROUTE} mentions 402 — the directory and its search must stay free`,
  );

  const uptime = read(UPTIME);
  for (const url of [
    "https://402board.com/.well-known/api-catalog",
    "https://mint402.xyz/.well-known/api-catalog",
    "https://402board.com/directory.json?q=weather",
  ]) {
    record(
      `uptime probe watches ${url}`,
      uptime !== null && uptime.includes(url),
      `${UPTIME} does not probe ${url} — a 404 regression would go unnoticed`,
    );
  }

  return { assertions, problems };
}

function linkList(entry, relation) {
  const value = entry?.[relation];
  return Array.isArray(value) ? value : [];
}

/** Validate one catalog body. Returns a problem string or null. */
export function validateCatalog(json, base) {
  if (!json || !Array.isArray(json.linkset) || json.linkset.length === 0) return "body has no non-empty linkset[]";
  const entry = json.linkset.find(
    (candidate) =>
      linkList(candidate, "service-desc").length > 0 &&
      linkList(candidate, "service-doc").length > 0 &&
      linkList(candidate, "status").length > 0,
  );
  if (!entry) return "no linkset entry carries service-desc, service-doc and status";
  if (typeof entry.anchor !== "string" || !entry.anchor.startsWith(`${base}/`)) {
    return `anchor ${JSON.stringify(entry.anchor)} is not on ${base}`;
  }
  for (const relation of ["service-desc", "service-doc", "status"]) {
    for (const link of linkList(entry, relation)) {
      if (typeof link?.href !== "string" || !link.href.startsWith(`${base}/`)) {
        return `${relation} href ${JSON.stringify(link?.href)} is not on ${base}`;
      }
    }
  }
  return null;
}

/** Runtime assertions, exported so a fixture can exercise the same code with a fake fetch. */
export async function evaluateApiCatalogLive(fetchImpl = fetch) {
  const assertions = [];
  const problems = [];
  const record = (name, ok, detail) => {
    assertions.push({ name, ok, detail });
    if (!ok) problems.push(`${name}: ${detail}`);
  };

  const fetchWithTimeout = (url, init = {}) =>
    fetchImpl(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
      ...init,
    });

  for (const host of CATALOG_HOSTS) {
    const url = `${host.base}/.well-known/api-catalog`;
    let json = null;
    try {
      const response = await fetchWithTimeout(url, { headers: { accept: "application/linkset+json" } });
      const contentType = response.headers.get("content-type") ?? "";
      if (response.status !== 200) {
        record(`${host.host} ${url}`, false, `HTTP ${response.status}, not 200`);
      } else if (!/^application\/linkset\+json/i.test(contentType)) {
        record(`${host.host} ${url}`, false, `content-type ${contentType || "(absent)"} is not application/linkset+json`);
      } else {
        try {
          json = await response.json();
        } catch {
          record(`${host.host} ${url}`, false, "body is not valid JSON");
        }
      }
      if (json) {
        const problem = validateCatalog(json, host.base);
        record(`${host.host} catalog shape`, problem === null, problem ?? "service-desc, service-doc and status links on host");
      }
    } catch (error) {
      record(`${host.host} ${url}`, false, `unreachable — ${String(error).slice(0, 80)}`);
    }

    try {
      const head = await fetchWithTimeout(url, { method: "HEAD" });
      const linkHeader = head.headers.get("link") ?? "";
      record(
        `${host.host} HEAD api-catalog link`,
        head.status === 200 && /rel="api-catalog"/.test(linkHeader),
        `HTTP ${head.status}, link ${linkHeader || "(absent)"}`,
      );
    } catch (error) {
      record(`${host.host} HEAD api-catalog link`, false, `unreachable — ${String(error).slice(0, 80)}`);
    }

    if (json) {
      const entry = json.linkset.find(
        (candidate) =>
          linkList(candidate, "service-desc").length > 0 &&
          linkList(candidate, "service-doc").length > 0 &&
          linkList(candidate, "status").length > 0,
      );
      const targets = new Set(
        ["service-desc", "service-doc", "status"].flatMap((relation) => linkList(entry, relation).map((link) => link.href)),
      );
      for (const target of targets) {
        try {
          const response = await fetchWithTimeout(target, { headers: { accept: "*/*" } });
          await response.arrayBuffer().catch(() => {});
          record(`${host.host} link ${target}`, response.status === 200, `HTTP ${response.status}, not 200`);
        } catch (error) {
          record(`${host.host} link ${target}`, false, `unreachable — ${String(error).slice(0, 80)}`);
        }
      }
    }

    const directoryUrl = `${host.base}/directory.json?q=weather`;
    try {
      const response = await fetchWithTimeout(directoryUrl, { headers: { accept: "application/json" } });
      const contentType = response.headers.get("content-type") ?? "";
      if (response.status !== 200) {
        record(`${host.host} free directory search`, false, `HTTP ${response.status}, not 200 (a 402 here is a paywalled discovery step)`);
      } else if (response.headers.get("www-authenticate")) {
        record(`${host.host} free directory search`, false, "response carries www-authenticate — search must be free");
      } else if (!/application\/json/i.test(contentType)) {
        record(`${host.host} free directory search`, false, `content-type ${contentType || "(absent)"} is not application/json`);
      } else {
        const body = await response.json();
        const rows = Array.isArray(body?.rows) ? body.rows : null;
        const matched = body?.search?.matched;
        const total = body?.search?.total;
        if (!rows) {
          record(`${host.host} free directory search`, false, "body has no rows[]");
        } else if (typeof matched !== "number" || matched !== rows.length || typeof total !== "number" || rows.length === 0 || rows.length > total) {
          record(
            `${host.host} free directory search`,
            false,
            `?q=weather returned ${rows.length} row(s), search ${JSON.stringify(body?.search ?? null)}`,
          );
        } else {
          record(`${host.host} free directory search`, true, `200, ${rows.length} of ${total} rows for ?q=weather`);
        }
      }
    } catch (error) {
      record(`${host.host} free directory search`, false, `unreachable — ${String(error).slice(0, 80)}`);
    }
  }

  return { assertions, problems };
}

async function main() {
  if (LIVE) {
    const { assertions, problems } = await evaluateApiCatalogLive();
    for (const assertion of assertions) {
      console.log(`  ${assertion.ok ? "ok  " : "FAIL"} ${assertion.name}${assertion.ok ? "" : ` — ${assertion.detail}`}`);
    }
    if (problems.length > 0) {
      console.error(`api-catalog --live: ${problems.length} problem(s)`);
      process.exit(1);
    }
    console.log(`api-catalog --live: ${assertions.length} assertion(s) passed across ${CATALOG_HOSTS.length} hosts and the free directory search`);
    return;
  }

  for (const file of [BUILDER, CONFIG, DIRECTORY_ROUTE, DIRECTORY_LIB, UPTIME]) {
    if (!existsSync(resolve(ROOT, file))) {
      console.error(`api-catalog: cannot read ${file}`);
      process.exit(2);
    }
  }
  const { assertions, problems } = evaluateApiCatalogSources(treeRead);
  if (problems.length > 0) {
    console.error(`api-catalog: ${problems.length} problem(s)`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exit(1);
  }
  console.log(
    `api-catalog: ${assertions.length} source assertions — RFC 9727 catalogs on ${CATALOG_HOSTS.map((h) => h.host).join(", ")}, free /directory.json search, uptime probes wired`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
