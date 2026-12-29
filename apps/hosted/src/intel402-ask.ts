/**
 * #1638 — the free, keyed x402 data ask layer.
 *
 * A small natural-language question about one x402 seller or endpoint is answered **only** from the
 * committed measured snapshot (`intel402-snapshot.generated.json`): sellers, resources, 402
 * challenge metadata, payees, liveness/probe dates, networks (including Stellar) and MPP-labelled
 * routes. Nothing here calls a model at request time (rule 22) and nothing here generates a seller
 * or a price: every number in `answer` comes from a snapshot field named in `facts` and
 * `citations`, dated with the snapshot/census/atlas/probe date that supplied it.
 *
 * An unknown host is a refusal (`404 seller_not_in_snapshot`), never an invented row; a known host
 * with no measured price says the price is not in the snapshot rather than guessing; a question
 * that names no host asks for one rather than picking a seller.
 */
import {
  SNAPSHOT,
  findResource,
  findSeller,
  normaliseHost,
  resourceMethods,
  type Resource,
  type Seller,
} from "./intel402-catalogue.js";

export const ASK_MODEL = {
  id: "intel402-ask-grounded-v1",
  kind: "deterministic-grounded-retrieval",
  runtime_llm: false,
  note:
    "Answers come only from the committed measured snapshot; no third-party model is called at request time and no seller or price is generated.",
} as const;

export const ASK_HELP = "https://intel402.xyz/missing-api";
export const ASK_MAX_QUESTION_LENGTH = 1_000;

export type AskIntent =
  | "price"
  | "liveness"
  | "payee"
  | "networks"
  | "endpoints"
  | "demand"
  | "category"
  | "challenge"
  | "overview";

export interface AskResult {
  status: number;
  body: Record<string, unknown>;
}

export function askSnapshotMeta() {
  return {
    /**
     * #1863 / R850: `as_of` is the one date we ask for and publish -- the date the data is true
     * for. It is the snapshot's own `verifiedOn`, never its generation time.
     */
    as_of: SNAPSHOT.verifiedOn,
    date: SNAPSHOT.verifiedOn,
    generated_at: SNAPSHOT.generatedAt,
    census: {
      date: SNAPSHOT.snapshot.census.date,
      hosts: SNAPSHOT.snapshot.census.hosts,
    },
    atlas: {
      date: SNAPSHOT.snapshot.atlas.date,
      origins: SNAPSHOT.snapshot.atlas.origins,
      routes: SNAPSHOT.snapshot.atlas.routes,
    },
    probe: {
      date: SNAPSHOT.snapshot.probe.date,
      hosts: SNAPSHOT.snapshot.probe.hosts,
    },
  };
}

function askDates() {
  return {
    /** The one date (#1863/R850). `snapshot_generated_at` is metadata beside it, never a substitute. */
    as_of: SNAPSHOT.verifiedOn,
    snapshot: SNAPSHOT.verifiedOn,
    snapshot_generated_at: SNAPSHOT.generatedAt,
    census: SNAPSHOT.snapshot.census.date,
    atlas: SNAPSHOT.snapshot.atlas.date,
    probe: SNAPSHOT.snapshot.probe.date,
  };
}

function snapshotCitation() {
  return {
    type: "snapshot",
    ref: "intel402-seller-snapshot/v2",
    path: "apps/hosted/src/intel402-snapshot.generated.json",
    as_of: SNAPSHOT.verifiedOn,
    date: SNAPSHOT.verifiedOn,
    generated_at: SNAPSHOT.generatedAt,
    sources: {
      census: {
        date: SNAPSHOT.snapshot.census.date,
        hosts: SNAPSHOT.snapshot.census.hosts,
      },
      atlas: {
        date: SNAPSHOT.snapshot.atlas.date,
        origins: SNAPSHOT.snapshot.atlas.origins,
        routes: SNAPSHOT.snapshot.atlas.routes,
      },
      probe: {
        date: SNAPSHOT.snapshot.probe.date,
        hosts: SNAPSHOT.snapshot.probe.hosts,
        resources: SNAPSHOT.snapshot.probe.resources,
      },
    },
  };
}

const DOMAIN_TOKEN = /\b(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s,;!?()[\]{}"'<>]*)?/gi;
const PATH_TOKEN = /(?:^|[\s"'(`:=])((?:\/[A-Za-z0-9._~!$&'()*+,;=:@%-]+)+)/g;
const METHOD_TOKEN = /\b(GET|POST|PUT|PATCH|DELETE)\b/i;

/** Hosts, paths and HTTP method a natural-language question names, in question order. */
export function parseAskTargets(question: string): {
  hosts: string[];
  paths: string[];
  method?: string;
} {
  const hosts: string[] = [];
  const paths: string[] = [];
  const addHost = (value: string) => {
    if (!hosts.includes(value)) hosts.push(value);
  };
  const addPath = (value: string) => {
    const cleaned = value.replace(/[.,;:!?)\]}]+$/g, "");
    if (cleaned.length > 1 && cleaned.startsWith("/") && !paths.includes(cleaned)) paths.push(cleaned);
  };

  for (const match of question.matchAll(DOMAIN_TOKEN)) {
    const raw = match[0] ?? "";
    if (!raw) continue;
    const withoutScheme = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
    const slash = withoutScheme.indexOf("/");
    const hostPart = slash >= 0 ? withoutScheme.slice(0, slash) : withoutScheme;
    const pathPart = slash >= 0 ? withoutScheme.slice(slash) : "";
    const host = normaliseHost(hostPart);
    if (!host) continue;
    addHost(host);
    if (pathPart) addPath(pathPart);
  }
  for (const match of question.matchAll(PATH_TOKEN)) {
    const token = match[1];
    if (token) addPath(token);
  }
  const methodMatch = METHOD_TOKEN.exec(question);
  return {
    hosts,
    paths,
    ...(methodMatch?.[1] ? { method: methodMatch[1].toUpperCase() } : {}),
  };
}

const INTENT_PATTERNS: Array<[AskIntent, RegExp]> = [
  [
    "price",
    /\b(price|prices|pricing|cost|costs|charge|charges|charging|fee|fees|expensive|cheap|cheapest|usd|dollars?|per call|per request)\b|\bhow much\b(?!\s+(?:demand|revenue|income|volume|usage|traffic))/i,
  ],
  [
    "liveness",
    /\b(live|liveness|alive|up|status|working|online|responding|reachable|dead|probe|probed|verified|last verified|uptime)\b/i,
  ],
  [
    "payee",
    /\b(payee|pay to|payto|payment address|wallet|recipient|address|who gets paid|who receives|where .* paid)\b/i,
  ],
  [
    "networks",
    /\b(network|networks|chain|chains|stellar|mpp|solana|base|blockchain|xrpl|algorand|ethereum|polygon|tempo|tempo)\b/i,
  ],
  [
    "endpoints",
    /\b(endpoint|endpoints|route|routes|resource|resources|paths?|what can i call|what .* offer|list .* api)\b/i,
  ],
  [
    "demand",
    /\b(demand|settlement|settlements|income|revenue|payers|transfers|payments|volume|used|usage)\b|\bhow many (?:payments|transactions|transfers|payers)\b/i,
  ],
  ["category", /\b(category|categories|what kind|what type|classified)\b/i],
  ["challenge", /\b(challenge|402 challenge|challenge bytes|payload)\b/i],
];

export function detectAskIntents(question: string): AskIntent[] {
  const matched: AskIntent[] = [];
  for (const [intent, pattern] of INTENT_PATTERNS) {
    if (pattern.test(question) && !matched.includes(intent)) matched.push(intent);
  }
  /* "paid" is both a price word and a demand word; price is the more specific ask when no demand noun is present. */
  if (matched.includes("demand") && matched.includes("price") && !/\b(demand|settlement|settlements|income|payers|transfers|volume)\b/i.test(question)) {
    return matched.filter((intent) => intent !== "demand");
  }
  return matched;
}

interface Evidence {
  facts: Array<Record<string, unknown>>;
  sentences: string[];
  notes: string[];
  hostFields: Set<string>;
  censusFields: Set<string>;
  probeFields: Set<string>;
  atlasFields: Set<string>;
  resourceFields: Map<string, Set<string>>;
  resourceRows: Map<string, Resource>;
  resourceRowIndexes: Map<string, number>;
}

function newEvidence(): Evidence {
  return {
    facts: [],
    sentences: [],
    notes: [],
    hostFields: new Set(),
    censusFields: new Set(),
    probeFields: new Set(),
    atlasFields: new Set(),
    resourceFields: new Map(),
    resourceRows: new Map(),
    resourceRowIndexes: new Map(),
  };
}

function factKey(field: string, value: unknown): string {
  return `${field}:${JSON.stringify(value)}`;
}

function addFact(
  ev: Evidence,
  field: string,
  value: unknown,
  options: { unit?: string; date: string; source: string },
): void {
  if (value === undefined || value === null) return;
  if (ev.facts.some((fact) => factKey(String(fact.field), fact.value) === factKey(field, value))) return;
  ev.facts.push({
    field,
    value,
    ...(options.unit ? { unit: options.unit } : {}),
    date: options.date,
    source: options.source,
  });
}

function rowKey(row: Resource): string {
  return `${row.host}|${row.resource}|${row.method}`;
}

function registerResource(ev: Evidence, row: Resource): void {
  const key = rowKey(row);
  if (!ev.resourceRows.has(key)) ev.resourceRows.set(key, row);
  if (!ev.resourceFields.has(key)) ev.resourceFields.set(key, new Set());
  if (!ev.resourceRowIndexes.has(key)) {
    const index = SNAPSHOT.rows.findIndex(
      (candidate) =>
        candidate.host.toLowerCase() === row.host &&
        candidate.resource === row.resource &&
        candidate.method === row.method,
    );
    if (index >= 0) ev.resourceRowIndexes.set(key, index);
  }
}

function addResourceFact(
  ev: Evidence,
  row: Resource,
  field: string,
  value: unknown,
  options: { unit?: string; date: string; source: string },
): void {
  registerResource(ev, row);
  ev.resourceFields.get(rowKey(row))?.add(field);
  addFact(ev, field, value, options);
}

function formatUsd(value: number): string {
  return `$${value}`;
}

function addLiveness(ev: Evidence, seller: Seller, host: string): void {
  ev.hostFields.add("probed");
  if (seller.probe) {
    const probe = seller.probe;
    const date = probe.last_verified_on || SNAPSHOT.snapshot.probe.date;
    const source = probe.verified_source || "checked-sellers-probe";
    ev.probeFields.add("last_verified_on");
    ev.probeFields.add("resources");
    ev.probeFields.add("verified_source");
    addFact(ev, "probed", true, { date, source });
    addFact(ev, "last_verified_on", date, { date, source });
    addFact(ev, "probe_resources", probe.resources, { date, source });
    let sentence =
      `The checked-sellers probe (${source}) called ${host} on ${date} and measured ${probe.resources} resource(s)`;
    if (typeof probe.challenge_correct === "boolean") {
      ev.probeFields.add("challenge_correct");
      addFact(ev, "challenge_correct", probe.challenge_correct, { date, source });
      sentence += `, recording challenge_correct=${probe.challenge_correct}`;
    } else {
      sentence += "; the snapshot does not record a challenge_correct boolean for it";
    }
    sentence += ". That is a dated probe record, not a request-time liveness check.";
    ev.sentences.push(sentence);
  } else {
    ev.hostFields.add("in_census");
    addFact(ev, "probed", false, { date: SNAPSHOT.verifiedOn, source: "intel402-snapshot/v2" });
    ev.sentences.push(
      `In the ${SNAPSHOT.verifiedOn} census snapshot ${host} is ${seller.inCensus ? "listed" : "not listed"}, but it was not called by the ` +
        `${SNAPSHOT.snapshot.probe.date} checked-sellers probe; liveness is unknown (in the census, not probed).`,
    );
  }
}

function addPrice(ev: Evidence, seller: Seller, host: string, row: Resource | null, path: string | null, method?: string): void {
  if (row) {
    addResourceFact(ev, row, "resource_price_usd", row.priceUsd, {
      unit: `USD per ${row.priceUnit ?? "call"}`,
      date: row.lastVerifiedOn,
      source: row.verifiedSource,
    });
    addResourceFact(ev, row, "resource", row.resource, { date: row.lastVerifiedOn, source: row.verifiedSource });
    addResourceFact(ev, row, "method", row.method, { date: row.lastVerifiedOn, source: row.verifiedSource });
    addResourceFact(ev, row, "challenge_bytes", row.challengeBytes, { date: row.lastVerifiedOn, source: row.verifiedSource });
    if (row.payTo) addResourceFact(ev, row, "resource_pay_to", row.payTo, { date: row.lastVerifiedOn, source: row.verifiedSource });
    ev.sentences.push(
      `The ${row.lastVerifiedOn} snapshot row for ${row.method} ${row.resource} on ${host} records an advertised price of ` +
        `${formatUsd(row.priceUsd)} per ${row.priceUnit ?? "call"} (${(row.chains ?? [row.chain]).join(", ")}; ` +
        `${row.challengeBytes}-byte 402 challenge; verified by ${row.verifiedSource}).`,
    );
    if (seller.minPriceUsd !== undefined && seller.minPriceUsd !== row.priceUsd) {
      ev.hostFields.add("min_price_usd");
      addFact(ev, "host_min_price_usd", seller.minPriceUsd, {
        unit: "USD per call",
        date: SNAPSHOT.verifiedOn,
        source: "intel402-snapshot host row",
      });
      ev.sentences.push(
        `The host's lowest advertised price across its routes is ${formatUsd(seller.minPriceUsd)} per call ` +
          `(snapshot ${SNAPSHOT.verifiedOn}), so that is a different route, not this one.`,
      );
    }
    return;
  }

  if (path) {
    const atlas = seller.atlas;
    const topRoute = seller.topRoutes.find(
      (candidate) =>
        candidate.path === path && (method === undefined || candidate.method.toUpperCase() === method),
    );
    if (topRoute) {
      ev.atlasFields.add("top_routes");
      ev.atlasFields.add("as_of");
      const atlasDate = atlas?.as_of ?? SNAPSHOT.snapshot.atlas.date;
      if (typeof topRoute.price === "number") {
        addFact(ev, "atlas_route_price_usd", topRoute.price, {
          unit: "USD per call",
          date: atlasDate,
          source: "tools-atlas top_routes sample",
        });
        ev.sentences.push(
          `The ${atlasDate} tools atlas top_routes sample lists ${topRoute.method} ${topRoute.path} on ${host} at ${formatUsd(topRoute.price)} ` +
            `(${topRoute.description ?? "advertised route"}); it is an advertised sample price, not a verified request row.`,
        );
      } else {
        addFact(ev, "atlas_route", `${topRoute.method} ${topRoute.path}`, {
          date: atlasDate,
          source: "tools-atlas top_routes sample",
        });
        ev.sentences.push(
          `The ${atlasDate} tools atlas top_routes sample lists ${topRoute.method} ${topRoute.path} on ${host}, ` +
            "but the snapshot records no advertised price for it; I will not guess one.",
        );
      }
      return;
    }
    const availableMethods = resourceMethods(host, path);
    ev.notes.push(
      `no measured snapshot row for ${method ? `${method} ` : ""}${path} on ${host}` +
        (availableMethods.length > 0 ? `; the snapshot priced ${availableMethods.join(", ")} for that resource` : ""),
    );
    ev.sentences.push(
      `The ${SNAPSHOT.verifiedOn} snapshot has no measured probe row for ${method ? `${method} ` : ""}${path} on ${host}` +
        (availableMethods.length > 0 ? ` (it priced ${availableMethods.join(", ")} for that path)` : "") +
        "; I cannot quote a price for it.",
    );
  }

  if (seller.minPriceUsd !== undefined) {
    ev.hostFields.add("min_price_usd");
    addFact(ev, "min_price_usd", seller.minPriceUsd, {
      unit: "USD per call",
      date: SNAPSHOT.verifiedOn,
      source: "intel402-snapshot host row",
    });
    let sentence =
      `In the ${SNAPSHOT.verifiedOn} snapshot, the lowest advertised price for ${host} is ` +
      `${formatUsd(seller.minPriceUsd)} per call`;
    if (seller.priceBand && seller.atlas) {
      ev.atlasFields.add("price_band");
      ev.atlasFields.add("as_of");
      const band = seller.priceBand;
      addFact(ev, "price_band_min_usd", band.min, { unit: "USD per call", date: seller.atlas.as_of, source: "tools-atlas" });
      addFact(ev, "price_band_p50_usd", band.p50, { unit: "USD per call", date: seller.atlas.as_of, source: "tools-atlas" });
      addFact(ev, "price_band_p90_usd", band.p90, { unit: "USD per call", date: seller.atlas.as_of, source: "tools-atlas" });
      addFact(ev, "price_band_max_usd", band.max, { unit: "USD per call", date: seller.atlas.as_of, source: "tools-atlas" });
      sentence +=
        `; the ${seller.atlas.as_of} tools atlas price band across ${band.priced_routes} priced routes is ` +
        `${formatUsd(band.min)}–${formatUsd(band.max)} (p50 ${formatUsd(band.p50)}, p90 ${formatUsd(band.p90)}; ` +
        `${band.flagged_routes} flagged)`;
    }
    ev.sentences.push(`${sentence}.`);
  } else {
    ev.hostFields.add("min_price_usd");
    ev.sentences.push(
      `The ${SNAPSHOT.verifiedOn} snapshot records no advertised price for ${host}; I will not guess one.`,
    );
    ev.notes.push(`price: unknown — the host row has no min_price_usd and no price_band for ${host}`);
  }
}

function addPayee(ev: Evidence, seller: Seller, host: string, row: Resource | null): void {
  let spoke = false;
  if (row) {
    addResourceFact(ev, row, "pay_to", row.payTo, { date: row.lastVerifiedOn, source: row.verifiedSource });
    ev.sentences.push(
      `The ${row.lastVerifiedOn} snapshot row for ${row.method} ${row.resource} records pay_to ${row.payTo} ` +
        `(verified by ${row.verifiedSource}).`,
    );
    spoke = true;
  }
  if (seller.payTo) {
    const date = seller.probe?.last_verified_on ?? SNAPSHOT.snapshot.probe.date;
    const source = seller.probe?.verified_source ?? "checked-sellers-probe";
    ev.probeFields.add("pay_to");
    addFact(ev, "pay_to", seller.payTo, { date, source });
    if (!row) {
      ev.sentences.push(
        `The checked-sellers probe on ${date} recorded pay_to ${seller.payTo} for ${host} (source ${source}).`,
      );
    }
    spoke = true;
  }
  if (!spoke) {
    ev.sentences.push(
      `The ${SNAPSHOT.verifiedOn} snapshot records no payee for ${host}; I will not guess an address.`,
    );
    ev.notes.push(`payee: unknown — no probe pay_to or resource row payTo for ${host}`);
  }
}

function addNetworks(ev: Evidence, seller: Seller, host: string, question: string): void {
  const census = seller.census;
  const mentionsStellar = /\bstellar\b/i.test(question);
  const mentionsMpp = /\bmpp\b/i.test(question);
  if (census?.networks && census.networks.length > 0) {
    ev.censusFields.add("networks");
    ev.censusFields.add("captured_on");
    addFact(ev, "networks", census.networks, {
      date: census.captured_on,
      source: "census snapshot",
    });
    let sentence = `The ${census.captured_on} census row lists ${census.networks.length} network(s) for ${host}: ${census.networks.join(", ")}.`;
    if (mentionsStellar) {
      const stellar = census.networks.filter((network) => /^stellar:/i.test(network));
      sentence +=
        stellar.length > 0
          ? ` Stellar is present: ${stellar.join(", ")}.`
          : " It does not list a Stellar network, so the snapshot does not show Stellar support.";
    }
    ev.sentences.push(sentence);
  } else if (mentionsStellar) {
    ev.sentences.push(
      `The ${SNAPSHOT.verifiedOn} snapshot records no network list for ${host}, so it does not show Stellar support; I will not claim it.`,
    );
  }

  const atlas = seller.atlas;
  const atlasDate = atlas?.as_of ?? SNAPSHOT.snapshot.atlas.date;
  const mppRoutes = seller.topRoutes.filter(
    (route) => /mpp/i.test(route.path) || /mpp/i.test(route.description ?? ""),
  );
  if (mppRoutes.length > 0) {
    ev.atlasFields.add("top_routes");
    ev.atlasFields.add("as_of");
    addFact(
      ev,
      "mpp_routes",
      mppRoutes.map((route) => ({
        method: route.method,
        path: route.path,
        ...(typeof route.price === "number" ? { price_usd: route.price } : {}),
        ...(route.description ? { description: route.description } : {}),
      })),
      { date: atlasDate, source: "tools-atlas top_routes sample" },
    );
    ev.sentences.push(
      `The ${atlasDate} tools atlas top_routes sample lists ${mppRoutes.length} MPP-labelled route(s) for ${host}: ` +
        mppRoutes
          .map((route) => `${route.method} ${route.path}${typeof route.price === "number" ? ` (${formatUsd(route.price)})` : ""}`)
          .join("; ") +
        "; that list is a sample, not the full route count.",
    );
  } else if (mentionsMpp) {
    ev.sentences.push(
      atlas
        ? `The ${atlasDate} tools atlas top_routes sample has no MPP-labelled route for ${host}; the sample is not exhaustive.`
        : `The snapshot has no tools atlas route sample for ${host}, so it cannot show MPP routes; I will not claim any.`,
    );
  }
}

function addEndpoints(ev: Evidence, seller: Seller, host: string, row: Resource | null): void {
  if (row) {
    addResourceFact(ev, row, "endpoint", `${row.method} ${row.resource}`, {
      date: row.lastVerifiedOn,
      source: row.verifiedSource,
    });
    ev.sentences.push(
      `The ${row.lastVerifiedOn} snapshot row is ${row.method} ${row.resource} on ${host}` +
        ` (price ${formatUsd(row.priceUsd)} per ${row.priceUnit ?? "call"}, category ${row.category}, ` +
        `verified by ${row.verifiedSource}).`,
    );
  }
  const rows = SNAPSHOT.rows.filter((candidate) => candidate.host.toLowerCase() === host);
  if (seller.routes !== undefined) {
    ev.atlasFields.add("route_count");
    ev.atlasFields.add("as_of");
    addFact(ev, "route_count", seller.routes, {
      date: seller.routeCountAsOf ?? SNAPSHOT.snapshot.atlas.date,
      source: "tools-atlas",
    });
  }
  if (rows.length > 0) {
    const sample = rows.slice(0, 5);
    addFact(
      ev,
      "measured_resource_rows",
      rows.length,
      { date: sample[0]?.lastVerifiedOn ?? SNAPSHOT.snapshot.probe.date, source: "checked-sellers-probe rows" },
    );
    addFact(
      ev,
      "resources",
      sample.map((candidate) => ({
        method: candidate.method,
        resource: candidate.resource,
        price_usd: candidate.priceUsd,
        verified_on: candidate.lastVerifiedOn,
      })),
      { date: sample[0]?.lastVerifiedOn ?? SNAPSHOT.snapshot.probe.date, source: "checked-sellers-probe rows" },
    );
    for (const candidate of sample) {
      /* Register each listed row through the same Resource shape so the citation names its index. */
      const asResource: Resource = {
        host: host,
        resource: candidate.resource,
        category: candidate.category,
        priceUsd: candidate.priceUsd,
        ...(candidate.priceUnit ? { priceUnit: candidate.priceUnit } : {}),
        method: candidate.method,
        chain: candidate.chain,
        ...(candidate.chains ? { chains: candidate.chains } : {}),
        challengeBytes: candidate.challengeBytes,
        ...(candidate.firstVerifiedOn ? { firstVerifiedOn: candidate.firstVerifiedOn } : {}),
        lastVerifiedOn: candidate.lastVerifiedOn,
        verifiedSource: candidate.verifiedSource,
        payTo: candidate.payTo,
        ...(typeof candidate.challengeCorrect === "boolean" ? { challengeCorrect: candidate.challengeCorrect } : {}),
        ...(typeof candidate.endpointsChecked === "number" ? { endpointsChecked: candidate.endpointsChecked } : {}),
        ...(typeof candidate.endpointsCorrect === "number" ? { endpointsCorrect: candidate.endpointsCorrect } : {}),
      };
      registerResource(ev, asResource);
    }
    ev.sentences.push(
      `The snapshot holds ${rows.length} measured resource row(s) for ${host}: ` +
        sample
          .map(
            (candidate) =>
              `${candidate.method} ${candidate.resource} (${formatUsd(candidate.priceUsd)} per ${candidate.priceUnit ?? "call"}, ` +
              `verified ${candidate.lastVerifiedOn})`,
          )
          .join("; ") +
        (rows.length > sample.length ? `; plus ${rows.length - sample.length} more in the snapshot` : "") +
        ".",
    );
  } else if (seller.topRoutes.length > 0) {
    ev.atlasFields.add("top_routes");
    ev.atlasFields.add("as_of");
    const atlasDate = seller.atlas?.as_of ?? SNAPSHOT.snapshot.atlas.date;
    const sample = seller.topRoutes.slice(0, 5);
    addFact(
      ev,
      "top_routes_sample",
      sample.map((route) => ({
        method: route.method,
        path: route.path,
        ...(typeof route.price === "number" ? { price_usd: route.price } : {}),
      })),
      { date: atlasDate, source: "tools-atlas top_routes sample" },
    );
    ev.sentences.push(
      `The ${atlasDate} tools atlas top_routes sample lists ${sample.length} route(s) for ${host}: ` +
        sample
          .map(
            (route) =>
              `${route.method} ${route.path}${typeof route.price === "number" ? ` (${formatUsd(route.price)})` : ""}`,
          )
          .join("; ") +
        ` (a sample of ${seller.routes ?? "the published"} routes, not a full list).`,
    );
  } else if (seller.routes === undefined) {
    ev.sentences.push(`The ${SNAPSHOT.verifiedOn} snapshot records no endpoints for ${host}.`);
  } else if (row === null) {
    ev.sentences.push(
      `The ${SNAPSHOT.verifiedOn} snapshot gives ${seller.routes} published route(s) for ${host} but no measured endpoint list.`,
    );
  }
}

function addCategory(ev: Evidence, seller: Seller, host: string): void {
  if (seller.categories.length > 0) {
    ev.hostFields.add("categories");
    addFact(ev, "categories", seller.categories, {
      date: SNAPSHOT.verifiedOn,
      source: "intel402-snapshot host row",
    });
    ev.sentences.push(
      `The ${SNAPSHOT.verifiedOn} snapshot classifies ${host} under: ${seller.categories.join(", ")}.`,
    );
  } else {
    ev.sentences.push(`The ${SNAPSHOT.verifiedOn} snapshot records no category for ${host}.`);
  }
}

function addDemand(ev: Evidence, seller: Seller, host: string): void {
  let spoke = false;
  const census = seller.census;
  if (
    census &&
    (typeof census.transfers_7d === "number" ||
      typeof census.payers_7d === "number" ||
      typeof census.income_7d_usd === "number")
  ) {
    ev.censusFields.add("captured_on");
    const parts: string[] = [];
    if (typeof census.transfers_7d === "number") {
      ev.censusFields.add("transfers_7d");
      addFact(ev, "transfers_7d", census.transfers_7d, { date: census.captured_on, source: "census snapshot" });
      parts.push(`${census.transfers_7d} transfers`);
    }
    if (typeof census.payers_7d === "number") {
      ev.censusFields.add("payers_7d");
      addFact(ev, "payers_7d", census.payers_7d, { date: census.captured_on, source: "census snapshot" });
      parts.push(`${census.payers_7d} payers`);
    }
    if (typeof census.income_7d_usd === "number") {
      ev.censusFields.add("income_7d_usd");
      addFact(ev, "income_7d_usd", census.income_7d_usd, { date: census.captured_on, source: "census snapshot" });
      parts.push(`${formatUsd(census.income_7d_usd)} income`);
    }
    if (parts.length > 0) {
      ev.sentences.push(`The ${census.captured_on} census row records ${parts.join(" / ")} over 7 days for ${host}.`);
      spoke = true;
    }
  }
  if (seller.demand) {
    const demand = seller.demand;
    ev.probeFields.add("demand");
    addFact(ev, "attributed_payments", demand.payments, {
      date: demand.capturedOn,
      source: demand.source,
    });
    addFact(ev, "attributed_value_usd", demand.valueUsd, {
      unit: "USD",
      date: demand.capturedOn,
      source: demand.source,
    });
    addFact(ev, "attributed_recipient", demand.recipient, {
      date: demand.capturedOn,
      source: demand.source,
    });
    ev.sentences.push(
      `${demand.source} attributed ${demand.payments} payments worth ${formatUsd(demand.valueUsd)} to recipient ` +
        `${demand.recipient}, captured ${demand.capturedOn}; that is recipient-level attribution, not a per-host call count.`,
    );
    spoke = true;
  }
  if (!spoke) {
    ev.sentences.push(`The ${SNAPSHOT.verifiedOn} snapshot records no settlement or demand observation for ${host}.`);
  }
}

function addChallenge(ev: Evidence, seller: Seller, host: string, row: Resource | null): void {
  if (row) {
    addResourceFact(ev, row, "challenge_bytes", row.challengeBytes, {
      date: row.lastVerifiedOn,
      source: row.verifiedSource,
    });
    addResourceFact(ev, row, "verified_on", row.lastVerifiedOn, {
      date: row.lastVerifiedOn,
      source: row.verifiedSource,
    });
    addResourceFact(ev, row, "verified_by", row.verifiedSource, {
      date: row.lastVerifiedOn,
      source: row.verifiedSource,
    });
    if (row.firstVerifiedOn) {
      addResourceFact(ev, row, "first_verified_on", row.firstVerifiedOn, {
        date: row.lastVerifiedOn,
        source: row.verifiedSource,
      });
    }
    if (typeof row.challengeCorrect === "boolean") {
      addResourceFact(ev, row, "challenge_correct", row.challengeCorrect, {
        date: row.lastVerifiedOn,
        source: row.verifiedSource,
      });
    }
    if (typeof row.endpointsChecked === "number") {
      addResourceFact(ev, row, "endpoints_checked", row.endpointsChecked, {
        date: row.lastVerifiedOn,
        source: row.verifiedSource,
      });
    }
    if (typeof row.endpointsCorrect === "number") {
      addResourceFact(ev, row, "endpoints_correct", row.endpointsCorrect, {
        date: row.lastVerifiedOn,
        source: row.verifiedSource,
      });
    }
    ev.sentences.push(
      `The ${row.lastVerifiedOn} snapshot row for ${row.method} ${row.resource} on ${host} carries a ` +
        `${row.challengeBytes}-byte 402 challenge, verified ${row.lastVerifiedOn} by ${row.verifiedSource}` +
        (typeof row.challengeCorrect === "boolean" ? ` (challenge_correct=${row.challengeCorrect})` : "") +
        ".",
    );
    return;
  }
  if (seller.probe) {
    const probe = seller.probe;
    const date = probe.last_verified_on || SNAPSHOT.snapshot.probe.date;
    const source = probe.verified_source || "checked-sellers-probe";
    ev.probeFields.add("last_verified_on");
    ev.probeFields.add("resources");
    addFact(ev, "last_verified_on", date, { date, source });
    addFact(ev, "probe_resources", probe.resources, { date, source });
    if (typeof probe.challenge_correct === "boolean") {
      ev.probeFields.add("challenge_correct");
      addFact(ev, "challenge_correct", probe.challenge_correct, { date, source });
    }
    if (typeof probe.endpoints_checked === "number") {
      ev.probeFields.add("endpoints_checked");
      addFact(ev, "endpoints_checked", probe.endpoints_checked, { date, source });
    }
    if (typeof probe.endpoints_correct === "number") {
      ev.probeFields.add("endpoints_correct");
      addFact(ev, "endpoints_correct", probe.endpoints_correct, { date, source });
    }
    ev.sentences.push(
      `The checked-sellers probe on ${date} measured ${probe.resources} resource(s) on ${host}` +
        (typeof probe.challenge_correct === "boolean" ? ` and recorded challenge_correct=${probe.challenge_correct}` : "") +
        "; the snapshot has no request-time 402 measurement.",
    );
    return;
  }
  ev.sentences.push(`The ${SNAPSHOT.verifiedOn} snapshot records no 402 challenge measurement for ${host}.`);
}

function buildCitations(ev: Evidence, seller: Seller, host: string): Array<Record<string, unknown>> {
  const citations: Array<Record<string, unknown>> = [snapshotCitation()];
  if (ev.hostFields.size > 0) {
    citations.push({
      type: "host_row",
      ref: `hosts[${JSON.stringify(host)}]`,
      host,
      date: SNAPSHOT.verifiedOn,
      fields: [...ev.hostFields].sort(),
    });
  }
  if (ev.censusFields.size > 0 && seller.census) {
    citations.push({
      type: "census_row",
      ref: `hosts[${JSON.stringify(host)}].census`,
      host,
      date: seller.census.captured_on,
      fields: [...ev.censusFields].sort(),
    });
  }
  if (ev.probeFields.size > 0 && seller.probe) {
    citations.push({
      type: "probe_row",
      ref: `hosts[${JSON.stringify(host)}].probe`,
      host,
      date: seller.probe.last_verified_on || SNAPSHOT.snapshot.probe.date,
      source: seller.probe.verified_source || "checked-sellers-probe",
      fields: [...ev.probeFields].sort(),
    });
  }
  if (ev.atlasFields.size > 0 && seller.atlas) {
    citations.push({
      type: "atlas_row",
      ref: `hosts[${JSON.stringify(host)}].atlas`,
      host,
      date: seller.atlas.as_of,
      fields: [...ev.atlasFields].sort(),
    });
  }
  for (const [key, row] of ev.resourceRows) {
    const index = ev.resourceRowIndexes.get(key);
    citations.push({
      type: "resource_row",
      ref: typeof index === "number" ? `rows[${index}]` : `rows[host=${row.host},resource=${row.resource},method=${row.method}]`,
      host: row.host,
      resource: row.resource,
      method: row.method,
      date: row.lastVerifiedOn,
      source: row.verifiedSource,
      fields: [...(ev.resourceFields.get(key) ?? [])].sort(),
    });
  }
  return citations;
}

function sellerSummary(seller: Seller) {
  return {
    host: seller.host,
    in_census: seller.inCensus,
    categories: seller.categories,
    probed: seller.probed,
    ...(seller.probe ? { probe_date: seller.probe.last_verified_on || SNAPSHOT.snapshot.probe.date } : {}),
    ...(seller.minPriceUsd !== undefined ? { min_price_usd: seller.minPriceUsd } : {}),
    ...(seller.payTo ? { pay_to: seller.payTo } : {}),
    ...(seller.routes !== undefined
      ? { route_count: seller.routes, route_count_as_of: seller.routeCountAsOf ?? SNAPSHOT.snapshot.atlas.date }
      : {}),
    ...(seller.census?.networks ? { networks: seller.census.networks } : {}),
  };
}

export function answerQuestion(question: string): AskResult {
  const trimmed = question.trim();
  const targets = parseAskTargets(trimmed);

  if (targets.hosts.length === 0) {
    return {
      status: 400,
      body: {
        question: trimmed,
        error: "seller_not_named",
        title: "Name one seller host",
        detail:
          "The question did not name a seller host, so no seller was chosen and no price was produced. " +
          "Name a host such as `api.exa.ai` (you can ask about a resource path too).",
        found: false,
        answer:
          "No seller host was named in the question, so I will not pick one or quote a price; name a host such as api.exa.ai.",
        model: ASK_MODEL,
        facts: [],
        citations: [snapshotCitation()],
        dates: askDates(),
        is_retriable: false,
        snapshot: askSnapshotMeta(),
      },
    };
  }
  if (targets.hosts.length > 1) {
    return {
      status: 400,
      body: {
        question: trimmed,
        error: "ambiguous_seller",
        title: "Name one seller host at a time",
        detail: `The question named more than one host (${targets.hosts.join(", ")}); ask about one seller or endpoint at a time.`,
        candidates: targets.hosts,
        found: false,
        answer:
          `The question names more than one host (${targets.hosts.join(", ")}); I answer about one seller at a time and will not choose between them.`,
        model: ASK_MODEL,
        facts: [],
        citations: [snapshotCitation()],
        dates: askDates(),
        is_retriable: false,
        snapshot: askSnapshotMeta(),
      },
    };
  }

  const host = targets.hosts[0]!;
  const seller = findSeller(host);
  if (!seller) {
    return {
      status: 404,
      body: {
        question: trimmed,
        host,
        error: "seller_not_in_snapshot",
        title: "Seller not in the measured snapshot",
        detail:
          `${host} is not in the ${SNAPSHOT.verifiedOn} census snapshot (${SNAPSHOT.snapshot.census.hosts} hosts) ` +
          `or the ${SNAPSHOT.snapshot.atlas.date} tools atlas; no price, liveness, payee or endpoint answer was produced.`,
        found: false,
        answer:
          `${host} is not in the ${SNAPSHOT.verifiedOn} measured snapshot, so I have no recorded price, liveness, payee or endpoints for it and will not invent them.`,
        model: ASK_MODEL,
        facts: [],
        citations: [snapshotCitation()],
        dates: askDates(),
        is_retriable: false,
        help: ASK_HELP,
        snapshot: askSnapshotMeta(),
      },
    };
  }

  const path = targets.paths[0] ?? null;
  const row = path ? findResource(host, path, targets.method) : null;
  const intents = detectAskIntents(trimmed);
  const effectiveIntents: AskIntent[] = intents.length > 0 ? intents : ["overview"];
  const ev = newEvidence();

  if (effectiveIntents.includes("overview")) {
    ev.hostFields.add("in_census");
    ev.hostFields.add("categories");
    addFact(ev, "in_census", seller.inCensus, {
      date: SNAPSHOT.verifiedOn,
      source: "intel402-snapshot host row",
    });
    if (seller.categories.length > 0) {
      addFact(ev, "categories", seller.categories, {
        date: SNAPSHOT.verifiedOn,
        source: "intel402-snapshot host row",
      });
    }
    addLiveness(ev, seller, host);
    addPrice(ev, seller, host, row, path, targets.method);
    addPayee(ev, seller, host, row);
    addEndpoints(ev, seller, host, row);
    addNetworks(ev, seller, host, trimmed);
  } else {
    for (const intent of effectiveIntents) {
      if (intent === "price") addPrice(ev, seller, host, row, path, targets.method);
      else if (intent === "liveness") addLiveness(ev, seller, host);
      else if (intent === "payee") addPayee(ev, seller, host, row);
      else if (intent === "networks") addNetworks(ev, seller, host, trimmed);
      else if (intent === "endpoints") addEndpoints(ev, seller, host, row);
      else if (intent === "demand") addDemand(ev, seller, host);
      else if (intent === "category") addCategory(ev, seller, host);
      else if (intent === "challenge") addChallenge(ev, seller, host, row);
    }
    if (
      row &&
      !effectiveIntents.some((intent) => intent === "price" || intent === "payee" || intent === "endpoints" || intent === "challenge")
    ) {
      ev.sentences.push(
        `The ${row.lastVerifiedOn} snapshot row for ${row.method} ${row.resource} records ${formatUsd(row.priceUsd)} per ` +
          `${row.priceUnit ?? "call"} (${row.challengeBytes}-byte 402 challenge; verified by ${row.verifiedSource}).`,
      );
      addResourceFact(ev, row, "resource_price_usd", row.priceUsd, {
        unit: `USD per ${row.priceUnit ?? "call"}`,
        date: row.lastVerifiedOn,
        source: row.verifiedSource,
      });
    }
  }

  const citations = buildCitations(ev, seller, host);
  const notes = [
    `free to key holders: no payment was requested and no runtime model was called; the snapshot is the only data source`,
    ...ev.notes,
  ];

  return {
    status: 200,
    body: {
      question: trimmed,
      found: true,
      host,
      intents: effectiveIntents,
      ...(path ? { path } : {}),
      ...(targets.method ? { method: targets.method } : {}),
      answer: ev.sentences.join(" "),
      seller: sellerSummary(seller),
      model: ASK_MODEL,
      facts: ev.facts,
      citations,
      dates: askDates(),
      notes,
      snapshot: askSnapshotMeta(),
    },
  };
}
