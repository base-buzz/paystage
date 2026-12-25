/**
 * #1286: discovery-index capture rules, offline.
 *
 * Fixtures inject `fetchJson`, so the walker is exercised with no socket: an exact walk passes, a
 * partial page fails the walk, a moving total fails, and a request budget refuses before the next
 * page. Dedupe, normalisation, the census join on host and payTo, and the snapshot proof are pinned.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PartialPageError,
  RequestBudgetError,
  TotalChangedError,
  buildDiscoverySnapshot,
  censusFromInputs,
  dedupeResources,
  deriveOverlap,
  deriveSummaryFromSnapshot,
  normalizeResource,
  seriesLineFromSummary,
  summarizeResources,
  walkDiscoveryIndex,
} from "./lib/discovery-index.mjs";

function pagesOf(total, rows, pageSize) {
  const calls = [];
  const fetchJson = async (url, { index, offset, limit }) => {
    calls.push({ url, index, offset, limit });
    const slice = rows.slice(offset, offset + limit);
    return { items: slice, pagination: { limit, offset, total } };
  };
  return { fetchJson, calls };
}

function rawResource(index, n = 0) {
  return {
    resource: `https://api${n}.example.com/route${index}`,
    type: "http",
    accepts: [
      {
        network: "eip155:8453",
        payTo: "0xABC0000000000000000000000000000000000001",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        amount: "1000",
      },
      {
        network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
        payTo: "SoLAnA1111111111111111111111111111111111111111",
        asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        amount: "1000",
      },
    ],
    metadata: { provider: { name: "Example", category: "INFRASTRUCTURE" } },
  };
}

test("an exact walk fetches only pages, paced, and honours the shared budget", async () => {
  const rows = Array.from({ length: 250 }, (_, i) => rawResource(i, i));
  const { fetchJson, calls } = pagesOf(250, rows, 100);
  const sleeps = [];
  const budget = { used: 0, max: 10 };
  const walk = await walkDiscoveryIndex({
    index: "cdp",
    fetchJson,
    budget,
    pageSize: 100,
    delayMs: 50,
    sleep: async (ms) => sleeps.push(ms),
  });
  assert.equal(walk.complete, true);
  assert.equal(walk.total, 250);
  assert.equal(walk.rawRows.length, 250);
  assert.equal(walk.pages.length, 3);
  assert.equal(calls.length, 3, "one request per page, never per row");
  assert.deepEqual(calls.map((call) => call.offset), [0, 100, 200]);
  assert.equal(budget.used, 3);
  assert.deepEqual(sleeps, [50, 50]);
});

test("a partial page fails the walk, not a snapshot", async () => {
  const rows = Array.from({ length: 250 }, (_, i) => rawResource(i, i));
  const { fetchJson } = {
    fetchJson: async (url, { offset, limit }) => {
      const slice = offset === 100 ? rows.slice(offset, offset + 40) : rows.slice(offset, offset + limit);
      return { items: slice, pagination: { limit, offset, total: 250 } };
    },
  };
  await assert.rejects(
    () => walkDiscoveryIndex({ index: "cdp", fetchJson, budget: { used: 0, max: 10 }, pageSize: 100, delayMs: 0 }),
    (error) => {
      assert.ok(error instanceof PartialPageError);
      assert.equal(error.offset, 100);
      assert.equal(error.expected, 100);
      assert.equal(error.got, 40);
      return true;
    },
  );
});

test("a total that moves mid-walk fails the run", async () => {
  const rows = Array.from({ length: 250 }, (_, i) => rawResource(i, i));
  let page = 0;
  const fetchJson = async (url, { offset, limit }) => {
    const total = page++ === 0 ? 250 : 249;
    return { items: rows.slice(offset, offset + limit), pagination: { limit, offset, total } };
  };
  await assert.rejects(
    () => walkDiscoveryIndex({ index: "cdp", fetchJson, budget: { used: 0, max: 10 }, pageSize: 100, delayMs: 0 }),
    TotalChangedError,
  );
});

test("the request budget refuses before a walk that would exceed it", async () => {
  const rows = Array.from({ length: 250 }, (_, i) => rawResource(i, i));
  const { fetchJson, calls } = pagesOf(250, rows, 100);
  const budget = { used: 0, max: 2 };
  await assert.rejects(
    () => walkDiscoveryIndex({ index: "cdp", fetchJson, budget, pageSize: 100, delayMs: 0 }),
    (error) => {
      assert.ok(error instanceof RequestBudgetError);
      assert.equal(error.max, 2);
      return true;
    },
  );
  assert.equal(calls.length, 1, "the walk stops after the first page when the remaining budget cannot finish it");
  assert.equal(budget.used, 1);
});

test("normalisation keeps the asked-for fields and dedupes by resource URL", () => {
  const a = rawResource(1, 1);
  const b = normalizeResource(a, { index: "cdp", fetchedAt: "2026-12-15T00:00:00.000Z" });
  assert.equal(b.url, a.resource);
  assert.equal(b.host, "api1.example.com");
  assert.equal(b.payTo, "0xABC0000000000000000000000000000000000001");
  assert.equal(b.network, "eip155:8453");
  assert.equal(b.category, "INFRASTRUCTURE");
  assert.equal(b.provider, "Example");
  assert.equal(b.fetchedAt, "2026-12-15T00:00:00.000Z");
  assert.equal(b.accepts.length, 2);

  const duplicate = { ...b, accepts: [b.accepts[0], { ...b.accepts[1], amount: "2000" }] };
  const deduped = dedupeResources([b, duplicate]);
  assert.equal(deduped.rows.length, 1);
  assert.equal(deduped.duplicatesDropped, 1);
  assert.equal(deduped.rows[0].accepts.length, 3);

  const counts = summarizeResources(deduped.rows);
  assert.equal(counts.resources, 1);
  assert.equal(counts.hosts, 1);
  assert.equal(counts.payees, 2, "two payees across two networks, lower-cased");
  assert.equal(counts.payeeResourcePairs, 2);
});

test("the census join matches host and payTo case-insensitively and keeps the units apart", () => {
  const rows = [
    normalizeResource(rawResource(1, 1), { index: "cdp", fetchedAt: "2026-12-15T00:00:00.000Z" }),
    normalizeResource(
      {
        resource: "https://NEW.example.org/x",
        accepts: [{ network: "eip155:8453", payTo: "0xDDD0000000000000000000000000000000000002", amount: "5" }],
      },
      { index: "cdp", fetchedAt: "2026-12-15T00:00:00.000Z" },
    ),
  ];
  const census = {
    at: "2026-12-15",
    hosts: new Set(["API1.EXAMPLE.COM"]),
    payees: new Set(["0xabc0000000000000000000000000000000000001"]),
  };
  const overlap = deriveOverlap({ cdp: rows, circle: [] }, census);
  assert.equal(overlap.indexes.cdp.hostsInCensus, 1);
  assert.equal(overlap.indexes.cdp.hostsNotInCensus, 1);
  assert.equal(overlap.indexes.cdp.payeesInCensus, 1);
  assert.equal(overlap.indexes.cdp.resourcesWithCensusHost, 1);
  assert.equal(overlap.indexes.cdp.resourcesWithCensusPayee, 1);
  assert.equal(overlap.indexes.cdp.resourcesWithCensusHostOrPayee, 1);
  assert.deepEqual(overlap.indexes.cdp.hostsNotInCensusSample, ["new.example.org"]);
});

test("a snapshot closes its proof and the summary re-derives from its rows", () => {
  const rawCdp = [rawResource(1, 1), rawResource(1, 1), rawResource(2, 2)];
  const rawCircle = [rawResource(3, 3)];
  const walks = {
    cdp: {
      total: 3,
      rawRows: rawCdp,
      pages: [{ offset: 0, limit: 1000, rows: 3, total: 3, fetchedAt: "2026-12-15T00:00:00.000Z" }],
      requests: 1,
    },
    circle: {
      total: 1,
      rawRows: rawCircle,
      pages: [{ offset: 0, limit: 200, rows: 1, total: 1, fetchedAt: "2026-12-15T00:00:00.000Z" }],
      requests: 1,
    },
  };
  const census = censusFromInputs({
    providers: { at: "2026-12-15", rows: [{ host: "api1.example.com" }] },
    payees: { at: "2026-12-13", payees: ["0xabc0000000000000000000000000000000000001"] },
    hostSource: "providers",
    payeeSource: "payees",
  });
  const snapshot = buildDiscoverySnapshot({ at: "2026-12-15", fetchedAt: "2026-12-15T00:00:00.000Z", walks, census });
  assert.equal(snapshot.complete, true);
  assert.equal(snapshot.sourceTotal, 4);
  assert.equal(snapshot.fetched, 4);
  assert.equal(snapshot.indexes.cdp.fetchedRows, 3);
  assert.equal(snapshot.indexes.cdp.duplicatesDropped, 1);
  assert.equal(snapshot.indexes.cdp.resources, 2);
  assert.equal(snapshot.indexes.cdp.payees, 2);
  assert.equal(snapshot.indexes.cdp.overlap.hostsInCensus, 1);
  assert.equal(snapshot.rows.length, 3);

  const summary = deriveSummaryFromSnapshot(snapshot, census);
  assert.equal(summary.indexes.cdp.resources, 2);
  assert.equal(summary.indexes.cdp.hosts, 2);
  assert.equal(summary.indexes.cdp.payees, 2);
  assert.equal(summary.census.hosts, 1);
  assert.equal(summary.census.payees, 1);
  const line = seriesLineFromSummary(summary);
  assert.equal(line.cdp.resources, 2);
  assert.equal(line.circle.resources, 1);
  assert.equal(line.cdp.reportedTotal, 3);
  assert.equal(line.circle.reportedTotal, 1);
});

test("a short walk cannot build a snapshot", () => {
  const walks = {
    cdp: { total: 3, rawRows: [rawResource(1, 1)], pages: [], requests: 1 },
    circle: { total: 1, rawRows: [rawResource(2, 2)], pages: [], requests: 1 },
  };
  const census = censusFromInputs({
    providers: { at: "2026-12-15", rows: [{ host: "api1.example.com" }] },
    payees: { at: "2026-12-13", payees: ["0xabc"] },
  });
  assert.throws(
    () => buildDiscoverySnapshot({ at: "2026-12-15", fetchedAt: "2026-12-15T00:00:00.000Z", walks, census }),
    /PARTIAL WALK/,
  );
});

test("the census block counts distinct host payees and shared payees (#1305)", () => {
  const row = (host, payees) => ({
    index: "cdp",
    host,
    accepts: payees.map((payTo) => ({ payTo, network: "eip155:8453" })),
  });
  const census = {
    at: "2026-12-15",
    hosts: new Set(["a.example", "b.example", "c.example", "d.example"]),
    payees: new Set(["0x1111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222", "0x3333333333333333333333333333333333333333"]),
    hostAt: "2026-12-15",
    payeeAt: "2026-12-13",
  };
  const overlap = deriveOverlap(
    {
      cdp: [
        row("a.example", ["0x1111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222"]),
        row("b.example", ["0x1111111111111111111111111111111111111111"]),
      ],
      circle: [row("c.example", ["0x3333333333333333333333333333333333333333"])],
    },
    census,
  );
  assert.equal(overlap.census.hostPayees, 3);
  assert.equal(overlap.census.sharedPayees, 1);
  assert.equal(overlap.census.hostsWithPayeeSet, 3);
  assert.equal(overlap.census.hostsWithoutPayeeSet, 1, "d.example has no address and is unknown, not zero payees");
  assert.equal(overlap.census.hostsWithMultiplePayees, 1);
  assert.equal(overlap.census.hostAt, "2026-12-15");
  assert.equal(overlap.census.payeeAt, "2026-12-13");
});
