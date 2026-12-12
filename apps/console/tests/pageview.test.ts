import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// `pageview.ts` is server-only; the unit tests import it directly, with the client guard dissolved.
vi.mock("server-only", () => ({}));

import {
  DECLARED_PROPERTIES,
  classifyUserAgent,
  declaredProperty,
  isValidPageviewPath,
  recordPageview,
} from "@/lib/pageview";
import { POST } from "@/app/api/pageview/route";
import { PROPERTIES } from "@/lib/properties-query";

const REAL_AGENTS = [
  "curl/8.7.1",
  "python-requests/2.32.3",
  "ChatGPT-User/1.0",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
];

const REAL_BROWSERS = [
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
];

const REAL_CRAWLERS = [
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
];

describe("classifyUserAgent", () => {
  it.each(REAL_AGENTS.map((ua) => [ua, "agent"] as const))("agent: %s", (ua, expected) => {
    expect(classifyUserAgent(ua)).toBe(expected);
  });

  it.each(REAL_BROWSERS.map((ua) => [ua, "browser"] as const))("browser: %s", (ua, expected) => {
    expect(classifyUserAgent(ua)).toBe(expected);
  });

  it.each(REAL_CRAWLERS.map((ua) => [ua, "crawler"] as const))("crawler: %s", (ua, expected) => {
    expect(classifyUserAgent(ua)).toBe(expected);
  });

  it.each([
    [undefined, "unknown"],
    [null, "unknown"],
    ["", "unknown"],
    ["   ", "unknown"],
    ["Mozilla/5.0", "unknown"],
    ["SomeRandomClient/1.0", "unknown"],
  ] as const)("unknown: %s", (ua, expected) => {
    expect(classifyUserAgent(ua)).toBe(expected);
  });

  it("never returns the raw string as a class", () => {
    const ua = "curl/8.7.1";
    expect(classifyUserAgent(ua)).not.toContain("curl/8.7.1");
  });
});

describe("isValidPageviewPath", () => {
  it.each(["//evil.example", "http://evil.example/", "https://evil.example/", "", " ", "relative/path", "/" + "a".repeat(200)])(
    "rejects %s",
    (path) => {
      expect(isValidPageviewPath(path)).toBe(false);
    },
  );

  it.each(["/", "/pricing", "/why?x=1", "/" + "a".repeat(199)])("accepts %s", (path) => {
    expect(isValidPageviewPath(path)).toBe(true);
  });
});

function post(body: string, userAgent = "curl/8.7.1", extraHeaders: Record<string, string> = {}): Request {
  return new Request("https://paystage.xyz/api/pageview", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": userAgent, ...extraHeaders },
    body,
  });
}

describe("POST /api/pageview", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    vi.unstubAllGlobals();
  });

  it("writes one landing row with the UA class, never the raw UA", async () => {
    const ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    const res = await POST(post(JSON.stringify({ path: "/" }), ua));

    expect(res.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://example.supabase.co/rest/v1/events");
    const row = JSON.parse(String(init.body));
    expect(row).toMatchObject({
      source: "landing",
      tool: "view",
      decision: "view",
      channel: "landing",
      caller_provenance: "browser",
    });
    expect(JSON.stringify(row)).not.toContain("Macintosh");
  });

  it("rejects //evil, an absolute URL and an empty path — 204, and no row is attempted", async () => {
    for (const path of ["//evil.example", "http://evil.example/", ""]) {
      const res = await POST(post(JSON.stringify({ path })));
      expect(res.status).toBe(204);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 204 and swallows a database error", async () => {
    fetchMock.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const res = await POST(post(JSON.stringify({ path: "/" })));
    expect(res.status).toBe(204);
  });

  it("returns 204 when the insert is refused", async () => {
    fetchMock.mockResolvedValue(new Response("check constraint", { status: 400 }));
    const res = await POST(post(JSON.stringify({ path: "/" })));
    expect(res.status).toBe(204);
  });

  it("returns 204 when the service key is missing", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const res = await POST(post(JSON.stringify({ path: "/" })));
    expect(res.status).toBe(204);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 204 for a malformed body", async () => {
    const res = await POST(post("not json"));
    expect(res.status).toBe(204);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("recordPageview", () => {
  it("reports false rather than throwing when the network is down", async () => {
    const ok = await recordPageview(
      { path: "/", userAgent: "curl/8.7.1" },
      { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" },
      () => Promise.reject(new Error("offline")),
    );
    expect(ok).toBe(false);
  });
});

describe("declaredProperty (#991)", () => {
  it("only accepts a property domain our own pages may declare", () => {
    expect(declaredProperty("paystage.xyz")).toBe("paystage.xyz");
    expect(declaredProperty("402board.com")).toBe("402board.com");
    expect(declaredProperty(" 402BOARD.COM ")).toBe("402board.com");
    expect(declaredProperty("https://402board.com")).toBeNull();
    expect(declaredProperty("402board.com.evil")).toBeNull();
    expect(declaredProperty("")).toBeNull();
    expect(declaredProperty(null)).toBeNull();
    expect(declaredProperty(42)).toBeNull();
  });

  it("every declarable label is one of the seven properties in PROPERTIES", () => {
    const domains = new Set(PROPERTIES.map((property) => property.domain));
    for (const label of DECLARED_PROPERTIES) expect(domains.has(label), label).toBe(true);
  });
});

describe("#991 landing labels", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    vi.unstubAllGlobals();
  });

  function writtenRow(): Record<string, unknown> {
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    return JSON.parse(String(init.body)) as Record<string, unknown>;
  }

  it("writes the referrer and destination the page declares", async () => {
    await POST(post(JSON.stringify({ path: "/", referrer: "paystage.xyz", destination: "402board.com" })));
    expect(writtenRow()).toMatchObject({ referrer: "paystage.xyz", destination: "402board.com" });
  });

  it("writes both as null when the page declares neither", async () => {
    await POST(post(JSON.stringify({ path: "/" })));
    const row = writtenRow();
    expect(row).toHaveProperty("referrer", null);
    expect(row).toHaveProperty("destination", null);
  });

  it("nulls a label outside the property allowlist instead of storing a caller string", async () => {
    await POST(post(JSON.stringify({ path: "/", referrer: "https://evil.example/x", destination: "402board.com.evil" })));
    expect(writtenRow()).toMatchObject({ referrer: null, destination: null });
  });

  /**
   * The hard constraint: the Referer header is never consulted. A hostile value with a real 402board URL names
   * nothing in the row, and the two modules contain no Referer reader. The only way these columns are filled is the
   * explicit body values asserted above.
   */
  it("ignores a hostile Referer header — no field changes and no reader exists", async () => {
    await POST(
      post(JSON.stringify({ path: "/" }), "Mozilla/5.0", {
        Referer: "https://402board.com/private?campaign=leak",
        "X-Forwarded-Host": "402board.com",
      }),
    );
    const row = writtenRow();
    expect(row.referrer).toBeNull();
    expect(row.destination).toBeNull();
    expect(JSON.stringify(row)).not.toContain("402board.com");

    for (const file of ["../src/app/api/pageview/route.ts", "../src/lib/pageview.ts"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(source, file).not.toMatch(/\.header\(\s*["'`]referer["'`]/i);
      expect(source, file).not.toMatch(/headers?\.get\(\s*["'`]referer["'`]/i);
    }
  });
});
