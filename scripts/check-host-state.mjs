#!/usr/bin/env node
/**
 * Guard for the root-404 host liveness view (#1379).
 *
 * The done-when is a classifier rule, and this is the check that keeps it true:
 *
 *   - a root-404 host with a 402 resource is `live` with the count of its 402 resources;
 *   - a discovery file whose resources all 404/405 is `discovery-only`, never live;
 *   - a root-404 host with no discovery file is `dead`;
 *   - the page states the exact URL it probed.
 *
 * The fixture pins one case per clause, the committed snapshot is re-classified row by row, the generated
 * view is compared byte-for-byte with the re-derivation, and the page/lib are read for the probed URL and
 * the state and resource-count fields. Pure and offline: no network, no ops volume.
 *
 *   node scripts/check-host-state.mjs
 *
 * Exit 0 every fixture case and row re-derives and the page states the probed URL · 1 a problem · 2 unreadable input.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  HOST_LIVENESS_SCHEMA,
  HOST_LIVENESS_VIEW_SCHEMA,
  HOST_STATES,
  buildHostLiveness,
  classifyHostState,
  discoveryUrl,
  normalizeHost,
  rootUrl,
} from "./lib/host-state.mjs";
import { assertHostPayeeRecord } from "./lib/atlas-402-record.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function newestSnapshot(root) {
  const dir = join(root, "data/host-liveness");
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .sort();
  return files.length > 0 ? join(dir, files[files.length - 1]) : null;
}

/** Load every input the guard reads; exported so the negative test can mutate one copy. */
export function loadHostStateSite(root = ROOT) {
  const read = (relative) => (existsSync(join(root, relative)) ? readFileSync(join(root, relative), "utf8") : null);
  const parse = (relative) => {
    const text = read(relative);
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  const snapshotPath = newestSnapshot(root);
  const snapshotRelative = snapshotPath ? join("data/host-liveness", snapshotPath.split("/").pop()) : null;
  return {
    root,
    fixture: parse("scripts/fixtures/host-state.json"),
    snapshot: snapshotPath ? parse(snapshotRelative) : null,
    generated: parse("apps/console/src/lib/host-liveness.generated.json"),
    pageSource: read("apps/console/src/app/board-site/liveness/page.tsx"),
    libSource: read("apps/console/src/lib/host-liveness.ts"),
    inventory: parse("apps/console/src/lib/board-site.json"),
    config: read("apps/console/next.config.ts") ?? "",
    snapshotRelative,
  };
}

/** Failures, as sentences a reader can act on. Pure over one loaded site. */
export function evaluateHostState(site) {
  const problems = [];
  const fail = (message) => problems.push(message);
  const { fixture, snapshot, generated, pageSource, libSource, inventory, config } = site;

  // 1. The fixture pins the three done-when clauses plus the not-live lookalikes, and every case classifies.
  if (!fixture || fixture.schema !== "paystage-host-state-fixture/v1" || !Array.isArray(fixture.cases)) {
    fail("the host-state fixture is missing or has no cases[]");
  } else {
    if (fixture.cases.length === 0) fail("the host-state fixture has no cases");
    for (const testCase of fixture.cases) {
      let actual;
      try {
        actual = classifyHostState(testCase.input);
      } catch (error) {
        fail(`fixture case "${testCase.name}": classifyHostState threw — ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      for (const [key, expected] of Object.entries(testCase.expect ?? {})) {
        if (!isDeepStrictEqual(actual[key], expected)) {
          fail(
            `fixture case "${testCase.name}": expected ${key}=${JSON.stringify(expected)}, got ${JSON.stringify(actual[key])}`,
          );
        }
      }
      if (testCase.expect?.live === false && actual.live === true) {
        fail(`fixture case "${testCase.name}": a non-live state came back live`);
      }
    }
    const cases = fixture.cases;
    const hasLive = cases.some(
      (c) => c.expect?.state === HOST_STATES.LIVE && c.expect?.live === true && Number(c.expect?.resourceCount) >= 1,
    );
    if (!hasLive) fail("the fixture has no root-404 + 402-resource case that expects live with a resource count");
    const hasDiscoveryOnly = cases.some(
      (c) =>
        c.expect?.state === HOST_STATES.DISCOVERY_ONLY &&
        c.expect?.live === false &&
        Array.isArray(c.input?.resources) &&
        c.input.resources.length > 0 &&
        c.input.resources.every((r) => r.status === 404 || r.status === 405),
    );
    if (!hasDiscoveryOnly) fail("the fixture has no discovery-file case whose resources all 404/405 expect discovery-only, not live");
    const hasDead = cases.some(
      (c) => c.expect?.state === HOST_STATES.DEAD && c.expect?.live === false && c.input?.discoveryStatus === 404,
    );
    if (!hasDead) fail("the fixture has no root-404 host with no discovery file that expects dead");
    const hasZeroLabel = cases.some(
      (c) => c.expect?.payToLabels?.some?.((entry) => entry.label === "payTo: zero") && c.expect?.payee === null,
    );
    if (!hasZeroLabel) fail("the fixture has no case pinning a zero payTo labelled payTo: zero with no host payee");
    const hasSampleCount = cases.some((c) => typeof c.expect?.sampleCount === "number" && c.expect.sampleCount >= 2);
    if (!hasSampleCount) fail("the fixture has no case pinning a host payee sample count");
    const hasMulti = cases.some((c) => c.expect?.multiPayee === true);
    if (!hasMulti) fail("the fixture has no second-distinct-payTo case that flips multiPayee");
    const hasOneRouteNotMulti = cases.some(
      (c) => c.expect?.multiPayee === false && c.expect?.sampleCount === 1 && Array.isArray(c.input?.resources) && c.input.resources.length === 1,
    );
    if (!hasOneRouteNotMulti) fail("the fixture has no one-route case pinning that one route never calls a host multi-payee");
    /**
     * #1751: the 402 class is pinned in both directions. A wall with no challenge must never be live,
     * and a challenge with no manifest must be live and labelled manifestless.
     */
    const hasDeploymentDisabled = cases.some(
      (c) =>
        c.expect?.state === HOST_STATES.DEPLOYMENT_DISABLED &&
        c.expect?.live === false &&
        Array.isArray(c.input?.resources) &&
        c.input.resources.some((r) => r.status === 402 && r.xVercelError === "DEPLOYMENT_DISABLED"),
    );
    if (!hasDeploymentDisabled) fail("the fixture has no Vercel DEPLOYMENT_DISABLED 402 case expecting deployment-disabled, not live");
    const hasNonX402Wall = cases.some(
      (c) =>
        c.expect?.state === HOST_STATES.NON_X402_402 &&
        c.expect?.live === false &&
        Array.isArray(c.input?.resources) &&
        c.input.resources.some((r) => r.status === 402 && r.paymentChallenge === false && !r.xVercelError),
    );
    if (!hasNonX402Wall) fail("the fixture has no bare 402 wall case expecting non-x402-402, not live");
    const hasManifestlessSeller = cases.some(
      (c) =>
        c.expect?.state === HOST_STATES.LIVE &&
        c.expect?.live === true &&
        c.expect?.manifestless === true &&
        c.input?.discoveryStatus !== 200,
    );
    if (!hasManifestlessSeller) fail("the fixture has no challenged 402 with no discovery file expecting live manifestless");
    const hasLegacyNotDowngraded = cases.some(
      (c) =>
        c.expect?.state === HOST_STATES.LIVE &&
        Array.isArray(c.input?.resources) &&
        c.input.resources.some((r) => r.status === 402 && r.paymentChallenge === undefined && !r.payTo && !r.challengeSource),
    );
    if (!hasLegacyNotDowngraded) fail("the fixture has no legacy status-only 402 case pinning that a missing field is not a missing challenge");
  }

  // 2. The committed snapshot re-derives the generated view, and every row obeys the classifier rule.
  if (!snapshot) {
    fail("no host-liveness snapshot in data/host-liveness/");
  } else if (snapshot.schema !== HOST_LIVENESS_SCHEMA) {
    fail(`snapshot schema is ${JSON.stringify(snapshot.schema)}, expected ${HOST_LIVENESS_SCHEMA}`);
  } else if (!Array.isArray(snapshot.hosts) || snapshot.hosts.length === 0) {
    fail("the snapshot has no hosts[]");
  } else if (!generated) {
    fail("apps/console/src/lib/host-liveness.generated.json is missing or unreadable");
  } else {
    let derived = null;
    try {
      derived = buildHostLiveness(snapshot);
    } catch (error) {
      fail(`the snapshot does not build a view — ${error instanceof Error ? error.message : String(error)}`);
    }
    if (derived && generated.schema !== HOST_LIVENESS_VIEW_SCHEMA) {
      fail(`generated view schema is ${JSON.stringify(generated.schema)}, expected ${HOST_LIVENESS_VIEW_SCHEMA}`);
    }
    if (derived && JSON.stringify(derived) !== JSON.stringify(generated)) {
      fail("apps/console/src/lib/host-liveness.generated.json disagrees with the snapshot — run node scripts/gen-host-liveness.mjs");
    }
    if (derived) {
      if (typeof derived.payeeRule !== "string" || !derived.payeeRule.includes("payTo: zero")) {
        fail("the generated view does not carry the payTo: zero / host payee rule");
      }
      for (const row of derived.rows) {
        try {
          assertHostPayeeRecord(row);
        } catch (error) {
          fail(`${row.host}: host payee record violates the rules — ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }

    const snapshotByHost = new Map(
      snapshot.hosts.map((row) => [normalizeHost(row.host), row]).filter(([host]) => host !== ""),
    );
    const rows = Array.isArray(generated.rows) ? generated.rows : [];
    if (rows.length === 0) fail("the generated view has no rows");
    if (rows.length !== snapshot.hosts.length) {
      fail(`the generated view has ${rows.length} rows, the snapshot has ${snapshot.hosts.length} hosts`);
    }
    for (const row of rows) {
      const host = normalizeHost(row.host);
      if (host === "") {
        fail("a generated row has no host");
        continue;
      }
      if (row.rootUrl !== rootUrl(host)) fail(`${host}: rootUrl is ${JSON.stringify(row.rootUrl)}, expected ${rootUrl(host)}`);
      if (row.discoveryUrl !== discoveryUrl(host)) {
        fail(`${host}: discoveryUrl is ${JSON.stringify(row.discoveryUrl)}, expected ${discoveryUrl(host)}`);
      }
      if (typeof row.probedUrl !== "string" || !row.probedUrl.startsWith("https://")) {
        fail(`${host}: probedUrl is not an https URL — the row must state what was probed`);
      }
      if (row.rootStatus !== 404) {
        fail(`${host}: rootStatus is ${row.rootStatus}; this view is the root-404 class`);
        continue;
      }
      const source = snapshotByHost.get(host);
      const source402 = source && Array.isArray(source.resources) ? source.resources.filter((r) => r.status === 402).length : 0;
      if (row.state === HOST_STATES.LIVE) {
        if (row.live !== true) fail(`${host}: live state is not flagged live`);
        if (!Number.isInteger(row.resourceCount) || row.resourceCount < 1) {
          fail(`${host}: a live row needs a positive 402 resource count, got ${row.resourceCount}`);
        }
        if (row.resourceCount !== source402) {
          fail(`${host}: live resourceCount ${row.resourceCount} disagrees with ${source402} 402 probe rows`);
        }
        if (!Array.isArray(row.probedUrls) || !row.probedUrls.includes(row.probedUrl)) {
          fail(`${host}: live probedUrl is not one of its 402 resource URLs`);
        }
      } else if (row.state === HOST_STATES.DISCOVERY_ONLY) {
        if (row.live !== false) fail(`${host}: discovery-only row is flagged live`);
        if (row.resourceCount !== 0) fail(`${host}: discovery-only row has resourceCount ${row.resourceCount}, expected 0`);
        if (source402 !== 0) fail(`${host}: discovery-only row has ${source402} 402 probes in the snapshot`);
      } else if (row.state === HOST_STATES.DEAD) {
        if (row.live !== false) fail(`${host}: dead row is flagged live`);
        if (row.discoveryStatus !== 404) fail(`${host}: dead row's discoveryStatus is ${row.discoveryStatus}, expected 404`);
        if (row.resourceCount !== 0) fail(`${host}: dead row has resourceCount ${row.resourceCount}, expected 0`);
      } else if (row.state === HOST_STATES.DISCOVERY_UNPROBED) {
        if (row.live !== false) fail(`${host}: discovery-unprobed row is flagged live`);
        if (row.resourceCount !== 0 || row.resourcesProbed !== 0 || !(row.resourcesTotal > 0)) {
          fail(`${host}: discovery-unprobed row has inconsistent counts`);
        }
      } else if (row.state === HOST_STATES.DEPLOYMENT_DISABLED || row.state === HOST_STATES.NON_X402_402) {
        /* #1751: a wall is a 402 that is not a challenge, and it is never a seller. */
        if (row.live !== false) fail(`${host}: a 402 wall row is flagged live`);
        if (row.resourceCount !== 0) fail(`${host}: a 402 wall row carries a 402 resource count`);
        if (!(row.wallCount > 0)) fail(`${host}: a 402 wall row records no wall answer`);
        if (row.state === HOST_STATES.DEPLOYMENT_DISABLED && !row.xVercelError && !source?.resources?.some((r) => r.xVercelError)) {
          fail(`${host}: a deployment-disabled row names no Vercel error`);
        }
      } else if (row.state === HOST_STATES.UNKNOWN) {
        if (row.live !== false || row.resourceCount !== 0) fail(`${host}: unknown row is flagged live or carries a 402 count`);
      } else {
        fail(`${host}: unknown host state ${JSON.stringify(row.state)}`);
      }
    }
    const liveRows = rows.filter((row) => row.state === HOST_STATES.LIVE);
    if (generated.summary?.counts?.live !== liveRows.length) {
      fail("summary.counts.live disagrees with the live rows");
    }
    if (generated.summary?.resources402 !== liveRows.reduce((n, row) => n + row.resourceCount, 0)) {
      fail("summary.resources402 disagrees with the live rows' resource counts");
    }
    /* #1751: the manifestless count is over the paid rows only, and the wall split closes to the wall rows. */
    const manifestlessRows = liveRows.filter((row) => row.manifestless === true);
    if (generated.summary?.manifestlessHosts !== manifestlessRows.length) {
      fail("summary.manifestlessHosts disagrees with the manifestless live rows");
    }
    const wallRows = rows.filter(
      (row) => row.state === HOST_STATES.DEPLOYMENT_DISABLED || row.state === HOST_STATES.NON_X402_402,
    );
    if (generated.summary?.wallHosts !== wallRows.length) {
      fail("summary.wallHosts disagrees with the wall rows");
    }
    if (
      (generated.summary?.deploymentDisabledHosts ?? 0) + (generated.summary?.nonX402402Hosts ?? 0) !==
      (generated.summary?.wallHosts ?? 0)
    ) {
      fail("the wall split does not close to summary.wallHosts");
    }
  }

  // 3. The page is declared, routed, reads the generated view, and states the probed URL.
  if (!inventory || !Array.isArray(inventory.pages)) {
    fail("board-site.json is missing its pages inventory");
  } else {
    const entry = inventory.pages.find((page) => page.path === "/liveness");
    if (!entry) fail("board-site.json does not declare the /liveness page");
    else if (entry.file !== "liveness/page.tsx") fail(`/liveness points at ${entry.file}, expected liveness/page.tsx`);
  }
  if (!config.includes('boardRewrite("/liveness"')) fail('next.config.ts has no 402board rewrite for "/liveness"');
  if (!pageSource) {
    fail("apps/console/src/app/board-site/liveness/page.tsx is missing or unreadable");
  } else {
    if (!pageSource.includes("canonical: boardUrl(")) fail("the liveness page does not set a canonical boardUrl()");
    if (!pageSource.includes("page.title")) fail("the liveness page does not use its inventory title");
    if (!pageSource.includes("probedUrlSentence")) fail("the liveness page does not print the probed-URL sentence");
    if (!pageSource.includes("row.probedUrl")) fail("the liveness page does not print each row's probed URL");
    if (!pageSource.includes("row.resourceCount")) fail("the liveness page does not print each live row's resource count");
    if (!pageSource.includes("stateLabel")) fail("the liveness page does not print the host state label");
    if (!pageSource.includes("HOST_STATE_DEFINITIONS")) fail("the liveness page does not print the state definitions");
    if (/\bfetch\s*\(/.test(pageSource)) fail("the liveness page calls fetch() — it must read the committed view");
  }
  if (!libSource) fail("apps/console/src/lib/host-liveness.ts is missing or unreadable");
  else {
    if (!libSource.includes("https://<host>/")) fail("host-liveness.ts does not name the root probed URL template");
    if (!libSource.includes("https://<host>/.well-known/x402")) {
      fail("host-liveness.ts does not name the discovery probed URL template");
    }
    if (!libSource.includes("multiPayee")) fail("host-liveness.ts does not carry the multiPayee field");
    if (!libSource.includes("payToLabels")) fail("host-liveness.ts does not carry the route payTo labels");
    /* #1751: the two wall states are typed and rendered, so a class cannot exist only in the classifier. */
    for (const state of ["deployment-disabled", "non-x402-402"]) {
      if (!libSource.includes(state)) fail(`host-liveness.ts does not type the ${state} state`);
      if (!pageSource.includes(state)) fail(`the liveness page does not render the ${state} state`);
    }
    if (!libSource.includes("manifestless")) fail("host-liveness.ts does not carry the manifestless flag");
  }
  const sentence = generated?.probedUrlSentence ?? "";
  if (!sentence.includes("https://<host>/") || !sentence.includes("https://<host>/.well-known/x402")) {
    fail("the generated probedUrlSentence does not state both the root and discovery URLs");
  }

  return problems;
}

export function main() {
  if (!existsSync(join(ROOT, "data/host-liveness"))) {
    console.error("check-host-state: cannot read the host-liveness snapshot directory");
    process.exit(2);
  }
  let site;
  try {
    site = loadHostStateSite(ROOT);
  } catch (error) {
    console.error(`check-host-state: cannot read its inputs — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  if (!site.snapshot || !site.fixture) {
    console.error("check-host-state: the snapshot or fixture is unreadable");
    process.exit(2);
  }
  const problems = evaluateHostState(site);
  if (problems.length > 0) {
    console.error("check-host-state: FAIL");
    for (const message of problems.slice(0, 30)) console.error(`  - ${message}`);
    if (problems.length > 30) console.error(`  … and ${problems.length - 30} more`);
    process.exit(1);
  }
  const s = site.generated?.summary;
  console.log(
    `check-host-state: ok — ${site.fixture.cases.length} fixture case(s) and ${s?.hosts ?? 0} root-404 host(s): ` +
      `${s?.counts?.live ?? 0} live, ${s?.counts?.["discovery-only"] ?? 0} discovery-only, ${s?.counts?.dead ?? 0} dead; ` +
      `the page states https://<host>/ and https://<host>/.well-known/x402`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
