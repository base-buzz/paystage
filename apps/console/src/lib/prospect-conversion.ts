import "server-only";

import {
  buildHostConversions,
  mintHost,
  normaliseHost,
  summariseConversion,
  unknownHostConversion,
  OWN_WALLET_SET,
  type ConversionReadReason,
  type ConversionSummary,
  type EndpointProbeResult,
  type HostConversion,
  type HostedPaidEventLike,
  type MintRequestLike,
} from "./prospect-conversion-model";
import { selectRowsStrict } from "./supabase";

/**
 * The Prospects tab's mint-conversion read (#1244).
 *
 * Three bounded reads, joined in memory because the tables are small and the deployed PostgREST surface does
 * not expose aggregate views:
 *
 *   - `mint_requests` — one row per minted endpoint, with its source URL and endpoint URL;
 *   - `events` where `tool=like.hosted:*` and `decision in (settled, pay)` — reached by the `hosted:<slug>`
 *     tool namespace written by `/api/hosted/<slug>` once a payment settles;
 *   - an HTTP probe of each minted endpoint to record whether the 402 is live now. Probing is bounded to
 *     minted endpoints whose host is one of the requested prospects, never all 106.
 *
 * A failed read is named (`null` in the row, `null` in the summary), never rendered as zero.
 */

export const MINT_REQUESTS_LIMIT = 1_000;
export const MINT_REQUESTS_QUERY =
  "select=id,created_at,source_url,final_url,endpoint_slug,endpoint_url" +
  `&order=created_at.desc&limit=${MINT_REQUESTS_LIMIT}`;

export const HOSTED_PAID_PAGE_SIZE = 1_000;
export const HOSTED_PAID_MAX_ROWS = 20_000;
export const HOSTED_PAID_EVENTS_QUERY_PREFIX =
  "select=ts,payer,tool,decision&decision=in.(settled,pay)&tool=like.hosted:*&order=ts.desc,id.desc";

export function hostedPaidEventsQuery(offset: number): string {
  return `${HOSTED_PAID_EVENTS_QUERY_PREFIX}&limit=${HOSTED_PAID_PAGE_SIZE}&offset=${offset}`;
}

export interface MintRead {
  ok: boolean;
  rows: MintRequestLike[];
  reason: ConversionReadReason | null;
}

export async function readMintRequests(): Promise<MintRead> {
  const result = await selectRowsStrict<MintRequestLike>("mint_requests", MINT_REQUESTS_QUERY);
  if (!result.ok) return { ok: false, rows: [], reason: result.reason };
  return { ok: true, rows: result.rows, reason: null };
}

export interface HostedPaidEventsRead {
  ok: boolean;
  rows: HostedPaidEventLike[];
  reason: ConversionReadReason | null;
}

export async function readHostedPaidEvents(): Promise<HostedPaidEventsRead> {
  const rows: HostedPaidEventLike[] = [];
  for (let offset = 0; ; offset += HOSTED_PAID_PAGE_SIZE) {
    const result = await selectRowsStrict<HostedPaidEventLike>("events", hostedPaidEventsQuery(offset));
    if (!result.ok) return { ok: false, rows: [], reason: result.reason };
    rows.push(...result.rows);
    if (rows.length >= HOSTED_PAID_MAX_ROWS) return { ok: false, rows: [], reason: "too_large" };
    if (result.rows.length < HOSTED_PAID_PAGE_SIZE) break;
  }
  return { ok: true, rows, reason: null };
}

export const PROBE_TIMEOUT_MS = 3_000;
const PROBE_CONCURRENCY = 4;

/** Probe one minted endpoint: a live 402 is the endpoint answering; any other status or a network error is unreachable. */
export async function probeEndpoint(
  url: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<EndpointProbeResult> {
  const checkedAt = new Date().toISOString();
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      headers: { accept: "application/json, */*" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { state: response.status === 402 ? "live" : "unreachable", status: response.status, checkedAt };
  } catch {
    return { state: "unreachable", status: null, checkedAt };
  }
}

async function probeMany(
  urls: readonly string[],
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<Map<string, EndpointProbeResult>> {
  const results = new Map<string, EndpointProbeResult>();
  for (let index = 0; index < urls.length; index += PROBE_CONCURRENCY) {
    const batch = urls.slice(index, index + PROBE_CONCURRENCY);
    const settled = await Promise.all(
      batch.map(async (url) => [url, await probeEndpoint(url, fetchImpl, timeoutMs)] as const),
    );
    for (const [url, result] of settled) results.set(url, result);
  }
  return results;
}

export interface ProspectConversionRead {
  byHost: ReadonlyMap<string, HostConversion>;
  summary: ConversionSummary;
  mints: MintRead;
  events: HostedPaidEventsRead;
  readAt: string;
  ownWalletAddresses: number;
}

export interface ReadProspectConversionOptions {
  now?: number;
  fetchImpl?: typeof fetch;
  probeTimeoutMs?: number;
  ownWallets?: ReadonlySet<string>;
}

export async function readProspectConversion(
  hosts: readonly string[],
  options: ReadProspectConversionOptions = {},
): Promise<ProspectConversionRead> {
  const uniqueHosts = [...new Set(hosts.map(normaliseHost).filter(Boolean))];
  const readAt = new Date(options.now ?? Date.now()).toISOString();
  const ownWallets = options.ownWallets ?? OWN_WALLET_SET;
  const [mints, events] = await Promise.all([readMintRequests(), readHostedPaidEvents()]);

  let probes = new Map<string, EndpointProbeResult>();
  if (mints.ok) {
    const wanted = new Set(uniqueHosts);
    const urls = new Set<string>();
    for (const mint of mints.rows) {
      const host = mintHost(mint);
      if (!host || !wanted.has(host)) continue;
      const url = (mint.endpoint_url ?? "").trim();
      if (url) urls.add(url);
    }
    if (urls.size > 0) {
      probes = await probeMany([...urls], options.fetchImpl ?? fetch, options.probeTimeoutMs ?? PROBE_TIMEOUT_MS);
    }
  }

  const byHost = buildHostConversions({
    hosts: uniqueHosts,
    mints: mints.ok ? mints.rows : null,
    events: events.ok ? events.rows : null,
    probes,
    ownWallets,
  });
  const summary = summariseConversion({
    hosts: uniqueHosts,
    byHost,
    mints_state: mints.ok ? "ok" : (mints.reason ?? "unreachable"),
    events_state: events.ok ? "ok" : (events.reason ?? "unreachable"),
    as_of: readAt,
    own_wallet_addresses: ownWallets.size,
  });
  return { byHost, summary, mints, events, readAt, ownWalletAddresses: ownWallets.size };
}

/** Look up one prospect's conversion row, returning an explicit unknown instead of throwing on a missing key. */
export function conversionForHost(read: ProspectConversionRead | null, host: string): HostConversion {
  if (!read) return unknownHostConversion(host);
  return read.byHost.get(normaliseHost(host)) ?? unknownHostConversion(host);
}
