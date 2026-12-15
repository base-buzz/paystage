import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deriveHostCoverageFromSets,
  hostOfUrl,
  hostSet,
  validateHostCoverage,
} from "./lib/host-coverage.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const COMMITTED = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/host-coverage.generated.json"), "utf8"));

const META = {
  cdp: { id: "cdp", name: "CDP", url: "https://api.example.test/cdp", date: "2026-12-15" },
  payai: { id: "payai", name: "PayAI", url: "https://api.example.test/payai", date: "2026-12-15" },
  circle: { id: "circle", name: "Circle", url: "https://api.example.test/circle", date: "2026-12-15" },
  "x402-list": {
    id: "x402-list",
    name: "x402-list",
    url: "https://x402-list.example/api",
    date: "2026-12-15",
    license: "CC BY 4.0",
    attribution: "Data: x402-list.com (CC BY 4.0)",
  },
  "tools-atlas": { id: "tools-atlas", name: "Atlas", url: "https://example.test/atlas", date: "2026-11-29" },
};

function fixture() {
  return deriveHostCoverageFromSets({
    at: "2026-12-15",
    census: { id: "census", name: "census", url: "https://example.test/census", date: "2026-12-15", hosts: ["a.test", "b.test"] },
    sources: [
      { ...META.cdp, hosts: ["a.test", "c.test"] },
      { ...META.payai, hosts: ["b.test", "c.test", "d.test"] },
      { ...META.circle, hosts: ["e.test"] },
      { ...META["x402-list"], hosts: ["c.test", "d.test", "f.test"] },
      { ...META["tools-atlas"], hosts: ["g.test"] },
    ],
    method: "Hostnames from each source's own records, counted against the census.",
    note: "This is the union of the sources we fetch, not a market total.",
  });
}

test("#1299 host normalisation never invents a host", () => {
  assert.equal(hostOfUrl("https://API.Example.COM/path"), "api.example.com");
  assert.equal(hostOfUrl("api.example.com/x"), "api.example.com");
  assert.equal(hostOfUrl(""), null);
  assert.equal(hostOfUrl(null), null);
  assert.deepEqual([...hostSet(["A.test", "a.test", "", null])], ["a.test"]);
});

test("#1299 the union is the census plus outside hosts, counted once across overlapping sources", () => {
  const derived = fixture();
  assert.equal(derived.census.hosts, 2);
  assert.deepEqual(
    derived.sources.map((source) => [source.id, source.hosts, source.hostsOutsideCensus]),
    [
      ["cdp", 2, 1],
      ["payai", 3, 2],
      ["circle", 1, 1],
      ["x402-list", 3, 3],
      ["tools-atlas", 1, 1],
    ],
  );
  // outside union = {c,d,e,f,g} = 5; union = census {a,b} + 5 = 7
  assert.deepEqual(derived.union, { hosts: 7, hostsOutsideCensus: 5 });
  assert.deepEqual(validateHostCoverage(derived), []);
});

test("#1299 adding a host to a source updates its count, the outside count and the union", () => {
  const before = fixture();
  const after = deriveHostCoverageFromSets({
    at: "2026-12-15",
    census: { id: "census", name: "census", url: "https://example.test/census", date: "2026-12-15", hosts: ["a.test", "b.test"] },
    sources: [
      { ...META.cdp, hosts: ["a.test", "c.test"] },
      { ...META.payai, hosts: ["b.test", "c.test", "d.test"] },
      { ...META.circle, hosts: ["e.test"] },
      { ...META["x402-list"], hosts: ["c.test", "d.test", "f.test", "H.TEST"] },
      { ...META["tools-atlas"], hosts: ["g.test"] },
    ],
    method: before.method,
    note: before.note,
  });
  assert.equal(before.union.hosts, 7);
  assert.equal(after.union.hosts, 8);
  assert.equal(after.union.hostsOutsideCensus, 6);
  assert.equal(after.sources.find((source) => source.id === "x402-list").hosts, 4);
  assert.equal(after.sources.find((source) => source.id === "x402-list").hostsOutsideCensus, 4);
  // a host already in another source is not double-counted in the union
  const deduped = deriveHostCoverageFromSets({
    at: "2026-12-15",
    census: { id: "census", name: "census", url: "https://example.test/census", date: "2026-12-15", hosts: ["a.test"] },
    sources: [
      { ...META.cdp, hosts: ["a.test", "new.test"] },
      { ...META.payai, hosts: ["new.test"] },
      { ...META.circle, hosts: ["a.test"] },
      { ...META["x402-list"], hosts: ["a.test"] },
      { ...META["tools-atlas"], hosts: ["old.test"] },
    ],
    method: before.method,
    note: before.note,
  });
  assert.deepEqual(deduped.union, { hosts: 3, hostsOutsideCensus: 2 });
});

test("#1299 an inconsistent union or missing date/link is refused rather than rendered", () => {
  const base = fixture();
  const broken = [
    { ...base, union: { hosts: 6, hostsOutsideCensus: 5 } },
    { ...base, at: "yesterday" },
    { ...base, census: { ...base.census, url: "http://insecure.test" } },
    { ...base, sources: base.sources.map((source) => ({ ...source, date: "" })) },
    { ...base, sources: base.sources.map((source) => (source.id === "x402-list" ? { ...source, attribution: "" } : source)) },
    { ...base, sources: base.sources.map((source) => (source.id === "cdp" ? { ...source, hosts: 8 } : source)) },
  ];
  for (const mutant of broken) {
    assert.notDeepEqual(validateHostCoverage(mutant), [], `expected a problem for ${JSON.stringify(mutant).slice(0, 80)}`);
  }
});

test("#1299 the committed snapshot names all five sources, dates them and carries the 5,711 / 7,449 / 1,738 figures", () => {
  assert.deepEqual(validateHostCoverage(COMMITTED), []);
  assert.equal(COMMITTED.census.hosts, 5711);
  assert.equal(COMMITTED.union.hosts, 7449);
  assert.equal(COMMITTED.union.hostsOutsideCensus, 1738);
  assert.equal(COMMITTED.census.hosts + COMMITTED.union.hostsOutsideCensus, COMMITTED.union.hosts);
  assert.deepEqual(COMMITTED.sources.map((source) => source.id), ["cdp", "payai", "circle", "x402-list", "tools-atlas"]);
  for (const source of COMMITTED.sources) {
    assert.match(source.url, /^https:\/\//);
    assert.match(source.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(source.hosts > 0);
  }
  const byId = Object.fromEntries(COMMITTED.sources.map((source) => [source.id, source]));
  assert.equal(byId.cdp.hosts, 3990);
  assert.equal(byId.cdp.hostsOutsideCensus, 99);
  assert.equal(byId.cdp.counts.find((entry) => entry.unit === "payees").value, 2924);
  assert.equal(byId.circle.counts.find((entry) => entry.unit === "payees").value, 145);
  assert.equal(COMMITTED.census.payees, 1736);
  assert.equal(COMMITTED.census.payeeDate, "2026-12-13");
  assert.equal(byId.payai.hosts, 2378);
  assert.equal(byId.circle.hosts, 144);
  assert.equal(byId["x402-list"].hosts, 2141);
  assert.equal(byId["x402-list"].hostsOutsideCensus, 884);
  assert.equal(byId["tools-atlas"].hosts, 1237);
  assert.equal(byId["tools-atlas"].date, "2026-11-29");
  assert.equal(byId["x402-list"].attribution, "Data: x402-list.com (CC BY 4.0)");
  assert.match(COMMITTED.note, /the union of the sources we fetch/);
  assert.doesNotMatch(COMMITTED.note, /\bthe market\b/i);
});
