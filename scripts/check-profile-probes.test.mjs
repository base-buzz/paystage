import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  contradictionOf,
  deriveProfile,
  missingWrappingModel,
  probeProperty,
} from "./lib/profile-probes.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const FIXTURE = JSON.parse(readFileSync(`${ROOT}scripts/fixtures/profile-projects.json`, "utf8"));
const PUBLIC = readFileSync(`${ROOT}apps/console/public/profile-projects.json`, "utf8");

const err = (code) => Object.assign(new Error(code), { cause: { code } });
const response = (status) => ({ status });

test("probeProperty derives live, no-site and down from the wire, never from a typed state", async () => {
  const live = await probeProperty("example.test", { fetchImpl: async () => response(200) });
  assert.equal(live.state, "live");
  assert.equal(live.httpStatus, 200);

  const missing = await probeProperty("example.test", { fetchImpl: async () => { throw err("ENOTFOUND"); } });
  assert.equal(missing.state, "no-site");
  assert.equal(missing.label, "no site yet");

  const broken = await probeProperty("example.test", { fetchImpl: async () => response(503) });
  assert.equal(broken.state, "down");
  assert.equal(broken.httpStatus, 503);

  const timeout = await probeProperty("example.test", { fetchImpl: async () => { throw new Error("timeout"); } });
  assert.equal(timeout.state, "down");
});

test("a property that returns 200 cannot render as no site", () => {
  const probe = { domain: "mint402.xyz", state: "live", httpStatus: 200 };
  assert.match(
    contradictionOf({ domain: "mint402.xyz", state: "registered" }, probe) ?? "",
    /returned 200 but its state is "registered"/,
  );
  assert.match(
    contradictionOf({ domain: "mint402.xyz", state: "live", oneSentence: "No site is served yet." }, probe) ?? "",
    /returned 200 but its line says "No site"/,
  );
  assert.match(
    contradictionOf({ domain: "mint402.xyz", state: "live", blocking: ["no site yet"] }, probe) ?? "",
    /returned 200 but its line says "no site yet"/,
  );
  assert.equal(contradictionOf({ domain: "mint402.xyz", state: "live", oneSentence: "Live." }, probe), null);
  assert.equal(
    contradictionOf({ domain: "sift402.com", state: "planned" }, { domain: "sift402.com", state: "no-site", httpStatus: 0 }),
    null,
  );
});

test("deriveProfile refuses a source that contradicts a 200 and never publishes it", () => {
  const parsed = {
    schema: "profile-projects/1",
    generatedAt: "2026-12-14T00:00:00.000Z",
    properties: [
      {
        domain: "mint402.xyz",
        state: "registered",
        oneSentence: "A business with data runs `mint`, reviews the result, and is live and paid per call.",
        blocking: ["registered"],
      },
    ],
  };
  assert.throws(
    () => deriveProfile(parsed, new Map([["mint402.xyz", { domain: "mint402.xyz", state: "live", httpStatus: 200 }]])),
    /a property that returns 200 cannot render as "no site": mint402\.xyz returned 200 but its state is "registered"/,
  );
});

test("deriveProfile derives state, keeps declaredState when it differs, sorts, and counts live", () => {
  const parsed = {
    schema: "profile-projects/1",
    generatedAt: "2026-12-14T00:00:00.000Z",
    live: 9,
    count: 2,
    properties: [
      { domain: "mint402.xyz", state: "live", oneSentence: "Any dataset, uploaded or wrapped, from any seller — no affiliation." },
      { domain: "sift402.com", state: "planned", oneSentence: "Planned." },
    ],
  };
  const derived = deriveProfile(parsed, new Map([
    ["mint402.xyz", { domain: "mint402.xyz", state: "live", httpStatus: 200 }],
    ["sift402.com", { domain: "sift402.com", state: "no-site", httpStatus: 0 }],
  ]));
  assert.equal(derived.live, 1);
  assert.equal(derived.count, 2);
  assert.deepEqual(derived.properties.map((p) => p.domain), ["mint402.xyz", "sift402.com"]);
  assert.equal(derived.properties[0].state, "live");
  assert.equal(derived.properties[0].declaredState, undefined);
  assert.equal(derived.properties[1].state, "no-site");
  assert.equal(derived.properties[1].declaredState, "planned");
  assert.match(derived.statusSource, /build-time HTTPS probe/);
  assert.equal(derived.publishedFrom, "docs/state/profile-projects.json");
});

test("the committed fixture and published profile agree with the probe derivation", () => {
  const probes = new Map(
    FIXTURE.properties.map((property) => [
      property.domain,
      property.domain === "sift402.com"
        ? { domain: property.domain, state: "no-site", httpStatus: 0 }
        : { domain: property.domain, state: "live", httpStatus: 200 },
    ]),
  );
  const expected = `${JSON.stringify(deriveProfile(FIXTURE, probes), null, 2)}\n`;
  assert.equal(PUBLIC, expected);
});

test("mint402's line states the wrapping model", () => {
  const mint = FIXTURE.properties.find((property) => property.domain === "mint402.xyz");
  assert.ok(mint, "mint402.xyz is in the profile");
  assert.deepEqual(missingWrappingModel(mint), []);
  assert.match(mint.oneSentence, /uploaded or wrapped/i);
  assert.match(mint.oneSentence, /any seller/i);
  assert.match(mint.oneSentence, /no affiliation/i);
});
