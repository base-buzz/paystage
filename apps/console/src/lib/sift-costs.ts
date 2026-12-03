/**
 * Costs for the private Sift dashboard (#668): Supabase and Cloudflare R2 usage against their
 * free-tier limits.
 *
 * The rules this module exists to keep:
 *
 *  - **Free tiers only.** No plan is read, changed or upgraded, and there is no billing page here.
 *  - **A missing credential is `unknown`, not an estimate.** The app holds a Supabase service key
 *    and (on some deployments) a Cloudflare API token, but neither is a usage credential: Supabase
 *    usage needs a Management API personal access token, and R2 usage needs an account analytics
 *    token. When those names are absent the page says so instead of drawing a plausible number.
 *  - **Every limit names its plan, value, URL and read date.** A limit recalled from memory is not
 *    a limit; it is a rumour with a number in it.
 *  - **A snapshot is labelled a snapshot.** R2 storage is the latest daily point. The free allowance
 *    is GB-months, so the page does not call that point a monthly average.
 *
 * Both reads are server-side only. Neither token is ever returned to the browser.
 */

export const SUPABASE_PRICING_URL = "https://supabase.com/pricing";
export const R2_PRICING_URL = "https://developers.cloudflare.com/r2/pricing/";
/** The date the limit sentences below were read from the pages above. */
export const LIMIT_READ_ON = "2026-12-03";

/** The plan this dashboard is on. Free, by decision, and not something the page can change. */
export const SUPABASE_PLAN = "Free";
export const R2_PLAN = "Free tier";

/** Free plan: "500 MB database size", "1 GB file storage" (supabase.com/pricing, read 2026-12-03). */
export const SUPABASE_DATABASE_LIMIT_BYTES = 500_000_000;
export const SUPABASE_STORAGE_LIMIT_BYTES = 1_000_000_000;

/** Free tier: "10 GB-month / month" Standard storage, 1M Class A, 10M Class B (R2 pricing, read 2026-12-03). */
export const R2_STORAGE_LIMIT_BYTES = 10_000_000_000;
export const R2_CLASS_A_LIMIT = 1_000_000;
export const R2_CLASS_B_LIMIT = 10_000_000;

export type UsageUnit = "bytes" | "requests";

export type UsageReading =
  | { state: "measured"; value: number; unit: UsageUnit; observedAt: string }
  | { state: "unknown"; missing: string[]; reason: string };

export type CostMetric = {
  id: string;
  label: string;
  usage: UsageReading;
  limit: number;
  limitLabel: string;
  limitSource: string;
  note?: string;
};

export type CostSection = {
  provider: "Supabase" | "Cloudflare R2";
  plan: string;
  sourceUrl: string;
  readOn: string;
  state: "measured" | "partial" | "unknown";
  metrics: CostMetric[];
  missing: string[];
  reason?: string;
};

export type CostReport = {
  readAt: string;
  supabase: CostSection;
  r2: CostSection;
};

const SUPABASE_LIMIT_SOURCE = `Free plan, "500 MB database size" / "1 GB file storage" (${SUPABASE_PRICING_URL}, read ${LIMIT_READ_ON})`;
const R2_STORAGE_SOURCE = `Free tier, "10 GB-month / month" Standard storage (${R2_PRICING_URL}, read ${LIMIT_READ_ON})`;
const R2_CLASS_A_SOURCE = `Free tier, "1 million requests / month" Class A (${R2_PRICING_URL}, read ${LIMIT_READ_ON})`;
const R2_CLASS_B_SOURCE = `Free tier, "10 million requests / month" Class B (${R2_PRICING_URL}, read ${LIMIT_READ_ON})`;

function unknown(
  reason: string,
  missing: string[],
  unit: UsageUnit,
): UsageReading {
  return { state: "unknown", missing, reason };
}

function allUnknown(section: Omit<CostSection, "state">, unit: UsageUnit): CostSection {
  return {
    ...section,
    metrics: section.metrics.map((metric) => ({ ...metric, usage: unknown(section.reason ?? "usage unknown", section.missing, unit) })),
    state: "unknown",
  };
}

function sectionState(metrics: CostMetric[]): CostSection["state"] {
  const measured = metrics.filter((metric) => metric.usage.state === "measured").length;
  if (measured === metrics.length) return "measured";
  if (measured === 0) return "unknown";
  return "partial";
}

function envName(value: string | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed === "" ? null : trimmed;
}

function byteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function supabaseSection(
  metrics: CostMetric[],
  missing: string[],
  reason?: string,
): CostSection {
  const section: Omit<CostSection, "state"> = {
    provider: "Supabase",
    plan: SUPABASE_PLAN,
    sourceUrl: SUPABASE_PRICING_URL,
    readOn: LIMIT_READ_ON,
    metrics,
    missing,
    ...(reason ? { reason } : {}),
  };
  return missing.length > 0 || reason ? allUnknown(section, "bytes") : { ...section, state: sectionState(metrics) };
}

function r2Section(metrics: CostMetric[], missing: string[], reason?: string): CostSection {
  const section: Omit<CostSection, "state"> = {
    provider: "Cloudflare R2",
    plan: R2_PLAN,
    sourceUrl: R2_PRICING_URL,
    readOn: LIMIT_READ_ON,
    metrics,
    missing,
    ...(reason ? { reason } : {}),
  };
  if (missing.length > 0 || reason) {
    const unknownSection = allUnknown(section, "bytes");
    return {
      ...unknownSection,
      // The section mixes bytes and requests; rebuild each metric's unit from its id.
      metrics: unknownSection.metrics.map((metric) => ({
        ...metric,
        usage: unknown(
          section.reason ?? "usage unknown",
          section.missing,
          metric.id.includes("operations") ? "requests" : "bytes",
        ),
      })),
    };
  }
  return { ...section, state: sectionState(metrics) };
}

function baseSupabaseMetrics(): CostMetric[] {
  return [
    {
      id: "supabase.database_bytes",
      label: "Database size",
      usage: unknown("unread", [], "bytes"),
      limit: SUPABASE_DATABASE_LIMIT_BYTES,
      limitLabel: "500 MB",
      limitSource: SUPABASE_LIMIT_SOURCE,
    },
    {
      id: "supabase.storage_bytes",
      label: "File storage",
      usage: unknown("unread", [], "bytes"),
      limit: SUPABASE_STORAGE_LIMIT_BYTES,
      limitLabel: "1 GB",
      limitSource: SUPABASE_LIMIT_SOURCE,
    },
  ];
}

function baseR2Metrics(): CostMetric[] {
  return [
    {
      id: "r2.storage_bytes",
      label: "Stored bytes (latest daily point)",
      usage: unknown("unread", [], "bytes"),
      limit: R2_STORAGE_LIMIT_BYTES,
      limitLabel: "10 GB-month",
      limitSource: R2_STORAGE_SOURCE,
      note:
        "The free allowance is measured in GB-months; this figure is the latest daily stored-bytes point, not a monthly average.",
    },
    {
      id: "r2.class_a_operations",
      label: "Class A operations (month to date)",
      usage: unknown("unread", [], "requests"),
      limit: R2_CLASS_A_LIMIT,
      limitLabel: "1M requests / month",
      limitSource: R2_CLASS_A_SOURCE,
    },
    {
      id: "r2.class_b_operations",
      label: "Class B operations (month to date)",
      usage: unknown("unread", [], "requests"),
      limit: R2_CLASS_B_LIMIT,
      limitLabel: "10M requests / month",
      limitSource: R2_CLASS_B_SOURCE,
    },
  ];
}

function monthStart(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0)).toISOString();
}

const SUPABASE_USAGE_SQL = [
  "select pg_database_size(current_database()) as database_bytes,",
  "coalesce((select sum((metadata->>'size')::bigint) from storage.objects), 0) as storage_bytes",
].join(" ");

async function readSupabase(
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  now: Date,
): Promise<CostSection> {
  const token = envName(env.SUPABASE_ACCESS_TOKEN);
  const ref = envName(env.SIFT_SUPABASE_PROJECT_REF);
  const missing: string[] = [];
  if (!token) missing.push("SUPABASE_ACCESS_TOKEN");
  if (!ref) missing.push("SIFT_SUPABASE_PROJECT_REF");

  if (missing.length > 0) {
    return supabaseSection(
      baseSupabaseMetrics(),
      missing,
      `this deployment holds no Supabase Management API credential (missing ${missing.join(", ")}), so the usage API cannot be read`,
    );
  }

  try {
    const res = await fetchImpl(`https://api.supabase.com/v1/projects/${encodeURIComponent(ref!)}/database/query`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ query: SUPABASE_USAGE_SQL }),
      cache: "no-store",
    });
    if (!res.ok) {
      return supabaseSection(
        baseSupabaseMetrics(),
        [],
        `the Supabase Management API refused the usage read (HTTP ${res.status}); the token may be missing the project's Database read permission`,
      );
    }

    const body = (await res.json()) as unknown;
    const row = Array.isArray(body) ? (body[0] as Record<string, unknown> | undefined) : undefined;
    const databaseBytes = byteNumber(row?.database_bytes);
    const storageBytes = byteNumber(row?.storage_bytes);
    const observedAt = now.toISOString();
    const missingFields: string[] = [];
    if (databaseBytes === null) missingFields.push("database_bytes");
    if (storageBytes === null) missingFields.push("storage_bytes");

    if (missingFields.length > 0) {
      return supabaseSection(
        baseSupabaseMetrics(),
        [],
        `the Supabase usage query returned no readable ${missingFields.join(" or ")}; this is not a zero`,
      );
    }

    const metrics = baseSupabaseMetrics().map((metric) => {
      const value = metric.id === "supabase.database_bytes" ? databaseBytes! : storageBytes!;
      return {
        ...metric,
        usage: { state: "measured" as const, value, unit: "bytes" as const, observedAt },
      };
    });
    return supabaseSection(metrics, []);
  } catch (error) {
    const message = error instanceof Error ? error.message : "network failure";
    return supabaseSection(
      baseSupabaseMetrics(),
      [],
      `the Supabase usage API could not be reached (${message}); no figure was invented`,
    );
  }
}

/** The published Class A / Class B split. An action type not listed here is counted separately, never guessed into a bucket. */
const CLASS_A_ACTIONS = new Set([
  "ListBuckets",
  "PutBucket",
  "ListObjects",
  "PutObject",
  "CopyObject",
  "CompleteMultipartUpload",
  "CreateMultipartUpload",
  "LifecycleStorageTierTransition",
  "ListMultipartUploads",
  "UploadPart",
  "UploadPartCopy",
  "ListParts",
  "PutBucketEncryption",
  "PutBucketCors",
  "PutBucketLifecycleConfiguration",
]);

const CLASS_B_ACTIONS = new Set([
  "HeadBucket",
  "HeadObject",
  "GetObject",
  "UsageSummary",
  "GetBucketEncryption",
  "GetBucketLocation",
  "GetBucketCors",
  "GetBucketLifecycleConfiguration",
]);

const R2_USAGE_QUERY = `
query SiftUsage($accountTag: String!, $startDate: Time!, $endDate: Time!, $bucketName: String!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      r2StorageAdaptiveGroups(
        limit: 1
        filter: { datetime_geq: $startDate, datetime_leq: $endDate, bucketName: $bucketName }
        orderBy: [datetime_DESC]
      ) {
        max { payloadSize objectCount }
        dimensions { datetime }
      }
      r2OperationsAdaptiveGroups(
        limit: 1000
        filter: { datetime_geq: $startDate, datetime_leq: $endDate, bucketName: $bucketName }
      ) {
        sum { requests }
        dimensions { actionType }
      }
    }
  }
}`.trim();

async function readR2(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch, now: Date): Promise<CostSection> {
  const token = envName(env.CLOUDFLARE_API_TOKEN);
  const account = envName(env.CLOUDFLARE_ACCOUNT_ID);
  const bucket = envName(env.SIFT_R2_BUCKET);
  const missing: string[] = [];
  if (!token) missing.push("CLOUDFLARE_API_TOKEN");
  if (!account) missing.push("CLOUDFLARE_ACCOUNT_ID");
  if (!bucket) missing.push("SIFT_R2_BUCKET");

  if (missing.length > 0) {
    return r2Section(
      baseR2Metrics(),
      missing,
      `this deployment holds no Cloudflare analytics credential (missing ${missing.join(", ")}), so the R2 usage API cannot be read`,
    );
  }

  try {
    const res = await fetchImpl("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        query: R2_USAGE_QUERY,
        variables: {
          accountTag: account,
          startDate: monthStart(now),
          endDate: now.toISOString(),
          bucketName: bucket,
        },
      }),
      cache: "no-store",
    });
    if (!res.ok) {
      return r2Section(
        baseR2Metrics(),
        [],
        `the Cloudflare GraphQL API refused the R2 usage read (HTTP ${res.status}); the token may lack Account Analytics Read`,
      );
    }

    const body = (await res.json()) as {
      data?: {
        viewer?: {
          accounts?: Array<{
            r2StorageAdaptiveGroups?: Array<{ max?: { payloadSize?: number; objectCount?: number }; dimensions?: { datetime?: string } }>;
            r2OperationsAdaptiveGroups?: Array<{ sum?: { requests?: number }; dimensions?: { actionType?: string } }>;
          }>;
        };
      };
      errors?: Array<{ message?: string }>;
    };

    if (body.errors && body.errors.length > 0) {
      const first = body.errors[0]?.message ?? "unknown GraphQL error";
      return r2Section(baseR2Metrics(), [], `Cloudflare returned a GraphQL error: ${first}`);
    }

    const accountData = body.data?.viewer?.accounts?.[0];
    if (!accountData) {
      return r2Section(baseR2Metrics(), [], "the Cloudflare response carried no account for this account id");
    }

    const storage = accountData.r2StorageAdaptiveGroups?.[0];
    const storageBytes = byteNumber(storage?.max?.payloadSize);
    const observedAt = storage?.dimensions?.datetime ?? now.toISOString();

    const operations = accountData.r2OperationsAdaptiveGroups ?? [];
    if (operations.length === 0) {
      return r2Section(
        baseR2Metrics(),
        [],
        "the R2 operations dataset returned no rows for this bucket this month; that is not a measured zero",
      );
    }

    let classA = 0;
    let classB = 0;
    const unclassified = new Set<string>();
    for (const group of operations) {
      const action = group.dimensions?.actionType ?? "";
      const requests = typeof group.sum?.requests === "number" && Number.isFinite(group.sum.requests) ? group.sum.requests : 0;
      if (CLASS_A_ACTIONS.has(action)) classA += requests;
      else if (CLASS_B_ACTIONS.has(action)) classB += requests;
      else unclassified.add(action || "(no action type)");
    }

    const metrics = baseR2Metrics().map((metric) => {
      if (metric.id === "r2.storage_bytes") {
        return {
          ...metric,
          usage:
            storageBytes === null
              ? unknown("the storage dataset returned no readable payload size", [], "bytes")
              : { state: "measured" as const, value: storageBytes, unit: "bytes" as const, observedAt },
        };
      }
      const value = metric.id === "r2.class_a_operations" ? classA : classB;
      return {
        ...metric,
        note:
          unclassified.size > 0
            ? `Excludes ${[...unclassified].join(", ")}, whose published Class A/B classification is not in this page's list; the total is a floor, not the whole month.`
            : metric.note,
        usage: { state: "measured" as const, value, unit: "requests" as const, observedAt: now.toISOString() },
      };
    });

    return r2Section(metrics, []);
  } catch (error) {
    const message = error instanceof Error ? error.message : "network failure";
    return r2Section(baseR2Metrics(), [], `the Cloudflare usage API could not be reached (${message}); no figure was invented`);
  }
}

/**
 * Read both providers. Every failure is a named `unknown`, never a zero and never a cached value.
 * Tests pass a stub `fetchImpl`; production uses the platform fetch.
 */
export async function readCosts(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<CostReport> {
  const [supabase, r2] = await Promise.all([
    readSupabase(env, fetchImpl, now),
    readR2(env, fetchImpl, now),
  ]);
  return { readAt: now.toISOString(), supabase, r2 };
}

/** Bytes -> a short decimal figure. No binary/decimal sleight of hand: the limit is labelled in the same unit. */
export function formatBytes(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1_000).toFixed(1)} kB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function percentOfLimit(value: number, limit: number): number {
  return limit === 0 ? 0 : (value / limit) * 100;
}
