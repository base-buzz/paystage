/**
 * The four x402 data endpoints in the plan, and the committed category → product map that links
 * them to the 106 researched prospects.
 *
 * The plan (`~/z440-pass1/Datasets/PLAN.md`, prepared 2026-12-15) is the source for every fact on
 * `/products`: the four endpoints, their buyers, inputs, outputs, datasets, licences and state.
 * This file transcribes it once so the page never reads a file outside the repo at request time,
 * and the test suite can pin the transcription and the map rather than trusting a hand-typed row.
 *
 * Scope is provisional: the plan covers four of ten products. The brief's other six appear in no
 * workspace file, so they get no row and no page here.
 *
 * The category → product map is deliberately explicit, not inferred from names. Categories with no
 * product map to an empty list (the page renders `—`, never "unused"). `shipping` is in the plan's
 * map although the current 106 prospects have no `shipping` row yet; the test pins every actual
 * category from the 106 beside it.
 */

export type ProductSlug = "screen-entity" | "litigation-profile" | "property-underwrite" | "vessel-risk";

export type DatasetStatus = "on-disk" | "partial" | "missing" | "excluded" | "optional";

export interface ProductDataset {
  id: string;
  name: string;
  /** Size or row count as the plan states it. */
  volume: string;
  /** The licence/terms sentence, with its checked date where the plan has one. */
  licence: string;
  status: DatasetStatus;
  note?: string;
}

export interface Product {
  slug: ProductSlug;
  /** Short label used on a prospect's `Feeds` chip. */
  label: string;
  name: string;
  method: "POST";
  path: string;
  promise: string;
  buyer: string;
  input: string;
  output: string;
  /** `null` while the plan gives no price. Never invent one. */
  price: string | null;
  priceNote: string;
  /**
   * The `loop.items` row this endpoint is built under (#2066). The page renders that row's live state
   * and links to `/backlog#n<rowId>` — there is no typed `state` field to drift from the queue.
   */
  rowId: number;
  /**
   * The `events.tool` name the live endpoint will write; calls and paying agents are counted from
   * `events` under this name. Must match `toolFromPath()` in `apps/hosted/src/app.ts` when the route lands.
   */
  eventTool: string;
  datasets: readonly ProductDataset[];
}

export interface ManifestDataset {
  id: string;
  name: string;
  kind: string;
  volume: string;
  licence: string;
  note: string;
}

/** Provenance the page prints beside the provisional scope note. */
export const PLAN_SOURCE = {
  file: "~/z440-pass1/Datasets/PLAN.md",
  preparedOn: "2026-12-15",
  scope: "4 of 10 products — the other six are in no workspace file",
  onDisk: { items: 16, raw: "256.9 GB clean raw" },
} as const;

/* ── the sources the plan's four products draw on ───────────────────────────────────────────────── */

const OFAC: ProductDataset = {
  id: "ofac-sdn",
  name: "OFAC SDN CSV",
  volume: "5.9 MB",
  licence: "US government data; terms not yet read",
  status: "on-disk",
  note: "one snapshot; refresh daily and add consolidated non-SDN",
};
const UN: ProductDataset = {
  id: "un-sanctions",
  name: "UN Consolidated Sanctions XML",
  volume: "<100 MB",
  licence: "UN list; verify terms",
  status: "missing",
};
const UK: ProductDataset = {
  id: "uk-ofsi",
  name: "UK OFSI consolidated list",
  volume: "<100 MB",
  licence: "UK government; verify terms",
  status: "missing",
};
const EU: ProductDataset = {
  id: "eu-fsf",
  name: "EU Financial Sanctions Files",
  volume: "<100 MB",
  licence: "EU; verify terms",
  status: "missing",
};
const OPENSANCTIONS: ProductDataset = {
  id: "opensanctions-sanctions",
  name: "OpenSanctions consolidated",
  volume: "391 MB",
  licence: "CC BY-NC 4.0 (checked 2026-12-15) — excluded from paid products",
  status: "excluded",
  note: "do not ingest without a commercial licence",
};
const FEDERAL_DOCKETS: ProductDataset = {
  id: "federal-court-dockets",
  name: "federal-court-dockets (yearly zips)",
  volume: "25.7 GB; >350M entries",
  licence: "Public Domain Mark 1.0 (archive.org item metadata, checked 2026-12-26; not CC0)",
  status: "on-disk",
  note: "dockets only, no document text",
};
const PACER: ProductDataset = {
  id: "pacer-dumps",
  name: "PACER dumps (ded/cand/almd/cofc)",
  volume: "167.1 GB tgz; PDFs + docket HTML",
  licence: "unknown (public court records)",
  status: "on-disk",
};
const COURTLISTENER_CITATIONS: ProductDataset = {
  id: "courtlistener-citations",
  name: "CourtListener citations",
  volume: "131 MB (2025-07-02)",
  licence: "Public Domain Mark 1.0 (checked 2026-12-15)",
  status: "on-disk",
};
const COURTLISTENER_BULK: ProductDataset = {
  id: "courtlistener-bulk",
  name: "CourtListener opinions/dockets bulk",
  volume: "~63 GB for the 2026-09-30 set",
  licence: "Public Domain Mark 1.0",
  status: "missing",
  note: "fetch manifest-2.jsonl",
};
const PANAMA: ProductDataset = {
  id: "panama-companies-registry",
  name: "Panama companies registry (2008)",
  volume: "1.85 GB",
  licence: "unknown; scraped-registry provenance",
  status: "on-disk",
  note: "internal signal only; provenance review first",
};
const CASELAW: ProductDataset = {
  id: "case-law-ala-1",
  name: "Caselaw Access Project",
  volume: "1.46 MB sample",
  licence: "unknown",
  status: "optional",
  note: "sample only; not needed for the four",
};
const OH_PARCELS: ProductDataset = {
  id: "oh-parcels",
  name: "Ohio parcels",
  volume: "17.1 GB CSV",
  licence: "unknown",
  status: "on-disk",
  note: "verify portal terms",
};
const NY_ROLLS: ProductDataset = {
  id: "ny-property-assessment-rolls",
  name: "NY property assessment rolls",
  volume: "9.2 GB; 23,608,243 rows",
  licence: "Socrata open data; terms not read",
  status: "on-disk",
};
const COOK: ProductDataset = {
  id: "cook-assessor-assessed-values",
  name: "Cook assessor assessed values",
  volume: "7.4 GB; 50,671,458 rows",
  licence: "Socrata open data; terms not read",
  status: "on-disk",
};
const EBRP: ProductDataset = {
  id: "ebrp-tax-roll",
  name: "East Baton Rouge tax roll",
  volume: "1.3 GB; 4,019,268 rows",
  licence: "Public Domain (Socrata PUBLIC_DOMAIN)",
  status: "on-disk",
};
const NYC_311: ProductDataset = {
  id: "nyc-311",
  name: "NYC 311 service requests",
  volume: "16.8 GB; 23,478,903 rows",
  licence: "NYC Open Data; terms not read",
  status: "on-disk",
};
const AIS: ProductDataset = {
  id: "ais-archive-2016-to-2020",
  name: "AIS archive 2016–2020",
  volume: "9.8 GB (one day); full item ~1.07 TB",
  licence: "AISHub terms: derived commercial OK with credit, no raw redistribution; archive licence unknown",
  status: "partial",
  note: "only 2019-09-15 on disk; keep raw off the public API",
};

/* ── the four products, verbatim from the plan's table ──────────────────────────────────────────── */

export const PRODUCTS: readonly Product[] = [
  {
    slug: "screen-entity",
    label: "screen/entity",
    name: "Entity screening",
    method: "POST",
    path: "/v1/screen/entity",
    promise: "One entity's sanctions hits, active federal dockets and offshore-registry links, with provenance URLs.",
    buyer: "procurement, DeFi, B2B payment agents",
    input: "name, address, OFAC SDN number, IMO",
    output: "sanctions_hit + list/source/date, active docket count, offshore-registry links, provenance URLs",
    price: null,
    priceNote: "plan only; $0.02–$0.10/call is an untested hypothesis",
    rowId: 2054,
    eventTool: "screen_entity",
    datasets: [OFAC, UN, UK, EU, OPENSANCTIONS, FEDERAL_DOCKETS, PACER, PANAMA],
  },
  {
    slug: "litigation-profile",
    label: "litigation-profile",
    name: "Litigation profile",
    method: "POST",
    path: "/v1/legal/litigation-profile",
    promise: "A party's litigation history, venue stats and citation graph — outcomes only where document text exists.",
    buyer: "legal research, M&A, due-diligence agents",
    input: "entity name or case number",
    output: "party litigation history, venue stats, citation graph; win/settlement/judge-timing only where document text exists",
    price: null,
    priceNote: "plan only; $0.02–$0.10/call is an untested hypothesis",
    rowId: 2055,
    eventTool: "litigation_profile",
    datasets: [FEDERAL_DOCKETS, PACER, COURTLISTENER_CITATIONS, COURTLISTENER_BULK, CASELAW],
  },
  {
    slug: "property-underwrite",
    label: "property/underwrite",
    name: "Property underwriting",
    method: "POST",
    path: "/v1/property/underwrite",
    promise: "Cross-county assessment trajectory, 311 distress index and owner litigation flags for an address.",
    buyer: "RWA/lending, insurance, PropTech agents",
    input: "address, parcel/APN, owner",
    output: "cross-county normalized assessment trajectory, 311 distress index, owner litigation flags",
    price: null,
    priceNote: "plan only; $0.02–$0.10/call is an untested hypothesis",
    rowId: 2056,
    eventTool: "property_underwrite",
    datasets: [OH_PARCELS, NY_ROLLS, COOK, EBRP, NYC_311, FEDERAL_DOCKETS],
  },
  {
    slug: "vessel-risk",
    label: "vessel-risk",
    name: "Vessel risk",
    method: "POST",
    path: "/v1/shipping/vessel-risk",
    promise: "Historical route and behaviour features, flag-hop alerts and an OFAC vessel match for one hull.",
    buyer: "trade-finance, logistics, commodity agents",
    input: "IMO, MMSI, vessel name",
    output: "historical route/behaviour features, flag-hop alerts, OFAC vessel match",
    price: null,
    priceNote: "plan only; $0.02–$0.10/call is an untested hypothesis",
    rowId: 2057,
    eventTool: "vessel_risk",
    datasets: [AIS, OFAC, UN, UK, EU, OPENSANCTIONS, PANAMA],
  },
] as const;

/* ── the 16 manifest items on disk, from the plan's §2 and the manifest ─────────────────────────── */

export const DATASETS: readonly ManifestDataset[] = [
  {
    id: "pacer-ded",
    name: "PACER dump — U.S. District Court, District of Delaware",
    kind: "court",
    volume: "60.7 GB tgz",
    licence: "unknown (public court records)",
    note: "public court records; PACER charges per page",
  },
  {
    id: "pacer-cand",
    name: "PACER dump — U.S. District Court, Northern District of California",
    kind: "court",
    volume: "47.6 GB tgz",
    licence: "unknown (public court records)",
    note: "public court records",
  },
  {
    id: "pacer-almd",
    name: "PACER dump — U.S. District Court, Middle District of Alabama",
    kind: "court",
    volume: "34.7 GB tgz",
    licence: "unknown (public court records)",
    note: "public court records",
  },
  {
    id: "pacer-cofc",
    name: "PACER dump — U.S. Court of Federal Claims",
    kind: "court",
    volume: "24.1 GB tgz",
    licence: "unknown (public court records)",
    note: "public court records",
  },
  {
    id: "federal-court-dockets",
    name: "U.S. Federal Court Dockets",
    kind: "court",
    volume: "25.7 GB zip; 2013–2026",
    licence: "Public Domain Mark 1.0 (archive.org item metadata; not CC0)",
    note: "dockets only, no document text",
  },
  {
    id: "oh-parcels",
    name: "Ohio statewide parcels",
    kind: "property",
    volume: "17.1 GB csv",
    licence: "unknown",
    note: "verify portal terms",
  },
  {
    id: "ny-property-assessment-rolls",
    name: "New York property assessment rolls",
    kind: "property",
    volume: "9.2 GB; 23,608,243 rows",
    licence: "Socrata open data; terms not read",
    note: "verify portal terms",
  },
  {
    id: "cook-assessor-assessed-values",
    name: "Cook County Assessor — assessed values",
    kind: "tax",
    volume: "7.4 GB; 50,671,458 rows",
    licence: "Socrata open data; terms not read",
    note: "verify portal terms",
  },
  {
    id: "ebrp-tax-roll",
    name: "East Baton Rouge Parish tax roll",
    kind: "tax",
    volume: "1.3 GB; 4,019,268 rows",
    licence: "Public Domain (Socrata PUBLIC_DOMAIN)",
    note: "load",
  },
  {
    id: "nyc-311",
    name: "NYC 311 service requests (2020–present)",
    kind: "municipal",
    volume: "16.8 GB; 23,478,903 rows",
    licence: "NYC Open Data; terms not read",
    note: "verify portal terms",
  },
  {
    id: "courtlistener-citations",
    name: "CourtListener citations (2025-07-02)",
    kind: "court",
    volume: "131.5 MB csv.bz2",
    licence: "Public Domain Mark 1.0 (checked 2026-12-15)",
    note: "2026-09-30 refresh is in batch 2",
  },
  {
    id: "ofac-sdn",
    name: "OFAC Specially Designated Nationals (SDN) list",
    kind: "sanctions",
    volume: "5.9 MB csv",
    licence: "US government data; terms not read",
    note: "one snapshot; daily refresh needed",
  },
  {
    id: "opensanctions-sanctions",
    name: "OpenSanctions — Consolidated Sanctions",
    kind: "sanctions",
    volume: "391.4 MB json",
    licence: "CC BY-NC 4.0 (checked 2026-12-15) — excluded from paid products",
    note: "do not ingest without a commercial licence",
  },
  {
    id: "panama-companies-registry",
    name: "Panama companies registry (2008)",
    kind: "business",
    volume: "1.85 GB json",
    licence: "unknown; scraped-registry provenance",
    note: "internal signal only; provenance review first",
  },
  {
    id: "ais-archive-2016-to-2020",
    name: "AIS Archive 2016–2020 (ship transponder logs)",
    kind: "shipping",
    volume: "9.8 GB single log (one day); full item ~1.07 TB",
    licence: "AISHub terms: derived commercial OK with credit, no raw redistribution; archive licence unknown",
    note: "only 2019-09-15 downloaded; keep raw off the public API",
  },
  {
    id: "case-law-ala-1",
    name: "Caselaw Access Project — Alabama volume 1",
    kind: "court",
    volume: "1.46 MB zip",
    licence: "unknown",
    note: "sample only; optional for the four",
  },
] as const;

/* ── the one map: category → product(s) ────────────────────────────────────────────────────────── */

export const CATEGORY_PRODUCTS: Readonly<Record<string, readonly ProductSlug[]>> = {
  // Products' source categories, per the plan and the operator's 2026-12-16 decision.
  sanctions: ["screen-entity", "vessel-risk"],
  "court-records": ["litigation-profile", "screen-entity"],
  "property-tax": ["property-underwrite"],
  // The plan's map names shipping → vessel-risk; the current 106 prospects have no shipping row yet.
  shipping: ["vessel-risk"],
  // The rest of the 106's actual categories — explicit blanks, rendered `—` on /prospects, never "unused".
  "unclaimed-property": [],
  "company-registry": [],
  "professional-licence": [],
  procurement: [],
  "other-public-data": [],
  enforcement: [],
  vehicle: [],
  charity: [],
};

const PRODUCT_BY_SLUG = new Map<string, Product>(PRODUCTS.map((product) => [product.slug, product]));

export function productBySlug(slug: string): Product | undefined {
  return PRODUCT_BY_SLUG.get(slug);
}

/** Products a prospect category feeds, in the map's declared order. A missing or blank category is `[]`. */
export function productsForCategory(category: string): readonly Product[] {
  const slugs = CATEGORY_PRODUCTS[category] ?? [];
  const products: Product[] = [];
  for (const slug of slugs) {
    const product = PRODUCT_BY_SLUG.get(slug);
    if (product) products.push(product);
  }
  return products;
}

/** Source categories for one product — the reverse edge of the same map, not a second list that can drift. */
export function categoriesForProduct(slug: string): readonly string[] {
  return Object.entries(CATEGORY_PRODUCTS)
    .filter(([, slugs]) => slugs.includes(slug as ProductSlug))
    .map(([category]) => category);
}

export const DATASET_COUNT = DATASETS.length;

/* ── loop row state, live calls from events, and the disagreement guard (#2066) ─────────────────── */

export const PRODUCT_EVENTS_WINDOW_DAYS = 7;
export const PRODUCT_EVENTS_PAGE_SIZE = 1_000;
export const PRODUCT_EVENTS_MAX_ROWS = 20_000;

/** loop.items states in which the row's code is on origin/main, so its calls can be counted from events. */
export const PRODUCT_LIVE_ROW_STATES: ReadonlySet<string> = new Set(["pushed", "closed"]);

export function isProductLive(rowState: string | null | undefined): boolean {
  return typeof rowState === "string" && PRODUCT_LIVE_ROW_STATES.has(rowState.trim().toLowerCase());
}

export interface ProductLoopItem {
  id: number;
  state: string;
  title?: string | null;
}

export function productByRowId(rowId: number): Product | undefined {
  return PRODUCTS.find((product) => product.rowId === rowId);
}

/** One `public.events` row, narrowed to the four columns the product call tally reads. */
export interface ProductEventRow {
  ts: string;
  tool: string | null;
  payer: string | null;
  decision: string | null;
}

export interface ProductEventTally {
  calls7d: number;
  payingAgents7d: number;
}

export interface ProductEventSummary {
  bySlug: Record<ProductSlug, ProductEventTally>;
  /** Distinct valid payer addresses across every counted row — the union, not the sum of per-product counts. */
  payingAgentsTotal: number;
  callsTotal: number;
}

/** The PostgREST read for live product tools: paid decisions in the 7-day window, paginated. */
export function productEventsQuery(tools: readonly string[], fromIso: string, offset: number): string {
  const unique = [...new Set(tools)];
  if (unique.length === 0) throw new Error("productEventsQuery needs at least one tool");
  return (
    "select=ts,tool,payer,decision" +
    `&tool=in.(${unique.map((tool) => encodeURIComponent(tool)).join(",")})` +
    "&decision=in.(settled,pay)" +
    `&ts=gte.${encodeURIComponent(fromIso)}` +
    "&order=ts.desc,id.desc" +
    `&limit=${PRODUCT_EVENTS_PAGE_SIZE}&offset=${offset}`
  );
}

const PAID_DECISIONS: ReadonlySet<string> = new Set(["settled", "pay"]);
const PAYER_ADDRESS = /^0x[0-9a-f]{40}$/i;

/**
 * Tally calls and distinct paying agents per product from events rows.
 *
 * A row counts only when its `tool` is one of the product endpoint tools, `decision` is settled/pay,
 * and `ts` is inside the window. A payer counts once per product only when it is a 40-hex address,
 * the same receipt rule `/admin/packages` uses: a malformed payer is not a distinct agent.
 */
export function summariseProductEvents(
  rows: readonly ProductEventRow[],
  options: { now?: number; windowDays?: number; tools?: readonly string[] } = {},
): ProductEventSummary {
  const now = options.now ?? Date.now();
  const startMs = now - (options.windowDays ?? PRODUCT_EVENTS_WINDOW_DAYS) * 86_400_000;
  const bySlug = Object.fromEntries(
    PRODUCTS.map((product) => [product.slug, { calls7d: 0, payingAgents7d: 0 }]),
  ) as Record<ProductSlug, ProductEventTally>;
  const payersBySlug = new Map<ProductSlug, Set<string>>(PRODUCTS.map((product) => [product.slug, new Set<string>()]));
  const allPayers = new Set<string>();
  const toolToSlug = new Map<string, ProductSlug>();
  for (const product of PRODUCTS) {
    if (options.tools && !options.tools.includes(product.eventTool)) continue;
    toolToSlug.set(product.eventTool, product.slug);
  }
  let callsTotal = 0;
  for (const row of rows) {
    const tool = typeof row.tool === "string" ? row.tool.trim() : "";
    const slug = toolToSlug.get(tool);
    if (!slug) continue;
    const decision = typeof row.decision === "string" ? row.decision.trim().toLowerCase() : "";
    if (!PAID_DECISIONS.has(decision)) continue;
    const at = Date.parse(row.ts);
    if (!Number.isFinite(at) || at < startMs || at > now) continue;
    callsTotal += 1;
    bySlug[slug].calls7d += 1;
    const payer = typeof row.payer === "string" ? row.payer.trim().toLowerCase() : "";
    if (PAYER_ADDRESS.test(payer)) {
      payersBySlug.get(slug)!.add(payer);
      allPayers.add(payer);
    }
  }
  for (const product of PRODUCTS) {
    bySlug[product.slug].payingAgents7d = payersBySlug.get(product.slug)!.size;
  }
  return { bySlug, payingAgentsTotal: allPayers.size, callsTotal };
}

export interface DisplayedRowState {
  rowId: number;
  state: string | null;
}

/** Read `data-row-id` and `data-row-state` from every product row's `<tr>` in the rendered page. */
export function displayedStatesFromMarkup(html: string): DisplayedRowState[] {
  const displayed: DisplayedRowState[] = [];
  const rowTag = /<tr\b[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = rowTag.exec(html)) !== null) {
    const tag = match[0];
    const rowIdMatch = /\bdata-row-id="([^"]*)"/.exec(tag);
    if (!rowIdMatch) continue;
    const rowId = Number(rowIdMatch[1]);
    if (!Number.isInteger(rowId)) continue;
    const stateMatch = /\bdata-row-state="([^"]*)"/.exec(tag);
    const rawState = stateMatch ? stateMatch[1] : null;
    displayed.push({ rowId, state: rawState === null || rawState === "" ? null : rawState });
  }
  return displayed;
}

/**
 * The guard: compare each displayed product row's state with the loop.items row it names.
 * Every non-empty return is a disagreement; an empty array means the page matches the row.
 */
export function displayedStateProblems(
  displayed: readonly DisplayedRowState[],
  items: readonly ProductLoopItem[],
  expectedRowIds: readonly number[] = PRODUCTS.map((product) => product.rowId),
): string[] {
  const problems: string[] = [];
  const itemState = new Map(items.map((item) => [item.id, item.state]));
  const shownState = new Map(displayed.map((row) => [row.rowId, row.state]));
  for (const rowId of expectedRowIds) {
    if (!shownState.has(rowId)) {
      problems.push(`row #${rowId}: no displayed state on /products`);
      continue;
    }
    const actual = itemState.get(rowId);
    if (actual === undefined) {
      problems.push(`row #${rowId}: no loop.items row to compare against`);
      continue;
    }
    const shown = shownState.get(rowId);
    if (shown !== actual) {
      problems.push(
        `row #${rowId}: displayed state ${JSON.stringify(shown)} disagrees with loop.items state ${JSON.stringify(actual)}`,
      );
    }
  }
  return problems;
}

export function displayedStateProblemsFromMarkup(html: string, items: readonly ProductLoopItem[]): string[] {
  return displayedStateProblems(displayedStatesFromMarkup(html), items);
}

export function assertDisplayedStatesMatch(html: string, items: readonly ProductLoopItem[]): void {
  const problems = displayedStateProblemsFromMarkup(html, items);
  if (problems.length > 0) throw new Error(`/products row state check: ${problems.join("; ")}`);
}
