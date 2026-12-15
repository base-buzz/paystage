/**
 * Prospect mint conversion — the pure rules (#1244).
 *
 * The measure is **endpoints minted, and external paid calls**, never gross USD. Our own loadgen and soak can
 * settle between our own wallets at no real revenue, so a dollar total would score that as adoption. An
 * external paid call is therefore a settled/pay event on a minted endpoint whose `payer` address is not one
 * of the wallets this project operates. The exclusion is by **address**, from the committed
 * `data/payments/known-payers.json` list, not by the caller's `source` header: the header is caller-set and an
 * agent that omits it would otherwise read as external.
 *
 * The tab reports state; it does not rank prospects. Nothing here sorts by conversion.
 */
import KNOWN_PAYERS from "../../../../data/payments/known-payers.json";

interface KnownPayerEntry {
  address?: unknown;
}

interface KnownPayerFile {
  schema?: unknown;
  addresses?: unknown;
}

const PAYERS_FILE = KNOWN_PAYERS as KnownPayerFile;

function addressListFromFile(): string[] {
  if (!Array.isArray(PAYERS_FILE.addresses)) return [];
  return PAYERS_FILE.addresses
    .map((entry) => (entry && typeof entry === "object" ? (entry as KnownPayerEntry).address : null))
    .filter((value): value is string => typeof value === "string" && value.trim() !== "")
    .map(normaliseAddress);
}

/** Numeric identity for a wallet: lower-cased, trimmed. EIP-55 casing is presentation, not identity. */
export function normaliseAddress(address: string): string {
  return address.trim().toLowerCase();
}

/**
 * Every wallet we operate or have operated, from the published list (loadgen keys, probes, deployer, dev and
 * the treasury/payTo). Kept as a Set for O(1) exclusion and exported so the copy can state how many addresses
 * were excluded rather than saying "our wallets" by hope.
 */
export const OWN_WALLET_ADDRESSES: readonly string[] = [...new Set(addressListFromFile())];
export const OWN_WALLET_SET: ReadonlySet<string> = new Set(OWN_WALLET_ADDRESSES);

/**
 * True only when a payer address is present and not on our own wallet list.
 *
 * Deliberately ignores `events.source`: `unknown-agent` is the absence of a label, not proof of an external
 * caller, and `source` is caller-controlled. A row with no payer cannot prove "a wallet we do not control", so
 * it is not counted.
 */
export function isExternalPayer(
  payer: string | null | undefined,
  ownWallets: ReadonlySet<string> = OWN_WALLET_SET,
): boolean {
  const address = (payer ?? "").trim();
  if (!address) return false;
  return !ownWallets.has(normaliseAddress(address));
}

/**
 * A hostname key that matches a prospect row to a mint source across the common spellings:
 * lower-case, no trailing dot, no port, and `www.` folded into the apex. Never a suffix match: a
 * subdomain is a different host.
 */
export function normaliseHost(raw: string | null | undefined): string {
  let value = (raw ?? "").trim().toLowerCase();
  if (!value) return "";
  if (value.includes("://")) {
    try {
      value = new URL(value).hostname.toLowerCase();
    } catch {
      return "";
    }
  }
  value = value.replace(/\/.*$/, "");
  value = value.replace(/:\d+$/, "");
  value = value.replace(/\.$/, "");
  if (value.startsWith("www.")) value = value.slice(4);
  return value;
}

/** Extract a usable host from an http(s) URL; null for anything else (an upload has no source host this way). */
export function hostFromUrl(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return normaliseHost(url.hostname);
  } catch {
    return null;
  }
}

export interface MintRequestLike {
  id?: string | null;
  created_at?: string | null;
  source_url?: string | null;
  final_url?: string | null;
  endpoint_slug?: string | null;
  endpoint_url?: string | null;
}

export interface HostedPaidEventLike {
  ts?: string | null;
  payer?: string | null;
  tool?: string | null;
  decision?: string | null;
  source?: string | null;
  amount_usdc?: number | string | null;
}

/** The `events.tool` value a hosted paid call writes; one namespace links an event back to its minted slug. */
export const HOSTED_TOOL_PREFIX = "hosted:";

export function hostedToolForSlug(slug: string): string {
  return `${HOSTED_TOOL_PREFIX}${slug.trim().toLowerCase()}`;
}

export function slugFromHostedTool(tool: string | null | undefined): string | null {
  const text = (tool ?? "").trim();
  if (!text.startsWith(HOSTED_TOOL_PREFIX)) return null;
  const slug = text.slice(HOSTED_TOOL_PREFIX.length).trim().toLowerCase();
  return slug || null;
}

/** Wrapped means the source was a URL; uploaded means the source was not an http(s) URL. */
export function mintKind(row: MintRequestLike): "wrapped" | "uploaded" {
  const source = (row.source_url ?? "").trim().toLowerCase();
  return /^https?:\/\//.test(source) ? "wrapped" : "uploaded";
}

/** Which prospect host a mint belongs to, by the source/final URL host or a bare host for a future upload. */
export function mintHost(row: MintRequestLike): string | null {
  const fromFinal = hostFromUrl(row.final_url);
  if (fromFinal) return fromFinal;
  const fromSource = hostFromUrl(row.source_url);
  if (fromSource) return fromSource;
  for (const raw of [row.final_url, row.source_url]) {
    const text = (raw ?? "").trim();
    if (!text) continue;
    if (text.includes("://")) {
      // A future uploaded source may carry an `upload://<host>/...` identity; read its host if one is there.
      try {
        const host = normaliseHost(new URL(text).hostname);
        if (host && /^[a-z0-9.-]+$/.test(host)) return host;
      } catch {
        // Not a URL with a host; nothing to match.
      }
      continue;
    }
    if (/^[a-z0-9.-]+(?::\d+)?\/?$/i.test(text)) {
      const host = normaliseHost(text);
      if (host) return host;
    }
  }
  return null;
}

export type ConversionState = "never_minted" | "minted_never_called" | "converted" | "unknown";
export type EndpointProbeState = "live" | "unreachable" | "not_probed" | "not_minted" | "unknown";

export interface EndpointProbeResult {
  state: "live" | "unreachable";
  status: number | null;
  checkedAt: string;
}

export interface HostConversion {
  host: string;
  /** The three-way state the table renders: never minted, minted but never called, or converted. */
  state: ConversionState;
  /** Null only when the mint source could not be read; never guessed as "never minted". */
  minted: boolean | null;
  mint_kind: "wrapped" | "uploaded" | null;
  minted_at: string | null;
  mint_count: number | null;
  endpoint_url: string | null;
  endpoint_probe: EndpointProbeState;
  endpoint_status: number | null;
  /** Null when the events log could not be read; 0 is a measured zero. */
  external_paid_calls: number | null;
  last_external_call: string | null;
}

export function unknownHostConversion(host: string): HostConversion {
  const key = normaliseHost(host);
  return {
    host: key,
    state: "unknown",
    minted: null,
    mint_kind: null,
    minted_at: null,
    mint_count: null,
    endpoint_url: null,
    endpoint_probe: "unknown",
    endpoint_status: null,
    external_paid_calls: null,
    last_external_call: null,
  };
}

export interface BuildHostConversionsInput {
  hosts: readonly string[];
  /** Null means the mint_requests table could not be read — never an empty list disguised as "never minted". */
  mints: readonly MintRequestLike[] | null;
  /** Null means the events log could not be read — never zero calls. */
  events: readonly HostedPaidEventLike[] | null;
  /** Probe results keyed by endpoint URL (the URL that was probed). */
  probes?: ReadonlyMap<string, EndpointProbeResult>;
  ownWallets?: ReadonlySet<string>;
}

function newestMint(mints: readonly MintRequestLike[]): MintRequestLike {
  let best = mints[0]!;
  let bestAt = Number.NEGATIVE_INFINITY;
  for (const mint of mints) {
    const at = mint.created_at ? Date.parse(mint.created_at) : Number.NaN;
    if (Number.isFinite(at) && at >= bestAt) {
      best = mint;
      bestAt = at;
    }
  }
  return best;
}

function newestIso(values: readonly (string | null | undefined)[]): string | null {
  let best = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (!value) continue;
    const at = Date.parse(value);
    if (Number.isFinite(at) && at > best) best = at;
  }
  return Number.isFinite(best) ? new Date(best).toISOString() : null;
}

/**
 * Join mints and hosted paid events onto prospect hosts.
 *
 * `mints` maps a source host → its mint rows. `slug → host` links each `hosted:<slug>` event to that host, and
 * only events with a payer address outside `ownWallets` count. Every host gets a row, so the three states are
 * always explicit and an unreadable source is `unknown`, never a zero or "never minted".
 */
export function buildHostConversions(input: BuildHostConversionsInput): Map<string, HostConversion> {
  const hosts = [...new Set(input.hosts.map(normaliseHost).filter(Boolean))];
  const wanted = new Set(hosts);
  const ownWallets = input.ownWallets ?? OWN_WALLET_SET;
  const probes = input.probes ?? new Map<string, EndpointProbeResult>();

  const mintsByHost = new Map<string, MintRequestLike[]>();
  const slugToHost = new Map<string, string>();
  if (input.mints !== null) {
    for (const mint of input.mints) {
      const host = mintHost(mint);
      if (!host) continue;
      if (wanted.has(host)) {
        const rows = mintsByHost.get(host) ?? [];
        rows.push(mint);
        mintsByHost.set(host, rows);
      }
      const slug = (mint.endpoint_slug ?? "").trim().toLowerCase();
      if (slug && wanted.has(host)) slugToHost.set(slug, host);
    }
  }

  const callsByHost = new Map<string, { count: number; latest: string | null }>();
  if (input.events !== null && input.mints !== null) {
    for (const event of input.events) {
      const decision = (event.decision ?? "").trim().toLowerCase();
      if (decision && decision !== "settled" && decision !== "pay") continue;
      const slug = slugFromHostedTool(event.tool);
      if (!slug) continue;
      const host = slugToHost.get(slug);
      if (!host) continue;
      if (!isExternalPayer(event.payer, ownWallets)) continue;
      const current = callsByHost.get(host) ?? { count: 0, latest: null };
      current.count += 1;
      const at = event.ts ? Date.parse(event.ts) : Number.NaN;
      if (Number.isFinite(at)) {
        if (!current.latest || at > Date.parse(current.latest)) current.latest = new Date(at).toISOString();
      }
      callsByHost.set(host, current);
    }
  }

  const result = new Map<string, HostConversion>();
  for (const host of hosts) {
    if (input.mints === null) {
      result.set(host, unknownHostConversion(host));
      continue;
    }

    const hostMints = mintsByHost.get(host) ?? [];
    if (hostMints.length === 0) {
      result.set(host, {
        host,
        state: "never_minted",
        minted: false,
        mint_kind: null,
        minted_at: null,
        mint_count: 0,
        endpoint_url: null,
        endpoint_probe: "not_minted",
        endpoint_status: null,
        external_paid_calls: input.events === null ? null : 0,
        last_external_call: null,
      });
      continue;
    }

    const latest = newestMint(hostMints);
    const kind = mintKind(latest);
    const endpointUrls = hostMints
      .map((mint) => (mint.endpoint_url ?? "").trim())
      .filter((url) => url !== "");
    const liveUrl = endpointUrls.find((url) => probes.get(url)?.state === "live") ?? null;
    const reachableUrl =
      [...endpointUrls].reverse().find((url) => probes.has(url)) ?? endpointUrls[endpointUrls.length - 1] ?? null;
    const chosenUrl = liveUrl ?? reachableUrl;
    const chosenProbe = chosenUrl ? probes.get(chosenUrl) : undefined;
    const anyProbed = endpointUrls.some((url) => probes.has(url));
    const probeState: EndpointProbeState = !anyProbed
      ? "not_probed"
      : liveUrl
        ? "live"
        : "unreachable";

    const calls = callsByHost.get(host) ?? { count: 0, latest: null };
    const callsKnown = input.events !== null;
    const state: ConversionState = !callsKnown
      ? "unknown"
      : calls.count > 0
        ? "converted"
        : "minted_never_called";

    result.set(host, {
      host,
      state,
      minted: true,
      mint_kind: kind,
      minted_at: latest.created_at ?? null,
      mint_count: hostMints.length,
      endpoint_url: chosenUrl ?? endpointUrls[0] ?? null,
      endpoint_probe: probeState,
      endpoint_status: chosenProbe?.status ?? null,
      external_paid_calls: callsKnown ? calls.count : null,
      last_external_call: callsKnown ? calls.latest : null,
    });
  }
  return result;
}

export type ConversionReadReason = "not_configured" | "no_service_key" | "forbidden" | "unreachable" | "too_large";

export interface ConversionSummary {
  total: number;
  minted: number | null;
  minted_never_called: number | null;
  converted: number | null;
  wrapped: number | null;
  uploaded: number | null;
  live: number | null;
  external_paid_calls: number | null;
  last_external_call: string | null;
  mints_state: "ok" | ConversionReadReason;
  events_state: "ok" | ConversionReadReason;
  own_wallet_addresses: number;
  as_of: string;
}

export function summariseConversion(input: {
  hosts: readonly string[];
  byHost: ReadonlyMap<string, HostConversion>;
  mints_state: "ok" | ConversionReadReason;
  events_state: "ok" | ConversionReadReason;
  as_of: string;
  own_wallet_addresses?: number;
}): ConversionSummary {
  const hosts = [...new Set(input.hosts.map(normaliseHost).filter(Boolean))];
  const rows = hosts.map((host) => input.byHost.get(host)).filter((row): row is HostConversion => Boolean(row));
  const mintsKnown = input.mints_state === "ok";
  const eventsKnown = input.events_state === "ok";
  const callsKnown = mintsKnown && eventsKnown;

  const mintedRows = rows.filter((row) => row.minted === true);
  const convertedRows = callsKnown ? rows.filter((row) => row.state === "converted") : [];
  const last = callsKnown
    ? newestIso(rows.map((row) => row.last_external_call))
    : null;

  return {
    total: hosts.length,
    minted: mintsKnown ? mintedRows.length : null,
    minted_never_called: callsKnown ? rows.filter((row) => row.state === "minted_never_called").length : null,
    converted: callsKnown ? convertedRows.length : null,
    wrapped: mintsKnown ? mintedRows.filter((row) => row.mint_kind === "wrapped").length : null,
    uploaded: mintsKnown ? mintedRows.filter((row) => row.mint_kind === "uploaded").length : null,
    live: mintsKnown ? mintedRows.filter((row) => row.endpoint_probe === "live").length : null,
    external_paid_calls: callsKnown
      ? rows.reduce((sum, row) => sum + (row.external_paid_calls ?? 0), 0)
      : null,
    last_external_call: last,
    mints_state: input.mints_state,
    events_state: input.events_state,
    own_wallet_addresses: input.own_wallet_addresses ?? OWN_WALLET_ADDRESSES.length,
    as_of: input.as_of,
  };
}

export function conversionFailureText(reason: ConversionReadReason): string {
  switch (reason) {
    case "not_configured":
      return "the source is not configured on this deployment";
    case "no_service_key":
      return "the source needs a service key the Worker does not have";
    case "forbidden":
      return "the source refused the read (401/403)";
    case "unreachable":
      return "the source did not answer";
    case "too_large":
      return "the read exceeded its row cap";
  }
}

/** Human-readable sentence for a failed conversion source, used once above the table. */
export function conversionSourceSentence(summary: ConversionSummary): string | null {
  if (summary.mints_state !== "ok") return `Minted endpoints were not read: ${conversionFailureText(summary.mints_state)}.`;
  if (summary.events_state !== "ok") {
    return `External paid calls were not read: ${conversionFailureText(summary.events_state)}.`;
  }
  return null;
}

/** The mint cell: never minted, minted but never called, or converted — never collapsed into one label. */
export function describeMintState(row: HostConversion): string {
  switch (row.state) {
    case "never_minted":
      return "never minted";
    case "minted_never_called":
      return `minted · ${row.mint_kind ?? "wrapped"} · never called`;
    case "converted":
      return `minted · ${row.mint_kind ?? "wrapped"} · converted`;
    case "unknown":
      return row.minted === true ? `minted · ${row.mint_kind ?? "wrapped"} · calls not read` : "mint state not read";
  }
}

export function describeEndpointProbe(row: HostConversion): string {
  switch (row.endpoint_probe) {
    case "live":
      return "live · 402";
    case "unreachable":
      return row.endpoint_status !== null ? `unreachable · HTTP ${row.endpoint_status}` : "unreachable";
    case "not_probed":
      return "not probed";
    case "not_minted":
      return "—";
    case "unknown":
      return "not read";
  }
}

export function formatConversionTimestamp(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const text = new Date(ms).toISOString();
  return `${text.slice(0, 10)} ${text.slice(11, 16)} UTC`;
}
