/**
 * The six discovery files one probe measures, and the client family that reads each one first (#1247).
 *
 * R363 measured the honest shape of "what does an agent read first":
 *  - no x402 payment client fetches a discovery file at all. `@x402/fetch` calls the resource URL and reads the
 *    402 challenge (`PAYMENT-REQUIRED` header or body), which carries scheme, network, asset, amount and payTo;
 *  - the files are read by crawlers and agents still choosing a seller, and the first file depends on the family:
 *    MCP -> `/.well-known/mcp.json`, OpenAPI tooling -> `/openapi.json`, LLM agents -> `/llms.txt`,
 *    x402-native indexers -> `/.well-known/x402`, search crawlers -> `/sitemap.xml`;
 *  - `/.well-known/agent-registration.json` is published for standards-completeness (#611): no client or
 *    registry we could measure reads it, so its family is labelled as such rather than claimed as a channel.
 *
 * R344 measured the four general files on the top 20 sellers (2026-12-13: openapi 12/20, llms 9/20,
 * x402 7/20, sitemap 7/20) and never probed the MCP card or the registration file. This single set is what
 * the probe covers now, and what the method page and `docs/discovery-files.md` must agree with.
 */

/** The six files, in the order the probe records them. `file` is the label the row and docs use. */
export const DISCOVERY_FILES = [
  { file: "llms.txt", path: "/llms.txt", clientFamily: "LLM agent" },
  { file: "sitemap.xml", path: "/sitemap.xml", clientFamily: "search crawler" },
  { file: "/.well-known/x402", path: "/.well-known/x402", clientFamily: "x402 indexer" },
  { file: "/openapi.json", path: "/openapi.json", clientFamily: "API tooling" },
  { file: "/.well-known/mcp.json", path: "/.well-known/mcp.json", clientFamily: "MCP crawler" },
  { file: "/.well-known/agent-registration.json", path: "/.well-known/agent-registration.json", clientFamily: "agent registry" },
];

/** The client-family -> first-read table printed on the method page and used by the probe's `clientFamily` labels. */
export const CLIENT_FAMILY_TABLE = [
  {
    clientFamily: "payment client",
    label: "Payment client (@x402/fetch)",
    firstRead: "the resource URL's 402 challenge",
    discoveryFile: null,
    note: "fetches no discovery file at all; it reads the 402 challenge",
  },
  {
    clientFamily: "MCP crawler",
    label: "MCP-native crawler",
    firstRead: "/.well-known/mcp.json",
    discoveryFile: "/.well-known/mcp.json",
    note: "the MCP server card: name and transports",
  },
  {
    clientFamily: "API tooling",
    label: "OpenAPI tooling / API agents",
    firstRead: "/openapi.json",
    discoveryFile: "/openapi.json",
    note: "operations and schemas; not the x402 prices",
  },
  {
    clientFamily: "LLM agent",
    label: "LLM-agent crawlers",
    firstRead: "/llms.txt",
    discoveryFile: "/llms.txt",
    note: "prose guidance for agents",
  },
  {
    clientFamily: "x402 indexer",
    label: "x402-native indexers",
    firstRead: "/.well-known/x402",
    discoveryFile: "/.well-known/x402",
    note: "the protocol-native resource and price manifest",
  },
  {
    clientFamily: "search crawler",
    label: "Search / site crawlers",
    firstRead: "/sitemap.xml",
    discoveryFile: "/sitemap.xml",
    note: "pages, not endpoints",
  },
  {
    clientFamily: "agent registry",
    label: "Agent registries / standards completeness",
    firstRead: "/.well-known/agent-registration.json",
    discoveryFile: "/.well-known/agent-registration.json",
    note: "operator identity; published for completeness, no client measured (#611)",
  },
];

/** The sentence that lets an asserted subset diverge from the probe's six: which files it asserts, and why the probe covers more. */
export const SUBSET_SENTENCE_EXAMPLE =
  "This page asserts the four files our hosts declare; the probe covers six because llms.txt, sitemap.xml and /openapi.json are general crawler conventions.";

/** A file label as a path: `llms.txt` and `/llms.txt` are the same member of the set. */
export function normalizeDiscoveryFile(value) {
  let s = String(value ?? "").trim().replace(/^`+|`+$/g, "");
  s = s.replace(/^https?:\/\/[^/]+/i, "");
  if (!s) return "";
  if (!s.startsWith("/")) s = `/${s}`;
  return s.replace(/\/+$/, "");
}

/** The probe's six, normalized to paths. */
export const PROBE_FILE_SET = DISCOVERY_FILES.map((f) => normalizeDiscoveryFile(f.path));

/**
 * Parse the asserted set from `docs/discovery-files.md`: the first Markdown table whose first header cell is
 * `File`. The doc also names excluded paths in prose ("Not in the set"), so a blind grep would make those part
 * of the asserted set and hide a real divergence.
 */
export function parseAssertedSet(markdown) {
  const lines = String(markdown ?? "").split(/\r?\n/);
  const out = [];
  let inTable = false;
  for (const line of lines) {
    if (!inTable) {
      if (/^\s*\|\s*File\s*\|/i.test(line)) inTable = true;
      continue;
    }
    if (!/^\s*\|/.test(line)) break;
    if (/^\s*\|\s*:?-{2,}/.test(line)) continue;
    const first = (line.split("|").slice(1, -1)[0] ?? "").trim();
    const token = first.match(/`([^`]+)`/)?.[1] ?? first;
    const copy = token.trim();
    if (!copy || /^file$/i.test(copy)) continue;
    const looksPath = /^(?:\/|https?:\/\/)/.test(copy) || /^(?:llms\.txt|sitemap\.xml|openapi\.json)$/i.test(copy);
    if (!looksPath) continue;
    const norm = normalizeDiscoveryFile(copy);
    if (norm) out.push(norm);
  }
  if (out.length) return [...new Set(out)];

  /** Fallback for a prose-only doc: backticked discovery paths before any "Not in the set" paragraph. */
  for (const line of lines) {
    if (/not in the set/i.test(line)) break;
    for (const match of line.matchAll(/`([^`]+)`/g)) {
      const value = match[1].trim();
      if (!/(?:llms\.txt|sitemap\.xml|openapi\.json|well-known\/[a-z0-9][a-z0-9./-]*)/i.test(value)) continue;
      const norm = normalizeDiscoveryFile(value);
      if (norm) out.push(norm);
    }
  }
  return [...new Set(out)];
}

/**
 * True when a sentence (or paragraph segment) states which files the page asserts and why the probe covers
 * more/six. The check accepts divergence only when this is present (#1247).
 */
export function explainsProbeSuperset(markdown) {
  const text = String(markdown ?? "").replace(/\s+/g, " ");
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  return sentences.some((sentence) => {
    const asserts = /\basserts?\b/i.test(sentence) && /\b(four|4)\b/i.test(sentence);
    const probe = /\bprobe[ds]?\b/i.test(sentence) && /\b(six|6|more|additional|extra|all six)\b/i.test(sentence);
    return asserts && probe;
  });
}

/** Compare the probe's six with the doc's asserted set. Divergence is allowed only with the explanatory sentence. */
export function compareDiscoverySets({ probeFiles = PROBE_FILE_SET, asserted, markdown = "" } = {}) {
  const probe = [...new Set(probeFiles.map(normalizeDiscoveryFile).filter(Boolean))];
  const assertedSet = [...new Set((asserted ?? []).map(normalizeDiscoveryFile).filter(Boolean))];
  const missingFromAsserted = probe.filter((file) => !assertedSet.includes(file));
  const extraInAsserted = assertedSet.filter((file) => !probe.includes(file));
  const equal = missingFromAsserted.length === 0 && extraInAsserted.length === 0;
  const explained = !equal && explainsProbeSuperset(markdown);
  const ok = equal || explained;
  return {
    ok,
    probe,
    asserted: assertedSet,
    missingFromAsserted,
    extraInAsserted,
    explained,
    detail: equal
      ? `probe and asserted sets match (${probe.length} files)`
      : ok
        ? `asserted set differs from the probe set but the doc states which files it asserts and why the probe covers more`
        : `probe set and asserted set diverge without the sentence: probe has ${probe.join(", ")}; doc asserts ${assertedSet.length ? assertedSet.join(", ") : "(none)"}`,
  };
}
