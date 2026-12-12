import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `documents-query.ts` is server-only; the guard is dissolved here exactly as the other query tests do.
vi.mock("server-only", () => ({}));

import { getDocument, listDocuments } from "@/lib/documents-query";

/**
 * The reading surface's read path. The page can render four states — not configured, failed, empty, rows — and the difference between
 * them is the whole point of the module: a missing credential or a dead API must never look like "no documents".
 *
 * The "Decisions" narrowing is asserted too: the API's `section` is a prefix, so `docs/` also matches the plan/research/state folders, and
 * the page has to narrow it rather than label 182 rows "Decisions".
 */

const ORIGINAL_URL = process.env.LOOP_API_URL;
const ORIGINAL_TOKEN = process.env.LOOP_API_TOKEN;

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

const SUMMARY = {
  generated_at: "2026-12-12T03:20:00.000Z",
  count: 2,
  documents: [
    {
      slug: "docs/research/r1.md",
      title: "Research one",
      bytes: 41,
      updated_at: "2026-12-11T22:00:00.000Z",
      revisions: 2,
      section: "research",
    },
    {
      slug: "docs/decisions.md",
      title: "Decisions",
      bytes: 54,
      updated_at: "2026-12-12T03:16:17.757Z",
      revisions: 1,
      section: "decisions.md",
    },
  ],
};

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

describe("listDocuments", () => {
  it("reports not_configured without a request when the credential is missing", async () => {
    delete process.env.LOOP_API_URL;
    const fetchMock = stubFetch({ body: SUMMARY });

    await expect(listDocuments()).resolves.toEqual({ state: "not_configured" });
    await expect(listDocuments({ q: "agents", section: "docs/research" })).resolves.toEqual({ state: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports not_configured when the token is missing", async () => {
    delete process.env.LOOP_API_TOKEN;
    const fetchMock = stubFetch({ body: SUMMARY });
    await expect(listDocuments()).resolves.toEqual({ state: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends q and section to the API and maps the rows", async () => {
    const fetchMock = stubFetch({ body: SUMMARY });
    const result = await listDocuments({ q: "  agents  ", section: "docs/research" });

    expect(result.state).toBe("rows");
    if (result.state !== "rows") throw new Error("unreachable");
    expect(result.generatedAt).toBe("2026-12-12T03:20:00.000Z");
    expect(result.documents.map((document) => document.slug)).toEqual(["docs/research/r1.md", "docs/decisions.md"]);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://loop.test/documents?q=agents&section=docs%2Fresearch");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
  });

  it("narrows the docs/ prefix to the documents directly in docs/", async () => {
    stubFetch({ body: SUMMARY });
    const result = await listDocuments({ section: "docs/" });
    expect(result.state).toBe("rows");
    if (result.state !== "rows") throw new Error("unreachable");
    expect(result.documents.map((document) => document.slug)).toEqual(["docs/decisions.md"]);
  });

  it("does not read a missing number as zero", async () => {
    stubFetch({
      body: {
        generated_at: "2026-12-12T03:20:00.000Z",
        count: 1,
        documents: [{ slug: "docs/research/r1.md", title: "Research one", updated_at: "not-a-date" }],
      },
    });
    const result = await listDocuments();
    expect(result.state).toBe("rows");
    if (result.state !== "rows") throw new Error("unreachable");
    expect(result.documents[0]).toMatchObject({ bytes: null, revisions: null, updatedAt: null, section: "research" });
  });

  it("distinguishes an empty answer from a failed read", async () => {
    stubFetch({ body: { generated_at: "2026-12-12T03:20:00.000Z", count: 0, documents: [] } });
    await expect(listDocuments({ q: "nothing" })).resolves.toEqual({
      state: "empty",
      generatedAt: "2026-12-12T03:20:00.000Z",
    });
  });

  it("reports failed, with the HTTP status, when the API answers an error", async () => {
    stubFetch({ ok: false, status: 503, body: {} });
    await expect(listDocuments()).resolves.toEqual({ state: "failed", reason: "the document API answered HTTP 503" });
  });

  it("reports failed when the fetch rejects", async () => {
    stubFetch({ reject: true });
    const result = await listDocuments();
    expect(result.state).toBe("failed");
  });

  it("reports failed when the payload carries no documents array", async () => {
    stubFetch({ body: { generated_at: "2026-12-12T03:20:00.000Z" } });
    await expect(listDocuments()).resolves.toEqual({
      state: "failed",
      reason: "the document API returned an unexpected payload",
    });
  });
});

describe("getDocument", () => {
  it("encodes the whole slug so the slash is part of the path segment", async () => {
    const fetchMock = stubFetch({
      body: {
        slug: "docs/plan/property-value.md",
        title: "Property value",
        body: "# Property value\n",
        updated_at: "2026-12-12T03:16:21.164Z",
        revisions: 3,
      },
    });
    const result = await getDocument("docs/plan/property-value.md");

    expect(result.state).toBe("found");
    if (result.state !== "found") throw new Error("unreachable");
    expect(result.document).toEqual({
      slug: "docs/plan/property-value.md",
      title: "Property value",
      body: "# Property value\n",
      updatedAt: "2026-12-12T03:16:21.164Z",
      revisions: 3,
    });
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe(
      "http://loop.test/documents/docs%2Fplan%2Fproperty-value.md",
    );
  });

  it("keeps a 404 as not_found rather than failed", async () => {
    stubFetch({ ok: false, status: 404, body: { error: "no such document" } });
    await expect(getDocument("docs/nope.md")).resolves.toEqual({ state: "not_found" });
  });

  it("reports not_configured without a request", async () => {
    process.env.LOOP_API_URL = "";
    const fetchMock = stubFetch({ body: {} });
    await expect(getDocument("docs/decisions.md")).resolves.toEqual({ state: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports failed when the body is not a string", async () => {
    stubFetch({ body: { slug: "docs/decisions.md", title: "Decisions" } });
    const result = await getDocument("docs/decisions.md");
    expect(result.state).toBe("failed");
  });
});
