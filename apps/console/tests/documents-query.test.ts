import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `documents-query.ts` is server-only; the guard is dissolved here exactly as the other query tests do.
vi.mock("server-only", () => ({}));

import {
  countDocumentsBySection,
  documentHeadings,
  getDocument,
  listDocuments,
  matchesSection,
  parseSearch,
  parseSection,
  parseSort,
  resolveDocLink,
  splitMarkdownLinks,
} from "@/lib/documents-query";

/**
 * The reading surface's read path and its pure rules.
 *
 * The page can render four states — not configured, failed, empty, rows — and the difference between them is the whole point of the
 * module: a missing credential or a dead API must never look like "no documents". The URL params, the section matching and the link
 * resolver are pure, so they are tested here rather than through a browser.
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
    await expect(listDocuments({ q: "agents", section: "research" })).resolves.toEqual({ state: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports not_configured when the token is missing", async () => {
    delete process.env.LOOP_API_TOKEN;
    const fetchMock = stubFetch({ body: SUMMARY });
    await expect(listDocuments()).resolves.toEqual({ state: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends q and the section's slug prefix to the API and maps the rows", async () => {
    const fetchMock = stubFetch({ body: SUMMARY });
    const result = await listDocuments({ q: "  agents  ", section: "research" });

    expect(result.state).toBe("rows");
    if (result.state !== "rows") throw new Error("unreachable");
    expect(result.generatedAt).toBe("2026-12-12T03:20:00.000Z");
    expect(result.documents.map((document) => document.slug)).toEqual(["docs/research/r1.md", "docs/decisions.md"]);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://loop.test/documents?q=agents&section=docs%2Fresearch%2F");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
  });

  it("sends the docs/ prefix for the decisions section", async () => {
    const fetchMock = stubFetch({ body: SUMMARY });
    await listDocuments({ section: "decisions" });
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe(
      "http://loop.test/documents?section=docs%2F",
    );
  });

  it("treats a garbage section as All rather than passing it through", async () => {
    const fetchMock = stubFetch({ body: SUMMARY });
    await listDocuments({ section: "not-a-section" });
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe("http://loop.test/documents");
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

describe("URL params", () => {
  it("accepts the five named sections and falls back to All for anything else", () => {
    expect(parseSection("plan")).toBe("plan");
    expect(parseSection("research")).toBe("research");
    expect(parseSection("specs")).toBe("specs");
    expect(parseSection("state")).toBe("state");
    expect(parseSection("decisions")).toBe("decisions");
    expect(parseSection("garbage")).toBe("");
    expect(parseSection("")).toBe("");
    expect(parseSection(undefined)).toBe("");
    expect(parseSection(["plan", "research"])).toBe("plan");
    expect(parseSection(" plan ")).toBe("plan");
  });

  it("accepts the two sorts and falls back to updated", () => {
    expect(parseSort("updated")).toBe("updated");
    expect(parseSort("title")).toBe("title");
    expect(parseSort("bytes")).toBe("updated");
    expect(parseSort(undefined)).toBe("updated");
    expect(parseSort(["title", "updated"])).toBe("title");
  });

  it("trims the search and treats whitespace as no search", () => {
    expect(parseSearch("  x402  ")).toBe("x402");
    expect(parseSearch("   ")).toBe("");
    expect(parseSearch(undefined)).toBe("");
    expect(parseSearch(["agents", "other"])).toBe("agents");
  });
});

describe("sections", () => {
  it("matches by slug, with decisions only the documents directly in docs/", () => {
    expect(matchesSection("docs/plan/a.md", "plan")).toBe(true);
    expect(matchesSection("docs/research/a.md", "plan")).toBe(false);
    expect(matchesSection("docs/specs/a.md", "specs")).toBe(true);
    expect(matchesSection("docs/state/a.md", "state")).toBe(true);
    expect(matchesSection("docs/decisions.md", "decisions")).toBe(true);
    expect(matchesSection("docs/plan/a.md", "decisions")).toBe(false);
    expect(matchesSection("docs/plan/a.md", "")).toBe(true);
  });

  it("counts each section from one list, and the counts add up to the corpus", () => {
    const documents = [
      { slug: "docs/plan/a.md" },
      { slug: "docs/research/a.md" },
      { slug: "docs/research/b.md" },
      { slug: "docs/specs/a.md" },
      { slug: "docs/state/a.md" },
      { slug: "docs/decisions.md" },
    ];
    const counts = countDocumentsBySection(documents);
    expect(counts).toEqual({ "": 6, plan: 1, research: 2, specs: 1, state: 1, decisions: 1 });
  });
});

describe("resolveDocLink", () => {
  const from = "docs/research/r60-which-chain.md";

  it("resolves a sibling file in the same directory", () => {
    expect(resolveDocLink(from, "r61-next.md")).toEqual({ kind: "document", slug: "docs/research/r61-next.md", fragment: null });
    expect(resolveDocLink(from, "./r61-next.md")).toEqual({ kind: "document", slug: "docs/research/r61-next.md", fragment: null });
  });

  it("resolves a ../ path against the document's folder", () => {
    expect(resolveDocLink(from, "../plan/admin-dashboard-v2.md")).toEqual({
      kind: "document",
      slug: "docs/plan/admin-dashboard-v2.md",
      fragment: null,
    });
    expect(resolveDocLink(from, "../../docs/specs/moat.md")).toEqual({
      kind: "document",
      slug: "docs/specs/moat.md",
      fragment: null,
    });
  });

  it("resolves a subfolder path and keeps the file name", () => {
    expect(resolveDocLink(from, "properties/mint402-xyz.md")).toEqual({
      kind: "document",
      slug: "docs/research/properties/mint402-xyz.md",
      fragment: null,
    });
  });

  it("resolves an absolute store path", () => {
    expect(resolveDocLink(from, "/docs/specs/shortlist.md")).toEqual({
      kind: "document",
      slug: "docs/specs/shortlist.md",
      fragment: null,
    });
    expect(resolveDocLink(from, "/documents/docs/plan/a.md")).toEqual({
      kind: "document",
      slug: "docs/plan/a.md",
      fragment: null,
    });
  });

  it("keeps a fragment on a document link", () => {
    expect(resolveDocLink(from, "../research/r60-which-chain.md#method")).toEqual({
      kind: "document",
      slug: "docs/research/r60-which-chain.md",
      fragment: "method",
    });
  });

  it("leaves http(s) and mailto links external", () => {
    expect(resolveDocLink(from, "https://example.com/x")).toEqual({ kind: "external", href: "https://example.com/x" });
    expect(resolveDocLink(from, "http://example.com/y#z")).toEqual({ kind: "external", href: "http://example.com/y#z" });
    expect(resolveDocLink(from, "mailto:team@example.com")).toEqual({ kind: "external", href: "mailto:team@example.com" });
  });

  it("treats an on-page fragment as an anchor, not a document", () => {
    expect(resolveDocLink(from, "#method")).toEqual({ kind: "anchor", href: "#method" });
  });

  it("decodes a percent-encoded path", () => {
    expect(resolveDocLink(from, "my%20document.md")).toEqual({
      kind: "document",
      slug: "docs/research/my document.md",
      fragment: null,
    });
  });

  it("refuses to climb above the store root", () => {
    expect(resolveDocLink(from, "../../../etc/passwd")).toMatchObject({ kind: "unresolved" });
    expect(resolveDocLink(from, "")).toMatchObject({ kind: "unresolved" });
  });

  it("resolves a same-file link to the document itself", () => {
    expect(resolveDocLink(from, "r60-which-chain.md#appendix")).toEqual({
      kind: "document",
      slug: "docs/research/r60-which-chain.md",
      fragment: "appendix",
    });
  });
});

describe("documentHeadings", () => {
  it("extracts only level-two headings, with line numbers and deduplicated anchors", () => {
    const body = ["# Title", "intro", "## Method", "text", "### Sub", "## Method", "```", "## not a heading", "```"].join("\n");
    expect(documentHeadings(body)).toEqual([
      { id: "method", text: "Method", line: 2 },
      { id: "method-2", text: "Method", line: 5 },
    ]);
  });

  it("strips inline markdown from the anchor but keeps the heading text", () => {
    const [heading] = documentHeadings("## The **real** `cost` of [x](y)\n");
    expect(heading.text).toBe("The **real** `cost` of [x](y)");
    expect(heading.id).toBe("the-real-cost-of-x");
  });
});

describe("splitMarkdownLinks", () => {
  it("splits text and links, and keeps the link text", () => {
    expect(splitMarkdownLinks("see [the plan](../plan/a.md) now")).toEqual([
      { type: "text", text: "see " },
      { type: "link", text: "the plan", href: "../plan/a.md" },
      { type: "text", text: " now" },
    ]);
  });

  it("does not turn a link inside inline code into an anchor", () => {
    expect(splitMarkdownLinks("use `[x](y)` literally")).toEqual([
      { type: "text", text: "use " },
      { type: "text", text: "`[x](y)`" },
      { type: "text", text: " literally" },
    ]);
  });

  it("keeps an image as text", () => {
    expect(splitMarkdownLinks("![alt](img.png)")).toEqual([{ type: "text", text: "![alt](img.png)" }]);
  });
});
