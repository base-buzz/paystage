#!/usr/bin/env node
/**
 * Live half of #1263: run ten portal sources through mint and record the wave-one artefact.
 *
 * For each source in `data/mint402-corpus/wave-one-selection.json`:
 *   1. read the licence from the portal's own field (CKAN `license_id`; Socrata `licenseId` on
 *      `/api/views/{id}.json`) and admit by the allowlist — no page is read for a licence;
 *   2. fetch the source bytes and record shape, size, parse verdict, columns and PII verdict;
 *   3. POST the source to mint's `/api/mint/inspect` and record the answer + derived price/payTo;
 *   4. optionally ask a local mint hosted route (run `/api/hosted/<slug>` from a temperature registry
 *      file) for the 402 challenge terms, so the artefact records what the minted endpoint answers.
 *
 * Steps 1–3 need only the network; step 4 needs the console running locally with
 * `HOSTED_ENDPOINTS_FILE` pointing at `--registry-file`:
 *
 *   HOSTED_ENDPOINTS_FILE=/tmp/mint402-wave1-registry.json npx next dev -p 3007   # in apps/console
 *   node scripts/scan-mint402-corpus.mjs --hosted-base http://127.0.0.1:3007 \
 *        --registry-file /tmp/mint402-wave1-registry.json
 *
 * The live run commits `docs/state/mint402-corpus-wave-one.json`; `scripts/check-mint402-corpus.mjs`
 * is the offline guard.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ARTEFACT_PATH,
  ROOT,
  SCHEMA_VERSION,
  WAVE,
  admitByField,
  analyzeSource,
  loadCorpusAllowlist,
  loadSelection,
  readLicenceField,
  summarizeCorpus,
} from "./lib/mint402-corpus.mjs";

const DEFAULT_INSPECT = "https://mint402.xyz/api/mint/inspect";
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const USER_AGENT = "paystage-lane-1263/1 (+https://mint402.xyz)";

function parseArgs(argv) {
  const options = { out: ARTEFACT_PATH, hostedBase: null, registryFile: null, inspectUrl: DEFAULT_INSPECT, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--out") options.out = argv[++i];
    else if (arg === "--hosted-base") options.hostedBase = argv[++i]?.replace(/\/$/, "") ?? null;
    else if (arg === "--registry-file") options.registryFile = argv[++i] ?? null;
    else if (arg === "--inspect-url") options.inspectUrl = argv[++i] ?? DEFAULT_INSPECT;
    else throw new Error(`unknown argument ${arg}`);
  }
  if (!options.out) throw new Error("--out needs a path");
  if ((options.hostedBase && !options.registryFile) || (!options.hostedBase && options.registryFile)) {
    throw new Error("--hosted-base and --registry-file must be supplied together");
  }
  return options;
}

async function fetchBuffer(url, { maxBytes = MAX_SOURCE_BYTES, timeoutMs = 30_000 } = {}) {
  const response = await fetch(url, {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "user-agent": USER_AGENT, accept: "*/*" },
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`${url}: HTTP ${response.status}`);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`${url}: body is larger than ${maxBytes} bytes`);
    }
    chunks.push(Buffer.from(value));
  }
  return { buffer: Buffer.concat(chunks), response };
}

async function readLicenceFromPortal(portal, source, allowlist) {
  if (portal.engine === "CKAN") {
    const fieldUrl = `${portal.baseUrl}/api/3/action/package_show?id=${encodeURIComponent(source.datasetId)}`;
    const response = await fetch(fieldUrl, { headers: { "user-agent": USER_AGENT, accept: "application/json" } });
    if (!response.ok) throw new Error(`${source.id}: CKAN metadata HTTP ${response.status} at ${fieldUrl}`);
    const body = await response.json();
    if (!body?.success || !body.result) throw new Error(`${source.id}: CKAN package_show returned no result`);
    const licence = admitByField({ engine: "CKAN", record: body.result, allowlist, fieldUrl });
    return { licence, dataset: { id: body.result.id ?? source.datasetId, name: body.result.name ?? source.datasetId, title: body.result.title ?? source.title } };
  }
  const fieldUrl = `${portal.baseUrl}/api/views/${encodeURIComponent(source.datasetId)}.json`;
  const response = await fetch(fieldUrl, { headers: { "user-agent": USER_AGENT, accept: "application/json" } });
  if (!response.ok) throw new Error(`${source.id}: Socrata metadata HTTP ${response.status} at ${fieldUrl}`);
  const record = await response.json();
  const licence = admitByField({ engine: "Socrata", record, allowlist, fieldUrl });
  return { licence, dataset: { id: record.id ?? source.datasetId, name: record.id ?? source.datasetId, title: record.name ?? source.title } };
}

async function mintInspect(url, inspectUrl) {
  const response = await fetch(inspectUrl, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": USER_AGENT },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(25_000),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { httpStatus: response.status, body };
}

function decodeChallengeHeader(header) {
  if (!header) return null;
  try {
    return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  } catch {
    try {
      return JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
    } catch {
      return null;
    }
  }
}

async function localHostedAnswer({ hostedBase, registryPath, registry, slug, endpoint, sourceId }) {
  registry.set(slug, endpoint);
  mkdirSync(dirname(registryPath), { recursive: true });
  writeFileSync(registryPath, `${JSON.stringify({ endpoints: [...registry.values()] }, null, 2)}\n`, "utf8");
  const endpointUrl = `${hostedBase}/api/hosted/${slug}`;
  const response = await fetch(endpointUrl, {
    headers: { "user-agent": USER_AGENT, accept: "application/json", "x-corpus-source": sourceId },
    cache: "no-store",
  });
  const header = response.headers.get("payment-required") ?? response.headers.get("x-payment-required");
  const payload = decodeChallengeHeader(header);
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const accept = payload?.accepts?.[0] ?? body?.accepts?.[0] ?? null;
  return {
    endpointUrl,
    slug,
    mode: "local mint route (HOSTED_ENDPOINTS_FILE), not a production mint",
    status: response.status,
    challenged: response.status === 402 && (payload !== null || Array.isArray(body?.accepts)),
    source: payload ? "header" : body?.accepts ? "body" : null,
    x402Version: payload?.x402Version ?? body?.x402Version ?? null,
    network: accept?.network ?? null,
    asset: accept?.asset ?? null,
    payTo: accept?.payTo ?? null,
    amountAtomic: accept?.amount ?? accept?.maxAmountRequired ?? null,
    resource: payload?.resource?.url ?? body?.resource?.url ?? null,
    header,
    answeredAt: new Date().toISOString(),
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("usage: node scripts/scan-mint402-corpus.mjs [--out file] [--inspect-url url] [--hosted-base url --registry-file file]");
    return 0;
  }
  const selection = loadSelection(ROOT);
  const allowlist = loadCorpusAllowlist(ROOT);
  const portals = new Map(selection.portals.map((portal) => [portal.id, portal]));
  const sources = [];
  const registry = new Map();

  for (const selected of selection.sources) {
    const portal = portals.get(selected.portal);
    if (!portal) throw new Error(`${selected.id}: unknown portal ${selected.portal}`);
    const { licence, dataset } = await readLicenceFromPortal(portal, selected, allowlist);
    if (!licence.admitted) {
      throw new Error(
        `${selected.id}: licence field ${licence.field}=${JSON.stringify(licence.value)} is not admitted (${licence.report}) — wave one admits only an allowlisted field value`,
      );
    }
    const { buffer, response } = await fetchBuffer(selected.url);
    const contentType = response.headers.get("content-type");
    const analysis = analyzeSource({ buffer, shape: selected.shape, contentType });
    const sha256 = createHash("sha256").update(buffer).digest("hex");

    const inspected = await mintInspect(selected.url, options.inspectUrl);
    const inspection = inspected.body?.ok ? inspected.body.inspection : null;
    const price = inspected.body?.ok ? inspected.body.price : null;
    const payTo = inspected.body?.ok ? inspected.body.payTo : null;
    const mintInspectAnswer = inspected.body?.ok
      ? {
          endpoint: options.inspectUrl,
          httpStatus: inspected.httpStatus,
          ok: true,
          status: inspection.status,
          contentType: inspection.contentType,
          bytes: inspection.bytes,
          bodyKind: inspection.bodyKind,
          finalUrl: inspection.finalUrl,
          title: inspection.title,
          redirects: inspection.redirects ?? [],
          surfacesFound: (inspection.surfaces ?? []).filter((surface) => surface.found).map((surface) => surface.path),
          price,
          payTo,
        }
      : {
          endpoint: options.inspectUrl,
          httpStatus: inspected.httpStatus,
          ok: false,
          reason: inspected.body?.reason ?? "inspect_failed",
          detail: inspected.body?.detail ?? "mint inspect did not answer ok",
          price: null,
          payTo: null,
        };

    let minted = null;
    if (options.hostedBase && price && payTo) {
      const slug = `mint-${selected.id.replace(/[^a-z0-9-]/gi, "-")}`; // e.g. mint-wave1-01
      minted = await localHostedAnswer({
        hostedBase: options.hostedBase,
        registryPath: resolve(ROOT, options.registryFile),
        registry,
        slug,
        sourceId: selected.id,
        endpoint: {
          slug,
          price_micro_usd: price.priceMicroUsd,
          handler: `fetch:${inspection.finalUrl}`,
          pay_to: payTo,
          network: "eip155:8453",
          created_at: new Date().toISOString(),
        },
      });
    }

    sources.push({
      id: selected.id,
      portal: selected.portal,
      engine: portal.engine,
      dataset: {
        id: dataset.id,
        name: dataset.name,
        title: selected.title,
        metadataUrl: licence.fieldUrl,
      },
      title: selected.title,
      url: selected.url,
      shape: selected.shape,
      resourceName: selected.resourceName,
      resourceFormatDeclared: selected.resourceFormat,
      sha256,
      licence: {
        field: licence.field,
        value: licence.value,
        title: licence.title,
        fieldUrl: licence.fieldUrl,
        readFrom: licence.readFrom,
        admitted: licence.admitted,
        matchedId: licence.matchedId,
        licenceLabel: licence.licenceLabel,
      },
      fetch: {
        requestedUrl: selected.url,
        finalUrl: response.url,
        status: response.status,
        contentType,
        bytes: buffer.length,
      },
      analysis,
      endpointAnswers: {
        source: {
          requestedUrl: selected.url,
          finalUrl: response.url,
          status: response.status,
          contentType,
          bytes: buffer.length,
        },
        mintInspect: mintInspectAnswer,
        minted,
      },
    });
    console.log(
      `${selected.id} ${selected.portal} ${selected.shape} ${buffer.length}B licence=${licence.field}:${licence.value} ` +
        `parses=${analysis.parses} columns=${analysis.columns.length} pii=${analysis.pii.verdict} inspect=${mintInspectAnswer.ok}` +
        (minted ? ` challenge=${minted.status}/${minted.challenged}` : ""),
    );
  }

  const scan = {
    schemaVersion: SCHEMA_VERSION,
    row: "#1263",
    wave: WAVE,
    scannedAt: new Date().toISOString(),
    rule: selection.rule,
    licenceReadRule: "CKAN license_id or Socrata licenseId from the portal's own metadata record; an absent field, SEE_TERMS_OF_USE, notspecified or an unknown id is refused as 'licence not stated'",
    allowlist: {
      path: "data/mint402-corpus/licence-allowlist.json",
      measured: allowlist.measured ?? null,
      admitted: (allowlist.admitted ?? []).length,
      refused: (allowlist.refused ?? []).length,
    },
    productionMintWrite:
      "not performed for wave one: POST /api/mint registers a public hosted_endpoints row and lists it on /operators, and two wave-one sources carry PII (California catalog contact emails; New York City Record names in a description). mint inspect answered live from mint402.xyz; the 402 challenge answers are from mint's own hosted route run locally with HOSTED_ENDPOINTS_FILE.",
    portals: selection.portals,
    excludedPortals: selection.excludedPortals ?? [],
    sources,
    summary: summarizeCorpus(sources),
  };
  const outPath = resolve(ROOT, options.out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(scan, null, 2)}\n`, "utf8");
  console.log(`wrote ${options.out} · ${scan.summary.sources} sources · ${scan.summary.parses} parse · ${scan.summary.portalsCovered} portals · shapes ${JSON.stringify(scan.summary.shapes)}`);
  return 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main()
    .then((code) => { process.exitCode = code; })
    .catch((error) => {
      console.error(`scan-mint402-corpus: ${error.message}`);
      process.exitCode = 1;
    });
}
