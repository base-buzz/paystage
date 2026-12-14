import "server-only";

/**
 * The data path behind `/admin/packages` (#1113).
 *
 * One PostgREST read of `public.events` filtered to rows that carry a `client_package`, then the pure
 * aggregation in `packages.ts`. No committed snapshot: the question is about what arrived this week, and a
 * snapshot would answer what arrived when it was generated.
 *
 * The npm read is separate and deliberately allowed to fail independently. A package with no calls and a
 * package whose downloads could not be read are different states; both are rendered, neither is a zero.
 */
import {
  NPM_CI_FLOOR_PER_WEEK,
  PUBLISHED_PACKAGES,
  buildPackageCallView,
  type PackageCallEvent,
  type PackageCallView,
} from "./packages";
import { selectRowsStrict } from "./supabase";

/**
 * The read is bounded. Package-attributed calls are rare by definition (0 of 13 packages at the time this
 * page was built), so 20,000 rows is years of headroom; if it is ever hit, the page says the earliest call
 * is only the earliest row fetched rather than pretending the set is complete.
 */
export const PACKAGE_EVENT_LIMIT = 20_000;

export type PackageEventRow = PackageCallEvent & { id?: string };

export type PackageCallRead =
  | { ok: true; view: PackageCallView }
  | {
      ok: false;
      reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable";
      view: PackageCallView;
    };

export type NpmDownload =
  | { state: "measured"; week: number; aboveFloor: number }
  | { state: "unknown"; reason: "not_requested" | "unreachable" | "malformed" };

export type NpmDownloadMap = Readonly<Record<string, NpmDownload>>;

const EVENT_SELECT =
  "id,ts,client_package,client_version,source,caller_provenance,decision,reason_codes,payer";

export function packagesFixturesEnabled(): boolean {
  // Same production guard as `adminFixtureMode()` in admin-fixtures.ts: a deploy must never render
  // invented calls, even if ADMIN_FIXTURES was set by mistake.
  return process.env.NODE_ENV !== "production" && process.env.ADMIN_FIXTURES === "1";
}

/**
 * Deterministic fixture rows for `ADMIN_FIXTURES=1`.
 *
 * Three states side by side so a screenshot cannot be read as production data: an external call (mcp),
 * our own traffic only (preflight, x402-guarded-client) and no attributed call at all (ai-sdk, channel).
 * The external rows use `unknown-agent` on purpose: that is the label an ordinary caller gets, and the
 * page must count it.
 */
export function packageFixtures(now = new Date()): PackageEventRow[] {
  const day = 86_400_000;
  const at = (daysAgo: number, hour = 0) => new Date(now.getTime() - daysAgo * day + hour * 3_600_000).toISOString();
  return [
    {
      id: "fixture-1",
      ts: at(1),
      client_package: "@paystage/mcp",
      client_version: "0.8.19",
      source: "unknown-agent",
      caller_provenance: "unknown",
      decision: "pay",
      reason_codes: [],
      payer: "0x1111111111111111111111111111111111111111",
    },
    {
      id: "fixture-2",
      ts: at(0),
      client_package: "@paystage/mcp",
      client_version: "0.8.19",
      source: "unknown-agent",
      caller_provenance: "unknown",
      decision: "do_not_pay",
      reason_codes: ["amount 1.00 USDC exceeds max_amount 0.05 USDC"],
      payer: "0x1111111111111111111111111111111111111111",
    },
    {
      id: "fixture-3",
      ts: at(2),
      client_package: "@paystage/preflight",
      client_version: "0.6.2",
      source: "our-probe",
      caller_provenance: "own-probe",
      decision: "pay",
      reason_codes: [],
      payer: null,
    },
    {
      id: "fixture-4",
      ts: at(3),
      client_package: "@paystage/x402-guard",
      client_version: "0.5.1",
      source: "unknown-agent",
      caller_provenance: "unknown",
      decision: "do_not_pay",
      reason_codes: ["payTo not in allowed_pay_to"],
      payer: "0x2222222222222222222222222222222222222222",
    },
    {
      id: "fixture-5",
      ts: at(4),
      client_package: "@paystage/policy",
      client_version: "0.4.1",
      source: "operator-agent",
      caller_provenance: "unknown",
      decision: "pay",
      reason_codes: [],
      payer: null,
    },
    {
      id: "fixture-6",
      ts: at(5),
      client_package: "@paystage/x402-guarded-client",
      client_version: "0.1.0",
      source: "dev-loadgen",
      caller_provenance: "own-loadgen",
      decision: "pay",
      reason_codes: [],
      payer: null,
    },
    // An older call outside the 7-day window: the counts must not include it, but "earliest" must.
    {
      id: "fixture-7",
      ts: at(30),
      client_package: "@paystage/velocity",
      client_version: "0.2.4",
      source: "unknown-agent",
      caller_provenance: "unknown",
      decision: "pay",
      reason_codes: [],
      payer: "0x3333333333333333333333333333333333333333",
    },
  ];
}

export async function readPackageCalls(
  options: { now?: Date; fixture?: boolean } = {},
): Promise<PackageCallRead> {
  const now = options.now ?? new Date();
  const fixture = options.fixture ?? packagesFixturesEnabled();

  if (fixture) {
    // The totals come from the same rows the table renders. They used to be hand-written beside the
    // fixture (and said 4 external calls where the 7-day window held 3); a summary that disagrees with
    // its own rows is worse than no summary.
    return { ok: true, view: buildPackageCallView(packageFixtures(now), { now }) };
  }

  const result = await selectRowsStrict<PackageEventRow>(
    "events",
    `select=${EVENT_SELECT}&client_package=not.is.null&order=ts.desc&limit=${PACKAGE_EVENT_LIMIT}`,
  );

  if (!result.ok) {
    // The rows still exist — 13 of them — but every measurement is unreadable. The page renders
    // `unknown`, never a zero and never `never`, because this is a failed read, not a quiet week.
    return { ok: false, reason: result.reason, view: buildPackageCallView([], { now }) };
  }

  const view = buildPackageCallView(result.rows, { now });
  return { ok: true, view: { ...view, truncated: result.rows.length >= PACKAGE_EVENT_LIMIT } };
}

function npmUrl(name: string): string {
  // npm's endpoint wants the scope slash encoded and accepts the `@`; this is the spelling its own docs use.
  return `https://api.npmjs.org/downloads/point/last-week/${name.replace("/", "%2F")}`;
}

/**
 * Read npm's last-week tarball count for one package.
 *
 * This is deliberately a *liveness* number beside the calls, not a ranking: it includes our own CI, and
 * the page subtracts the measured floor. A failed request is `unknown` with its reason, never 0.
 */
export async function readNpmDownload(name: string): Promise<NpmDownload> {
  try {
    const res = await fetch(npmUrl(name), {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
      // A deployment refresh once an hour is enough for a weekly figure and keeps the page fast.
      next: { revalidate: 3_600 },
    });
    if (!res.ok) return { state: "unknown", reason: "unreachable" };
    const body: unknown = await res.json();
    const downloads = (body as { downloads?: unknown } | null)?.downloads;
    if (typeof downloads !== "number" || !Number.isFinite(downloads) || downloads < 0) {
      return { state: "unknown", reason: "malformed" };
    }
    return {
      state: "measured",
      week: downloads,
      aboveFloor: Math.max(0, downloads - NPM_CI_FLOOR_PER_WEEK),
    };
  } catch {
    return { state: "unknown", reason: "unreachable" };
  }
}

/** The fixture npm numbers, chosen to exercise above, at and below the floor. */
const FIXTURE_DOWNLOADS: Readonly<Record<string, number>> = {
  "@paystage/mcp": 2_249,
  "@paystage/preflight": 1_420,
  "@paystage/x402-guard": 1_190,
  "@paystage/policy": 980,
};

export async function readNpmDownloads(
  packages: readonly string[] = PUBLISHED_PACKAGES,
  options: { fixture?: boolean } = {},
): Promise<NpmDownloadMap> {
  const fixture = options.fixture ?? packagesFixturesEnabled();
  if (fixture) {
    const out: Record<string, NpmDownload> = {};
    for (const name of packages) {
      // Every published package gets a fixture number. Leaving some undefined rendered nine
      // published packages as "unknown — not in the published set", which was both wrong and
      // unlike production, where every published package is requested.
      const week = FIXTURE_DOWNLOADS[name] ?? NPM_CI_FLOOR_PER_WEEK;
      out[name] = { state: "measured", week, aboveFloor: Math.max(0, week - NPM_CI_FLOOR_PER_WEEK) };
    }
    return out;
  }

  const entries = await Promise.all(
    packages.map(async (name) => [name, await readNpmDownload(name)] as const),
  );
  return Object.fromEntries(entries);
}
