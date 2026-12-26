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
  MANIFEST_RESOURCES_SCHEMA,
  extractManifestResources,
  summarizeManifestResources,
  HANDLER_SAMPLE_PATHS,
  HANDLER_STATES,
  HOST_LIVENESS_SCHEMA,
  HOST_LIVENESS_VIEW_SCHEMA,
  HOST_STATES,
  MANIFEST_SAMPLE_SCHEMA,
  MANIFEST_SAMPLE_SOURCE,
  SAMPLE_CLASSES,
  UNRESOLVED_SHAPE_LABEL,
  buildHostLiveness,
  classifyHandlerLive,
  classifyHostState,
  classifyManifestSampleHost,
  discoveryUrl,
  normalizeHost,
  rootUrl,
  summarizeHandlerProbe,
  summarizeManifestSample,
} from "./lib/host-state.mjs";
import { assertHostPayeeRecord } from "./lib/atlas-402-record.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The three rows in the committed 2026-12-16 snapshot whose stored URL is a method-prefixed string
 * joined onto the origin (`https://<host>/POST /v1/…`) by the reader before #1588. They are pinned by
 * exact URL: the fix is in the reader, the snapshot is left as it was measured, and a fourth such row
 * appearing later is a regression this check must catch rather than excuse.
 */
export const METHOD_IN_PATH_ROWS = Object.freeze([
  "https://api.agentinternetruntime.com/POST /v1/billing/tickets",
  "https://api.linkedpanda.com/POST /agent/v1/profiles/email",
  "https://quotient-api-gateway.onrender.com/GET /api/v1/signals/featured",
]);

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
    manifestSample: parse("data/host-liveness/manifest-sample-2026-12-20.json"),
    manifestResources: parse("data/host-liveness/manifest-resources-2026-12-16.json"),
    sweep: parse("docs/research/r497-full-discovery-sweep-2026-12-18.json"),
    censusSweep: parse("docs/state/host-sweep-2026-12-19.json"),
    generated: parse("apps/console/src/lib/host-liveness.generated.json"),
    pageSource: read("apps/console/src/app/board-site/liveness/page.tsx"),
    rowsSource: read("apps/console/src/components/board-site/LivenessHostRows.tsx"),
    libSource: read("apps/console/src/lib/host-liveness.ts"),
    buyerGuide: read("docs/seller-protection.md"),
    inventory: parse("apps/console/src/lib/board-site.json"),
    config: read("apps/console/next.config.ts") ?? "",
    snapshotRelative,
  };
}

/** Failures, as sentences a reader can act on. Pure over one loaded site. */
export function evaluateHostState(site) {
  const problems = [];
  const fail = (message) => problems.push(message);
<<<<<<< HEAD
  const { fixture, snapshot, handlerProbe, manifestSample, manifestResources, censusSweep, generated, pageSource, rowsSource, libSource, buyerGuide, inventory, config } = site;
=======
  const { fixture, snapshot, handlerProbe, manifestSample, manifestResources, censusSweep, generated, pageSource, rowsSource, libSource, inventory, config } = site;
>>>>>>> ef695c1a1 (feat(402board): state the manifest valid-resource count and resolve each advertised string by shape (#1588))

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

  // 1c. The 12-20 manifest sample (#1767/R679) re-derives its split, and a manifest-only host is shown.
  if (!manifestSample) {
    fail("the manifest sample data/host-liveness/manifest-sample-2026-12-20.json is missing or unreadable");
  } else {
    if (manifestSample.schema !== MANIFEST_SAMPLE_SCHEMA) {
      fail(`the manifest sample schema is ${JSON.stringify(manifestSample.schema)}, expected ${MANIFEST_SAMPLE_SCHEMA}`);
    }
    const derived = summarizeManifestSample(manifestSample);
    const expected = { manifestOnly: 506, both: 300, nineOnly: 32, neither: 90, hosts: 928 };
    if (derived.counts[SAMPLE_CLASSES.MANIFEST_ONLY] !== expected.manifestOnly) {
      fail(`the manifest sample has ${derived.counts[SAMPLE_CLASSES.MANIFEST_ONLY]} manifest-only hosts, expected ${expected.manifestOnly}`);
    }
    if (derived.counts[SAMPLE_CLASSES.BOTH] !== expected.both) fail(`the manifest sample has ${derived.counts[SAMPLE_CLASSES.BOTH]} both, expected ${expected.both}`);
    if (derived.counts[SAMPLE_CLASSES.NINE_ONLY] !== expected.nineOnly) fail(`the manifest sample has ${derived.counts[SAMPLE_CLASSES.NINE_ONLY]} nine-only, expected ${expected.nineOnly}`);
    if (derived.counts[SAMPLE_CLASSES.NEITHER] !== expected.neither) fail(`the manifest sample has ${derived.counts[SAMPLE_CLASSES.NEITHER]} neither, expected ${expected.neither}`);
    if (derived.hosts !== expected.hosts) fail(`the manifest sample has ${derived.hosts} hosts, expected ${expected.hosts}`);
    for (const entry of manifestSample.rows ?? []) {
      const classified = classifyManifestSampleHost(entry);
      if (classified.sampleClass === SAMPLE_CLASSES.MANIFEST_ONLY && classified.sampleSource !== MANIFEST_SAMPLE_SOURCE) {
        fail(`${entry.host}: manifest-only but the shown sample is not from the manifest`);
      }
      if (classified.sampleClass === SAMPLE_CLASSES.MANIFEST_ONLY && classified.manifestPath === null) {
        fail(`${entry.host}: manifest-only with no manifest path`);
      }
    }
    // A fixture pins the column's behaviour: manifest answers 500 while every one of the nine is 404.
    const input = fixture?.manifestSample?.input;
    const expect = fixture?.manifestSample?.expect;
    if (!input || !expect) {
      fail("the host-state fixture has no manifestSample case");
    } else {
      const classified = classifyManifestSampleHost(input);
      for (const [key, value] of Object.entries(expect)) {
        if (!isDeepStrictEqual(classified[key], value)) {
          fail(`fixture case "manifestSample": expected ${key}=${JSON.stringify(value)}, got ${JSON.stringify(classified[key])}`);
        }
      }
      if (classified.sampleClass !== SAMPLE_CLASSES.MANIFEST_ONLY || classified.sampleSource !== MANIFEST_SAMPLE_SOURCE) {
        fail("fixture case \"manifestSample\": a manifest 500 with all nine 404 must be manifest-only, from the manifest");
      }
    }
    if (generated?.manifestSample) {
      const g = generated.manifestSample;
      if (g.counts?.[SAMPLE_CLASSES.MANIFEST_ONLY] !== derived.counts[SAMPLE_CLASSES.MANIFEST_ONLY]) {
        fail("the generated view's manifest-only count disagrees with the manifest sample rows");
      }
      if (g.hosts !== derived.hosts) fail("the generated view's manifest sample host count disagrees with its rows");
    } else {
      fail("the generated view does not carry the manifest sample summary");
    }
    if (generated?.summary?.manifestOnlyRows !== generated.rows.filter((row) => row.sample?.sampleClass === SAMPLE_CLASSES.MANIFEST_ONLY).length) {
      fail("summary.manifestOnlyRows disagrees with the rows' sample class");
    }
    const shown = generated.rows.find((row) => row.sample?.sampleSource === MANIFEST_SAMPLE_SOURCE && row.state === HOST_STATES.LIVE);
    if (!shown) fail("no live row shows a sample path from the manifest");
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
      derived = buildHostLiveness(snapshot, handlerProbe, manifestSample, manifestResources ?? null);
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

  // 2b. #1588: a relative or method-prefixed string is never counted as a probe.
  // Every URL the snapshot records as probed is an absolute http(s) URL with no method or whitespace
  // left in its path; a resource that could not be resolved carries the `unresolved — shape` label,
  // a null url and a null status instead of a status 0.
  if (snapshot && Array.isArray(snapshot.hosts)) {
    let unresolvedRows = 0;
    for (const host of snapshot.hosts) {
      for (const resource of Array.isArray(host?.resources) ? host.resources : []) {
        if (resource?.label === UNRESOLVED_SHAPE_LABEL) {
          unresolvedRows += 1;
          if (resource.url !== null) fail(`${host.host}: an unresolved shape carries a URL ${JSON.stringify(resource.url)}`);
          if (resource.status !== null) fail(`${host.host}: an unresolved shape carries status ${JSON.stringify(resource.status)}, not null`);
          continue;
        }
        const url = String(resource?.url ?? "");
        if (!/^https?:\/\//i.test(url)) {
          fail(`${host.host}: a resource counted as probed is not an absolute URL: ${JSON.stringify(url)}`);
          continue;
        }
        let parsed = null;
        try {
          parsed = new URL(url);
        } catch {
          fail(`${host.host}: a probed resource URL does not parse: ${JSON.stringify(url)}`);
          continue;
        }
        if (/\s|%20/.test(parsed.pathname) && !METHOD_IN_PATH_ROWS.includes(url)) {
          fail(`${host.host}: a probed resource path still carries a method or whitespace: ${JSON.stringify(parsed.pathname)}`);
        }
        if (METHOD_IN_PATH_ROWS.includes(url) && !/\s|%20/.test(parsed.pathname)) {
          fail(`${host.host}: the pinned method-in-path row is no longer one: ${JSON.stringify(url)}`);
        }
      }
    }
    if (generated?.summary && "resourcesListed" in generated.summary) {
      const listed = snapshot.hosts.reduce((n, row) => n + (Number(row.resourcesTotal) || 0), 0);
      if (generated.summary.resourcesListed !== listed) {
        fail(`the view lists ${generated.summary.resourcesListed} resources, the snapshot advertises ${listed}`);
      }
    }
    if (unresolvedRows > 0 && !generated?.rows?.some((row) => /unresolved/.test(String(row.reason)))) {
      fail("the snapshot has unresolved shapes but no row says `unresolved — shape`");
    }
  }

  // 2c. #1588: the 6,120 advertised manifest strings resolve by shape, and the atlas states the count.
  // The committed capture is the R497 manifest strings; the resolver turns each one into a probe
  // target or the `unresolved — shape` label, and the published count is re-derived from it.
  if (!manifestResources) {
    fail("the manifest resource capture data/host-liveness/manifest-resources-2026-12-16.json is missing or unreadable");
  } else if (manifestResources.schema !== MANIFEST_RESOURCES_SCHEMA) {
    fail(`the manifest resource capture schema is ${JSON.stringify(manifestResources.schema)}, expected ${MANIFEST_RESOURCES_SCHEMA}`);
  } else {
    const derived = summarizeManifestResources(manifestResources);
    const pinned = { advertised: 6120, absolute: 5986, relative: 78, methodPrefixed: 56, unresolved: 0 };
    if (derived.advertised !== pinned.advertised) fail(`the capture advertises ${derived.advertised} strings, expected ${pinned.advertised}`);
    if (derived.counts.absolute !== pinned.absolute) fail(`the resolver reads ${derived.counts.absolute} absolute URLs, expected ${pinned.absolute}`);
    if (derived.counts.relative !== pinned.relative) fail(`the resolver reads ${derived.counts.relative} relative paths, expected ${pinned.relative}`);
    if (derived.counts.methodPrefixed !== pinned.methodPrefixed) fail(`the resolver reads ${derived.counts.methodPrefixed} method-prefixed strings, expected ${pinned.methodPrefixed}`);
    if (derived.counts.unresolved !== pinned.unresolved) fail(`the resolver labels ${derived.counts.unresolved} shapes unresolved, expected ${pinned.unresolved} in this capture`);
    if (derived.validResourceLine !== "5,986 of 6,120") fail(`the valid-resource line is ${JSON.stringify(derived.validResourceLine)}, expected "5,986 of 6,120"`);
    const payable = extractManifestResources({ resources: ["/payable"] }, "payable.nsgoods.org");
    if (payable[0]?.url !== "https://payable.nsgoods.org/payable") fail("/payable does not resolve against its manifest origin");
    const post = extractManifestResources({ resources: ["POST /api/auth/forecast-requests"] }, "quotient-api-gateway.onrender.com");
    if (post[0]?.method !== "POST" || post[0]?.url !== "https://quotient-api-gateway.onrender.com/api/auth/forecast-requests") {
      fail("POST /api/... does not keep its method and resolve its path");
    }
    const view = generated?.manifestResources;
    if (!view) fail("the generated view does not carry the manifest resource summary");
    else {
      for (const key of ["advertised", "validResourceCount", "validResourceTotal", "validResourceLine"]) {
        if (view[key] !== derived[key]) fail(`the view's manifestResources.${key} is ${JSON.stringify(view[key])}, the capture re-derives ${JSON.stringify(derived[key])}`);
      }
      if (!isDeepStrictEqual(view.counts, derived.counts)) fail("the view's manifest resource counts disagree with the capture");
      if (view.unresolved?.length !== derived.unresolved.length) fail("the view's unresolved list disagrees with the capture");
    }
    // The R497 full sweep is why the count matters: its status-0 rows are exactly the non-URL
    // strings plus absolute network failures, never a URL that resolved.
    if (!site.sweep) {
      fail("the R497 full sweep docs/research/r497-full-discovery-sweep-2026-12-18.json is missing or unreadable");
    } else if (Array.isArray(site.sweep.results)) {
      const zero = site.sweep.results.filter((row) => String(row?.status) === "0");
      const zeroNonUrl = zero.filter((row) => !/^https?:\/\//i.test(String(row?.url ?? "")));
      const zeroAbsolute = zero.length - zeroNonUrl.length;
      if (zeroNonUrl.length !== derived.shaped) fail(`the sweep counted ${zeroNonUrl.length} non-URL strings as status 0, the capture has ${derived.shaped} shapes`);
      if (zero.length !== 149 || zeroAbsolute !== 15) fail(`the sweep has ${zero.length} status-0 rows (${zeroAbsolute} absolute), expected 149 (15 absolute)`);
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
    if (!rowsSource || !rowsSource.includes("sampleText(row)")) {
      fail("the liveness rows do not print each row's free/sample answer");
    }
    if (!pageSource.includes("sampleSetSentence")) fail("the liveness page does not say the sample set is the manifest's paths plus the nine");
    if (!pageSource.includes("manifestSampleSentence")) fail("the liveness page does not print the manifest-only summary");
    if (!pageSource.includes("handlerProbe") || !pageSource.includes("HANDLER_STATE_DEFINITIONS")) {
      fail("the liveness page does not print the handler sub-state definitions and the recorded census handler probe");
    }
    if (!pageSource.includes("NOT_A_CHALLENGE_RULE")) {
      fail("the liveness page does not print the 402-is-not-a-challenge rule (#1519)");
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
    if (!libSource.includes("NOT_A_CHALLENGE_RULE")) {
      fail("host-liveness.ts does not carry the 402-is-not-a-challenge rule (#1519)");
    }
    if (!/PAYMENT-REQUIRED/.test(libSource) || !/platform 402/i.test(libSource)) {
      fail("host-liveness.ts does not say a platform 402 without PAYMENT-REQUIRED is not a challenge");
    }
  }
  if (!buyerGuide) fail("docs/seller-protection.md is missing or unreadable");
  else {
    if (!/A 402 is not a challenge/i.test(buyerGuide)) {
      fail("the buyer guide (docs/seller-protection.md) does not state the 402-is-not-a-challenge rule (#1519)");
    }
    if (!/PAYMENT-REQUIRED/.test(buyerGuide) || !/payTo/.test(buyerGuide)) {
      fail("the buyer guide does not name PAYMENT-REQUIRED and payTo as the challenge requirement");
    }
    if (!/10 returned a platform\s+402/i.test(buyerGuide)) {
      fail("the buyer guide does not carry the 10-of-20 outage-seller evidence");
    }
    if (!/2026-12-16/.test(buyerGuide)) {
      fail("the buyer guide does not date the 10-of-20 outage-seller evidence");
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
