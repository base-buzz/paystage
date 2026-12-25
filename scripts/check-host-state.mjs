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
  HANDLER_KINDS,
  HANDLER_SAMPLE_PATHS,
  HANDLER_STATES,
  HOST_LIVENESS_SCHEMA,
  HOST_LIVENESS_VIEW_SCHEMA,
  HOST_STATES,
  buildHostLiveness,
  classifyHandlerLive,
  classifyHostState,
  discoveryUrl,
  normalizeHost,
  rootUrl,
  summarizeHandlerProbe,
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
    handlerProbe: parse("docs/state/r657-handler-live-2026-12-19.json"),
    censusSweep: parse("docs/state/host-sweep-2026-12-19.json"),
    generated: parse("apps/console/src/lib/host-liveness.generated.json"),
    pageSource: read("apps/console/src/app/board-site/liveness/page.tsx"),
    rowsSource: read("apps/console/src/components/board-site/LivenessHostRows.tsx"),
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
  const { fixture, snapshot, handlerProbe, censusSweep, generated, pageSource, rowsSource, libSource, inventory, config } = site;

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
    if (
      !cases.some(
        (c) =>
          c.expect?.handlerState === HANDLER_STATES.HANDLER_BROKEN &&
          c.expect?.handlerKind === HANDLER_KINDS.STRICT &&
          c.input?.handler?.controlPathNow === 404,
      )
    ) {
      fail("the fixture has no strict handler-broken case (paid 402, sample 5xx/410, control 404)");
    }
    if (
      !cases.some(
        (c) =>
          c.expect?.handlerState === HANDLER_STATES.HANDLER_BROKEN &&
          c.expect?.handlerKind === HANDLER_KINDS.HOST_WIDE &&
          (Number(c.input?.handler?.controlPathNow) >= 500 || Number(c.input?.handler?.rootNow) >= 500),
      )
    ) {
      fail("the fixture has no host-wide broken case (paid 402, root/control also 5xx)");
    }
    if (
      !cases.some(
        (c) =>
          c.expect?.handlerState === HANDLER_STATES.CHALLENGE_ONLY &&
          Object.values(c.input?.handler?.samplePaths ?? {}).some((status) => Number(status) === 200),
      )
    ) {
      fail("the fixture has no healthy 200 sample case pinning the challenge-only sub-state");
    }
  }

  // 1b. The census handler probe (#1720) is recorded and re-derives from its raw sweep and its own counts.
  if (!handlerProbe) {
    fail("the recorded census handler probe docs/state/r657-handler-live-2026-12-19.json is missing or unreadable");
  } else {
    const info = handlerProbe.probe ?? {};
    const reprobe = handlerProbe.reprobe ?? {};
    const paths = Array.isArray(info.paths) ? info.paths : [];
    if (paths.length !== 9) fail(`the census handler probe has ${paths.length} paths, expected 9`);
    for (const path of HANDLER_SAMPLE_PATHS) {
      if (!paths.includes(path)) fail(`the census handler probe does not record the sample path ${path}`);
    }
    if (!censusSweep) {
      fail("the recorded 2026-12-19 census sweep docs/state/host-sweep-2026-12-19.json is missing or unreadable");
    } else if (!Array.isArray(censusSweep.rows)) {
      fail("the 2026-12-19 census sweep has no rows[]");
    } else {
      const paidHosts = censusSweep.rows.filter((row) => row?.status === 402).length;
      if (paidHosts !== Number(handlerProbe.population?.hosts)) {
        fail(
          `the census sweep has ${paidHosts} status-402 hosts, the handler probe recorded ${handlerProbe.population?.hosts}`,
        );
      }
    }
    const statusTotal = Object.values(info.statuses ?? {}).reduce((n, value) => n + Number(value), 0);
    if (statusTotal !== Number(info.pathResponses)) {
      fail(`the handler probe status totals ${statusTotal} disagree with pathResponses ${info.pathResponses}`);
    }
    if (Number(info.hostsWith5xxOr410) !== 23) {
      fail(`the handler probe records ${info.hostsWith5xxOr410} hosts with a 5xx/410 sample path, expected 23`);
    }
    const groups = reprobe.classification ?? {};
    const strict = Array.isArray(groups.strictChallengeLiveHandlerBroken) ? groups.strictChallengeLiveHandlerBroken : [];
    const hostWide = Array.isArray(groups.challengeLiveWholeHostBroken) ? groups.challengeLiveWholeHostBroken : [];
    const notLive = Array.isArray(groups.notChallengeLiveNow) ? groups.notChallengeLiveNow : [];
    const recovered = Array.isArray(groups.recovered) ? groups.recovered : [];
    const all = [...strict, ...hostWide, ...notLive, ...recovered];
    const hostSet = new Set(all.map((item) => normalizeHost(item?.host)));
    if (all.length !== 23 || hostSet.size !== 23) {
      fail(`the re-probe classification lists ${all.length} rows for ${hostSet.size} distinct hosts, expected 23 each`);
    }
    if (Number(reprobe.hosts) !== 23) fail(`reprobe.hosts is ${reprobe.hosts}, expected 23`);
    if (Number(reprobe.hosts) !== Number(info.hostsWith5xxOr410)) {
      fail("reprobe.hosts disagrees with probe.hostsWith5xxOr410");
    }
    if (strict.length !== 5) fail(`the re-probe has ${strict.length} strict handler-broken hosts, expected 5`);
    if (hostWide.length !== 6) fail(`the re-probe has ${hostWide.length} host-wide broken hosts, expected 6`);
    if (notLive.length !== 10) fail(`the re-probe has ${notLive.length} no-longer-402 hosts, expected 10`);
    if (recovered.length !== 2) fail(`the re-probe has ${recovered.length} recovered hosts, expected 2`);
    for (const item of strict) {
      const derived = classifyHandlerLive(item);
      if (derived.handlerState !== HANDLER_STATES.HANDLER_BROKEN || derived.handlerKind !== HANDLER_KINDS.STRICT) {
        fail(`${item?.host}: recorded strict handler-broken, re-derives as ${JSON.stringify(derived)}`);
      }
    }
    for (const item of hostWide) {
      const derived = classifyHandlerLive(item);
      if (derived.handlerState !== HANDLER_STATES.HANDLER_BROKEN || derived.handlerKind !== HANDLER_KINDS.HOST_WIDE) {
        fail(`${item?.host}: recorded host-wide broken, re-derives as ${JSON.stringify(derived)}`);
      }
    }
    for (const item of notLive) {
      if (classifyHandlerLive(item).handlerState !== null) {
        fail(`${item?.host}: recorded no longer 402 on the paid route, but re-derives a live handler sub-state`);
      }
    }
    for (const item of recovered) {
      const derived = classifyHandlerLive(item);
      if (derived.handlerState !== HANDLER_STATES.CHALLENGE_ONLY) {
        fail(`${item?.host}: recorded recovered, re-derives as ${JSON.stringify(derived)}`);
      }
    }
    const derivedProbe = summarizeHandlerProbe(handlerProbe);
    if (
      !derivedProbe ||
      derivedProbe.censusHosts !== 4671 ||
      derivedProbe.requestCount !== 42039 ||
      derivedProbe.hostsWith5xxOr410 !== 23 ||
      derivedProbe.counts.strict !== 5 ||
      derivedProbe.counts.hostWide !== 6 ||
      derivedProbe.counts.notLive !== 10 ||
      derivedProbe.counts.recovered !== 2
    ) {
      fail(`the derived census handler probe summary disagrees — ${JSON.stringify(derivedProbe?.counts)}`);
    }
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
      derived = buildHostLiveness(snapshot, handlerProbe);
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
      if (typeof derived.definition !== "string" || !derived.definition.includes("402 challenge answered, not the handler")) {
        fail("the generated view definition does not say live = the 402 challenge answered, not the handler");
      }
      if (
        !derived.handlerProbe ||
        derived.handlerProbe.censusHosts !== 4671 ||
        derived.handlerProbe.counts.strict !== 5 ||
        derived.handlerProbe.counts.hostWide !== 6 ||
        derived.handlerProbe.hostsWith5xxOr410 !== 23
      ) {
        fail("the generated view does not carry the recorded census handler probe summary (4,671; 23; 5 strict + 6 host-wide)");
      }
      if (derived.summary?.handlerBrokenHosts !==
        derived.rows.filter((row) => row.handlerState === HANDLER_STATES.HANDLER_BROKEN).length) {
        fail("summary.handlerBrokenHosts disagrees with the live rows' handler sub-state");
      }
      for (const row of derived.rows) {
        try {
          assertHostPayeeRecord(row);
        } catch (error) {
          fail(`${row.host}: host payee record violates the rules — ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      // The dead count names the root path probe and the date: every dead row's probedUrl is the root,
      // and the view definition says the host was probed at its root on the probe date.
      const deadRows = derived.rows.filter((row) => row.state === HOST_STATES.DEAD);
      if (deadRows.length > 0) {
        for (const row of deadRows) {
          if (row.probedUrl !== row.rootUrl) {
            fail(`${row.host}: dead row's probedUrl is ${row.probedUrl}, expected rootUrl ${row.rootUrl} — a dead row names the root path that was probed`);
          }
        }
        const definition = derived.definition ?? "";
        if (!definition.includes("https://<host>/")) {
          fail("the liveness definition does not name the root probed URL — the dead count must say it is a root path probe");
        }
        if (derived.probeDate === null || derived.probeDate === "") {
          fail("the liveness view has no probeDate — the dead count must name the probe date");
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
      if (row.state !== HOST_STATES.LIVE && (row.handlerState !== null || row.handlerKind !== null)) {
        fail(`${host}: non-live row carries a handler sub-state`);
      }
      if (row.state === HOST_STATES.LIVE) {
        if (row.live !== true) fail(`${host}: live state is not flagged live`);
        if (
          row.handlerState !== HANDLER_STATES.HANDLER_BROKEN &&
          row.handlerState !== HANDLER_STATES.CHALLENGE_ONLY
        ) {
          fail(`${host}: a live row needs a handler sub-state (handler-broken or challenge-only), got ${JSON.stringify(row.handlerState)}`);
        }
        if (row.handlerState === HANDLER_STATES.HANDLER_BROKEN) {
          if (row.handlerKind !== HANDLER_KINDS.STRICT && row.handlerKind !== HANDLER_KINDS.HOST_WIDE) {
            fail(`${host}: handler-broken row has kind ${JSON.stringify(row.handlerKind)}`);
          }
          if (typeof row.handlerSamplePath !== "string" || !(row.handlerSampleStatus >= 410)) {
            fail(`${host}: handler-broken row does not name its broken sample path/status`);
          }
        } else if (row.handlerKind !== null || row.handlerSamplePath !== null || row.handlerSampleStatus !== null) {
          fail(`${host}: challenge-only row carries a broken-handler detail`);
        }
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
        if (row.probedUrl !== row.rootUrl) {
          fail(`${host}: dead row's probedUrl is ${row.probedUrl}, expected rootUrl ${row.rootUrl} — a dead row names the root path that was probed, not the discovery URL`);
        }
      } else if (row.state === HOST_STATES.DISCOVERY_UNPROBED) {
        if (row.live !== false) fail(`${host}: discovery-unprobed row is flagged live`);
        if (row.resourceCount !== 0 || row.resourcesProbed !== 0 || !(row.resourcesTotal > 0)) {
          fail(`${host}: discovery-unprobed row has inconsistent counts`);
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
    if (!pageSource.includes("HOST_STATE_DEFINITIONS")) fail("the liveness page does not print the state definitions");
    // #1354: the dead count is a root path probe at a listed path, dated — the page must say so.
    if (!pageSource.includes("root probed at")) {
      fail("the liveness page does not say the dead count is a root path probe — it must name the root path");
    }
    if (!pageSource.includes("probeDate") && !pageSource.includes("an unrecorded date")) {
      fail("the liveness page does not date the dead count — the dead line must reference the probe date");
    }
    // #1354: not-live hosts are queued for a dated path re-check, not replaced by a root probe.
    if (!pageSource.includes("not replaced by a root probe")) {
      fail("the liveness page does not say not-live hosts are not replaced by a root probe");
    }
    // #1903: the row rendering moved to LivenessHostRows.tsx so the payee-quiet badge can be tested in
    // isolation; the page renders that component, and the component prints the row's probed URL, count
    // and handler sub-state.
    if (!pageSource.includes("LivenessHostRows")) fail("the liveness page does not render LivenessHostRows");
    if (!rowsSource) {
      fail("apps/console/src/components/board-site/LivenessHostRows.tsx is missing or unreadable");
    } else {
      if (!rowsSource.includes("row.probedUrl")) fail("the liveness rows do not print each row's probed URL");
      if (!rowsSource.includes("row.resourceCount")) fail("the liveness rows do not print each live row's resource count");
      if (!rowsSource.includes("stateLabel")) fail("the liveness rows do not print the host state label");
      if (!rowsSource.includes("row.handlerState") || !rowsSource.includes("handlerLabel")) {
        fail("the liveness rows do not print each live row's handler sub-state");
      }
    }
    if (!pageSource.includes("handlerProbe") || !pageSource.includes("HANDLER_STATE_DEFINITIONS")) {
      fail("the liveness page does not print the handler sub-state definitions and the recorded census handler probe");
    }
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
    if (!libSource.includes("handler-broken") || !libSource.includes("challenge-only")) {
      fail("host-liveness.ts does not carry the handler-broken / challenge-only sub-states");
    }
    if (!/live:\s*"[^"]*402 challenge answered[^"]*not the handler/.test(libSource)) {
      fail("HOST_STATE_DEFINITIONS.live does not say live = the 402 challenge answered, not the handler");
    }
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
