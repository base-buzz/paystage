import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The page and the query module import `server-only`; a test is neither, and neither is the loop API.
vi.mock("server-only", () => ({}));

import PropertiesPage from "@/app/(admin)/properties/page";
import {
  FIRST_DATE_NOTE,
  PROPERTIES,
  PROPERTY_NOT_REPORTED,
  countBasisNote,
  readLoopClosedRows,
} from "@/lib/properties-query";

/**
 * `/properties` has four editorial facts that come from code and two measured columns that come from the store.
 *
 * The distinction this file pins is the one row #992 exists for: before the `property` column, a closed-row count could only be a
 * title match, and the page had to say so. Once the loop reports `basis: "exact"`, the same count must not still be captioned as a
 * proxy. The other half is the refusal that predates the column: an absent property is `—`, never `0`, and a first date that has
 * never been true is blank, never an estimate.
 */

const ORIGINAL_URL = process.env.LOOP_API_URL;
const ORIGINAL_TOKEN = process.env.LOOP_API_TOKEN;
const GENERATED = "2026-12-12T14:00:00.000Z";

function stubFetch(response: { ok?: boolean; status?: number; body?: unknown; reject?: boolean }) {
  const mock = vi.fn(async () => {
    if (response.reject) throw new Error("connection refused");
    return {
      ok: response.ok ?? true,
      status: response.status ?? 200,
      json: async () => response.body,
    };
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function telemetry(properties: unknown[], extra: Record<string, unknown> = {}) {
  return { generated_at: GENERATED, hours: [], sessions: [], queue: [], properties, ...extra };
}

beforeEach(() => {
  process.env.LOOP_API_URL = "http://loop.test";
  process.env.LOOP_API_TOKEN = "test-token";
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (ORIGINAL_URL === undefined) delete process.env.LOOP_API_URL;
  else process.env.LOOP_API_URL = ORIGINAL_URL;
  if (ORIGINAL_TOKEN === undefined) delete process.env.LOOP_API_TOKEN;
  else process.env.LOOP_API_TOKEN = ORIGINAL_TOKEN;
});

describe("the basis label", () => {
  it("keeps an exact count exact", async () => {
    stubFetch({
      body: telemetry([
        { property: "paystage.xyz", closed_30d: 4, closed_total: 9, basis: "exact" },
        { property: "vouchguard.app", closed_30d: 1, closed_total: 3, basis: "exact" },
      ]),
    });

    const loop = await readLoopClosedRows();
    expect(loop.state).toBe("measured");
    if (loop.state !== "measured") return;
    expect(loop.closed["paystage.xyz"]).toEqual({ count: 4, basis: "exact" });
    expect(loop.basis).toBe("exact");
    expect(loop.caption).toBe(countBasisNote("exact"));
    expect(loop.caption).not.toContain("proxy");
  });

  it("keeps a proxy count labelled a proxy, including the pre-#992 payload with no basis field", async () => {
    stubFetch({
      body: telemetry(
        [{ property: "paystage.xyz", closed_30d: 2, closed_total: 5 }],
        { properties_basis: "rows whose title names the property; a proxy until loop.items carries a property field (row #992)" },
      ),
    });

    const loop = await readLoopClosedRows();
    expect(loop.state).toBe("measured");
    if (loop.state !== "measured") return;
    expect(loop.closed["paystage.xyz"]).toEqual({ count: 2, basis: "proxy" });
    expect(loop.basis).toBe("proxy");
    expect(loop.caption).toContain("proxy");
  });

  it("names both sources when a row mixes property matches with title matches", async () => {
    stubFetch({
      body: telemetry([
        { property: "paystage.xyz", closed_30d: 3, closed_total: 7, basis: "mixed" },
        { property: "the402pump.fun", closed_30d: 0, closed_total: 0, basis: "exact" },
      ]),
    });

    const loop = await readLoopClosedRows();
    expect(loop.state).toBe("measured");
    if (loop.state !== "measured") return;
    expect(loop.closed["paystage.xyz"].basis).toBe("mixed");
    expect(loop.closed["the402pump.fun"]).toEqual({ count: 0, basis: "exact" });
    expect(loop.basis).toBe("mixed");
    expect(loop.caption).toContain("title matches");
    expect(loop.caption).toContain("property matches");
  });

  it("does not read an unrecognised basis as exact", async () => {
    stubFetch({ body: telemetry([{ property: "paystage.xyz", closed_30d: 1, basis: "because-I-said-so" }]) });

    const loop = await readLoopClosedRows();
    expect(loop.state).toBe("measured");
    if (loop.state !== "measured") return;
    expect(loop.closed["paystage.xyz"].basis).toBe("proxy");
  });
});

describe("a property the API did not report", () => {
  it("is absent from the map, not zero", async () => {
    stubFetch({ body: telemetry([{ property: "paystage.xyz", closed_30d: 4, basis: "exact" }]) });

    const loop = await readLoopClosedRows();
    expect(loop.state).toBe("measured");
    if (loop.state !== "measured") return;
    expect(loop.closed["paystage.xyz"].count).toBe(4);
    expect(loop.closed["the402pump.fun"]).toBeUndefined();
    expect(loop.closed["the402pump.fun"]).not.toEqual({ count: 0, basis: "exact" });
  });

  it("skips a row whose property is null or empty rather than attributing it to a domain", async () => {
    stubFetch({
      body: telemetry([
        { property: null, closed_30d: 6, basis: "exact" },
        { property: "  ", closed_30d: 2, basis: "exact" },
        { property: "paystage.xyz", closed_30d: 1, basis: "exact" },
      ]),
    });

    const loop = await readLoopClosedRows();
    expect(loop.state).toBe("measured");
    if (loop.state !== "measured") return;
    expect(Object.keys(loop.closed)).toEqual(["paystage.xyz"]);
    // The six rows behind the null property are not printed as any property's zero or count.
    expect(Object.values(loop.closed).some((entry) => entry.count === 6)).toBe(false);
  });
});

describe("the legacy payload", () => {
  it("counts a row that carries its own property exactly, and a row without one by title as a proxy", async () => {
    const closedAt = "2026-12-10T00:00:00.000Z";
    stubFetch({
      body: {
        generated_at: GENERATED,
        items: [
          { title: "unrelated admin tidy", property: "paystage.xyz", state: "closed", closed_at: closedAt },
          { title: "fix the mint402 lander", state: "closed", closed_at: closedAt },
        ],
      },
    });

    const loop = await readLoopClosedRows();
    expect(loop.state).toBe("measured");
    if (loop.state !== "measured") return;
    expect(loop.closed["paystage.xyz"]).toEqual({ count: 1, basis: "exact" });
    expect(loop.closed["mint402.xyz"]).toEqual({ count: 1, basis: "proxy" });
  });

  it("labels every count a proxy when no item row carries a property field", async () => {
    const closedAt = "2026-12-10T00:00:00.000Z";
    stubFetch({
      body: {
        generated_at: GENERATED,
        items: [
          { title: "ship the paystage package guard", state: "closed", closed_at: closedAt },
          { title: "unrelated admin tidy", state: "closed", closed_at: closedAt },
        ],
      },
    });

    const loop = await readLoopClosedRows();
    expect(loop.state).toBe("measured");
    if (loop.state !== "measured") return;
    expect(loop.closed["paystage.xyz"]).toEqual({ count: 1, basis: "proxy" });
    // A property with no title match is a proxy zero here, not an exact zero: no row can prove the absence.
    expect(loop.closed["the402pump.fun"]).toEqual({ count: 0, basis: "proxy" });
    expect(loop.basis).toBe("proxy");
  });

  it("reports hourly totals rather than inventing rows when there are none", async () => {
    stubFetch({ body: { generated_at: GENERATED, queue: [{ state: "queued", n: 4 }] } });

    const loop = await readLoopClosedRows();
    expect(loop.state).toBe("no_item_rows");
  });
});

describe("the read failures", () => {
  it("is not_configured without a request when the credential is missing", async () => {
    delete process.env.LOOP_API_URL;
    const fetchMock = stubFetch({ body: telemetry([]) });

    expect(await readLoopClosedRows()).toEqual({ state: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is unreachable, not an empty store, when the call fails", async () => {
    stubFetch({ reject: true });
    expect(await readLoopClosedRows()).toEqual({ state: "unreachable" });
  });
});

describe("the page", () => {
  async function render(): Promise<string> {
    return renderToStaticMarkup(await PropertiesPage());
  }

  it("renders the four editorial facts from code, with the first date blank and the note that says why", async () => {
    stubFetch({ body: telemetry(PROPERTIES.map((property) => ({
      property: property.domain,
      closed_30d: 0,
      closed_total: 0,
      basis: "exact",
    }))) });

    const html = await render();
    for (const property of PROPERTIES) {
      expect(html).toContain(property.domain);
      expect(html).toContain(property.successSentence);
      expect(html).toContain(property.state);
    }
    // Seven rows, and every first-date cell is empty: a sentence that has never come true gets no estimate.
    expect(html.match(/data-property-first-date="/g)).toHaveLength(PROPERTIES.length);
    expect(html).not.toMatch(/data-property-first-date="[^"]+">\s*\d{4}-\d{2}-\d{2}/);
    expect(html).toContain(FIRST_DATE_NOTE);
    // The revenue flag is the fourth fact, rendered from the boolean, not inferred from the sentence.
    expect(html).toContain("mint402.xyz");
    expect((html.match(/>yes</g) ?? []).length).toBe(PROPERTIES.filter((property) => property.revenue).length);
    expect((html.match(/>no</g) ?? []).length).toBe(PROPERTIES.filter((property) => !property.revenue).length);
  });

  it("captions an exact cell as exact and an omitted property as missing, never as zero", async () => {
    stubFetch({ body: telemetry([{ property: "paystage.xyz", closed_30d: 5, closed_total: 12, basis: "exact" }]) });

    const html = await render();
    expect(html).toContain('data-property-closed="paystage.xyz" data-property-basis="exact"');
    expect(html).toContain(countBasisNote("exact"));
    expect(html).not.toContain("a title match — a proxy");
    // the402pump.fun was not reported: a dash and the reason, not 0.
    expect(html).toContain('data-property-closed="the402pump.fun" data-property-basis="absent"');
    expect(html).toContain(PROPERTY_NOT_REPORTED);
    expect(html).not.toContain('data-property-closed="the402pump.fun" data-property-basis="absent">0');
  });

  it("still says a proxy is a proxy when the loop has not backfilled the property field", async () => {
    stubFetch({ body: telemetry([{ property: "paystage.xyz", closed_30d: 2, basis: "proxy" }]) });

    const html = await render();
    expect(html).toContain('data-property-basis="proxy"');
    expect(html).toContain("a title match — a proxy");
  });

  it("renders the unconfigured state with a named reason, not numbers", async () => {
    delete process.env.LOOP_API_URL;
    delete process.env.LOOP_API_TOKEN;

    const html = await render();
    expect(html).toContain("loop API not configured");
    expect(html).not.toContain('data-property-basis="exact"');
  });
});
