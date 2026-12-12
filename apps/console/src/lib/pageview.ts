/**
 * First-party page-view recording for the landing pages (#407, #991).
 *
 * The question this answers is "who visits `/`, are they agents, and **which of our properties sent them**?" — so
 * the only thing it stores about the caller is a **class** derived from the user-agent string, plus two URLs. The
 * raw UA is never written, never logged, and never returned: it is read in memory, classified, and dropped.
 * **Still dropped: no cookie, no IP, no identifier, no query string, no third-party script.**
 *
 * `referrer` and `destination` are stored **now, and were not before** (#991). The board could already say which
 * listing token (`?from=`) brought someone, but not whether `paystage.xyz` sent them on to `402board.com` — the
 * cross-property question in `docs/plan/property-value.md` §3. One event that carries both URLs is what answers it:
 * the destination host is the property landed on, the referrer host is the property that sent them, and no visitor
 * id is needed because the arrival itself is the edge. Both columns are nullable; a missing pair stores `null`.
 *
 * The URLs are canonicalised by `parsePageviewUrl` (#991): `https://host/path` only, our own hosts only, capped at
 * 500 characters, **query string and fragment removed**. A hostile value rejects the whole event exactly like a bad
 * path — no row, no error surfaced.
 *
 * The `events` table is the project's public event log. A page view is written as
 * `source='landing'`, `tool='view'`, `decision='view'` with the UA class in `caller_provenance`.
 *
 * `path` is accepted and validated, but **still not stored as its own column**: the URL the visitor landed on is
 * stored in `destination`, so `path` remains a request-shape guard rather than evidence of a URL. Per-path counts
 * read `destination`, not `request_id`.
 */
import "server-only";

import { parsePageviewUrl } from "@/lib/pageview-contract";

export type PageviewClass = "agent" | "browser" | "crawler" | "unknown";

/**
 * Search/index robots and AI training crawlers. Checked first: their UAs often contain `Mozilla/5.0` and
 * `AppleWebKit`, so a browser test that ran first would misfile them.
 */
const CRAWLER_UA =
  /googlebot|google-inspectiontool|bingbot|bingpreview|duckduckbot|yandexbot|baiduspider|applebot|gptbot|claudebot|perplexitybot|ccbot|bytespider|petalbot|semrushbot|ahrefsbot|mj12bot|dotbot|seznambot|facebookexternalhit|slurp|crawler|spider|\bbot\b/i;

/**
 * Programmatic clients that are not indexers: AI assistants fetching on a user's behalf, automation
 * frameworks, and the HTTP libraries a script talks through. `HeadlessChrome` lands here rather than in
 * `browser` because a browser engine under programmatic control is not a person.
 */
const AGENT_UA =
  /chatgpt-user|claude-user|anthropic-ai|cohere-ai|perplexity-user|meta-externalagent|oai-searchbot|headlesschrome|\bcurl\/|\bwget\/|python-requests|python-urllib|aiohttp|\bhttpx\b|node-fetch|undici|axios|go-http-client|okhttp|java\/\d|libwww|httpclient|ruby\/\d|php\/\d|postmanruntime|insomnia/i;

/** A real browser engine, which is the only class that can be a person reading the page. */
const BROWSER_UA = /mozilla\/5\.0.*(applewebkit|gecko\/|firefox\/|chrome\/|safari\/|edg\/|opr\/|trident\/)/i;

/**
 * Classify a user-agent string into one of four classes.
 *
 * `unknown` is the honest default: a missing, empty or unrecognised UA is not evidence of a human, an agent or
 * a crawler. It is also the class that must grow if a new client appears, which is how the share stays honest.
 */
export function classifyUserAgent(userAgent: string | null | undefined): PageviewClass {
  if (typeof userAgent !== "string" || userAgent.trim() === "") return "unknown";
  if (CRAWLER_UA.test(userAgent)) return "crawler";
  if (AGENT_UA.test(userAgent)) return "agent";
  if (BROWSER_UA.test(userAgent)) return "browser";
  return "unknown";
}

const MAX_PATH_LENGTH = 200;

/**
 * A path is valid when it is a same-origin absolute path: starts with one `/`, is not protocol-relative
 * (`//evil.example`), carries no control characters, and is at most 200 characters.
 *
 * `http://…` and `javascript:…` fail the same first test. This is what stops the endpoint being used as an
 * open logger or a redirect primitive; an invalid path means no row at all.
 */
export function isValidPageviewPath(path: unknown): path is string {
  if (typeof path !== "string") return false;
  if (path.length === 0 || path.length > MAX_PATH_LENGTH) return false;
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) return false;
  return true;
}

export interface PageviewInput {
  path: unknown;
  /** The page that sent the visitor. Optional and nullable; validated by `parsePageviewUrl`. */
  referrer?: unknown;
  /** The page the visitor landed on. Optional and nullable; validated by `parsePageviewUrl`. */
  destination?: unknown;
  userAgent: string | null | undefined;
  /** Host of the request that carried the beacon, so a page always counts its own origin as valid. */
  selfHost?: string | null;
}

interface PageviewEnv {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

/**
 * Write one page-view row. Returns `true` when the row was accepted, `false` for every other outcome.
 *
 * It **never throws** and never logs: a bad path, a bad referrer/destination, a missing service key, a network
 * failure or a 4xx from PostgREST all end the same way — no row, no error surfaced to the page. A tracking call
 * that can break the site is worse than no tracking.
 */
export async function recordPageview(
  input: PageviewInput,
  env: PageviewEnv = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  },
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    if (!isValidPageviewPath(input.path)) return false;

    const referrer = parsePageviewUrl(input.referrer, input.selfHost);
    if (!referrer.ok) return false;
    const destination = parsePageviewUrl(input.destination, input.selfHost);
    if (!destination.ok) return false;

    const url = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    const key = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
    if (url === "" || key === "") return false;

    const base = url.replace(/\/+$/, "");
    const body = JSON.stringify({
      source: "landing",
      tool: "view",
      decision: "view",
      reason_codes: [],
      // `network` is NOT NULL on `public.events`. A page view happens on no chain, and saying so is more
      // honest than borrowing `eip155:8453` because the column requires a string.
      network: "none",
      channel: "landing",
      caller_provenance: classifyUserAgent(input.userAgent),
      // #991. Both columns are nullable; an event with neither still writes. No query string, cookie, IP or
      // identifier is added here — see `pageview-contract.ts` for the shape these values are allowed to take.
      referrer: referrer.url,
      destination: destination.url,
    });

    const res = await fetchImpl(`${base}/rest/v1/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: `Bearer ${key}`,
        Prefer: "return=minimal",
      },
      body,
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}
