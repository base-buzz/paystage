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
  MANIFEST_SAMPLE_SCHEMA,
  MANIFEST_SAMPLE_SOURCE,
  SAMPLE_CLASSES,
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
    outageClass: parse("data/host-liveness/outage-class-2026-12-18.json"),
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
  const { fixture, snapshot, handlerProbe, manifestSample, outageClass, censusSweep, generated, pageSource, rowsSource, libSource, buyerGuide, inventory, config } = site;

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
    // #1960: root/discovery 200 with a 5xx paid route must not be an up verdict; a 402 paid route still is.
    if (
      !cases.some(
        (c) =>
          c.expect?.state === HOST_STATES.OUTAGE &&
          c.expect?.live === false &&
          Number(c.input?.rootStatus) === 200 &&
          Number(c.input?.discoveryStatus) === 200 &&
          Array.isArray(c.input?.resources) &&
          c.input.resources.some((r) => Number(r.status) >= 500 && Number(r.status) < 600),
      )
    ) {
      fail("the fixture has no root/discovery-200 + 5xx-paid-route case that expects outage, not live");
    }
    if (
      !cases.some(
        (c) =>
          c.expect?.state === HOST_STATES.OUTAGE &&
          c.expect?.live === false &&
          Number(c.input?.rootStatus) === 404 &&
          Number(c.input?.discoveryStatus) === 200 &&
          Array.isArray(c.input?.resources) &&
          c.input.resources.some((r) => Number(r.status) >= 500 && Number(r.status) < 600),
      )
    ) {
      fail("the fixture has no root-404/discovery-200 + 5xx-paid-route case that expects outage, not live");
    }
    if (
      !cases.some(
        (c) =>
          c.expect?.state === HOST_STATES.LIVE &&
          c.expect?.live === true &&
          Number(c.input?.rootStatus) === 200 &&
          Array.isArray(c.input?.resources) &&
          c.input.resources.some((r) => Number(r.status) === 402),
      )
    ) {
      fail("the fixture has no root-200 + 402-paid-route case that still expects live");
    }
  }

  // 1a. The #1960 availability note states the outage class: 5xx not a stale 402, root/discovery may
  // still be 200, and the 8-host class, its recovery and the mechanisms. Re-derived from the dates.
  if (!outageClass || outageClass.schema !== "paystage-host-outage-class/v1") {
    fail("the outage class note data/host-liveness/outage-class-2026-12-18.json is missing or has the wrong schema");
  } else {
    const o = outageClass;
    const statement = String(o.statement ?? "");
    if (
      !statement.includes("5xx") ||
      !statement.includes("not a stale 402") ||
      !statement.includes("root") ||
      !statement.includes("discovery") ||
      !statement.includes("200")
    ) {
      fail("the outage note statement does not say a down backend returns 5xx (not a stale 402) while root/discovery may still be 200");
    }
    if (o.hosts !== 8) fail(`the outage class records ${o.hosts} hosts, expected 8`);
    if (o.recovered !== 3) fail(`the outage class records ${o.recovered} recovered hosts, expected 3`);
    if (o.still5xx !== 5) fail(`the outage class records ${o.still5xx} hosts still 5xx, expected 5`);
    if (o.recovered + o.still5xx !== o.hosts) fail("the outage class recovered + still5xx does not equal hosts");
    const domainTotal = Object.values(o.domains ?? {}).reduce((n, value) => n + Number(value), 0);
    if (domainTotal !== o.hosts) fail(`the outage class domain counts sum to ${domainTotal}, expected ${o.hosts}`);
    if (o.domains?.["themonexus.com"] !== 4 || o.domains?.["sevenfourone.studio"] !== 3 || o.domains?.["grok.me"] !== 1) {
      fail("the outage class domains are not 4 themonexus.com + 3 sevenfourone.studio + 1 grok.me");
    }
    const expectedMechanisms = {
      "cloudflare-530": 3,
      "cloudflare-502": 5,
      "origin-502-nginx": 1,
      "app-500-vercel": 1,
      "app-502": 1,
      "tcp-502": 1,
    };
    for (const [key, value] of Object.entries(expectedMechanisms)) {
      if (o.mechanisms?.[key] !== value) {
        fail(`the outage class mechanism ${key} is ${JSON.stringify(o.mechanisms?.[key])}, expected ${value}`);
      }
    }
    const mech8Total = Object.values(o.mechanismsOf8 ?? {}).reduce((n, value) => n + Number(value), 0);
    if (mech8Total !== o.hosts) fail(`the outage class mechanismsOf8 sum to ${mech8Total}, expected ${o.hosts}`);
    if (!Array.isArray(o.recoveredHosts) || o.recoveredHosts.length !== 3) fail("the outage class does not name its 3 recovered hosts");
    if (!Array.isArray(o.still5xxHosts) || o.still5xxHosts.length !== 5) fail("the outage class does not name its 5 still-5xx hosts");
    if (!Array.isArray(o.new5xx) || o.new5xx.length !== 2) fail("the outage class does not record the 2 new 12-18 5xx hosts");
    if (o.noSnapshot !== "2026-12-17") fail(`the outage class noSnapshot is ${JSON.stringify(o.noSnapshot)}, expected "2026-12-17"`);
    const note = String(o.note ?? "");
    for (const needle of ["8 hosts", "402 on 2026-12-14", "5xx on 2026-12-16", "3 recovered", "5 remain 5xx", "cloudflare-502", "cloudflare-530", "origin-502-nginx", "app-500-vercel", "app-502", "tcp-502"]) {
      if (!note.includes(needle)) fail(`the outage note does not state "${needle}"`);
    }
    if (!Array.isArray(o.facts) || o.facts.length !== 5) {
      fail("the outage note does not carry its 5 labelled facts (class, recovery, mechanisms, new hosts, caveats)");
    } else {
      const text = o.facts.map((fact) => String(fact?.text ?? "")).join(" ");
      for (const needle of ["8 hosts", "3 recovered", "5 remain 5xx", "cloudflare-502", "cloudflare-530", "no stale 402"]) {
        if (!text.includes(needle)) fail(`the outage note facts do not state "${needle}"`);
      }
      for (const fact of o.facts) {
        if (typeof fact?.label !== "string" || fact.label.trim() === "" || typeof fact?.text !== "string" || fact.text.trim() === "") {
          fail("an outage note fact has no label or text");
        }
      }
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
      derived = buildHostLiveness(snapshot, handlerProbe, manifestSample, outageClass);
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
        typeof derived.definition !== "string" ||
        !derived.definition.includes("5xx is outage") ||
        !derived.definition.includes("never live")
      ) {
        fail("the generated view definition does not say a 5xx paid route is outage, never live");
      }
      if (!derived.outageClass || derived.outageClass.schema !== "paystage-host-outage-class/v1") {
        fail("the generated view does not carry the #1960 outage class note");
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
      } else if (row.state === HOST_STATES.OUTAGE) {
        if (row.live !== false) fail(`${host}: outage row is flagged live`);
        if (row.resourceCount !== 0) fail(`${host}: outage row has resourceCount ${row.resourceCount}, expected 0`);
        if (source402 !== 0) fail(`${host}: outage row has ${source402} 402 probes in the snapshot`);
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
    if (
      !pageSource.includes("outageClassStatement") ||
      !pageSource.includes("outageClassFacts") ||
      !pageSource.includes("data-outage-note")
    ) {
      fail("the liveness page does not print the #1960 outage availability note");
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
    if (!libSource.includes("outage") || !libSource.includes("not a stale 402")) {
      fail("host-liveness.ts does not carry the outage state / 5xx-not-a-stale-402 definition");
    }
    if (!libSource.includes("outageClassStatement") || !libSource.includes("outageClassFacts")) {
      fail("host-liveness.ts does not carry the outage availability note helpers");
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
