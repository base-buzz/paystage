/**
 * First-party page-view recording for the landing page (#407).
 *
 * The question this answers is "who visits `/`, and are they agents?" — so the only thing it stores about the
 * caller is a **class** derived from the user-agent string. The raw UA is never written, never logged, and never
 * returned: it is read in memory, classified, and dropped. No cookie, no IP, no referrer, no identifier, no
 * third-party script.
 *
 * The `events` table is the project's public event log. A page view is written as
 * `source='landing'`, `tool='view'`, `decision='view'` with the UA class in `caller_provenance`.
 *
 * `path` is accepted and validated, but **not stored**: `public.events` has no path column (columns verified
 * against the live PostgREST schema on 2026-12-01). It stays a request-shape guard, not evidence of a URL. If a
 * later row needs per-path counts, that needs a column, not a reinterpretation of `request_id`.
 */
import "server-only";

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
  userAgent: string | null | undefined;
}

interface PageviewEnv {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

/**
 * Write one page-view row. Returns `true` when the row was accepted, `false` for every other outcome.
 *
 * It **never throws** and never logs: a bad path, a missing service key, a network failure or a 4xx from
 * PostgREST all end the same way — no row, no error surfaced to the page. A tracking call that can break the
 * site is worse than no tracking.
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
