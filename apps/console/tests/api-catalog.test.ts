import { describe, expect, it } from "vitest";
import { API_CATALOG_PROFILE, buildApiCatalog, type ApiCatalogHost } from "@/lib/api-catalog";
import { GET as paystageGet, HEAD as paystageHead } from "@/app/.well-known/api-catalog/route";
import { GET as boardGet, HEAD as boardHead } from "@/app/board-site/.well-known/api-catalog/route";
import { GET as mintGet, HEAD as mintHead } from "@/app/mint/.well-known/api-catalog/route";
import { GET as healthGet, HEAD as healthHead } from "@/app/api/health/route";

/**
 * RFC 9727 `/.well-known/api-catalog` on the three console hosts (#1268).
 *
 * The middleware/next.config rewrites are asserted by `scripts/check-api-catalog.mjs`; this is the
 * in-process shape half: an `application/linkset+json` document with the profile URI, the
 * `api-catalog` Link relation on GET and HEAD, and `service-desc`, `service-doc`, `status` links
 * that point at the host's own spec, docs and health rather than another property's.
 */
const HOSTS: Array<{
  id: ApiCatalogHost;
  origin: string;
  get: () => Response;
  head: () => Response;
  docPath: string;
}> = [
  { id: "board", origin: "https://402board.com", get: boardGet, head: boardHead, docPath: "/method" },
  { id: "mint", origin: "https://mint402.xyz", get: mintGet, head: mintHead, docPath: "/" },
  { id: "paystage", origin: "https://paystage.xyz", get: paystageGet, head: paystageHead, docPath: "/docs" },
];

describe("RFC 9727 api-catalog", () => {
  for (const host of HOSTS) {
    it(`${host.origin} serves a linkset with spec, docs, health and the free directory`, async () => {
      const response = host.get();
      expect(response.status).toBe(200);
      const contentType = response.headers.get("content-type") ?? "";
      expect(contentType).toMatch(/^application\/linkset\+json/);
      expect(contentType).toContain(API_CATALOG_PROFILE);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(response.headers.get("link") ?? "").toContain('rel="api-catalog"');

      const body = (await response.json()) as ReturnType<typeof buildApiCatalog>;
      expect(body).toEqual(JSON.parse(JSON.stringify(buildApiCatalog(host.id))));
      expect(body.linkset).toHaveLength(1);
      const entry = body.linkset[0];
      expect(entry.anchor).toBe(`${host.origin}/`);

      for (const relation of ["service-desc", "service-doc", "status"] as const) {
        expect(entry[relation].length, `${host.id} is missing ${relation}`).toBeGreaterThan(0);
        for (const link of entry[relation]) {
          expect(link.href.startsWith(`${host.origin}/`), `${host.id} ${relation} leaves its host: ${link.href}`).toBe(true);
          expect(link.type).toBeTruthy();
          expect(link.title).toBeTruthy();
        }
      }

      expect(entry["service-desc"][0].href).toBe(`${host.origin}/openapi.json`);
      expect(entry["service-doc"].some((link) => link.href === `${host.origin}${host.docPath}`)).toBe(true);
      expect(entry.status.some((link) => link.href === `${host.origin}/api/health`)).toBe(true);

      expect(entry.item.some((link) => link.href === `${host.origin}/directory.json`)).toBe(true);
      const directoryLink = entry.item.find((link) => link.href === `${host.origin}/directory.json`);
      expect(directoryLink?.title).toMatch(/free/i);
      expect(directoryLink?.title).toMatch(/search/i);

      const rels = new Set(entry.links.map((link) => link.rel));
      for (const relation of ["service-desc", "service-doc", "status", "item"]) expect(rels.has(relation)).toBe(true);
    });

    it(`${host.origin} answers HEAD with the api-catalog Link header and no body`, async () => {
      const response = host.head();
      expect(response.status).toBe(200);
      expect(response.headers.get("link") ?? "").toContain('rel="api-catalog"');
      expect(response.headers.get("content-type") ?? "").toMatch(/^application\/linkset\+json/);
      expect(await response.text()).toBe("");
    });
  }

  it("health names the host that asked, with no-store and no payment challenge", async () => {
    const cases: Array<[string, string]> = [
      ["402board.com", "402board"],
      ["mint402.xyz", "mint402"],
      ["paystage.xyz", "paystage"],
    ];
    for (const [host, service] of cases) {
      const response = healthGet(new Request(`https://${host}/api/health`, { headers: { host } }));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("www-authenticate")).toBeNull();
      const body = (await response.json()) as { ok: boolean; service: string; host: string };
      expect(body).toMatchObject({ ok: true, service, host });
    }
    const head = healthHead();
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });
});
