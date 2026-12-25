import { describe, expect, it } from "vitest";

import {
  assertRegistryShape,
  classifyChange,
  diffFragments,
  extractFragments,
  planRun,
  sha256Bytes,
} from "../../../scripts/lib/watchtower.mjs";

/**
 * The scanner's contract, without a socket or a database (#1182):
 *   * fragments are semantic, so navigation and layout cannot become a change;
 *   * a snapshot is new only when the sha of the bytes is new;
 *   * the first capture is a baseline, not a page of events;
 *   * a change carries field/before/after and an A|B|C classification that follows provenance.
 */

function competitor(overrides = {}) {
  return {
    id: "watched",
    host: "watched.example",
    name: "Watched",
    tier: 2,
    cadences: ["weekly"],
    owned_by: "facilitator",
    properties: ["facilitator"],
    url: "https://watched.example/",
    evidence_source: "own",
    evidence_grade: "B",
    active: true,
    ...overrides,
  };
}

function capture(text, overrides = {}) {
  const bytes = Buffer.from(text);
  return {
    url: "https://watched.example/",
    contentType: "text/html",
    text,
    bytes,
    fetchedAt: "2026-12-13T09:00:00.000Z",
    sha256: sha256Bytes(bytes),
    ...overrides,
  };
}

function latestFrom(snapshot) {
  return new Map([
    [
      snapshot.competitor_id,
      {
        sha256: snapshot.sha256,
        fragments: snapshot.fragments,
        fetched_at: snapshot.fetched_at,
        url: snapshot.url,
      },
    ],
  ]);
}

const PAGE_A = `<html><body><nav>Home About Contact</nav>
<h1>API pricing</h1><p>Queries cost $0.01 per call.</p>
<h2>Changelog</h2><p>2026-12-01 · v2.1 · added the x402 endpoint.</p>
<p>Endpoint: /api/search</p></body></html>`;

const PAGE_B = PAGE_A.replace("$0.01 per call", "$0.02 per call");

describe("extraction keeps semantic fragments and drops navigation", () => {
  it("reads the pricing block, changelog, endpoints and version", () => {
    const fragments = extractFragments(PAGE_A, { contentType: "text/html" });
    expect(fragments.pricing).toContain("$0.01");
    expect(fragments.changelog).toContain("v2.1");
    expect(fragments.endpoints).toContain("/api/search");
    expect(fragments.pricing).not.toContain("Home About Contact");
  });

  it("reads an x402 dependency from a package manifest", () => {
    const fragments = extractFragments(
      JSON.stringify({ version: "2.30.0", dependencies: { "@x402/core": "2.29.0", react: "19.0.0" } }),
      { contentType: "application/json" },
    );
    expect(fragments.dependency).toBe("@x402/core@2.29.0");
    expect(fragments.version).toBe("version 2.30.0");
  });

  it("reads a Foundation member's presence for a tier-3 row", () => {
    const fragments = extractFragments("Members include Circle and Stripe.", {
      contentType: "text/plain",
      competitor: { tier: 3, member: "Circle" },
    });
    expect(fragments["membership:Circle"]).toBe("listed");
  });
});

describe("a snapshot is inserted only for new bytes", () => {
  it("does not insert, diff or append when the same sha comes back", () => {
    const first = planRun({
      registry: [competitor()],
      captures: new Map([["watched", capture(PAGE_A)]]),
      latest: new Map(),
      now: "2026-12-13T09:00:00.000Z",
    });
    expect(first.snapshots).toHaveLength(1);
    expect(first.changes).toHaveLength(0); // first capture is a baseline

    const again = planRun({
      registry: [competitor()],
      captures: new Map([["watched", capture(PAGE_A)]]),
      latest: latestFrom(first.snapshots[0]),
      now: "2026-12-14T09:00:00.000Z",
    });
    expect(again.snapshots).toHaveLength(0);
    expect(again.changes).toHaveLength(0);
    expect(again.unchanged).toEqual(["watched"]);
  });

  it("inserts a new snapshot and appends an event when the bytes change", () => {
    const first = planRun({
      registry: [competitor()],
      captures: new Map([["watched", capture(PAGE_A)]]),
      latest: new Map(),
      now: "2026-12-13T09:00:00.000Z",
    });
    const next = planRun({
      registry: [competitor()],
      captures: new Map([["watched", capture(PAGE_B)]]),
      latest: latestFrom(first.snapshots[0]),
      now: "2026-12-14T09:00:00.000Z",
    });
    expect(next.snapshots).toHaveLength(1);
    expect(next.snapshots[0].sha256).not.toBe(first.snapshots[0].sha256);
    expect(next.changes).toHaveLength(1);
    expect(next.changes[0]).toMatchObject({
      field: "pricing",
      classification: "B",
      evidence_url: "https://watched.example/",
      snapshot_sha: next.snapshots[0].sha256,
      seen_at: "2026-12-13T09:00:00.000Z",
    });
    expect(next.changes[0].before).toContain("$0.01");
    expect(next.changes[0].after).toContain("$0.02");
  });

  it("treats a navigation-only edit as no change, because no fragment moved", () => {
    const first = planRun({
      registry: [competitor()],
      captures: new Map([["watched", capture(PAGE_A)]]),
      latest: new Map(),
      now: "2026-12-13T09:00:00.000Z",
    });
    const reordered = PAGE_A.replace("Home About Contact", "Contact Home About");
    const next = planRun({
      registry: [competitor()],
      captures: new Map([["watched", capture(reordered)]]),
      latest: latestFrom(first.snapshots[0]),
      now: "2026-12-14T09:00:00.000Z",
    });
    expect(next.snapshots).toHaveLength(1); // the bytes are new, so the capture is kept
    expect(next.changes).toHaveLength(0); // but the semantic diff is empty: no nav churn
  });
});

describe("classification follows provenance", () => {
  it("grades a fetched dependency/changelog A, their notes B, a third party C", () => {
    expect(classifyChange(competitor(), "dependency")).toBe("A");
    expect(classifyChange(competitor(), "changelog")).toBe("A");
    expect(classifyChange(competitor(), "pricing")).toBe("B");
    expect(classifyChange(competitor({ evidence_source: "third-party" }), "dependency")).toBe("C");
  });

  it("writes an x402 dependency that appears later as an A-grade event", () => {
    const before = extractFragments(JSON.stringify({ version: "2.29.0" }), { contentType: "application/json" });
    const after = extractFragments(JSON.stringify({ version: "2.29.0", dependencies: { "@x402/core": "2.29.0" } }), {
      contentType: "application/json",
    });
    const changes = diffFragments(before, after);
    expect(changes).toEqual([{ field: "dependency", before: null, after: "@x402/core@2.29.0" }]);
    expect(classifyChange(competitor(), changes[0].field)).toBe("A");
  });
});

describe("the registry gate is the same cap the tab documents", () => {
  const base = {
    cap: 30,
    competitors: [competitor({ id: "a", tier: 1, properties: ["directory"] }), competitor({ id: "b" }), competitor({ id: "c", tier: 3, member: "Circle" })],
  };

  it("accepts a three-tier registry under 30", () => {
    expect(assertRegistryShape(base)).toEqual([]);
  });

  it("rejects a 31st row and a missing tier", () => {
    const over = {
      ...base,
      competitors: [...base.competitors, ...Array.from({ length: 28 }, (_, index) => competitor({ id: `x-${index}` }))],
    };
    expect(assertRegistryShape(over).join(" ")).toContain("exceed the cap");
    const noTier3 = { ...base, competitors: base.competitors.filter((entry) => entry.tier !== 3) };
    expect(assertRegistryShape(noTier3).join(" ")).toContain("no tier 3");
  });
});
