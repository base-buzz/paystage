/**
 * RFC 9727 API catalogs for the hosts this Worker serves (#1268).
 *
 * `/.well-known/api-catalog` returns an `application/linkset+json` document (RFC 9264) with the
 * profile URI from RFC 9727. Each host gets its own catalog: a board host that advertised
 * PayStage's API surface (or a mint host that inherited the board's) would still be the
 * shared-chrome defect in machine-readable form.
 *
 * The catalog is a map, not a meter: every link it carries is one an agent can fetch for free
 * before deciding whether to pay anything. The spec (`service-desc`), docs (`service-doc`) and
 * liveness (`status`) are required; the free directory is listed as an `item` so an agent can
 * search the price index without a 402.
 *
 * Both the standard linkset relation keys and the `links` array (the shape x402scan serves)
 * are present so a client written against either reading gets the same three links.
 */
export const API_CATALOG_PROFILE = "https://www.rfc-editor.org/info/rfc9727";

export type ApiCatalogHost = "board" | "mint" | "paystage";

export interface ApiCatalogLink {
  href: string;
  type: string;
  title: string;
}

export interface ApiCatalogLinkEntry extends ApiCatalogLink {
  rel: string;
}

export interface ApiCatalogEntry {
  anchor: string;
  "service-desc": ApiCatalogLink[];
  "service-doc": ApiCatalogLink[];
  status: ApiCatalogLink[];
  item: ApiCatalogLink[];
  links: ApiCatalogLinkEntry[];
}

export interface ApiCatalogDocument {
  linkset: ApiCatalogEntry[];
}

function link(href: string, type: string, title: string): ApiCatalogLink {
  return { href, type, title };
}

function entry(
  anchor: string,
  relations: {
    desc: ApiCatalogLink[];
    doc: ApiCatalogLink[];
    status: ApiCatalogLink[];
    item: ApiCatalogLink[];
  },
): ApiCatalogEntry {
  const withRel = (rel: string, links: ApiCatalogLink[]): ApiCatalogLinkEntry[] =>
    links.map((value) => ({ rel, ...value }));
  return {
    anchor,
    "service-desc": relations.desc,
    "service-doc": relations.doc,
    status: relations.status,
    item: relations.item,
    links: [
      ...withRel("service-desc", relations.desc),
      ...withRel("service-doc", relations.doc),
      ...withRel("status", relations.status),
      ...withRel("item", relations.item),
    ],
  };
}

/** Build the RFC 9727 catalog for one host. Pure, so the route and its test read the same document. */
export function buildApiCatalog(host: ApiCatalogHost): ApiCatalogDocument {
  if (host === "board") {
    return {
      linkset: [
        entry("https://402board.com/", {
          desc: [link("https://402board.com/openapi.json", "application/json", "402board and PayStage OpenAPI 3.1 specification")],
          doc: [
            link("https://402board.com/method", "text/html", "402board method and attribution rules"),
            link("https://402board.com/llms.txt", "text/plain", "402board agent overview"),
          ],
          status: [link("https://402board.com/api/health", "application/json", "402board liveness")],
          item: [
            link(
              "https://402board.com/directory.json",
              "application/json",
              "Free x402 merchant directory; search with ?q=<text>, ?host=, ?category=, ?method=, ?minPrice=, ?maxPrice=",
            ),
          ],
        }),
      ],
    };
  }

  if (host === "mint") {
    return {
      linkset: [
        entry("https://mint402.xyz/", {
          desc: [link("https://mint402.xyz/openapi.json", "application/json", "OpenAPI 3.1 specification for the Worker APIs")],
          doc: [link("https://mint402.xyz/", "text/html", "mint402: turn one URL into a paying x402 endpoint")],
          status: [link("https://mint402.xyz/api/health", "application/json", "mint402 liveness")],
          item: [
            link(
              "https://mint402.xyz/directory.json",
              "application/json",
              "Free x402 merchant directory; search with ?q=<text>",
            ),
          ],
        }),
      ],
    };
  }

  return {
    linkset: [
      entry("https://paystage.xyz/", {
        desc: [link("https://paystage.xyz/openapi.json", "application/json", "PayStage OpenAPI 3.1 specification")],
        doc: [
          link("https://paystage.xyz/docs", "text/html", "PayStage quickstart and endpoint docs"),
          link("https://paystage.xyz/llms.txt", "text/plain", "PayStage agent overview"),
        ],
        status: [link("https://paystage.xyz/api/health", "application/json", "PayStage liveness")],
        item: [
          link(
            "https://paystage.xyz/directory.json",
            "application/json",
            "Free x402 merchant directory; search with ?q=<text>",
          ),
          link("https://paystage.xyz/.well-known/x402", "application/json", "x402 discovery document"),
        ],
      }),
    ],
  };
}

/** The RFC 9727 Link header, including the `api-catalog` relation HEAD must carry. */
export function apiCatalogLinkHeader(host: ApiCatalogHost): string {
  const docPath = host === "board" ? "/method" : host === "mint" ? "/" : "/docs";
  return [
    '</.well-known/api-catalog>; rel="api-catalog"',
    '</openapi.json>; rel="service-desc"; type="application/json"',
    `<${docPath}>; rel="service-doc"; type="text/html"`,
    '</api/health>; rel="status"; type="application/json"',
  ].join(", ");
}

function apiCatalogHeaders(host: ApiCatalogHost): Headers {
  return new Headers({
    "content-type": `application/linkset+json; profile="${API_CATALOG_PROFILE}"`,
    "cache-control": "public, max-age=300, s-maxage=300",
    "access-control-allow-origin": "*",
    link: apiCatalogLinkHeader(host),
  });
}

export function apiCatalogResponse(host: ApiCatalogHost): Response {
  return new Response(JSON.stringify(buildApiCatalog(host), null, 2), {
    status: 200,
    headers: apiCatalogHeaders(host),
  });
}

export function apiCatalogHeadResponse(host: ApiCatalogHost): Response {
  return new Response(null, { status: 200, headers: apiCatalogHeaders(host) });
}
