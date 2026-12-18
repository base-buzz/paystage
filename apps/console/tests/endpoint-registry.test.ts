import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ENDPOINT_NAME_MAX,
  buildPublicRegistry,
  endpointKey,
  endpointRateLimitKey,
  endpointRegistrySchema,
  handleEndpointSubmission,
  resetEndpointRateLimit,
  validateSubmission,
  type RegistryEntry,
  type RegistryStore,
} from "@/lib/endpoint-registry";
import { readSubmissionBody } from "@/lib/endpoint-registry-http";
import { POST as postSubmission } from "@/app/api/endpoints/submit/route";
import { GET as getPublicRegistry } from "@/app/.well-known/paystage-endpoints.json/route";
import { GET as getSchema } from "@/app/api/endpoints/schema/route";

/**
 * #960's guards, one test per refusal. Every assertion is on the status code and the stable `error` name, so a
 * change that keeps the sentence but loses the code is red — a directory or a retry loop keys on the code.
 */
class MemoryStore implements RegistryStore {
  entries: RegistryEntry[] = [];

  constructor(seed: RegistryEntry[] = []) {
    this.entries = [...seed];
  }

  async list(): Promise<RegistryEntry[]> {
    return [...this.entries];
  }

  async append(entry: RegistryEntry): Promise<void> {
    this.entries.push(entry);
  }
}

const BASE = {
  url: "https://seller.example/api/weather",
  name: "Weather Now",
  price: "0.01",
  chain: "eip155:8453",
};

let unique = 0;
function submitUrl(): string {
  unique += 1;
  return `https://seller.example/api/weather-${unique}`;
}

async function submit(payload: Record<string, unknown>, store: RegistryStore | null = new MemoryStore()) {
  return handleEndpointSubmission({
    payload,
    sourceKey: `source-${++unique}`,
    store,
    now: new Date("2026-12-10T00:00:00.000Z"),
  });
}

beforeEach(() => {
  resetEndpointRateLimit();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("validation guards", () => {
  it("rejects http and accepts https", async () => {
    const http = await submit({ ...BASE, url: "http://seller.example/api/weather" });
    expect(http.status).toBe(400);
    expect((http.body as { error: string }).error).toBe("invalid_endpoint_url");

    const https = await submit({ ...BASE, url: "https://seller.example/api/weather-https" });
    expect(https.status).toBe(202);
  });

  it.each([
    "https://localhost/api",
    "https://127.0.0.1/api",
    "https://10.1.2.3/api",
    "https://192.168.1.5/api",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/api",
    "https://172.16.0.1/api",
  ])("rejects the private or loopback host %s", async (url) => {
    const result = await submit({ ...BASE, url });
    expect(result.status).toBe(400);
    expect((result.body as { error: string }).error).toBe("invalid_endpoint_url");
    expect((result.body as { field?: string }).field).toBe("url");
  });

  it.each(["0", "-1", "1.1234567", "abc", "1e3", "", "0.000000"])(
    "rejects the price %j",
    async (price) => {
      const result = await submit({ ...BASE, url: submitUrl(), price });
      expect(result.status).toBe(400);
      expect((result.body as { error: string }).error).toBe("invalid_endpoint_price");
      expect((result.body as { field?: string }).field).toBe("price");
    },
  );

  it("accepts a positive price with exactly six decimal places", async () => {
    const result = await submit({ ...BASE, url: submitUrl(), price: "0.000001" });
    expect(result.status).toBe(202);
  });

  it.each(["base", "eip155:", "EIP155:8453", "eip155:8453:extra", ""])(
    "rejects the chain %j",
    async (chain) => {
      const result = await submit({ ...BASE, url: submitUrl(), chain });
      expect(result.status).toBe(400);
      expect((result.body as { error: string }).error).toBe("invalid_endpoint_chain");
      expect((result.body as { field?: string }).field).toBe("chain");
    },
  );

  it("rejects a name over 80 characters and accepts exactly 80", async () => {
    const over = await submit({ ...BASE, url: submitUrl(), name: "a".repeat(ENDPOINT_NAME_MAX + 1) });
    expect(over.status).toBe(400);
    expect((over.body as { error: string }).error).toBe("invalid_endpoint_name");
    expect((over.body as { detail: string }).detail).toContain(String(ENDPOINT_NAME_MAX));

    const exact = await submit({ ...BASE, url: submitUrl(), name: "a".repeat(ENDPOINT_NAME_MAX) });
    expect(exact.status).toBe(202);
  });

  it("rejects an empty name and a name with a newline", async () => {
    for (const name of ["   ", "Weather\nNow"]) {
      const result = await submit({ ...BASE, url: submitUrl(), name });
      expect(result.status).toBe(400);
      expect((result.body as { error: string }).error).toBe("invalid_endpoint_name");
    }
  });

  it("rejects a body over the 8 KB cap before it validates anything", async () => {
    const request = new Request("https://paystage.xyz/api/endpoints/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...BASE, name: "a".repeat(9_000) }),
    });
    const read = await readSubmissionBody(request);
    expect(read.ok).toBe(false);
    if (!read.ok) {
      expect(read.problem.status).toBe(413);
      expect(read.problem.error).toBe("endpoint_submission_too_large");
    }
  });
});

describe("duplicate guard", () => {
  it("rejects a host+path that is already pending, ignoring query and a trailing slash", async () => {
    const store = new MemoryStore([
      {
        id: "existing",
        url: "https://seller.example/api/weather",
        name: "Weather Now",
        price: "0.01",
        chain: "eip155:8453",
        status: "pending",
        submittedAt: "2026-12-09T00:00:00.000Z",
      },
    ]);
    const result = await submit(
      { ...BASE, url: "https://seller.example/api/weather/?ref=directory" },
      store,
    );
    expect(result.status).toBe(409);
    expect((result.body as { error: string }).error).toBe("duplicate_endpoint");
    expect((result.body as { detail: string }).detail).toContain("pending");
    expect(store.entries).toHaveLength(1);
  });

  it("rejects a host+path that is already approved", async () => {
    const store = new MemoryStore([
      {
        id: "approved",
        url: "https://seller.example/api/weather",
        name: "Weather Now",
        price: "0.01",
        chain: "eip155:8453",
        status: "approved",
        submittedAt: "2026-12-09T00:00:00.000Z",
        approvedAt: "2026-12-09T12:00:00.000Z",
      },
    ]);
    const result = await submit(BASE, store);
    expect(result.status).toBe(409);
    expect((result.body as { detail: string }).detail).toContain("approved");
  });

  it("keys duplicates on host+path, not on the whole URL", () => {
    expect(endpointKey("https://Seller.Example/api/weather/?a=1")).toBe("seller.example/api/weather");
    expect(endpointKey("https://seller.example/api/weather")).toBe("seller.example/api/weather");
    expect(endpointKey("https://seller.example/other")).not.toBe("seller.example/api/weather");
  });
});

describe("rate limit", () => {
  it("allows five submissions per source and trips on the sixth", async () => {
    const store = new MemoryStore();
    const results = [];
    for (let i = 0; i < 6; i += 1) {
      results.push(
        await handleEndpointSubmission({
          payload: { ...BASE, url: `https://seller.example/api/rate-${i}` },
          sourceKey: "one-source",
          store,
          now: new Date(Date.parse("2026-12-10T00:00:00.000Z") + i * 1000),
        }),
      );
    }
    expect(results.slice(0, 5).map((result) => result.status)).toEqual([202, 202, 202, 202, 202]);
    expect(results[5].status).toBe(429);
    expect((results[5].body as { error: string }).error).toBe("endpoint_submission_rate_limited");
    expect((results[5].body as { retry_after_seconds: number }).retry_after_seconds).toBeGreaterThan(0);
    expect(results[5].headers["retry-after"]).toBe(
      String((results[5].body as { retry_after_seconds: number }).retry_after_seconds),
    );
    expect(store.entries).toHaveLength(5);
  });

  it("keys the limiter per source and never stores the raw address", async () => {
    const a = await endpointRateLimitKey(
      new Request("https://paystage.xyz/api/endpoints/submit", {
        headers: { "x-forwarded-for": "203.0.113.9, 70.41.3.18" },
      }),
    );
    const b = await endpointRateLimitKey(
      new Request("https://paystage.xyz/api/endpoints/submit", {
        headers: { "x-forwarded-for": "198.51.100.4" },
      }),
    );
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toContain("203.0.113.9");
  });
});

describe("pending is the default and approval is never a request field", () => {
  it("stores an accepted submission as pending with no approvedAt", async () => {
    const store = new MemoryStore();
    const result = await handleEndpointSubmission({
      payload: { ...BASE, status: "approved", approvedAt: "2026-12-10T00:00:00.000Z" },
      sourceKey: "new-source",
      store,
      now: new Date("2026-12-10T00:00:00.000Z"),
    });
    expect(result.status).toBe(202);
    expect(store.entries).toHaveLength(1);
    expect(store.entries[0].status).toBe("pending");
    expect(store.entries[0].approvedAt).toBeUndefined();
    expect((result.body as { status: string }).status).toBe("pending");
  });

  it("answers 501, not a silent accept, when there is no writable store", async () => {
    const result = await submit(BASE, null);
    expect(result.status).toBe(501);
    expect((result.body as { error: string }).error).toBe("endpoint_registry_not_configured");
    expect((result.body as { detail: string }).detail).toContain("Nothing was queued");
  });
});

describe("the public registry serves approved entries only", () => {
  const pending: RegistryEntry = {
    id: "p1",
    url: "https://seller.example/pending",
    name: "Pending seller",
    price: "0.01",
    chain: "eip155:8453",
    status: "pending",
    submittedAt: "2026-12-09T00:00:00.000Z",
  };
  const approved: RegistryEntry = {
    id: "a1",
    url: "https://seller.example/approved",
    name: "Approved seller",
    price: "0.02",
    chain: "eip155:8453",
    status: "approved",
    submittedAt: "2026-12-09T00:00:00.000Z",
    approvedAt: "2026-12-09T12:00:00.000Z",
  };

  it("drops pending rows and carries generatedAt, count and a schema pointer", () => {
    const now = new Date("2026-12-10T00:00:00.000Z");
    const body = buildPublicRegistry([pending, approved], now);
    expect(body.count).toBe(1);
    expect(body.endpoints).toHaveLength(1);
    expect(body.endpoints[0].id).toBe("a1");
    expect(body.endpoints.map((entry) => entry.id)).not.toContain("p1");
    expect(body.generatedAt).toBe(now.toISOString());
    expect(body.schema).toBe("/api/endpoints/schema");
  });

  it("serves an empty but well-formed document when nothing is approved", async () => {
    const res = await getPublicRegistry();
    const body = (await res.json()) as { count: number; endpoints: unknown[]; generatedAt: string; schema: string };
    expect(res.status).toBe(200);
    expect(body.count).toBe(body.endpoints.length);
    expect(Number.isNaN(Date.parse(body.generatedAt))).toBe(false);
    expect(body.schema).toBe("/api/endpoints/schema");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toContain("s-maxage=300");
  });

  it("points at a schema that fully describes the document's required fields", async () => {
    const res = await getSchema();
    const schema = (await res.json()) as { required: string[]; properties: Record<string, unknown> };
    expect(res.status).toBe(200);
    expect(schema.required.sort()).toEqual(["count", "endpoints", "generatedAt", "schema"]);
    expect(schema.properties.endpoints).toBeTruthy();
  });
});

describe("the validator itself", () => {
  it("normalises a URL the way the duplicate key expects", () => {
    const result = validateSubmission({ ...BASE, url: "HTTPS://Seller.Example:443/api/weather" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.url).toBe("https://seller.example/api/weather");
  });

  it("is the same rule the board already uses, so a private host is refused here too", () => {
    const result = validateSubmission({ ...BASE, url: "https://169.254.169.254/latest/meta-data/" });
    expect(result.ok).toBe(false);
  });

  it("describes a registry with no entries as count 0, never as null", () => {
    const body = buildPublicRegistry([], new Date("2026-12-10T00:00:00.000Z"));
    expect(body.count).toBe(0);
    expect(body.endpoints).toEqual([]);
  });

  it("names a CAIP-2 chain in the schema the same way the validator reads it", () => {
    const schema = endpointRegistrySchema() as {
      properties: { endpoints: { items: { properties: { chain: { pattern: string } } } } };
    };
    const pattern = new RegExp(schema.properties.endpoints.items.properties.chain.pattern);
    expect(pattern.test("eip155:8453")).toBe(true);
    expect(pattern.test("base")).toBe(false);
  });
});

describe("#1325 seller-declared category on a directory record", () => {
  it("records a submitted category with attested_by seller and the date, and shows it as seller-declared when approved", async () => {
    const store = new MemoryStore();
    const result = await submit({ ...BASE, url: "https://seller.example/api/dataset", category: "data" }, store);
    expect(result.status).toBe(202);
    const pending = store.entries[0]!;
    expect(pending.category).toBe("data");
    expect(pending.categorySource).toBe("seller-declared");
    expect(pending.categoryAttestedBy).toBe("seller");
    expect(pending.categoryAttestedAt).toBe("2026-12-10T00:00:00.000Z");

    const publicDoc = buildPublicRegistry([
      { ...pending, status: "approved", approvedAt: "2026-12-11T00:00:00.000Z" },
    ]);
    expect(publicDoc.endpoints[0]).toMatchObject({
      category: "data",
      category_attestation: {
        category: "data",
        attested_by: "seller",
        source: "seller-declared",
        at: "2026-12-10T00:00:00.000Z",
      },
    });
    expect(JSON.stringify(publicDoc)).not.toMatch(/\bverified\b/i);
  });

  it("omits the category when the seller declares none, and never invents provenance", () => {
    const body = buildPublicRegistry([
      {
        id: "a",
        url: "https://seller.example/api/no-category",
        name: "No categorised",
        price: "0.01",
        chain: "eip155:8453",
        status: "approved",
        submittedAt: "2026-12-10T00:00:00.000Z",
      },
      {
        id: "b",
        url: "https://seller.example/api/no-provenance",
        name: "Unprovenanced",
        price: "0.01",
        chain: "eip155:8453",
        category: "data",
        status: "approved",
        submittedAt: "2026-12-10T00:00:00.000Z",
      },
    ]);
    expect(body.endpoints[0]).not.toHaveProperty("category");
    expect(body.endpoints[1]).not.toHaveProperty("category");
    expect(body.endpoints[1]).not.toHaveProperty("category_attestation");
  });

  it("refuses an over-long or control-character category with a named field", () => {
    const long = validateSubmission({ ...BASE, category: "x".repeat(61) });
    expect(long.ok).toBe(false);
    if (!long.ok) {
      expect(long.problem.error).toBe("invalid_endpoint_category");
      expect(long.problem.field).toBe("category");
    }
    const control = validateSubmission({ ...BASE, category: "data\nscope" });
    expect(control.ok).toBe(false);
  });
});

describe("the page is wired into the site's inventory", () => {
  it("lists /register in sitemap.xml", () => {
    const sitemap = readFileSync(new URL("../src/app/sitemap.xml/route.ts", import.meta.url), "utf8");
    expect(sitemap).toContain("https://paystage.xyz/register");
  });

  it("has a page at /register and links the public document from it", () => {
    const page = readFileSync(new URL("../src/app/register/page.tsx", import.meta.url), "utf8");
    expect(page).toContain("Register an x402 endpoint");
    expect(page).toContain("/.well-known/paystage-endpoints.json");
    expect(page).toContain("pending");
  });
});

describe("the dev-only queue file is a real append, not an in-memory accept", () => {
  it("appends a pending row to the JSON queue and keeps the file's note", async () => {
    const dir = mkdtempSync(join(tmpdir(), "paystage-endpoint-queue-"));
    mkdirSync(join(dir, "data"), { recursive: true });
    writeFileSync(
      join(dir, "data", "endpoint-registry.pending.json"),
      JSON.stringify({ note: "review me", entries: [] }),
      "utf8",
    );
    writeFileSync(join(dir, "data", "endpoint-registry.approved.json"), JSON.stringify({ entries: [] }), "utf8");

    const cwd = process.cwd();
    process.chdir(dir);
    try {
      const { createFileRegistryStore } = await import("@/lib/endpoint-registry-file");
      const store = createFileRegistryStore();
      const result = await handleEndpointSubmission({
        payload: { ...BASE, url: "https://seller.example/api/queued" },
        sourceKey: "file-store-source",
        store,
        now: new Date("2026-12-10T00:00:00.000Z"),
      });
      expect(result.status).toBe(202);

      const file = JSON.parse(readFileSync(join(dir, "data", "endpoint-registry.pending.json"), "utf8")) as {
        note: string;
        entries: RegistryEntry[];
      };
      expect(file.note).toBe("review me");
      expect(file.entries).toHaveLength(1);
      expect(file.entries[0].status).toBe("pending");
      expect(file.entries[0].url).toBe("https://seller.example/api/queued");

      const listed = await store.list();
      expect(listed).toHaveLength(1);
    } finally {
      process.chdir(cwd);
    }
  });
});

describe("the route refuses in production instead of accepting into nowhere", () => {
  it("answers 501 endpoint_registry_not_configured and names the reason", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const request = new Request("https://paystage.xyz/api/endpoints/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...BASE, url: "https://seller.example/api/production" }),
    });
    const res = await postSubmission(request);
    const body = (await res.json()) as { error: string; detail: string };
    expect(res.status).toBe(501);
    expect(res.headers.get("content-type")).toContain("application/problem+json");
    expect(body.error).toBe("endpoint_registry_not_configured");
    expect(body.detail).toContain("Nothing was queued");
  });
});
