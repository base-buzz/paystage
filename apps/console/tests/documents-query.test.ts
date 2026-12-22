import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// `documents-query.ts` is server-only; the guard is dissolved here exactly as the other query tests do.
vi.mock("server-only", () => ({}));

const store = vi.hoisted(() => ({ selectRowsStrict: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ selectRowsStrict: store.selectRowsStrict }));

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
 * module: a missing credential or a failed read must never look like "no documents". The URL params, the section matching and the link
 * resolver are pure, so they are tested here rather than through a browser. The Supabase read is stubbed at `selectRowsStrict`, so the
 * query strings and state mapping are checked without a database.
 */

const METADATA_SELECT = "select=slug,title,bytes,updated_at,revisions";
const LIST_ORDER = "order=updated_at.desc,slug.asc";

const SUMMARY_ROWS = [
  {
    slug: "docs/research/r1.md",
    title: "Research one",
    bytes: 41,
    updated_at: "2026-12-11T22:00:00.000Z",
    revisions: 2,
  },
  {
    slug: "docs/decisions.md",
    title: "Decisions",
    bytes: 54,
    updated_at: "2026-12-12T03:16:17.757Z",
    revisions: 1,
  },
];

beforeEach(() => {
  store.selectRowsStrict.mockReset();
});

describe("listDocuments", () => {
  it("reads metadata from the admin_documents view and maps the rows", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: true, rows: SUMMARY_ROWS });

    const result = await listDocuments();

    expect(result.state).toBe("rows");
    if (result.state !== "rows") throw new Error("unreachable");
    expect(Number.isFinite(Date.parse(result.generatedAt ?? ""))).toBe(true);
    expect(result.documents.map((document) => document.slug)).toEqual(["docs/research/r1.md", "docs/decisions.md"]);
    expect(result.documents[0]).toMatchObject({ section: "research", bytes: 41, revisions: 2 });
    expect(store.selectRowsStrict).toHaveBeenCalledWith(
      "admin_documents",
      `${METADATA_SELECT}&${LIST_ORDER}&limit=1000&offset=0`,
    );
  });

  it("sends the search as a title/body ilike OR filter and URL-encodes filter syntax", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: true, rows: SUMMARY_ROWS });

    await listDocuments({ q: "  a,b(c)*  " });

    expect(store.selectRowsStrict).toHaveBeenCalledWith(
      "admin_documents",
      `${METADATA_SELECT}&${LIST_ORDER}&limit=1000&offset=0&or=(title.ilike.%22*a%2Cb(c)**%22,body.ilike.%22*a%2Cb(c)**%22)`,
    );
  });

  it("filters a section on the slug after the one read, so counts and rows share the same answer", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: true, rows: SUMMARY_ROWS });

    const result = await listDocuments({ section: "research" });

    expect(result.state).toBe("rows");
    if (result.state !== "rows") throw new Error("unreachable");
    expect(result.documents.map((document) => document.slug)).toEqual(["docs/research/r1.md"]);
    expect(store.selectRowsStrict).toHaveBeenCalledTimes(1);
    expect(store.selectRowsStrict.mock.calls[0][1]).not.toContain("slug=like");
  });

  it("does not read a missing number as zero", async () => {
    store.selectRowsStrict.mockResolvedValue({
      ok: true,
      rows: [{ slug: "docs/research/r1.md", title: "Research one", updated_at: "not-a-date" }],
    });
    const result = await listDocuments();
    expect(result.state).toBe("rows");
    if (result.state !== "rows") throw new Error("unreachable");
    expect(result.documents[0]).toMatchObject({ bytes: null, revisions: null, updatedAt: null, section: "research" });
  });

  it("distinguishes an empty answer from a failed read", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: true, rows: [] });
    const result = await listDocuments({ q: "nothing" });
    expect(result.state).toBe("empty");
    if (result.state !== "empty") throw new Error("unreachable");
    expect(Number.isFinite(Date.parse(result.generatedAt ?? ""))).toBe(true);
  });

  it.each(["not_configured", "no_service_key"] as const)(
    "reports not_configured when Supabase answers %s",
    async (reason) => {
      store.selectRowsStrict.mockResolvedValue({ ok: false, reason });
      await expect(listDocuments()).resolves.toEqual({ state: "not_configured" });
    },
  );

  it("reports failed with the HTTP status when the view refuses the read", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: false, reason: "forbidden", status: 403 });
    await expect(listDocuments()).resolves.toEqual({
      state: "failed",
      reason: "the document store refused the read (HTTP 403)",
    });
  });

  it("names a missing view as not installed rather than unreachable", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: false, reason: "unreachable", status: 404 });
    await expect(listDocuments()).resolves.toEqual({
      state: "failed",
      reason: "the document store view admin_documents is not installed (HTTP 404)",
    });
  });

  it("reports failed when the store cannot be reached", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: false, reason: "unreachable" });
    await expect(listDocuments()).resolves.toEqual({
      state: "failed",
      reason: "the document store could not be reached",
    });
  });
});

describe("getDocument", () => {
  const BODY = {
    slug: "docs/plan/property-value.md",
    title: "Property value",
    body: "# Property value\n",
    updated_at: "2026-12-12T03:16:21.164Z",
    revisions: 3,
  };

  it("queries by the encoded slug and maps the body", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: true, rows: [BODY] });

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
    expect(store.selectRowsStrict).toHaveBeenCalledWith(
      "admin_documents",
      "select=slug,title,body,updated_at,revisions&slug=eq.docs%2Fplan%2Fproperty-value.md&limit=1",
    );
  });

  it("keeps an absent row as not_found rather than failed", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: true, rows: [] });
    await expect(getDocument("docs/nope.md")).resolves.toEqual({ state: "not_found" });
  });

  it("does not query when the slug is empty", async () => {
    await expect(getDocument("   ")).resolves.toEqual({ state: "not_found" });
    expect(store.selectRowsStrict).not.toHaveBeenCalled();
  });

  it("reports not_configured when Supabase has no service key", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: false, reason: "no_service_key" });
    await expect(getDocument("docs/decisions.md")).resolves.toEqual({ state: "not_configured" });
  });

  it("reports failed when the row has no string body", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: true, rows: [{ slug: "docs/decisions.md", title: "Decisions" }] });
    const result = await getDocument("docs/decisions.md");
    expect(result.state).toBe("failed");
  });
});

describe("the admin_documents view DDL", () => {
  it("reads loop.documents for the page and exposes it to service_role only", () => {
    const sql = readFileSync(new URL("../sql/admin_documents.sql", import.meta.url), "utf8");
    expect(sql).toContain("create or replace view public.admin_documents as");
    expect(sql).toContain("from loop.documents d");
    expect(sql).toContain("loop.document_revisions");
    expect(sql).toContain("revoke all on public.admin_documents from anon, authenticated");
    expect(sql).toContain("grant select on public.admin_documents to service_role");
    expect(sql).not.toMatch(/grant[^;]*to\s+(anon|authenticated)/i);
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
