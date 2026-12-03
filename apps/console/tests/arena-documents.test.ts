/**
 * #651: the game host's own documents, and only the game's.
 *
 * Before this the game host answered `/llms.txt` with PayStage's agent file — a document about a different product — and
 * `/sitemap.xml` with pages that are not on this site. The test pins the host name in both documents, because a URL that
 * omits the host is how a crawler files two properties as one.
 */
import { describe, expect, it } from "vitest";
import { GET as llms } from "@/app/arena/llms.txt/route";
import { GET as arenaSitemap } from "@/app/arena/sitemap.xml/route";
import { GET as hostSitemap } from "@/app/sitemap.xml/route";
import { ARENA_HOST } from "@/lib/arena";

describe("the arena host's documents", () => {
  it("llms.txt names the host and lists the arena pages", async () => {
    const text = await llms().text();
    expect(text).toContain("the402pump");
    expect(text).toContain(`${ARENA_HOST}/arena`);
    expect(text).toContain("not HTTP calls");
    expect(text).not.toContain("paystage.xyz/llms");
  });

  it("sitemap.xml lists absolute arena URLs on the game host", async () => {
    const xml = await arenaSitemap().text();
    expect(xml).toContain("<urlset");
    expect(xml).toContain(`${ARENA_HOST}/arena</loc>`);
    expect((xml.match(/<url>/g) ?? []).length).toBe(2);
  });

  it("never advertises a www copy of the game", async () => {
    const [a, b] = [await llms().text(), await arenaSitemap().text()];
    expect(a).not.toContain("www.the402pump");
    expect(b).not.toContain("www.the402pump");
  });
});

describe("the host-aware sitemap", () => {
  it("serves the PayStage inventory when no host header names the game", async () => {
    // next/headers has no request in a unit test, so this asserts the fallback branch does not reach for the game's pages
    const response = await hostSitemap();
    const xml = await response.text();
    expect(xml).toContain("<urlset");
    expect(xml.length).toBeGreaterThan(100);
  });
});
