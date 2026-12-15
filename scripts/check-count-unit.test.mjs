import test from "node:test";
import assert from "node:assert/strict";
import { scanCountUnits } from "./lib/count-unit.mjs";

test("#1304 a count without a unit fails", () => {
  const violations = scanCountUnits("There are 51,129.", { file: "fixture.tsx", line: 1 });
  assert.equal(violations.length, 1);
  assert.equal(violations[0].rule, "unit");
});

test("#1304 a count with each unit passes", () => {
  assert.deepEqual(
    scanCountUnits("3,995 hostnames (51,129 resources; 2,929 payees).", { file: "fixture.tsx" }),
    [],
  );
});

test("#1304 sellers is not used for a resource count, but the correction is allowed", () => {
  const violations = scanCountUnits("The 51,129 resources are 51,046 sellers today.", { file: "fixture.tsx" });
  assert.equal(violations.length, 1);
  assert.equal(violations[0].rule, "sellers-resource");
  assert.deepEqual(
    scanCountUnits("CDP's 51,129 resources are not 51,129 sellers.", { file: "fixture.tsx" }),
    [],
  );
  // A known resource-unit count called sellers is refused even when the word "resources" is absent.
  const bare = scanCountUnits("51,129 sellers in the discovery index.", {
    file: "fixture.tsx",
    resourceCountValues: new Set(["51129"]),
  });
  assert.equal(bare.length, 1);
  assert.equal(bare[0].rule, "sellers-resource");
});

test("#1304 the directory says hostnames and the market series says hostname beside providers", () => {
  assert.equal(
    scanCountUnits("96 resources across 30 hosts.", { file: "directory.tsx", requireHostnameForHosts: true })[0].rule,
    "directory-hostnames",
  );
  assert.deepEqual(
    scanCountUnits("96 resources across 30 hostnames.", { file: "directory.tsx", requireHostnameForHosts: true }),
    [],
  );
  assert.equal(
    scanCountUnits("5,711 providers in the capture.", { file: "market.tsx", requireHostnameForProviders: true })[0].rule,
    "market-hostnames",
  );
  assert.deepEqual(
    scanCountUnits("5,711 hostnames (providers) in the capture.", { file: "market.tsx", requireHostnameForProviders: true }),
    [],
  );
});
